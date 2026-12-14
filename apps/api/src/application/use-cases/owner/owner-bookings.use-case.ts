import { Inject, Injectable } from '@nestjs/common';
import {
  BookingActor,
  BookingCancelledBy,
  BookingPaymentShare,
  BookingSource,
  BookingStatus,
  calculateCommissionPkr,
  CollectBalanceInput,
  CommissionSettlementStatus,
  CreateWalkInBookingInput,
  CustomerSnapshot,
  PaymentMethod,
  PaymentStage,
  PaymentStatus,
  ProofVerificationStatus,
  RefundStatus,
  UpdateRefundInput,
} from '@criceco/shared';
import { Prisma } from '@prisma/client';
import {
  EntityNotFoundError,
  ForbiddenDomainError,
  InvalidStateTransitionError,
  SlotConflictError,
  ValidationDomainError,
} from '../../../domain/errors/domain.error';
import { assertBookingTransition } from '../../../domain/policies/booking-state.policy';
import {
  pktDateTimeToUtc,
  timeToMinutes,
} from '../../../domain/policies/slot-availability.policy';
import { generateBookingCode } from '../../../domain/value-objects/booking-code.vo';
import { PrismaService } from '../../../infrastructure/persistence/prisma.service';
import { AuthenticatedPrincipal } from '../../ports/auth.port';
import { StoragePort } from '../../ports/storage.port';
import { PORT_TOKENS } from '../../ports/tokens';
import { OwnerGroundsUseCase } from './owner-grounds.use-case';

