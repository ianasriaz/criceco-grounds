import { Inject, Injectable } from '@nestjs/common';
import {
  BookingSource,
  BookingStatus,
  calculateRequiredAdvancePkr,
  CustomerSnapshot,
  GroundStatus,
  HoldSlotInput,
  OwnerPaymentAccount,
  PaymentMethod,
  PaymentPolicyType,
  PaymentStatus,
  ProofVerificationStatus,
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
  SlotConflictError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { assertBookingTransition } from '../../../domain/policies/booking-state.policy';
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

function extractPgErrorCode(err: unknown): string | null {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.code === 'string') {
      if (rec.code === 'P2002') return '23505';
      if (rec.code === '23P01' || rec.code === '23505') return rec.code;
    }
    if (rec.meta && typeof rec.meta === 'object') {
      const meta = rec.meta as Record<string, unknown>;
      if (typeof meta.code === 'string') return meta.code;
      if (typeof meta.message === 'string') {
        if (meta.message.includes('bookings_no_overlap_active') || meta.message.includes('23P01')) {
          return '23P01';
        }
        if (meta.message.includes('booking_payment_proofs_method_tid_uniq')) {
          return '23505';
        }
      }
    }
    if (typeof rec.message === 'string') {
      if (rec.message.includes('bookings_no_overlap_active') || rec.message.includes('23P01')) {
        return '23P01';
      }
      if (rec.message.includes('booking_payment_proofs_method_tid_uniq')) {
        return '23505';
      }
    }
  }
  return null;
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
    if (targetSlot.status === SlotAvailabilityStatus.HELD || targetSlot.status === SlotAvailabilityStatus.BOOKED) {
      throw new SlotConflictError();
    }
    if (targetSlot.status === SlotAvailabilityStatus.BLOCKED) {
      throw new ValidationDomainError(targetSlot.overrideReason ?? 'This slot is blocked on this date.');
    }
    if (targetSlot.status === SlotAvailabilityStatus.PASSED) {
      throw new ValidationDomainError('Cannot book a slot whose start time has already passed.');
    }

    const slotStartUtc = pktDateTimeToUtc(input.slotDate, input.startTime);
    const slotEndUtc = pktDateTimeToUtc(input.slotDate, input.endTime);
    const totalPricePkr = targetSlot.pricePkr;
    const requiredAdvancePkr = calculateRequiredAdvancePkr(
      totalPricePkr,
      ground.paymentPolicy as PaymentPolicyType,
      ground.advancePercent,
    );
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
        ownerPaymentAccounts: paymentAccounts,
      };
    } catch (err) {
      if (extractPgErrorCode(err) === '23P01') {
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
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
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
      await this.prisma.booking.update({
        where: { id: booking.id },
        data: { status: BookingStatus.EXPIRED },
      });
      throw new HoldExpiredError();
    }

    if (
      input.paymentMethod === PaymentMethod.PARTNER_VERIFIED &&
      booking.source !== BookingSource.CRICECO_APP
    ) {
      throw new ForbiddenDomainError(
        'partner_verified payment method is only accepted through the Partner Sync API.',
      );
    }

    this.paymentStrategies.validate({
      paymentMethod: input.paymentMethod,
      transactionId: input.transactionId,
      receiptS3Key: input.receiptS3Key,
      claimedAmountPkr: input.claimedAmountPkr,
      requiredAdvancePkr: booking.requiredAdvancePkr,
      groundPolicy: booking.ground.paymentPolicy as PaymentPolicyType,
    });

    assertBookingTransition(
      booking.status as BookingStatus,
      BookingStatus.PENDING_OWNER_APPROVAL,
    );

    const approvalDeadline = new Date(now.getTime() + OWNER_APPROVAL_WINDOW_MS);
    const nextPaymentStatus =
      input.paymentMethod === PaymentMethod.CASH_AT_GROUND
        ? PaymentStatus.PAY_AT_GROUND
        : PaymentStatus.PROOF_SUBMITTED;

    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const proof = await tx.bookingPaymentProof.create({
          data: {
            bookingId: booking.id,
            paymentMethod: input.paymentMethod,
            transactionId: input.transactionId?.trim() || null,
            receiptS3Key: input.receiptS3Key?.trim() || null,
            claimedAmountPkr:
              input.paymentMethod === PaymentMethod.CASH_AT_GROUND ? 0 : input.claimedAmountPkr,
            verificationStatus: ProofVerificationStatus.PENDING,
            notes: input.notes?.trim() || null,
          },
        });

        const nextBooking = await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: BookingStatus.PENDING_OWNER_APPROVAL,
            paymentStatus: nextPaymentStatus,
            approvalDeadline,
            holdExpiresAt: null,
          },
        });

        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.payment_submitted',
            targetType: 'email',
            payloadJson: {
              to: booking.ground.owner.email,
              subject: `Action Required: Verify Booking ${booking.bookingCode} (${booking.ground.name})`,
              text: [
                `Assalam-o-Alaikum ${booking.ground.owner.fullName},`,
                '',
                `A new booking (${booking.bookingCode}) for ${booking.ground.name} is awaiting your verification.`,
                `Customer: ${customer.name} (${customer.phone})`,
                `Date: ${booking.slotDate.toISOString().slice(0, 10)}`,
                `Method: ${input.paymentMethod} · Claimed: PKR ${proof.claimedAmountPkr.toLocaleString('en-PK')}`,
                proof.transactionId ? `Transaction ID: ${proof.transactionId}` : '',
                '',
                'Sign in to your CricEco Ground Owner Portal to inspect the receipt and Approve or Reject.',
              ]
                .filter(Boolean)
                .join('\n'),
            },
          },
        });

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
                status: nextBooking.status,
                paymentStatus: nextBooking.paymentStatus,
                groundId: booking.groundId,
                slotDate: booking.slotDate.toISOString().slice(0, 10),
                timestamp: now.toISOString(),
              },
            },
          });
        }

        return { booking: nextBooking, proof };
      });

      return {
        bookingId: updated.booking.id,
        bookingCode: updated.booking.bookingCode,
        status: updated.booking.status,
        paymentStatus: updated.booking.paymentStatus,
        approvalDeadline: updated.booking.approvalDeadline,
        proofId: updated.proof.id,
      };
    } catch (err) {
      if (extractPgErrorCode(err) === '23505') {
        throw new DuplicateTransactionIdError();
      }
      throw err;
    }
  }

  async trackByBookingCode(bookingCode: string) {
    const normalized = bookingCode.trim().toUpperCase();
    const booking = await this.prisma.booking.findUnique({
      where: { bookingCode: normalized },
      include: {
        ground: { include: { city: true, owner: true } },
        paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!booking) {
      throw new EntityNotFoundError(`No booking found with code "${normalized}".`);
    }

    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;
    const ownerPaymentAccounts = Array.isArray(booking.ground.owner.paymentAccounts)
      ? (booking.ground.owner.paymentAccounts as unknown as OwnerPaymentAccount[])
      : [];

    return {
      bookingId: booking.id,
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
      holdExpiresAt: booking.holdExpiresAt,
      approvalDeadline: booking.approvalDeadline,
      rejectionReason: booking.rejectionReason,
      cancellationReason: booking.cancellationReason,
      customer: {
        name: customer.name,
        clubName: customer.clubName ?? null,
        opponentClubName: customer.opponentClubName ?? null,
      },
      ground: {
        id: booking.ground.id,
        name: booking.ground.name,
        area: booking.ground.area,
        address: booking.ground.address,
        cityName: booking.ground.city.name,
        paymentPolicy: booking.ground.paymentPolicy,
        advancePercent: booking.ground.advancePercent,
      },
      ownerPaymentAccounts:
        booking.status === BookingStatus.HELD ? ownerPaymentAccounts : [],
      latestProof: booking.paymentProofs[0]
        ? {
            paymentMethod: booking.paymentProofs[0].paymentMethod,
            transactionId: booking.paymentProofs[0].transactionId,
            claimedAmountPkr: booking.paymentProofs[0].claimedAmountPkr,
            verificationStatus: booking.paymentProofs[0].verificationStatus,
          }
        : null,
      createdAt: booking.createdAt,
    };
  }

  async getPartnerBooking(params: {
    apiClientId: string;
    bookingId?: string;
    externalRefId?: string;
  }) {
    const booking = await this.prisma.booking.findFirst({
      where: {
        apiClientId: params.apiClientId,
        ...(params.bookingId ? { id: params.bookingId } : {}),
        ...(params.externalRefId ? { externalRefId: params.externalRefId } : {}),
      },
      include: {
        ground: { include: { city: true } },
        paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!booking) {
      throw new EntityNotFoundError('Partner booking not found.');
    }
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
      holdExpiresAt: booking.holdExpiresAt,
      rejectionReason: booking.rejectionReason,
      cancellationReason: booking.cancellationReason,
      latestProof: booking.paymentProofs[0]
        ? {
            id: booking.paymentProofs[0].id,
            paymentMethod: booking.paymentProofs[0].paymentMethod,
            transactionId: booking.paymentProofs[0].transactionId,
            verificationStatus: booking.paymentProofs[0].verificationStatus,
          }
        : null,
      updatedAt: booking.updatedAt,
    };
  }

  async cancelPartnerBooking(apiClientId: string, bookingId: string, reason: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, apiClientId },
      include: { ground: { include: { owner: true } } },
    });
    if (!booking) throw new EntityNotFoundError('Partner booking not found.');

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CANCELLED);

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: BookingStatus.CANCELLED,
          cancellationReason: reason.trim(),
          holdExpiresAt: null,
          approvalDeadline: null,
        },
      });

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
            cancellationReason: next.cancellationReason,
            timestamp: new Date().toISOString(),
          },
        },
      });

      return next;
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      cancellationReason: updated.cancellationReason,
    };
  }
}
