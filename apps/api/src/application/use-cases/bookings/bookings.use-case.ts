import { Inject, Injectable } from '@nestjs/common';
import {
  BookingActor,
  BookingCancelledBy,
  BookingPaymentShare,
  BookingSource,
  BookingStatus,
  calculateRequiredAdvancePkr,
  CancelBookingInput,
  CommissionSettlementStatus,
  CustomerSnapshot,
  GroundStatus,
  HoldSlotInput,
  OwnerPaymentAccount,
  PaymentMethod,
  PaymentPolicyType,
  PaymentStage,
  PaymentStatus,
  ProofVerificationStatus,
  RefundStatus,
  SlotAvailabilityStatus,
  SlotOverrideType,
  SubmitPaymentProofInput,
} from '@criceco/shared';
import { Prisma } from '@prisma/client';
import {
  DuplicateTransactionIdError,
  EntityNotFoundError,
  ForbiddenDomainError,
  HoldExpiredError,
  InvalidStateTransitionError,
  SlotConflictError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { assertBookingTransition } from '../../../domain/policies/booking-state.policy';
import {
  calculateCancellationQuote,
  splitPkrWithChallengerOddRupee,
} from '../../../domain/policies/cancellation-fee.policy';
import { PaymentStrategyRegistry } from '../../../domain/policies/payment-strategies.policy';
import {
  computeDaySlots,
  pktDateTimeToUtc,
} from '../../../domain/policies/slot-availability.policy';
import { generateBookingCode } from '../../../domain/value-objects/booking-code.vo';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';

const HOLD_DURATION_MS = 30 * 60 * 1000; // 30 minutes
const OWNER_APPROVAL_WINDOW_MS = 6 * 60 * 60 * 1000; // 6 hours
const PARTNER_MIN_SAME_DAY_LEAD_MS = 5 * 60 * 60 * 1000; // 5 hours (Audit F-05)
const PARTNER_MAX_HORIZON_DAYS = 60; // 60 days ahead (Audit F-05)

function extractPgErrorCode(err: unknown): { code: string | null; constraint?: string } {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const msg =
      (typeof rec.message === 'string' ? rec.message : '') +
      (rec.meta && typeof rec.meta === 'object' && typeof (rec.meta as Record<string, unknown>).message === 'string'
        ? String((rec.meta as Record<string, unknown>).message)
        : '');

    if (msg.includes('bookings_no_overlap_active') || msg.includes('23P01') || rec.code === '23P01') {
      return { code: '23P01', constraint: 'bookings_no_overlap_active' };
    }
    if (msg.includes('booking_payment_proofs_booking_payer_advance_uniq')) {
      return { code: '23505', constraint: 'booking_payment_proofs_booking_payer_advance_uniq' };
    }
    if (msg.includes('booking_payment_proofs_method_tid_uniq') || rec.code === 'P2002' || rec.code === '23505') {
      return { code: '23505', constraint: 'booking_payment_proofs_method_tid_uniq' };
    }
  }
  return { code: null };
}

function maskDisplayName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 1) return parts[0] ? `${parts[0].slice(0, 2)}***` : 'Customer';
  return `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`;
}