@Injectable()
export class OwnerBookingsUseCase {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerGrounds: OwnerGroundsUseCase,
    @Inject(PORT_TOKENS.STORAGE) private readonly storage: StoragePort,
  ) {}

  async getDashboard(principal: AuthenticatedPrincipal) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const now = new Date();
    const todayYmd = new Date(now.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const todayDate = new Date(`${todayYmd}T00:00:00.000Z`);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    const [
      pendingApprovals,
      pendingRefunds,
      todayConfirmed,
      activeGrounds,
      monthRevenueAgg,
      balanceDueAgg,
      unbilledCommissionAgg,
    ] = await Promise.all([
      this.prisma.booking.count({
        where: {
          ground: { ownerId: owner.id },
          status: BookingStatus.PENDING_OWNER_APPROVAL,
        },
      }),
      this.prisma.bookingRefund.count({
        where: {
          booking: { ground: { ownerId: owner.id } },
          status: { in: [RefundStatus.PENDING, RefundStatus.INITIATED] },
        },
      }),
      this.prisma.booking.count({
        where: {
          ground: { ownerId: owner.id },
          slotDate: todayDate,
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
        },
      }),
      this.prisma.ground.count({
        where: { ownerId: owner.id, status: 'active' },
      }),
      this.prisma.booking.aggregate({
        where: {
          ground: { ownerId: owner.id },
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
          createdAt: { gte: monthStart },
        },
        _sum: { totalPricePkr: true, verifiedPaidPkr: true },
      }),
      this.prisma.booking.aggregate({
        where: {
          ground: { ownerId: owner.id },
          status: BookingStatus.CONFIRMED,
          balanceDuePkr: { gt: 0 },
        },
        _sum: { balanceDuePkr: true },
      }),
      this.prisma.commissionLedger.aggregate({
        where: {
          groundOwnerId: owner.id,
          settlementStatus: CommissionSettlementStatus.UNBILLED,
        },
        _sum: { commissionAmountPkr: true },
      }),
    ]);

    return {
      todayYmd,
      pendingApprovals,
      pendingRefunds,
      todayConfirmed,
      activeGrounds,
      monthlyGrossPkr: monthRevenueAgg._sum.totalPricePkr ?? 0,
      monthlyVerifiedPaidPkr: monthRevenueAgg._sum.verifiedPaidPkr ?? 0,
      cashBalanceDueAtGroundPkr: balanceDueAgg._sum.balanceDuePkr ?? 0,
      unbilledPlatformFeePkr: unbilledCommissionAgg._sum.commissionAmountPkr ?? 0,
    };
  }

  async listBookings(
    principal: AuthenticatedPrincipal,
    filters: { status?: BookingStatus; groundId?: string; from?: string; to?: string },
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);

    const rows = await this.prisma.booking.findMany({
      where: {
        ground: { ownerId: owner.id },
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.groundId ? { groundId: filters.groundId } : {}),
        ...(filters.from || filters.to
          ? {
              slotDate: {
                ...(filters.from ? { gte: new Date(`${filters.from}T00:00:00.000Z`) } : {}),
                ...(filters.to ? { lte: new Date(`${filters.to}T00:00:00.000Z`) } : {}),
              },
            }
          : {}),
      },
      include: {
        ground: { include: { city: true } },
        paymentProofs: { orderBy: { createdAt: 'asc' } },
        refunds: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });

    const items = await Promise.all(
      rows.map(async (b) => ({
        id: b.id,
        bookingCode: b.bookingCode,
        source: b.source,
        externalRefId: b.externalRefId,
        status: b.status,
        paymentStatus: b.paymentStatus,
        slotDate: b.slotDate.toISOString().slice(0, 10),
        slotStart: b.slotStart,
        slotEnd: b.slotEnd,
        totalPricePkr: b.totalPricePkr,
        requiredAdvancePkr: b.requiredAdvancePkr,
        verifiedPaidPkr: b.verifiedPaidPkr,
        balanceDuePkr: b.balanceDuePkr,
        expectedPayersCount: b.expectedPayersCount,
        paymentShares: (b.paymentSharesJson as unknown as BookingPaymentShare[] | null) ?? null,
        holdActor: (b.holdActorJson as unknown as BookingActor | null) ?? null,
        customer: b.customerSnapshot as unknown as CustomerSnapshot,
        ground: {
          id: b.ground.id,
          name: b.ground.name,
          cityName: b.ground.city.name,
          paymentPolicy: b.ground.paymentPolicy,
        },
        approvalDeadline: b.approvalDeadline,
        rejectionReason: b.rejectionReason,
        cancellationReason: b.cancellationReason,
        cancelledBy: b.cancelledBy,
        cancelledByActor: (b.cancelledByActorJson as unknown as BookingActor | null) ?? null,
        cancelledAt: b.cancelledAt,
        paymentProofs: await Promise.all(
          b.paymentProofs.map(async (p) => ({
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
            receiptPreviewUrl: p.receiptS3Key
              ? await this.storage.getReadableUrl('private-docs', p.receiptS3Key)
              : null,
            createdAt: p.createdAt,
          })),
        ),
        refunds: await Promise.all(
          b.refunds.map(async (r) => ({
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
            refundReceiptPreviewUrl: r.refundReceiptS3Key
              ? await this.storage.getReadableUrl('private-docs', r.refundReceiptS3Key)
              : null,
            notes: r.notes,
            initiatedAt: r.initiatedAt,
            completedAt: r.completedAt,
            updatedAt: r.updatedAt,
          })),
        ),
        createdAt: b.createdAt,
      })),
    );

    return { items, count: items.length };
  }

  async approveBooking(
    principal: AuthenticatedPrincipal,
    bookingId: string,
    input: { proofId?: string; verifiedAmountPkr?: number; notes?: string },
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: { include: { city: true } },
        paymentProofs: {
          where: { paymentStage: PaymentStage.ADVANCE },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
    if (booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this booking.');
    }

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CONFIRMED);

    const now = new Date();
    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;
    const { rateBps: commissionRateBps, commissionAmountPkr } = calculateCommissionPkr(
      booking.totalPricePkr,
      booking.source as BookingSource,
    );
    const statementMonth = booking.slotDate.toISOString().slice(0, 7);

    const result = await this.prisma.$transaction(async (tx) => {
      // Row-level lock eliminates race with partner cancel / expiry job (Audit R3, R4)
      const lockedRows = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM bookings WHERE id = ${booking.id}::uuid FOR UPDATE
      `;
      if (!lockedRows[0] || lockedRows[0].status !== BookingStatus.PENDING_OWNER_APPROVAL) {
        throw new InvalidStateTransitionError(
          lockedRows[0]?.status ?? 'unknown',
          BookingStatus.CONFIRMED,
        );
      }

      const advanceProofs = await tx.bookingPaymentProof.findMany({
        where: {
          bookingId: booking.id,
          paymentStage: PaymentStage.ADVANCE,
          verificationStatus: {
            in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
          },
        },
        orderBy: { createdAt: 'asc' },
      });

      const isSingleProofVerification = Boolean(input.proofId);
      let proofsToVerify = advanceProofs.filter(
        (p) => p.verificationStatus === ProofVerificationStatus.PENDING,
      );

      if (isSingleProofVerification) {
        const target = advanceProofs.find((p) => p.id === input.proofId);
        if (!target) {
          throw new EntityNotFoundError('Payment proof not found on this booking.');
        }
        if (target.verificationStatus === ProofVerificationStatus.VERIFIED) {
          throw new ValidationDomainError('This payment proof has already been verified.');
        }
        proofsToVerify = [target];
      }

      for (const proof of proofsToVerify) {
        await tx.bookingPaymentProof.update({
          where: { id: proof.id },
          data: {
            verificationStatus: ProofVerificationStatus.VERIFIED,
            verifiedByOwnerSub: principal.sub,
            verifiedAt: now,
            ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
          },
        });
      }

      // Compute verified totals across all advance proofs
      const refreshedProofs = await tx.bookingPaymentProof.findMany({
        where: {
          bookingId: booking.id,
          paymentStage: PaymentStage.ADVANCE,
          verificationStatus: {
            in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
          },
        },
      });

      const verifiedProofs = refreshedProofs.filter(
        (p) => p.verificationStatus === ProofVerificationStatus.VERIFIED,
      );
      const pendingProofsCount = refreshedProofs.filter(
        (p) => p.verificationStatus === ProofVerificationStatus.PENDING,
      ).length;

      const allVerified =
        pendingProofsCount === 0 && verifiedProofs.length >= booking.expectedPayersCount;

      const allPayAtGround =
        verifiedProofs.length > 0 &&
        verifiedProofs.every((p) => p.paymentMethod === PaymentMethod.CASH_AT_GROUND);

      let verifiedPaidPkr: number;
      if (allPayAtGround) {
        verifiedPaidPkr = 0;
      } else if (!isSingleProofVerification && input.verifiedAmountPkr !== undefined) {
        verifiedPaidPkr = Math.min(booking.totalPricePkr, input.verifiedAmountPkr);
      } else {
        const summed = verifiedProofs.reduce((sum, p) => {
          if (isSingleProofVerification && p.id === input.proofId && input.verifiedAmountPkr !== undefined) {
            return sum + input.verifiedAmountPkr;
          }
          return sum + p.claimedAmountPkr;
        }, 0);
        verifiedPaidPkr = Math.min(booking.totalPricePkr, summed);
      }

      const balanceDuePkr = Math.max(0, booking.totalPricePkr - verifiedPaidPkr);
      const paymentStatus = allPayAtGround
        ? PaymentStatus.PAY_AT_GROUND
        : balanceDuePkr === 0
          ? PaymentStatus.FULLY_PAID
          : PaymentStatus.PARTIAL_VERIFIED;

      // Emit per-payment verification webhook for every newly verified proof
      if (booking.apiClientId) {
        for (const proof of proofsToVerify) {
          await tx.outboxEvent.create({
            data: {
              eventType: 'booking.payment_verified',
              targetType: 'webhook',
              apiClientId: booking.apiClientId,
              payloadJson: {
                event: 'booking.payment_verified',
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                externalRefId: booking.externalRefId,
                proofId: proof.id,
                payerRef: proof.payerRef,
                payerClubName: proof.payerClubName,
                verifiedAmountPkr:
                  isSingleProofVerification && input.verifiedAmountPkr !== undefined
                    ? input.verifiedAmountPkr
                    : proof.claimedAmountPkr,
                verifiedPayersCount: verifiedProofs.length,
                expectedPayersCount: booking.expectedPayersCount,
                allPayersVerified: allVerified,
                timestamp: now.toISOString(),
              },
            },
          });
        }
      }

      if (!allVerified) {
        // Multi-payer: Club 1 verified, awaiting owner review of Club 2's proof
        const partialBooking = await tx.booking.update({
          where: { id: booking.id },
          data: {
            verifiedPaidPkr,
            balanceDuePkr,
            paymentStatus,
          },
        });
        return {
          booking: partialBooking,
          confirmed: false,
          verifiedPayersCount: verifiedProofs.length,
          expectedPayersCount: booking.expectedPayersCount,
          commissionLoggedPkr: 0,
        };
      }

      const nextBooking = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: BookingStatus.CONFIRMED,
          verifiedPaidPkr,
          balanceDuePkr,
          paymentStatus,
          approvalDeadline: null,
        },
      });

      if (commissionRateBps > 0) {
        await tx.commissionLedger.upsert({
          where: { bookingId: booking.id },
          update: { settlementStatus: CommissionSettlementStatus.UNBILLED },
          create: {
            groundOwnerId: owner.id,
            bookingId: booking.id,
            grossAmountPkr: booking.totalPricePkr,
            commissionRateBps,
            commissionAmountPkr,
            settlementStatus: CommissionSettlementStatus.UNBILLED,
            statementMonth,
          },
        });
      }

      if (customer.email) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.confirmed',
            targetType: 'email',
            payloadJson: {
              to: customer.email,
              subject: `Booking Confirmed: ${booking.bookingCode} - ${booking.ground.name}`,
              text: [
                `Assalam-o-Alaikum ${customer.name},`,
                '',
                `Your cricket ground booking at ${booking.ground.name} (${booking.ground.city.name}) is CONFIRMED!`,
                `Booking Code: ${booking.bookingCode}`,
                `Date: ${booking.slotDate.toISOString().slice(0, 10)}`,
                `Verified Paid: PKR ${verifiedPaidPkr.toLocaleString('en-PK')}`,
                `Balance Due at Ground: PKR ${balanceDuePkr.toLocaleString('en-PK')}`,
                `Address: ${booking.ground.address}`,
              ].join('\n'),
            },
          },
        });
      }

      if (booking.apiClientId) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.confirmed',
            targetType: 'webhook',
            apiClientId: booking.apiClientId,
            payloadJson: {
              event: 'booking.confirmed',
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              externalRefId: booking.externalRefId,
              status: BookingStatus.CONFIRMED,
              paymentStatus,
              verifiedPaidPkr,
              balanceDuePkr,
              groundId: booking.groundId,
              slotDate: booking.slotDate.toISOString().slice(0, 10),
              timestamp: now.toISOString(),
            },
          },
        });
      }

      return {
        booking: nextBooking,
        confirmed: true,
        verifiedPayersCount: verifiedProofs.length,
        expectedPayersCount: booking.expectedPayersCount,
        commissionLoggedPkr: commissionAmountPkr,
      };
    });

    return {
      bookingId: result.booking.id,
      bookingCode: result.booking.bookingCode,
      status: result.booking.status,
      paymentStatus: result.booking.paymentStatus,
      verifiedPaidPkr: result.booking.verifiedPaidPkr,
      balanceDuePkr: result.booking.balanceDuePkr,
      verifiedPayersCount: result.verifiedPayersCount,
      expectedPayersCount: result.expectedPayersCount,
      confirmed: result.confirmed,
      commissionLoggedPkr: result.commissionLoggedPkr,
    };
  }

  async rejectBooking(
    principal: AuthenticatedPrincipal,
    bookingId: string,
    reason: string,
    proofId?: string,
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: true,
        paymentProofs: {
          where: { paymentStage: PaymentStage.ADVANCE },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
    if (booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this booking.');
    }

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.REJECTED);

    const now = new Date();
    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;
    const reasonTrimmed = reason.trim();

    const { updated, rejectedProof } = await this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM bookings WHERE id = ${booking.id}::uuid FOR UPDATE
      `;
      if (!lockedRows[0] || lockedRows[0].status !== BookingStatus.PENDING_OWNER_APPROVAL) {
        throw new InvalidStateTransitionError(
          lockedRows[0]?.status ?? 'unknown',
          BookingStatus.REJECTED,
        );
      }

      const targetProof = proofId
        ? booking.paymentProofs.find((p) => p.id === proofId) ?? null
        : null;

      if (proofId && !targetProof) {
        throw new EntityNotFoundError('Payment proof not found on this booking.');
      }

      // Mark target proof (or all pending proofs if no proofId specified) as rejected
      if (targetProof) {
        await tx.bookingPaymentProof.update({
          where: { id: targetProof.id },
          data: {
            verificationStatus: ProofVerificationStatus.REJECTED,
            verifiedByOwnerSub: principal.sub,
            verifiedAt: now,
            notes: reasonTrimmed,
          },
        });
        // Void any OTHER pending proofs so their TIDs are released
        await tx.bookingPaymentProof.updateMany({
          where: {
            bookingId: booking.id,
            id: { not: targetProof.id },
            verificationStatus: ProofVerificationStatus.PENDING,
          },
          data: {
            verificationStatus: ProofVerificationStatus.VOIDED,
            notes: `Booking rejected: ${reasonTrimmed}`,
          },
        });
      } else {
        await tx.bookingPaymentProof.updateMany({
          where: {
            bookingId: booking.id,
            verificationStatus: ProofVerificationStatus.PENDING,
          },
          data: {
            verificationStatus: ProofVerificationStatus.REJECTED,
            verifiedByOwnerSub: principal.sub,
            verifiedAt: now,
            notes: reasonTrimmed,
          },
        });
      }

      // Create pending refund entries for any ALREADY-VERIFIED proof (e.g., Club A verified, Club B rejected)
      const refundsToCreate = booking.paymentProofs.filter(
        (p) =>
          p.verificationStatus === ProofVerificationStatus.VERIFIED &&
          p.claimedAmountPkr > 0 &&
          p.paymentMethod !== PaymentMethod.CASH_AT_GROUND,
      );
      for (const paidProof of refundsToCreate) {
        await tx.bookingRefund.create({
          data: {
            bookingId: booking.id,
            proofId: paidProof.id,
            payerRef: paidProof.payerRef,
            payerClubName: paidProof.payerClubName,
            amountPkr: paidProof.claimedAmountPkr,
            cancellationFeePkr: 0,
            netRefundPkr: paidProof.claimedAmountPkr,
            status: RefundStatus.PENDING,
            reason: `Booking rejected by owner: ${reasonTrimmed}`,
          },
        });
      }

      const next = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: BookingStatus.REJECTED,
          paymentStatus: PaymentStatus.REJECTED,
          rejectionReason: reasonTrimmed,
          approvalDeadline: null,
        },
      });

      if (customer.email) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.rejected',
            targetType: 'email',
            payloadJson: {
              to: customer.email,
              subject: `Booking Not Approved: ${booking.bookingCode} - ${booking.ground.name}`,
              text: [
                `Assalam-o-Alaikum ${customer.name},`,
                '',
                `Your booking (${booking.bookingCode}) at ${booking.ground.name} could not be approved.`,
                `Reason: ${reasonTrimmed}`,
                'The slot has been released. If you need assistance, contact the ground owner directly.',
              ].join('\n'),
            },
          },
        });
      }

      if (booking.apiClientId) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.rejected',
            targetType: 'webhook',
            apiClientId: booking.apiClientId,
            payloadJson: {
              event: 'booking.rejected',
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              externalRefId: booking.externalRefId,
              status: BookingStatus.REJECTED,
              rejectionReason: reasonTrimmed,
              rejectedProofId: targetProof?.id ?? null,
              rejectedPayerRef: targetProof?.payerRef ?? null,
              refundsCreatedCount: refundsToCreate.length,
              timestamp: now.toISOString(),
            },
          },
        });
      }

      return { updated: next, rejectedProof: targetProof };
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      rejectionReason: updated.rejectionReason,
      rejectedProofId: rejectedProof?.id ?? null,
    };
  }

  /**
   * Owner-initiated cancellation (weather, pitch maintenance, emergency).
   * Closes Audit GA-5 & R3: distinguishes cancelledBy = 'owner', voids commission,
   * creates 0-fee pending refunds for all paid proofs, and notifies partner via webhook.
   */
  async cancelBookingByOwner(
    principal: AuthenticatedPrincipal,
    bookingId: string,
    reason: string,
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: true,
        paymentProofs: {
          where: {
            verificationStatus: {
              in: [ProofVerificationStatus.PENDING, ProofVerificationStatus.VERIFIED],
            },
          },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
    if (booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this booking.');
    }

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CANCELLED);

    const now = new Date();
    const reasonTrimmed = reason.trim();
    const ownerActor: BookingActor = { name: owner.fullName, role: 'ground_owner' };
    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;

    const { updated, refundsCreatedCount } = await this.prisma.$transaction(async (tx) => {
      const atomic = await tx.booking.updateMany({
        where: { id: booking.id, status: booking.status },
        data: {
          status: BookingStatus.CANCELLED,
          cancellationReason: reasonTrimmed,
          cancelledBy: BookingCancelledBy.OWNER,
          cancelledByActorJson: ownerActor as unknown as Prisma.InputJsonValue,
          cancelledAt: now,
          holdExpiresAt: null,
          approvalDeadline: null,
        },
      });
      if (atomic.count === 0) {
        throw new InvalidStateTransitionError(booking.status, BookingStatus.CANCELLED);
      }

      await tx.bookingPaymentProof.updateMany({
        where: { bookingId: booking.id, verificationStatus: ProofVerificationStatus.PENDING },
        data: {
          verificationStatus: ProofVerificationStatus.VOIDED,
          notes: `Owner cancelled: ${reasonTrimmed}`,
        },
      });

      await tx.commissionLedger.updateMany({
        where: {
          bookingId: booking.id,
          settlementStatus: { not: CommissionSettlementStatus.PAID },
        },
        data: { settlementStatus: CommissionSettlementStatus.VOIDED },
      });

      let refundsCreated = 0;
      for (const proof of booking.paymentProofs) {
        if (proof.claimedAmountPkr > 0 && proof.paymentMethod !== PaymentMethod.CASH_AT_GROUND) {
          await tx.bookingRefund.create({
            data: {
              bookingId: booking.id,
              proofId: proof.id,
              payerRef: proof.payerRef,
              payerClubName: proof.payerClubName,
              amountPkr: proof.claimedAmountPkr,
              cancellationFeePkr: 0,
              netRefundPkr: proof.claimedAmountPkr,
              status: RefundStatus.PENDING,
              reason: `Ground owner cancelled booking: ${reasonTrimmed}`,
            },
          });
          refundsCreated += 1;
        }
      }

      if (customer.email) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.cancelled',
            targetType: 'email',
            payloadJson: {
              to: customer.email,
              subject: `Booking Cancelled by Ground Owner: ${booking.bookingCode} - ${booking.ground.name}`,
              text: [
                `Assalam-o-Alaikum ${customer.name},`,
                '',
                `Your booking (${booking.bookingCode}) at ${booking.ground.name} has been cancelled by the ground owner.`,
                `Reason: ${reasonTrimmed}`,
                refundsCreated > 0
                  ? 'A full refund has been queued and will be processed by the ground owner.'
                  : '',
              ].join('\n'),
            },
          },
        });
      }

      if (booking.apiClientId) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.cancelled',
            targetType: 'webhook',
            apiClientId: booking.apiClientId,
            payloadJson: {
              event: 'booking.cancelled',
              bookingId: booking.id,
              bookingCode: booking.bookingCode,
              externalRefId: booking.externalRefId,
              status: BookingStatus.CANCELLED,
              cancelledBy: BookingCancelledBy.OWNER,
              cancelledByActor: ownerActor,
              cancellationReason: reasonTrimmed,
              cancelledAt: now.toISOString(),
              refundsCreatedCount: refundsCreated,
              timestamp: now.toISOString(),
            },
          },
        });
      }

      const refreshed = await tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
      return { updated: refreshed, refundsCreatedCount: refundsCreated };
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      cancelledBy: updated.cancelledBy,
      cancelledByActor: ownerActor,
      cancellationReason: updated.cancellationReason,
      cancelledAt: updated.cancelledAt,
      refundsCreatedCount,
    };
  }

  /**
   * Collects remaining match-day balance with server-side per-club share enforcement (Audit F-06).
   * - On multi-payer bookings with immutable paymentShares: validates exact remaining balance share per payerRef.
   * - When collecting full remaining balance without payerRef: automatically records each remaining club's exact share.
   * - Emits booking.balance_collected (+ booking.completed when balance reaches 0).
   */
  async collectBalance(
    principal: AuthenticatedPrincipal,
    bookingId: string,
    input: CollectBalanceInput = {},
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: true,
        paymentProofs: {
          where: {
            paymentStage: PaymentStage.BALANCE,
            verificationStatus: ProofVerificationStatus.VERIFIED,
          },
        },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
    if (booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this booking.');
    }
    if (
      booking.status !== BookingStatus.CONFIRMED &&
      booking.status !== BookingStatus.COMPLETED
    ) {
      throw new ValidationDomainError('Balance can only be collected on confirmed bookings.');
    }
    if (booking.balanceDuePkr <= 0) {
      throw new ValidationDomainError('No remaining balance is due on this booking.');
    }

    const now = new Date();
    const shares = Array.isArray(booking.paymentSharesJson)
      ? (booking.paymentSharesJson as unknown as BookingPaymentShare[])
      : null;

    const collectedByPayer = new Map<string, number>();
    for (const bp of booking.paymentProofs) {
      if (bp.payerRef) {
        const k = bp.payerRef.trim().toLowerCase();
        collectedByPayer.set(k, (collectedByPayer.get(k) ?? 0) + bp.claimedAmountPkr);
      }
    }

    const entriesToRecord: Array<{
      payerRef: string | null;
      payerClubName: string | null;
      amountPkr: number;
    }> = [];

    if (booking.expectedPayersCount > 1 && shares && shares.length > 0) {
      if (input.payerRef?.trim()) {
        const normRef = input.payerRef.trim().toLowerCase();
        const matchedShare = shares.find((s) => s.payerRef.trim().toLowerCase() === normRef);
        if (!matchedShare) {
          throw new ValidationDomainError(
            `payerRef "${input.payerRef}" does not match any agreed club share on this booking.`,
          );
        }
        const agreedBalance = matchedShare.expectedBalancePkr ?? 0;
        const alreadyPaid = collectedByPayer.get(normRef) ?? 0;
        const exactRemaining = Math.max(0, agreedBalance - alreadyPaid);
        if (exactRemaining === 0) {
          throw new ValidationDomainError(
            `Remaining match-day balance for ${matchedShare.clubName} has already been collected.`,
          );
        }
        if (input.amountPkr !== undefined && input.amountPkr !== exactRemaining) {
          throw new ValidationDomainError(
            `Exact agreed remaining balance share for ${matchedShare.clubName} is PKR ${exactRemaining.toLocaleString('en-PK')} (received PKR ${input.amountPkr.toLocaleString('en-PK')}).`,
          );
        }
        entriesToRecord.push({
          payerRef: matchedShare.payerRef,
          payerClubName: input.payerClubName?.trim() || matchedShare.clubName,
          amountPkr: exactRemaining,
        });
      } else {
        // Full balance collection on a split booking: only accept full remaining amount (or omitted)
        if (input.amountPkr !== undefined && input.amountPkr !== booking.balanceDuePkr) {
          throw new ValidationDomainError(
            `Specify payerRef to collect a single club's balance share, or omit amountPkr to collect the full remaining balance (PKR ${booking.balanceDuePkr.toLocaleString('en-PK')}).`,
          );
        }
        for (const share of shares) {
          const normRef = share.payerRef.trim().toLowerCase();
          const remaining = Math.max(
            0,
            (share.expectedBalancePkr ?? 0) - (collectedByPayer.get(normRef) ?? 0),
          );
          if (remaining > 0) {
            entriesToRecord.push({
              payerRef: share.payerRef,
              payerClubName: share.clubName,
              amountPkr: remaining,
            });
          }
        }
        // Fallback if shares had 0 balance configured
        if (entriesToRecord.length === 0) {
          entriesToRecord.push({
            payerRef: null,
            payerClubName: null,
            amountPkr: booking.balanceDuePkr,
          });
        }
      }
    } else {
      const amountToCollect =
        input.amountPkr !== undefined
          ? Math.min(booking.balanceDuePkr, input.amountPkr)
          : booking.balanceDuePkr;
      if (amountToCollect <= 0) {
        throw new ValidationDomainError('Collection amount must be greater than 0 PKR.');
      }
      entriesToRecord.push({
        payerRef: input.payerRef?.trim() || null,
        payerClubName: input.payerClubName?.trim() || null,
        amountPkr: amountToCollect,
      });
    }

    const totalCollectedNow = entriesToRecord.reduce((s, e) => s + e.amountPkr, 0);
    const nextVerifiedPaid = Math.min(
      booking.totalPricePkr,
      booking.verifiedPaidPkr + totalCollectedNow,
    );
    const nextBalanceDue = Math.max(0, booking.totalPricePkr - nextVerifiedPaid);
    const isNowCompleted = nextBalanceDue === 0;
    const nextPaymentStatus = isNowCompleted
      ? PaymentStatus.FULLY_PAID
      : PaymentStatus.PARTIAL_VERIFIED;
    const nextStatus = isNowCompleted ? BookingStatus.COMPLETED : booking.status;

    const updated = await this.prisma.$transaction(async (tx) => {
      for (const entry of entriesToRecord) {
        await tx.bookingPaymentProof.create({
          data: {
            bookingId: booking.id,
            payerRef: entry.payerRef,
            payerClubName: entry.payerClubName,
            paymentStage: PaymentStage.BALANCE,
            paymentMethod: input.paymentMethod ?? PaymentMethod.CASH_AT_GROUND,
            claimedAmountPkr: entry.amountPkr,
            verificationStatus: ProofVerificationStatus.VERIFIED,
            verifiedByOwnerSub: principal.sub,
            verifiedAt: now,
            actorJson: {
              name: owner.fullName,
              role: 'ground_owner',
            } as unknown as Prisma.InputJsonValue,
            notes: input.notes?.trim() || 'Match-day balance collected at ground.',
          },
        });
      }

      const next = await tx.booking.update({
        where: { id: booking.id },
        data: {
          verifiedPaidPkr: nextVerifiedPaid,
          balanceDuePkr: nextBalanceDue,
          paymentStatus: nextPaymentStatus,
          status: nextStatus,
        },
      });

      if (booking.apiClientId) {
        for (const entry of entriesToRecord) {
          await tx.outboxEvent.create({
            data: {
              eventType: 'booking.balance_collected',
              targetType: 'webhook',
              apiClientId: booking.apiClientId,
              payloadJson: {
                event: 'booking.balance_collected',
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                externalRefId: booking.externalRefId,
                payerRef: entry.payerRef,
                payerClubName: entry.payerClubName,
                collectedAmountPkr: entry.amountPkr,
                verifiedPaidPkr: nextVerifiedPaid,
                balanceDuePkr: nextBalanceDue,
                paymentStatus: nextPaymentStatus,
                status: nextStatus,
                timestamp: now.toISOString(),
              },
            },
          });
        }

        if (isNowCompleted && booking.status !== BookingStatus.COMPLETED) {
          await tx.outboxEvent.create({
            data: {
              eventType: 'booking.completed',
              targetType: 'webhook',
              apiClientId: booking.apiClientId,
              payloadJson: {
                event: 'booking.completed',
                bookingId: booking.id,
                bookingCode: booking.bookingCode,
                externalRefId: booking.externalRefId,
                status: BookingStatus.COMPLETED,
                paymentStatus: PaymentStatus.FULLY_PAID,
                verifiedPaidPkr: nextVerifiedPaid,
                balanceDuePkr: 0,
                timestamp: now.toISOString(),
              },
            },
          });
        }
      }

      return next;
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      paymentStatus: updated.paymentStatus,
      collectedAmountPkr: totalCollectedNow,
      collectedEntries: entriesToRecord,
      payerRef: entriesToRecord.length === 1 ? entriesToRecord[0].payerRef : null,
      verifiedPaidPkr: updated.verifiedPaidPkr,
      balanceDuePkr: updated.balanceDuePkr,
    };
  }

  /**
   * Lists manual refund obligations across all owned grounds (Audit GA-4).
   */
  async listRefunds(principal: AuthenticatedPrincipal, status?: RefundStatus) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const rows = await this.prisma.bookingRefund.findMany({
      where: {
        booking: { ground: { ownerId: owner.id } },
        ...(status ? { status } : {}),
      },
      include: {
        booking: {
          include: { ground: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });

    const items = await Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        bookingId: r.bookingId,
        bookingCode: r.booking.bookingCode,
        groundName: r.booking.ground.name,
        slotDate: r.booking.slotDate.toISOString().slice(0, 10),
        customer: r.booking.customerSnapshot as unknown as CustomerSnapshot,
        proofId: r.proofId,
        payerRef: r.payerRef,
        payerClubName: r.payerClubName,
        amountPkr: r.amountPkr,
        cancellationFeePkr: r.cancellationFeePkr,
        netRefundPkr: r.netRefundPkr,
        status: r.status,
        reason: r.reason,
        refundTransactionId: r.refundTransactionId,
        refundReceiptPreviewUrl: r.refundReceiptS3Key
          ? await this.storage.getReadableUrl('private-docs', r.refundReceiptS3Key)
          : null,
        notes: r.notes,
        initiatedAt: r.initiatedAt,
        completedAt: r.completedAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    );

    return { items, count: items.length };
  }

  async presignRefundReceipt(
    principal: AuthenticatedPrincipal,
    refundId: string,
    contentType: string,
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const refund = await this.prisma.bookingRefund.findUnique({
      where: { id: refundId },
      include: { booking: { include: { ground: true } } },
    });
    if (!refund) throw new EntityNotFoundError('Refund record not found.');
    if (refund.booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this refund.');
    }
    return this.storage.createPresignedUpload({
      bucket: 'private-docs',
      folder: `refunds/${refund.id}`,
      contentType,
      maxBytes: 8 * 1024 * 1024,
    });
  }

  async updateRefund(
    principal: AuthenticatedPrincipal,
    refundId: string,
    input: UpdateRefundInput,
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const refund = await this.prisma.bookingRefund.findUnique({
      where: { id: refundId },
      include: { booking: { include: { ground: true } } },
    });
    if (!refund) throw new EntityNotFoundError('Refund record not found.');
    if (refund.booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this refund.');
    }
    if (
      input.status === RefundStatus.COMPLETED &&
      !input.refundTransactionId?.trim() &&
      !refund.refundTransactionId
    ) {
      throw new ValidationDomainError(
        'Enter the refund transfer Transaction ID before marking a refund completed.',
      );
    }
    if (input.refundReceiptS3Key) {
      const expectedPrefix = `refunds/${refund.id}/`;
      if (!input.refundReceiptS3Key.startsWith(expectedPrefix) || input.refundReceiptS3Key.includes('..')) {
        throw new ValidationDomainError('refundReceiptS3Key does not belong to this refund record.');
      }
    }

    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.bookingRefund.update({
        where: { id: refund.id },
        data: {
          status: input.status,
          ...(input.refundTransactionId !== undefined
            ? { refundTransactionId: input.refundTransactionId.trim() }
            : {}),
          ...(input.refundReceiptS3Key !== undefined
            ? { refundReceiptS3Key: input.refundReceiptS3Key.trim() }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
          processedBySub: principal.sub,
          ...(input.status === RefundStatus.INITIATED && !refund.initiatedAt
            ? { initiatedAt: now }
            : {}),
          ...(input.status === RefundStatus.COMPLETED
            ? { initiatedAt: refund.initiatedAt ?? now, completedAt: now }
            : {}),
        },
      });

      // If all refund rows on this booking are now completed, set booking paymentStatus = refunded
      const remainingUncompleted = await tx.bookingRefund.count({
        where: {
          bookingId: refund.bookingId,
          status: { not: RefundStatus.COMPLETED },
        },
      });
      if (remainingUncompleted === 0 && input.status === RefundStatus.COMPLETED) {
        await tx.booking.update({
          where: { id: refund.bookingId },
          data: { paymentStatus: PaymentStatus.REFUNDED },
        });
      }

      if (refund.booking.apiClientId) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'booking.refund_updated',
            targetType: 'webhook',
            apiClientId: refund.booking.apiClientId,
            payloadJson: {
              event: 'booking.refund_updated',
              refundId: next.id,
              bookingId: refund.bookingId,
              bookingCode: refund.booking.bookingCode,
              externalRefId: refund.booking.externalRefId,
              proofId: next.proofId,
              payerRef: next.payerRef,
              payerClubName: next.payerClubName,
              amountPkr: next.amountPkr,
              cancellationFeePkr: next.cancellationFeePkr,
              netRefundPkr: next.netRefundPkr,
              refundStatus: next.status,
              refundTransactionId: next.refundTransactionId,
              completedAt: next.completedAt?.toISOString() ?? null,
              timestamp: now.toISOString(),
            },
          },
        });
      }

      return next;
    });

    return {
      refundId: updated.id,
      bookingId: updated.bookingId,
      payerRef: updated.payerRef,
      status: updated.status,
      netRefundPkr: updated.netRefundPkr,
      refundTransactionId: updated.refundTransactionId,
      initiatedAt: updated.initiatedAt,
      completedAt: updated.completedAt,
    };
  }

  async createWalkInBooking(principal: AuthenticatedPrincipal, input: CreateWalkInBookingInput) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const ground = await this.prisma.ground.findUnique({ where: { id: input.groundId } });
    if (!ground) throw new EntityNotFoundError('Ground not found.');
    if (ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own this cricket ground.');
    }
    if (timeToMinutes(input.endTime) <= timeToMinutes(input.startTime)) {
      throw new ValidationDomainError('endTime must be after startTime.');
    }

    const slotDate = new Date(`${input.slotDate}T00:00:00.000Z`);
    const slotStart = pktDateTimeToUtc(input.slotDate, input.startTime);
    const slotEnd = pktDateTimeToUtc(input.slotDate, input.endTime);

    const dow = slotDate.getUTCDay();
    const matchingTemplate = await this.prisma.slotTemplate.findFirst({
      where: {
        groundId: ground.id,
        dayOfWeek: dow,
        startTime: input.startTime,
        endTime: input.endTime,
      },
    });
    const totalPricePkr =
      input.pricePkr ?? matchingTemplate?.pricePkr ?? ground.defaultHourlyRatePkr;
    const paidNow = Math.min(totalPricePkr, input.paidNowPkr ?? 0);
    const balanceDue = Math.max(0, totalPricePkr - paidNow);

    try {
      const created = await this.prisma.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          groundId: ground.id,
          source: BookingSource.WALK_IN,
          status: BookingStatus.CONFIRMED,
          slotDate,
          slotStart,
          slotEnd,
          totalPricePkr,
          requiredAdvancePkr: 0,
          verifiedPaidPkr: paidNow,
          balanceDuePkr: balanceDue,
          paymentStatus:
            balanceDue === 0
              ? PaymentStatus.FULLY_PAID
              : paidNow > 0
                ? PaymentStatus.PARTIAL_VERIFIED
                : PaymentStatus.PAY_AT_GROUND,
          customerSnapshot: input.customer as unknown as Prisma.InputJsonValue,
        },
      });

      return {
        bookingId: created.id,
        bookingCode: created.bookingCode,
        source: created.source,
        status: created.status,
        totalPricePkr: created.totalPricePkr,
        verifiedPaidPkr: created.verifiedPaidPkr,
        balanceDuePkr: created.balanceDuePkr,
        commissionPkr: 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('bookings_no_overlap_active') || msg.includes('23P01')) {
        throw new SlotConflictError('Cannot record walk-in: this time slot is already held or booked.');
      }
      throw err;
    }
  }

  async getFinancials(principal: AuthenticatedPrincipal) {
    const owner = await this.ownerGrounds.resolveOwner(principal);

    const [confirmedAgg, walkInAgg, balanceAgg, commissionRows] = await Promise.all([
      this.prisma.booking.aggregate({
        where: {
          ground: { ownerId: owner.id },
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
        },
        _sum: { totalPricePkr: true, verifiedPaidPkr: true },
        _count: { id: true },
      }),
      this.prisma.booking.aggregate({
        where: {
          ground: { ownerId: owner.id },
          source: BookingSource.WALK_IN,
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
        },
        _sum: { totalPricePkr: true },
        _count: { id: true },
      }),
      this.prisma.booking.aggregate({
        where: {
          ground: { ownerId: owner.id },
          status: BookingStatus.CONFIRMED,
          balanceDuePkr: { gt: 0 },
        },
        _sum: { balanceDuePkr: true },
      }),
      this.prisma.commissionLedger.findMany({
        where: {
          groundOwnerId: owner.id,
          settlementStatus: { not: CommissionSettlementStatus.VOIDED },
        },
        include: {
          booking: { select: { bookingCode: true, slotDate: true, source: true } },
        },
        orderBy: [{ statementMonth: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    const byMonth = new Map<
      string,
      {
        statementMonth: string;
        bookingsCount: number;
        grossAmountPkr: number;
        commissionAmountPkr: number;
        unbilledPkr: number;
        invoicedPkr: number;
        paidPkr: number;
      }
    >();

    for (const row of commissionRows) {
      const bucket = byMonth.get(row.statementMonth) ?? {
        statementMonth: row.statementMonth,
        bookingsCount: 0,
        grossAmountPkr: 0,
        commissionAmountPkr: 0,
        unbilledPkr: 0,
        invoicedPkr: 0,
        paidPkr: 0,
      };
      bucket.bookingsCount += 1;
      bucket.grossAmountPkr += row.grossAmountPkr;
      bucket.commissionAmountPkr += row.commissionAmountPkr;
      if (row.settlementStatus === CommissionSettlementStatus.UNBILLED) {
        bucket.unbilledPkr += row.commissionAmountPkr;
      } else if (row.settlementStatus === CommissionSettlementStatus.INVOICED) {
        bucket.invoicedPkr += row.commissionAmountPkr;
      } else if (row.settlementStatus === CommissionSettlementStatus.PAID) {
        bucket.paidPkr += row.commissionAmountPkr;
      }
      byMonth.set(row.statementMonth, bucket);
    }

    return {
      summary: {
        totalConfirmedBookings: confirmedAgg._count.id,
        totalGrossRevenuePkr: confirmedAgg._sum.totalPricePkr ?? 0,
        totalVerifiedCollectedPkr: confirmedAgg._sum.verifiedPaidPkr ?? 0,
        cashBalanceDueAtGroundPkr: balanceAgg._sum.balanceDuePkr ?? 0,
        walkInBookingsCount: walkInAgg._count.id,
        walkInRevenuePkr: walkInAgg._sum.totalPricePkr ?? 0,
      },
      monthlyStatements: Array.from(byMonth.values()),
      entries: commissionRows.map((c) => ({
        id: c.id,
        bookingCode: c.booking.bookingCode,
        slotDate: c.booking.slotDate.toISOString().slice(0, 10),
        source: c.booking.source,
        grossAmountPkr: c.grossAmountPkr,
        commissionRateBps: c.commissionRateBps,
        commissionAmountPkr: c.commissionAmountPkr,
        settlementStatus: c.settlementStatus,
        statementMonth: c.statementMonth,
      })),
    };
  }
}
