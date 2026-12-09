import { Inject, Injectable } from '@nestjs/common';
import {
  BookingSource,
  BookingStatus,
  calculateCommissionPkr,
  CommissionSettlementStatus,
  CreateWalkInBookingInput,
  CustomerSnapshot,
  PaymentMethod,
  PaymentStatus,
  ProofVerificationStatus,
} from '@criceco/shared';
import { Prisma } from '@prisma/client';
import {
  EntityNotFoundError,
  ForbiddenDomainError,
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
        paymentProofs: { orderBy: { createdAt: 'desc' } },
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
        customer: b.customerSnapshot as unknown as CustomerSnapshot,
        ground: {
          id: b.ground.id,
          name: b.ground.name,
          cityName: b.ground.city.name,
          paymentPolicy: b.ground.paymentPolicy,
        },
        approvalDeadline: b.approvalDeadline,
        rejectionReason: b.rejectionReason,
        paymentProofs: await Promise.all(
          b.paymentProofs.map(async (p) => ({
            id: p.id,
            paymentMethod: p.paymentMethod,
            transactionId: p.transactionId,
            claimedAmountPkr: p.claimedAmountPkr,
            verificationStatus: p.verificationStatus,
            notes: p.notes,
            receiptPreviewUrl: p.receiptS3Key
              ? await this.storage.getReadableUrl('private-docs', p.receiptS3Key)
              : null,
            createdAt: p.createdAt,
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
    input: { verifiedAmountPkr?: number; notes?: string },
  ) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: { include: { city: true } },
        paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
    if (booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this booking.');
    }

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.CONFIRMED);

    const latestProof = booking.paymentProofs[0];
    const isPayAtGround = latestProof?.paymentMethod === PaymentMethod.CASH_AT_GROUND;
    const verifiedPaidPkr = isPayAtGround
      ? 0
      : Math.min(
          booking.totalPricePkr,
          input.verifiedAmountPkr ?? latestProof?.claimedAmountPkr ?? booking.requiredAdvancePkr,
        );
    const balanceDuePkr = Math.max(0, booking.totalPricePkr - verifiedPaidPkr);
    const paymentStatus = isPayAtGround
      ? PaymentStatus.PAY_AT_GROUND
      : balanceDuePkr === 0
        ? PaymentStatus.FULLY_PAID
        : PaymentStatus.PARTIAL_VERIFIED;

    const { rateBps: commissionRateBps, commissionAmountPkr } = calculateCommissionPkr(
      booking.totalPricePkr,
      booking.source as BookingSource,
    );
    const statementMonth = booking.slotDate.toISOString().slice(0, 7);
    const now = new Date();
    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (latestProof) {
        await tx.bookingPaymentProof.update({
          where: { id: latestProof.id },
          data: {
            verificationStatus: ProofVerificationStatus.VERIFIED,
            verifiedByOwnerSub: principal.sub,
            verifiedAt: now,
            ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
          },
        });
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
          update: {},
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

      return nextBooking;
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      paymentStatus: updated.paymentStatus,
      verifiedPaidPkr: updated.verifiedPaidPkr,
      balanceDuePkr: updated.balanceDuePkr,
      commissionLoggedPkr: commissionAmountPkr,
    };
  }

  async rejectBooking(principal: AuthenticatedPrincipal, bookingId: string, reason: string) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        ground: true,
        paymentProofs: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!booking) throw new EntityNotFoundError('Booking not found.');
    if (booking.ground.ownerId !== owner.id) {
      throw new ForbiddenDomainError('You do not own the ground for this booking.');
    }

    assertBookingTransition(booking.status as BookingStatus, BookingStatus.REJECTED);

    const now = new Date();
    const customer = booking.customerSnapshot as unknown as CustomerSnapshot;
    const latestProof = booking.paymentProofs[0];

    const updated = await this.prisma.$transaction(async (tx) => {
      if (latestProof) {
        await tx.bookingPaymentProof.update({
          where: { id: latestProof.id },
          data: {
            verificationStatus: ProofVerificationStatus.REJECTED,
            verifiedByOwnerSub: principal.sub,
            verifiedAt: now,
            notes: reason.trim(),
          },
        });
      }

      const next = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: BookingStatus.REJECTED,
          paymentStatus: PaymentStatus.REJECTED,
          rejectionReason: reason.trim(),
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
                `Reason: ${reason.trim()}`,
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
              rejectionReason: reason.trim(),
              timestamp: now.toISOString(),
            },
          },
        });
      }

      return next;
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      rejectionReason: updated.rejectionReason,
    };
  }

  async collectBalance(principal: AuthenticatedPrincipal, bookingId: string) {
    const owner = await this.ownerGrounds.resolveOwner(principal);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { ground: true },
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

    const updated = await this.prisma.booking.update({
      where: { id: booking.id },
      data: {
        verifiedPaidPkr: booking.totalPricePkr,
        balanceDuePkr: 0,
        paymentStatus: PaymentStatus.FULLY_PAID,
        status: BookingStatus.COMPLETED,
      },
    });

    return {
      bookingId: updated.id,
      bookingCode: updated.bookingCode,
      status: updated.status,
      paymentStatus: updated.paymentStatus,
      verifiedPaidPkr: updated.verifiedPaidPkr,
      balanceDuePkr: updated.balanceDuePkr,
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

    // Derive default slot price from matching template or ground hourly rate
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
        where: { groundOwnerId: owner.id },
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
      } else {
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