@Injectable()
export class BookingsUseCase {
  private readonly paymentStrategies = new PaymentStrategyRegistry();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
  ) {}

  async holdSlot(
    input: HoldSlotInput,
    source: BookingSource.WEB_DIRECT | BookingSource.CRICECO_APP,
    apiClientId?: string,
  ) {
    const ground = await this.prisma.ground.findFirst({
      where: { id: input.groundId, status: GroundStatus.ACTIVE },
      include: {
        city: true,
        owner: true,
      },
    });
    if (!ground) {
      throw new EntityNotFoundError('Cricket ground not found or not currently active.');
    }

    const slotDate = new Date(`${input.slotDate}T00:00:00.000Z`);
    const now = new Date();

    const [templates, overrides, existingBookings] = await Promise.all([
      this.prisma.slotTemplate.findMany({ where: { groundId: ground.id, isActive: true } }),
      this.prisma.slotOverride.findMany({ where: { groundId: ground.id, slotDate } }),
      this.prisma.booking.findMany({
        where: {
          groundId: ground.id,
          slotDate,
          status: {
            in: [
              BookingStatus.HELD,
              BookingStatus.PENDING_OWNER_APPROVAL,
              BookingStatus.CONFIRMED,
            ],
          },
        },
        select: { slotDate: true, slotStart: true, slotEnd: true, status: true },
      }),
    ]);

    const computed = computeDaySlots({
      dateYmd: input.slotDate,
      templates,
      overrides: overrides.map((o) => ({
        slotDate: o.slotDate.toISOString().slice(0, 10),
        startTime: o.startTime,
        endTime: o.endTime,
        overrideType: o.overrideType as SlotOverrideType,
        overridePricePkr: o.overridePricePkr,
        reason: o.reason,
      })),
      activeBookings: existingBookings.map((b) => ({
        slotDate: b.slotDate.toISOString().slice(0, 10),
        slotStart: b.slotStart,
        slotEnd: b.slotEnd,
        status: b.status as BookingStatus,
      })),
      now,
    });

    const targetSlot = computed.find(
      (s) => s.startTime === input.startTime && s.endTime === input.endTime,
    );
    if (!targetSlot) {
      throw new ValidationDomainError(
        `No active slot template matches ${input.startTime}-${input.endTime} on ${input.slotDate}.`,
      );
    }
    if (
      targetSlot.status === SlotAvailabilityStatus.HELD ||
      targetSlot.status === SlotAvailabilityStatus.BOOKED
    ) {
      throw new SlotConflictError();
    }
    if (targetSlot.status === SlotAvailabilityStatus.BLOCKED) {
      throw new ValidationDomainError(
        targetSlot.overrideReason ?? 'This slot is blocked on this date.',
      );
    }
    if (targetSlot.status === SlotAvailabilityStatus.PASSED) {
      throw new ValidationDomainError('Cannot book a slot whose start time has already passed.');
    }

    const slotStartUtc = pktDateTimeToUtc(input.slotDate, input.startTime);
    const slotEndUtc = pktDateTimeToUtc(input.slotDate, input.endTime);

    // Audit F-05: Enforce finalized CricEco booking window rules on partner holds
    if (source === BookingSource.CRICECO_APP) {
      const pktTodayYmd = new Date(now.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const pktTodayDate = new Date(`${pktTodayYmd}T00:00:00.000Z`);
      const daysAhead = Math.round(
        (slotDate.getTime() - pktTodayDate.getTime()) / (24 * 60 * 60 * 1000),
      );
      if (daysAhead > PARTNER_MAX_HORIZON_DAYS) {
        throw new ValidationDomainError(
          `Bookings cannot be created more than ${PARTNER_MAX_HORIZON_DAYS} days in advance.`,
        );
      }
      if (
        input.slotDate === pktTodayYmd &&
        slotStartUtc.getTime() - now.getTime() < PARTNER_MIN_SAME_DAY_LEAD_MS
      ) {
        throw new ValidationDomainError(
          'Same-day bookings require at least 5 hours lead time before match start.',
        );
      }
    }

    const totalPricePkr = targetSlot.pricePkr;
    const requiredAdvancePkr = calculateRequiredAdvancePkr(
      totalPricePkr,
      ground.paymentPolicy as PaymentPolicyType,
      ground.advancePercent,
    );

    // Validate & lock immutable multi-payer split shares (advance + exact balance shares — Audit F-06)
    let normalizedShares: BookingPaymentShare[] | null = null;
    const shares = input.paymentShares ?? null;
    const expectedPayersCount = shares ? shares.length : (input.expectedPayersCount ?? 1);
    if (shares) {
      const seenRefs = new Set<string>();
      for (const share of shares) {
        const key = share.payerRef.trim().toLowerCase();
        if (seenRefs.has(key)) {
          throw new ValidationDomainError(
            `Duplicate payerRef "${share.payerRef}" in paymentShares.`,
          );
        }
        seenRefs.add(key);
      }
      if (input.expectedPayersCount && input.expectedPayersCount !== shares.length) {
        throw new ValidationDomainError(
          'expectedPayersCount must match the number of entries in paymentShares.',
        );
      }
      const sumShareAdvance = shares.reduce((s, x) => s + x.expectedAdvancePkr, 0);
      if (
        ground.paymentPolicy !== PaymentPolicyType.PAY_AT_GROUND &&
        sumShareAdvance < requiredAdvancePkr
      ) {
        throw new ValidationDomainError(
          `Sum of paymentShares.expectedAdvancePkr (PKR ${sumShareAdvance}) is less than requiredAdvancePkr (PKR ${requiredAdvancePkr}).`,
        );
      }
      if (sumShareAdvance > totalPricePkr) {
        throw new ValidationDomainError(
          `Sum of paymentShares.expectedAdvancePkr (PKR ${sumShareAdvance}) cannot exceed slot totalPricePkr (PKR ${totalPricePkr}).`,
        );
      }

      const expectedTotalBalance = Math.max(0, totalPricePkr - sumShareAdvance);
      const anyBalanceProvided = shares.some((s) => s.expectedBalancePkr !== undefined);
      if (anyBalanceProvided) {
        if (shares.some((s) => s.expectedBalancePkr === undefined)) {
          throw new ValidationDomainError(
            'When providing expectedBalancePkr, specify it on every entry in paymentShares.',
          );
        }
        const sumShareBalance = shares.reduce((s, x) => s + (x.expectedBalancePkr ?? 0), 0);
        if (sumShareBalance !== expectedTotalBalance) {
          throw new ValidationDomainError(
            `Sum of paymentShares.expectedBalancePkr (PKR ${sumShareBalance}) must equal remaining balance (PKR ${expectedTotalBalance}).`,
          );
        }
        normalizedShares = shares.map((s) => ({
          payerRef: s.payerRef.trim(),
          clubName: s.clubName.trim(),
          expectedAdvancePkr: s.expectedAdvancePkr,
          expectedBalancePkr: s.expectedBalancePkr!,
        }));
      } else {
        const splitBalances = splitPkrWithChallengerOddRupee(expectedTotalBalance, shares.length);
        normalizedShares = shares.map((s, idx) => ({
          payerRef: s.payerRef.trim(),
          clubName: s.clubName.trim(),
          expectedAdvancePkr: s.expectedAdvancePkr,
          expectedBalancePkr: splitBalances[idx],
        }));
      }
    }

    const holdExpiresAt = new Date(now.getTime() + HOLD_DURATION_MS);

    try {
      const booking = await this.prisma.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          groundId: ground.id,
          apiClientId: apiClientId ?? null,
          source,
          externalRefId: input.externalRefId?.trim() || null,
          status: BookingStatus.HELD,
          slotDate,
          slotStart: slotStartUtc,
          slotEnd: slotEndUtc,
          totalPricePkr,
          requiredAdvancePkr,
          verifiedPaidPkr: 0,
          balanceDuePkr: totalPricePkr,
          paymentStatus: PaymentStatus.UNPAID,
          customerSnapshot: input.customer as unknown as Prisma.InputJsonValue,
          expectedPayersCount,
          paymentSharesJson: normalizedShares
            ? (normalizedShares as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          holdActorJson: input.actor ? (input.actor as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          holdExpiresAt,
        },
      });

      const paymentAccounts = Array.isArray(ground.owner.paymentAccounts)
        ? (ground.owner.paymentAccounts as unknown as OwnerPaymentAccount[])
        : [];

      return {
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        status: booking.status,
        source: booking.source,
        externalRefId: booking.externalRefId,
        expectedPayersCount: booking.expectedPayersCount,
        paymentShares: normalizedShares,
        holdActor: input.actor ?? null,
        ground: {
          id: ground.id,
          name: ground.name,
          cityName: ground.city.name,
          area: ground.area,
          address: ground.address,
          paymentPolicy: ground.paymentPolicy,
          advancePercent: ground.advancePercent,
        },
        slot: {
          date: input.slotDate,
          startTime: input.startTime,
          endTime: input.endTime,
          label: targetSlot.label,
        },
        pricing: {
          totalPricePkr,
          requiredAdvancePkr,
          balanceDueAtGroundPkr: totalPricePkr - requiredAdvancePkr,
        },
        holdExpiresAt: booking.holdExpiresAt,
        createdAt: booking.createdAt,
        ownerPaymentAccounts: paymentAccounts,
      };
    } catch (err) {
      if (extractPgErrorCode(err).code === '23P01') {
        throw new SlotConflictError();
      }
      throw err;
    }
  }

  async presignReceiptUpload(
    bookingId: string,
    contentType: string,
    partnerApiClientId?: string,
  ) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw new EntityNotFoundError('Booking not found.');

    // Security S1: Public routes can NEVER touch partner-created bookings
    if (!partnerApiClientId && booking.source === BookingSource.CRICECO_APP) {
      throw new ForbiddenDomainError(
        'Partner bookings must upload receipts through the authenticated Partner Sync API.',
      );
    }
    if (partnerApiClientId && booking.apiClientId !== partnerApiClientId) {
      throw new ForbiddenDomainError('Booking does not belong to this partner API client.');
    }
    if (booking.status !== BookingStatus.HELD) {
      throw new ValidationDomainError(
        `Receipt upload is only allowed while booking is held (current status: ${booking.status}).`,
      );
    }
    if (booking.holdExpiresAt && booking.holdExpiresAt.getTime() < Date.now()) {
      throw new HoldExpiredError();
    }
    return this.storage.createPresignedUpload({
      bucket: 'private-docs',
      folder: `receipts/${booking.id}`,
      contentType,
      maxBytes: 8 * 1024 * 1024,
    });
  }

  async submitPaymentProof(
    bookingId: string,
    input: SubmitPaymentProofInput,
    partnerApiClientId?: string,
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: { include: { owner: true, city: true } },
        paymentProofs: {
          where: {
            paymentStage: PaymentStage.ADVANCE,
            verificationStatus: {
              in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
            },
          },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');

    // Security S1: Block unauthenticated public endpoints from mutating partner bookings
    if (!partnerApiClientId && booking.source === BookingSource.CRICECO_APP) {
      throw new ForbiddenDomainError(
        'Partner bookings must submit payments through the authenticated Partner Sync API.',
      );
    }
    if (partnerApiClientId && booking.apiClientId !== partnerApiClientId) {
      throw new ForbiddenDomainError('Booking does not belong to this partner API client.');
    }

    if (booking.status !== BookingStatus.HELD) {
      throw new ValidationDomainError(
        `Payment proof can only be submitted for a held booking (current status: ${booking.status}).`,
      );
    }

    const now = new Date();
    if (booking.holdExpiresAt && booking.holdExpiresAt.getTime() < now.getTime()) {
      // Atomic expiry + refund creation for partial payers + emit booking.expired webhook (GA-11)
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.booking.updateMany({
          where: { id: booking.id, status: BookingStatus.HELD },
          data: { status: BookingStatus.EXPIRED, holdExpiresAt: null },
        });
        if (res.count === 0) return;

        if (booking.paymentProofs.length > 0) {
          await tx.bookingPaymentProof.updateMany({
            where: { bookingId: booking.id, verificationStatus: ProofVerificationStatus.PENDING },
            data: {
              verificationStatus: ProofVerificationStatus.VOIDED,
              notes: 'Hold expired before all required payments were submitted.',
            },
          });
          for (const existingProof of booking.paymentProofs) {
            if (
              existingProof.claimedAmountPkr > 0 &&
              existingProof.paymentMethod !== PaymentMethod.CASH_AT_GROUND
            ) {
              await tx.bookingRefund.create({
                data: {
                  bookingId: booking.id,
                  proofId: existingProof.id,
                  payerRef: existingProof.payerRef,
                  payerClubName: existingProof.payerClubName,
                  amountPkr: existingProof.claimedAmountPkr,
                  cancellationFeePkr: 0,
                  netRefundPkr: existingProof.claimedAmountPkr,
                  status: RefundStatus.PENDING,
                  reason: 'Hold expired before all required club payments were submitted.',
                },
              });
            }
          }
        }

        if (booking.apiClientId) {
          await tx.outboxEvent.create({
            data: {
              eventType: 'booking.expired',
              targetType: 'webhook',
              apiClientId: booking.apiClientId,
              payloadJson: {
                event: 'booking.expired',
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                externalRefId: booking.externalRefId,
                status: BookingStatus.EXPIRED,
                timestamp: now.toISOString(),
              },
            },
          });
        }
      });
      throw new HoldExpiredError();
    }

    if (
      input.paymentMethod === PaymentMethod.PARTNER_VERIFIED &&
      (!partnerApiClientId || booking.source !== BookingSource.CRICECO_APP)
    ) {
      throw new ForbiddenDomainError(
        'partner_verified payment method is only accepted through the Partner Sync API.',
      );
    }

    // Security S8: Bind receiptS3Key strictly to this booking's receipts folder
    if (input.receiptS3Key) {
      const expectedPrefix = `receipts/${booking.id}/`;
      if (!input.receiptS3Key.startsWith(expectedPrefix) || input.receiptS3Key.includes('..')) {
        throw new ValidationDomainError(
          'receiptS3Key must belong to this booking (obtain via /receipt-presign).',
        );
      }
    }

    const isMultiPayer = booking.expectedPayersCount > 1;
    const shares = Array.isArray(booking.paymentSharesJson)
      ? (booking.paymentSharesJson as unknown as BookingPaymentShare[])
      : null;

    let minRequiredForThisSubmission = booking.requiredAdvancePkr;
    let resolvedPayerClubName = input.payerClubName?.trim() || input.actor?.clubName?.trim() || null;

    if (isMultiPayer) {
      if (!input.payerRef || !input.payerRef.trim()) {
        throw new ValidationDomainError(
          'payerRef is required when submitting payment on a multi-payer split booking.',
        );
      }
      const normRef = input.payerRef.trim().toLowerCase();
      if (booking.paymentProofs.some((p) => p.payerRef?.toLowerCase() === normRef)) {
        throw new ValidationDomainError(
          `A payment proof for payerRef "${input.payerRef}" has already been submitted for this booking.`,
        );
      }
      if (shares) {
        const matchedShare = shares.find((s) => s.payerRef.trim().toLowerCase() === normRef);
        if (!matchedShare) {
          throw new ValidationDomainError(
            `payerRef "${input.payerRef}" does not match any expected payer on this booking.`,
          );
        }
        minRequiredForThisSubmission = matchedShare.expectedAdvancePkr;
        resolvedPayerClubName = resolvedPayerClubName || matchedShare.clubName;
      } else {
        // Multi-payer without explicit per-payer shares: allow partial shares as long as combined sum meets advance on final payer
        minRequiredForThisSubmission =
          booking.ground.paymentPolicy === PaymentPolicyType.PAY_AT_GROUND ? 0 : 1;
      }
    }

    this.paymentStrategies.validate({
      paymentMethod: input.paymentMethod,
      transactionId: input.transactionId,
      receiptS3Key: input.receiptS3Key,
      claimedAmountPkr: input.claimedAmountPkr,
      requiredAdvancePkr: booking.requiredAdvancePkr,
      minimumRequiredAmountPkr: minRequiredForThisSubmission,
      groundPolicy: booking.ground.paymentPolicy as PaymentPolicyType,
    });

    const isPayAtGround = input.paymentMethod === PaymentMethod.CASH_AT_GROUND;
    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;
    const approvalDeadline = new Date(now.getTime() + OWNER_APPROVAL_WINDOW_MS);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Row-level lock eliminates concurrent submit-payment race (Audit R1)
        const lockedRows = await tx.$queryRaw<Array<{ status: string; expected_payers_count: number }>>`
          SELECT status, expected_payers_count
          FROM bookings
          WHERE id = ${booking.id}::uuid
          FOR UPDATE
        `;
        const locked = lockedRows[0];
        if (!locked || locked.status !== BookingStatus.HELD) {
          throw new ValidationDomainError(
            `Payment proof can only be submitted for a held booking (current status: ${locked?.status ?? 'unknown'}).`,
          );
        }

        const existingActiveProofs = await tx.bookingPaymentProof.findMany({
          where: {
            bookingId: booking.id,
            paymentStage: PaymentStage.ADVANCE,
            verificationStatus: {
              in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
            },
          },
        });

        const nextCount = existingActiveProofs.length + 1;
        const willCompleteAllPayers = nextCount >= locked.expected_payers_count;
        const combinedClaimedPkr =
          existingActiveProofs.reduce((sum, p) => sum + p.claimedAmountPkr, 0) +
          (isPayAtGround ? 0 : input.claimedAmountPkr);

        if (
          willCompleteAllPayers &&
          !isPayAtGround &&
          combinedClaimedPkr < booking.requiredAdvancePkr
        ) {
          throw new ValidationDomainError(
            `Combined submitted advance (PKR ${combinedClaimedPkr.toLocaleString('en-PK')}) is less than required advance (PKR ${booking.requiredAdvancePkr.toLocaleString('en-PK')}).`,
          );
        }

        const proof = await tx.bookingPaymentProof.create({
          data: {
            bookingId: booking.id,
            payerRef: input.payerRef?.trim() || null,
            payerClubName: resolvedPayerClubName,
            paymentStage: PaymentStage.ADVANCE,
            paymentMethod: input.paymentMethod,
            transactionId: input.transactionId?.trim() || null,
            receiptS3Key: input.receiptS3Key?.trim() || null,
            claimedAmountPkr: isPayAtGround ? 0 : input.claimedAmountPkr,
            verificationStatus: ProofVerificationStatus.PENDING,
            actorJson: input.actor
              ? (input.actor as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
            notes: input.notes?.trim() || null,
          },
        });

        let updatedBooking;
        if (willCompleteAllPayers) {
          assertBookingTransition(
            BookingStatus.HELD,
            BookingStatus.PENDING_OWNER_APPROVAL,
          );
          updatedBooking = await tx.booking.update({
            where: { id: booking.id },
            data: {
              status: BookingStatus.PENDING_OWNER_APPROVAL,
              paymentStatus: isPayAtGround
                ? PaymentStatus.PAY_AT_GROUND
                : PaymentStatus.PROOF_SUBMITTED,
              holdExpiresAt: null,
              approvalDeadline,
            },
          });

          // Notify Ground Owner via transactional outbox when ready for review
          await tx.outboxEvent.create({
            data: {
              eventType: 'booking.payment_submitted',
              targetType: 'email',
              payloadJson: {
                to: booking.ground.owner.email,
                subject: `New Booking Approval Required: ${booking.bookingCode} (${booking.ground.name})`,
                text: [
                  `Assalam-o-Alaikum ${booking.ground.owner.fullName},`,
                  '',
                  `A booking request for ${booking.ground.name} is ready for your verification.`,
                  `Booking Code: ${booking.bookingCode}`,
                  `Customer: ${customer.name} (${customer.phone})`,
                  `Date: ${booking.slotDate.toISOString().slice(0, 10)}`,
                  `Submitted Advance Total: PKR ${combinedClaimedPkr.toLocaleString('en-PK')} (${nextCount} payer${nextCount > 1 ? 's' : ''})`,
                  `Please review and approve/reject inside your CricEco Owner Portal within 6 hours.`,
                ].join('\n'),
              },
            },
          });
        } else {
          // Multi-payer split: Club 1 paid, still awaiting remaining club(s) within the 30-min hold
          updatedBooking = await tx.booking.update({
            where: { id: booking.id },
            data: {
              paymentStatus: PaymentStatus.PROOF_SUBMITTED,
            },
          });
        }

        // Notify Partner App via HMAC-signed webhook outbox for EVERY payer submission
        if (booking.apiClientId) {
          await tx.outboxEvent.create({
            data: {
              eventType: 'booking.payment_submitted',
              targetType: 'webhook',
              apiClientId: booking.apiClientId,
              payloadJson: {
                event: 'booking.payment_submitted',
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                externalRefId: booking.externalRefId,
                status: updatedBooking.status,
                paymentStatus: updatedBooking.paymentStatus,
                proofId: proof.id,
                payerRef: proof.payerRef,
                payerClubName: proof.payerClubName,
                claimedAmountPkr: proof.claimedAmountPkr,
                actor: input.actor ?? null,
                submittedPayersCount: nextCount,
                expectedPayersCount: locked.expected_payers_count,
                allPayersSubmitted: willCompleteAllPayers,
                groundId: booking.groundId,
                slotDate: booking.slotDate.toISOString().slice(0, 10),
                timestamp: now.toISOString(),
              },
            },
          });
        }

        return {
          proof,
          booking: updatedBooking,
          submittedPayersCount: nextCount,
          expectedPayersCount: locked.expected_payers_count,
          allPayersSubmitted: willCompleteAllPayers,
        };
      });

      return {
        bookingId: result.booking.id,
        bookingCode: result.booking.bookingCode,
        status: result.booking.status,
        paymentStatus: result.booking.paymentStatus,
        holdExpiresAt: result.booking.holdExpiresAt,
        approvalDeadline: result.booking.approvalDeadline,
        proofId: result.proof.id,
        payerRef: result.proof.payerRef,
        payerClubName: result.proof.payerClubName,
        claimedAmountPkr: result.proof.claimedAmountPkr,
        submittedPayersCount: result.submittedPayersCount,
        expectedPayersCount: result.expectedPayersCount,
        allPayersSubmitted: result.allPayersSubmitted,
      };
    } catch (err) {
      const pg = extractPgErrorCode(err);
      if (pg.code === '23505') {
        if (pg.constraint === 'booking_payment_proofs_booking_payer_advance_uniq') {
          throw new ValidationDomainError(
            `A payment proof for payerRef "${input.payerRef}" has already been submitted for this booking.`,
          );
        }
        throw new DuplicateTransactionIdError();
      }
      throw err;
    }
  }

  /**
   * Public web tracking lookup by bookingCode.
   * Security S2: Never exposes internal bookingId UUID or raw Transaction IDs publicly.
   */
  async trackByBookingCode(bookingCode: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { bookingCode: bookingCode.trim().toUpperCase() },
      include: {
        ground: { include: { city: true, owner: true } },
        paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!booking) {
      throw new EntityNotFoundError(`No booking found with code "${bookingCode}".`);
    }

    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;
    const paymentAccounts =
      booking.source === BookingSource.WEB_DIRECT && booking.status === BookingStatus.HELD
        ? Array.isArray(booking.ground.owner.paymentAccounts)
          ? (booking.ground.owner.paymentAccounts as unknown as OwnerPaymentAccount[])
          : []
        : [];

    return {
      bookingCode: booking.bookingCode,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      source: booking.source,
      slotDate: booking.slotDate.toISOString().slice(0, 10),
      slotStart: booking.slotStart,
      slotEnd: booking.slotEnd,
      totalPricePkr: booking.totalPricePkr,
      requiredAdvancePkr: booking.requiredAdvancePkr,
      verifiedPaidPkr: booking.verifiedPaidPkr,
      balanceDuePkr: booking.balanceDuePkr,
      ground: {
        id: booking.ground.id,
        name: booking.ground.name,
        cityName: booking.ground.city.name,
        area: booking.ground.area,
        address: booking.ground.address,
      },
      customer: {
        name: maskDisplayName(customer.name),
        clubName: customer.clubName ?? null,
      },
      holdExpiresAt: booking.holdExpiresAt,
      approvalDeadline: booking.approvalDeadline,
      rejectionReason: booking.rejectionReason,
      cancellationReason: booking.cancellationReason,
      cancelledBy: booking.cancelledBy,
      latestProof: booking.paymentProofs[0]
        ? {
            paymentMethod: booking.paymentProofs[0].paymentMethod,
            claimedAmountPkr: booking.paymentProofs[0].claimedAmountPkr,
            verificationStatus: booking.paymentProofs[0].verificationStatus,
            submittedAt: booking.paymentProofs[0].createdAt,
          }
        : null,
      ownerPaymentAccounts: paymentAccounts,
      createdAt: booking.createdAt,
    };
  }

  async getPartnerBooking(params: {
    apiClientId: string;
    bookingId?: string;
    externalRefId?: string;
  }) {
    let booking;
    if (params.bookingId) {
      booking = await this.prisma.booking.findFirst({
        where: { apiClientId: params.apiClientId, id: params.bookingId },
        include: {
          ground: { include: { city: true } },
          paymentProofs: { orderBy: { createdAt: 'desc' } },
          refunds: { orderBy: { createdAt: 'desc' } },
        },
      });
    } else if (params.externalRefId) {
      // Deterministic ordering (Audit GA-10): prefer active booking first, then newest createdAt
      const candidates = await this.prisma.booking.findMany({
        where: { apiClientId: params.apiClientId, externalRefId: params.externalRefId },
        include: {
          ground: { include: { city: true } },
          paymentProofs: { orderBy: { createdAt: 'desc' } },
          refunds: { orderBy: { createdAt: 'desc' } },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });
      const activeStatuses = new Set<string>([
        BookingStatus.HELD,
        BookingStatus.PENDING_OWNER_APPROVAL,
        BookingStatus.CONFIRMED,
      ]);
      booking = candidates.find((c) => activeStatuses.has(c.status)) ?? candidates[0] ?? null;
    }

    if (!booking) {
      throw new EntityNotFoundError('Partner booking not found.');
    }

    const latestProof = booking.paymentProofs[0] ?? null;

    return {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      externalRefId: booking.externalRefId,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      groundId: booking.groundId,
      groundName: booking.ground.name,
      cityName: booking.ground.city.name,
      slotDate: booking.slotDate.toISOString().slice(0, 10),
      slotStart: booking.slotStart,
      slotEnd: booking.slotEnd,
      totalPricePkr: booking.totalPricePkr,
      requiredAdvancePkr: booking.requiredAdvancePkr,
      verifiedPaidPkr: booking.verifiedPaidPkr,
      balanceDuePkr: booking.balanceDuePkr,
      expectedPayersCount: booking.expectedPayersCount,
      paymentShares: (booking.paymentSharesJson as unknown as BookingPaymentShare[] | null) ?? null,
      holdActor: (booking.holdActorJson as unknown as BookingActor | null) ?? null,
      holdExpiresAt: booking.holdExpiresAt,
      approvalDeadline: booking.approvalDeadline,
      rejectionReason: booking.rejectionReason,
      cancellationReason: booking.cancellationReason,
      cancelledBy: booking.cancelledBy,
      cancelledByActor: (booking.cancelledByActorJson as unknown as BookingActor | null) ?? null,
      cancelledAt: booking.cancelledAt,
      latestProof: latestProof
        ? {
            id: latestProof.id,
            payerRef: latestProof.payerRef,
            payerClubName: latestProof.payerClubName,
            paymentStage: latestProof.paymentStage,
            paymentMethod: latestProof.paymentMethod,
            transactionId: latestProof.transactionId,
            claimedAmountPkr: latestProof.claimedAmountPkr,
            verificationStatus: latestProof.verificationStatus,
            actor: (latestProof.actorJson as unknown as BookingActor | null) ?? null,
          }
        : null,
      payments: booking.paymentProofs.map((p) => ({
        id: p.id,
        payerRef: p.payerRef,
        payerClubName: p.payerClubName,
        paymentStage: p.paymentStage,
        paymentMethod: p.paymentMethod,
        transactionId: p.transactionId,
        claimedAmountPkr: p.claimedAmountPkr,
        verificationStatus: p.verificationStatus,
        verifiedAt: p.verifiedAt,
        actor: (p.actorJson as unknown as BookingActor | null) ?? null,
        notes: p.notes,
        createdAt: p.createdAt,
      })),
      refunds: booking.refunds.map((r) => ({
        id: r.id,
        proofId: r.proofId,
        payerRef: r.payerRef,
        payerClubName: r.payerClubName,
        amountPkr: r.amountPkr,
        cancellationFeePkr: r.cancellationFeePkr,
        netRefundPkr: r.netRefundPkr,
        status: r.status,
        reason: r.reason,
        refundTransactionId: r.refundTransactionId,
        initiatedAt: r.initiatedAt,
        completedAt: r.completedAt,
        notes: r.notes,
        updatedAt: r.updatedAt,
      })),
      createdAt: booking.createdAt,
      updatedAt: booking.updatedAt,
    };
  }

  async getPartnerCancelQuote(apiClientId: string, bookingId: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, apiClientId },
      include: {
        paymentProofs: {
          where: {
            verificationStatus: {
              in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Partner booking not found.');

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CANCELLED);

    const shares = Array.isArray(booking.paymentSharesJson)
      ? (booking.paymentSharesJson as unknown as BookingPaymentShare[])
      : null;

    const paidProofs = booking.paymentProofs
      .filter((p) => p.claimedAmountPkr > 0 && p.paymentMethod !== PaymentMethod.CASH_AT_GROUND)
      .map((p) => ({
        proofId: p.id,
        payerRef: p.payerRef,
        payerClubName: p.payerClubName,
        paidAmountPkr: p.claimedAmountPkr,
      }));

    const quote = calculateCancellationQuote({
      bookingStatus: booking.status as BookingStatus,
      cancelledBy: BookingCancelledBy.PARTNER,
      totalPricePkr: booking.totalPricePkr,
      slotStart: booking.slotStart,
      now: new Date(),
      paidProofs,
      challengerPayerRef: shares?.[0]?.payerRef ?? null,
    });

    return {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      status: booking.status,
      slotStart: booking.slotStart,
      totalPricePkr: booking.totalPricePkr,
      ...quote,
    };
  }

  async cancelPartnerBooking(
    apiClientId: string,
    bookingId: string,
    input: CancelBookingInput,
  ) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, apiClientId },
      include: {
        ground: { include: { owner: true } },
        paymentProofs: {
          where: {
            verificationStatus: {
              in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Partner booking not found.');

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CANCELLED);

    const now = new Date();
    const reasonTrimmed = input.reason.trim();
    const shares = Array.isArray(booking.paymentSharesJson)
      ? (booking.paymentSharesJson as unknown as BookingPaymentShare[])
      : null;

    const paidProofs = booking.paymentProofs
      .filter((p) => p.claimedAmountPkr > 0 && p.paymentMethod !== PaymentMethod.CASH_AT_GROUND)
      .map((p) => ({
        proofId: p.id,
        payerRef: p.payerRef,
        payerClubName: p.payerClubName,
        paidAmountPkr: p.claimedAmountPkr,
      }));

    // Option A fee split (0% >= 24h or unconfirmed; 20% < 24h confirmed split 50/50 + odd PKR 1 to challenger)
    const quote = calculateCancellationQuote({
      bookingStatus: booking.status as BookingStatus,
      cancelledBy: BookingCancelledBy.PARTNER,
      totalPricePkr: booking.totalPricePkr,
      slotStart: booking.slotStart,
      now,
      paidProofs,
      challengerPayerRef: shares?.[0]?.payerRef ?? null,
    });

    const { updated, refundsCreatedCount } = await this.prisma.$transaction(async (tx) => {
      // Atomic conditional transition eliminates approve/cancel race (Audit R4)
      const atomic = await tx.booking.updateMany({
        where: { id: booking.id, status: booking.status },
        data: {
          status: BookingStatus.CANCELLED,
          cancellationReason: reasonTrimmed,
          cancelledBy: BookingCancelledBy.PARTNER,
          cancelledByActorJson: input.actor
            ? (input.actor as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          cancelledAt: now,
          holdExpiresAt: null,
          approvalDeadline: null,
        },
      });
      if (atomic.count === 0) {
        throw new InvalidStateTransitionError(booking.status, BookingStatus.CANCELLED);
      }

      // Free up Transaction IDs on pending proofs (Audit GA-12)
      await tx.bookingPaymentProof.updateMany({
        where: { bookingId: booking.id, verificationStatus: ProofVerificationStatus.PENDING },
        data: {
          verificationStatus: ProofVerificationStatus.VOIDED,
          notes: `Cancelled by partner: ${reasonTrimmed}`,
        },
      });

      // Void unbilled/invoiced commission ledger entry on cancelled booking
      await tx.commissionLedger.updateMany({
        where: {
          bookingId: booking.id,
          settlementStatus: { not: CommissionSettlementStatus.PAID },
        },
        data: { settlementStatus: CommissionSettlementStatus.VOIDED },
      });

      // Create per-payer refund entries applying exact Option A fee breakdown (Audit F-02)
      let refundsCreated = 0;
      for (const shareRefund of quote.perPayerBreakdown) {
        await tx.bookingRefund.create({
          data: {
            bookingId: booking.id,
            proofId: shareRefund.proofId,
            payerRef: shareRefund.payerRef,
            payerClubName: shareRefund.payerClubName,
            amountPkr: shareRefund.paidAmountPkr,
            cancellationFeePkr: shareRefund.cancellationFeePkr,
            netRefundPkr: shareRefund.netRefundPkr,
            status: shareRefund.netRefundPkr === 0 ? RefundStatus.COMPLETED : RefundStatus.PENDING,
            completedAt: shareRefund.netRefundPkr === 0 ? now : null,
            reason: `Partner cancelled booking (${quote.policyCode}): ${reasonTrimmed}`,
          },
        });
        refundsCreated += 1;
      }

      // Notify Ground Owner if booking had already reached pending/confirmed
      if (booking.status !== BookingStatus.HELD) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.cancelled',
            targetType: 'email',
            payloadJson: {
              to: booking.ground.owner.email,
              subject: `Booking Cancelled: ${booking.bookingCode} (${booking.ground.name})`,
              text: [
                `Assalam-o-Alaikum ${booking.ground.owner.fullName},`,
                '',
                `Booking ${booking.bookingCode} at ${booking.ground.name} has been cancelled by the customer/partner.`,
                `Reason: ${reasonTrimmed}`,
                `Policy: ${quote.policyCode} | Cancellation Fee: PKR ${quote.totalCancellationFeePkr} | Net Refund Due: PKR ${quote.totalNetRefundPkr}`,
                refundsCreated > 0
                  ? `${refundsCreated} refund item(s) have been logged in your Owner Portal Refunds queue.`
                  : 'No refund action is required.',
              ].join('\n'),
            },
          },
        });
      }

      await tx.outboxEvent.create({
        data: {
          eventType: 'booking.cancelled',
          targetType: 'webhook',
          apiClientId,
          payloadJson: {
            event: 'booking.cancelled',
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
            externalRefId: booking.externalRefId,
            status: BookingStatus.CANCELLED,
            cancelledBy: BookingCancelledBy.PARTNER,
            cancelledByActor: input.actor ?? null,
            cancellationReason: reasonTrimmed,
            cancelledAt: now.toISOString(),
            cancellationPolicyCode: quote.policyCode,
            totalCancellationFeePkr: quote.totalCancellationFeePkr,
            totalNetRefundPkr: quote.totalNetRefundPkr,
            perPayerRefunds: quote.perPayerBreakdown as unknown as Prisma.InputJsonValue,
            refundsCreatedCount: refundsCreated,
            timestamp: now.toISOString(),
          },
        },
      });

      const refreshed = await tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
      return { updated: refreshed, refundsCreatedCount: refundsCreated };
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      cancelledBy: updated.cancelledBy,
      cancelledByActor: input.actor ?? null,
      cancellationReason: updated.cancellationReason,
      cancelledAt: updated.cancelledAt,
      cancellationPolicyCode: quote.policyCode,
      totalCancellationFeePkr: quote.totalCancellationFeePkr,
      totalNetRefundPkr: quote.totalNetRefundPkr,
      perPayerRefunds: quote.perPayerBreakdown,
      refundsCreatedCount,
    };
  }
}
