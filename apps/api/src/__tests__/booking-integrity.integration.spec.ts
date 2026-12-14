import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BookingCancelledBy,
  BookingSource,
  BookingStatus,
  GroundStatus,
  PaymentMethod,
  PaymentPolicyType,
  PaymentStatus,
  PitchType,
  RefundStatus,
  UserRole,
} from '@criceco/shared';
import { BookingsUseCase } from '../application/use-cases/bookings/bookings.use-case';
import { OwnerBookingsUseCase } from '../application/use-cases/owner/owner-bookings.use-case';
import { OwnerGroundsUseCase } from '../application/use-cases/owner/owner-grounds.use-case';
import {
  DuplicateTransactionIdError,
  ForbiddenDomainError,
  SlotConflictError,
  ValidationDomainError,
} from '../domain/errors/domain.error';
import { IdempotencyService } from '../infrastructure/persistence/idempotency.service';
import { PrismaService } from '../infrastructure/persistence/prisma.service';
import { LocalStorageAdapter } from '../infrastructure/storage/local-storage.adapter';

function loadEnvForIntegration(): void {
  if (process.env.DATABASE_URL) return;
  const envPath = path.resolve(__dirname, '../../.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (k && !(k in process.env)) process.env[k] = v;
  }
}

loadEnvForIntegration();

const runLive = Boolean(process.env.RUN_LIVE_DB_TESTS && process.env.DATABASE_URL);

describe.skipIf(!runLive)('Live PostgreSQL 17 Concurrency & Anti-Fraud Integrity', () => {
  const prisma = new PrismaService();
  const idempotency = new IdempotencyService(prisma);
  const storage = new LocalStorageAdapter();
  const ownerGrounds = new OwnerGroundsUseCase(prisma, storage);
  const bookings = new BookingsUseCase(prisma, storage);
  const ownerBookings = new OwnerBookingsUseCase(prisma, ownerGrounds, storage);

  const testSuffix = crypto.randomBytes(4).toString('hex');
  let ownerId = '';
  let ownerSub = `itest-owner-${testSuffix}`;
  let groundId = '';
  let partnerClientId = '';
  const createdBookingIds: string[] = [];

  // Choose a future Saturday so slot is guaranteed in the future
  const futureSaturday = '2027-01-09'; // Saturday (dayOfWeek = 6)

  beforeAll(async () => {
    await prisma.$connect();
    const lahore = await prisma.city.findFirst({ where: { name: 'Lahore' } });
    if (!lahore) throw new Error('Expected seeded Lahore city in database.');

    const owner = await prisma.groundOwner.create({
      data: {
        cognitoSub: ownerSub,
        fullName: 'Integration Test Owner',
        email: `itest-${testSuffix}@criceco.test`,
        phone: '0300-1112233',
        status: 'active',
        paymentAccounts: [
          {
            id: 'pa_itest',
            method: PaymentMethod.JAZZCASH,
            accountTitle: 'Integration Test Owner',
            accountNumber: '0300-1112233',
            isDefault: true,
          },
        ],
      },
    });
    ownerId = owner.id;

    const ground = await prisma.ground.create({
      data: {
        ownerId,
        name: `Integration Test Ground ${testSuffix}`,
        cityId: lahore.id,
        area: 'Test Block',
        address: 'Test Complex Road, Lahore',
        pitchType: PitchType.TURF,
        defaultHourlyRatePkr: 5000,
        paymentPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
        advancePercent: 30,
        status: GroundStatus.ACTIVE,
      },
    });
    groundId = ground.id;

    const partner = await prisma.apiClient.create({
      data: {
        name: `ITest Partner ${testSuffix}`,
        clientId: `itest-partner-${testSuffix}`,
        apiKeyHash: crypto.createHash('sha256').update(`key-${testSuffix}`).digest('hex'),
        webhookUrl: 'https://example.com/webhook',
        webhookSecretEnc: `whsec_${testSuffix}`,
        status: 'active',
      },
    });
    partnerClientId = partner.id;

    await prisma.slotTemplate.createMany({
      data: [
        {
          groundId,
          dayOfWeek: 6,
          startTime: '06:00',
          endTime: '09:00',
          pricePkr: 15000,
          label: 'Morning Test Slot',
          isActive: true,
        },
        {
          groundId,
          dayOfWeek: 6,
          startTime: '18:30',
          endTime: '21:30',
          pricePkr: 20000,
          label: 'Night Test Slot',
          isActive: true,
        },
      ],
    });
  });

  afterAll(async () => {
    if (createdBookingIds.length > 0) {
      await prisma.bookingRefund.deleteMany({
        where: { bookingId: { in: createdBookingIds } },
      });
      await prisma.commissionLedger.deleteMany({
        where: { bookingId: { in: createdBookingIds } },
      });
      await prisma.bookingPaymentProof.deleteMany({
        where: { bookingId: { in: createdBookingIds } },
      });
      await prisma.booking.deleteMany({
        where: { id: { in: createdBookingIds } },
      });
    }
    if (partnerClientId) {
      await prisma.idempotencyKey.deleteMany({
        where: { scope: { startsWith: `itest:${partnerClientId}` } },
      });
      await prisma.outboxEvent.deleteMany({ where: { apiClientId: partnerClientId } });
      await prisma.apiClient.delete({ where: { id: partnerClientId } }).catch(() => {});
    }
    await prisma.outboxEvent.deleteMany({
      where: {
        payloadJson: { path: ['to'], equals: `itest-${testSuffix}@criceco.test` },
      },
    });
    if (groundId) {
      await prisma.ground.delete({ where: { id: groundId } }).catch(() => {});
    }
    if (ownerId) {
      await prisma.groundOwner.delete({ where: { id: ownerId } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('allows only 1 of 5 simultaneous holds for the same slot (btree_gist lock)', async () => {
    const attempts = Array.from({ length: 5 }, (_, idx) =>
      bookings.holdSlot(
        {
          groundId,
          slotDate: futureSaturday,
          startTime: '06:00',
          endTime: '09:00',
          customer: {
            name: `Captain ${idx + 1}`,
            phone: `0300-765432${idx}`,
          },
        },
        BookingSource.WEB_DIRECT,
      ),
    );

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);

    for (const r of rejected) {
      if (r.status === 'rejected') {
        expect(r.reason).toBeInstanceOf(SlotConflictError);
      }
    }

    const winner = fulfilled[0];
    if (winner.status === 'fulfilled') {
      createdBookingIds.push(winner.value.bookingId);
      expect(winner.value.pricing.totalPricePkr).toBe(15000);
      expect(winner.value.pricing.requiredAdvancePkr).toBe(4500); // 30% of 15,000
    }
  }, 20_000);

  it('blocks duplicate JazzCash Transaction ID reuse across bookings and logs 5% commission on approval', async () => {
    const firstBookingId = createdBookingIds[0];
    const sharedTid = `JC-ITEST-${testSuffix.toUpperCase()}`;

    const proof1 = await bookings.submitPaymentProof(firstBookingId, {
      paymentMethod: PaymentMethod.JAZZCASH,
      transactionId: sharedTid,
      receiptS3Key: `receipts/${firstBookingId}/receipt.jpg`,
      claimedAmountPkr: 4500,
    });
    expect(proof1.status).toBe(BookingStatus.PENDING_OWNER_APPROVAL);

    // Hold a second slot (Night) and attempt to reuse the EXACT SAME TID with different casing/spaces
    const hold2 = await bookings.holdSlot(
      {
        groundId,
        slotDate: futureSaturday,
        startTime: '18:30',
        endTime: '21:30',
        customer: { name: 'Second Captain', phone: '0321-8889990' },
      },
      BookingSource.WEB_DIRECT,
    );
    createdBookingIds.push(hold2.bookingId);

    await expect(
      bookings.submitPaymentProof(hold2.bookingId, {
        paymentMethod: PaymentMethod.JAZZCASH,
        transactionId: `  ${sharedTid.toLowerCase()}  `,
        receiptS3Key: `receipts/${hold2.bookingId}/receipt.jpg`,
        claimedAmountPkr: 6000,
      }),
    ).rejects.toThrow(DuplicateTransactionIdError);

    // Approve first booking as owner -> CONFIRMED + 5% commission (5% of 15,000 = 750 PKR)
    const approved = await ownerBookings.approveBooking(
      {
        sub: ownerSub,
        email: `itest-${testSuffix}@criceco.test`,
        role: UserRole.GROUND_OWNER,
      },
      firstBookingId,
      {},
    );

    expect(approved.status).toBe(BookingStatus.CONFIRMED);
    expect(approved.verifiedPaidPkr).toBe(4500);
    expect(approved.balanceDuePkr).toBe(10500);
    expect(approved.commissionLoggedPkr).toBe(750);
  }, 45_000);

  it('supports 2-club split payments, S1 public block, per-club verify, owner cancel & refund completion', async () => {
    const splitDate = '2027-01-16'; // Following Saturday
    const hold = await bookings.holdSlot(
      {
        groundId,
        slotDate: splitDate,
        startTime: '18:30',
        endTime: '21:30',
        externalRefId: `match_${testSuffix}:1`,
        expectedPayersCount: 2,
        paymentShares: [
          { payerRef: 'club_a', clubName: 'Model Town CC', expectedAdvancePkr: 3001 },
          { payerRef: 'club_b', clubName: 'Gulberg XI', expectedAdvancePkr: 2999 },
        ],
        actor: { name: 'Hamza Khan', role: 'club_owner', clubName: 'Model Town CC' },
        customer: {
          name: 'Hamza Khan',
          phone: '0300-5556677',
          clubName: 'Model Town CC',
          opponentClubName: 'Gulberg XI',
        },
      },
      BookingSource.CRICECO_APP,
      partnerClientId,
    );
    createdBookingIds.push(hold.bookingId);
    expect(hold.expectedPayersCount).toBe(2);
    expect(hold.pricing.requiredAdvancePkr).toBe(6000);

    // S1: Public unauthenticated route must NOT submit payment on a partner booking
    await expect(
      bookings.submitPaymentProof(hold.bookingId, {
        paymentMethod: PaymentMethod.JAZZCASH,
        transactionId: `PUB-ATTACK-${testSuffix}`,
        receiptS3Key: `receipts/${hold.bookingId}/attack.jpg`,
        claimedAmountPkr: 3001,
        payerRef: 'club_a',
      }),
    ).rejects.toThrow(ForbiddenDomainError);

    // Club A submits its share (3,001 PKR) -> booking stays HELD waiting for Club B
    const p1 = await bookings.submitPaymentProof(
      hold.bookingId,
      {
        paymentMethod: PaymentMethod.JAZZCASH,
        transactionId: `JC-SPLITA-${testSuffix}`,
        receiptS3Key: `receipts/${hold.bookingId}/a.jpg`,
        claimedAmountPkr: 3001,
        payerRef: 'club_a',
        payerClubName: 'Model Town CC',
        actor: { name: 'Ali Raza', role: 'manager', clubName: 'Model Town CC' },
      },
      partnerClientId,
    );
    expect(p1.status).toBe(BookingStatus.HELD);
    expect(p1.allPayersSubmitted).toBe(false);

    // Club B submits its share (2,999 PKR) -> moves to PENDING_OWNER_APPROVAL
    const p2 = await bookings.submitPaymentProof(
      hold.bookingId,
      {
        paymentMethod: PaymentMethod.EASYPAISA,
        transactionId: `EP-SPLITB-${testSuffix}`,
        receiptS3Key: `receipts/${hold.bookingId}/b.jpg`,
        claimedAmountPkr: 2999,
        payerRef: 'club_b',
        payerClubName: 'Gulberg XI',
        actor: { name: 'Bilal Tariq', role: 'club_owner', clubName: 'Gulberg XI' },
      },
      partnerClientId,
    );
    expect(p2.status).toBe(BookingStatus.PENDING_OWNER_APPROVAL);
    expect(p2.allPayersSubmitted).toBe(true);

    const ownerPrincipal = {
      sub: ownerSub,
      email: `itest-${testSuffix}@criceco.test`,
      role: UserRole.GROUND_OWNER,
    };

    // Owner verifies Club A first -> still pending_owner_approval
    const v1 = await ownerBookings.approveBooking(ownerPrincipal, hold.bookingId, {
      proofId: p1.proofId,
    });
    expect(v1.confirmed).toBe(false);
    expect(v1.status).toBe(BookingStatus.PENDING_OWNER_APPROVAL);
    expect(v1.verifiedPaidPkr).toBe(3001);

    // Owner verifies Club B -> CONFIRMED!
    const v2 = await ownerBookings.approveBooking(ownerPrincipal, hold.bookingId, {
      proofId: p2.proofId,
    });
    expect(v2.confirmed).toBe(true);
    expect(v2.status).toBe(BookingStatus.CONFIRMED);
    expect(v2.verifiedPaidPkr).toBe(6000);
    expect(v2.balanceDuePkr).toBe(14000);

    // Owner cancels confirmed booking (rain/maintenance) -> cancelledBy='owner' + 2 pending refunds
    const cancelled = await ownerBookings.cancelBookingByOwner(
      ownerPrincipal,
      hold.bookingId,
      'Heavy rain flooded outfield',
    );
    expect(cancelled.status).toBe(BookingStatus.CANCELLED);
    expect(cancelled.cancelledBy).toBe(BookingCancelledBy.OWNER);
    expect(cancelled.refundsCreatedCount).toBe(2);

    // Partner GET exposes cancelledBy, holdActor, payments[2], and refunds[2]
    const details = await bookings.getPartnerBooking({
      apiClientId: partnerClientId,
      bookingId: hold.bookingId,
    });
    expect(details.cancelledBy).toBe(BookingCancelledBy.OWNER);
    expect(details.holdActor?.name).toBe('Hamza Khan');
    expect(details.payments).toHaveLength(2);
    expect(details.refunds).toHaveLength(2);

    // Owner completes both refunds -> booking paymentStatus becomes REFUNDED
    for (const r of details.refunds) {
      await ownerBookings.updateRefund(ownerPrincipal, r.id, {
        status: RefundStatus.COMPLETED,
        refundTransactionId: `REF-${r.payerRef}-${testSuffix}`,
      });
    }

    const afterRefund = await bookings.getPartnerBooking({
      apiClientId: partnerClientId,
      bookingId: hold.bookingId,
    });
    expect(afterRefund.paymentStatus).toBe(PaymentStatus.REFUNDED);
    expect(afterRefund.refunds.every((r) => r.status === RefundStatus.COMPLETED)).toBe(true);
  }, 90_000);

  it('enforces atomic concurrent idempotency (F-01), 60-day horizon (F-05), and exact per-club balance shares (F-06)', async () => {
    // 1. F-01: Two simultaneous requests with the same Idempotency-Key execute callback exactly ONCE
    let executions = 0;
    const idemKey = `conc-${testSuffix}`;
    const [r1, r2] = await Promise.all([
      idempotency.execute({
        scope: `itest:${partnerClientId}:hold`,
        idempotencyKey: idemKey,
        payload: { test: 1 },
        run: async () => {
          executions += 1;
          await new Promise((res) => setTimeout(res, 250));
          return { token: `once-${executions}` };
        },
      }),
      idempotency.execute({
        scope: `itest:${partnerClientId}:hold`,
        idempotencyKey: idemKey,
        payload: { test: 1 },
        run: async () => {
          executions += 1;
          await new Promise((res) => setTimeout(res, 250));
          return { token: `once-${executions}` };
        },
      }),
    ]);
    expect(executions).toBe(1);
    expect(r1).toEqual({ token: 'once-1' });
    expect(r2).toEqual({ token: 'once-1' });

    // 2. F-05: Partner hold more than 60 days ahead must be rejected
    await expect(
      bookings.holdSlot(
        {
          groundId,
          slotDate: '2027-06-05',
          startTime: '06:00',
          endTime: '09:00',
          customer: { name: 'Far Future', phone: '0300-1122334' },
        },
        BookingSource.CRICECO_APP,
        partnerClientId,
      ),
    ).rejects.toThrow(ValidationDomainError);

    // 3. F-06: Exact immutable per-club balance shares locked & validated at collection time
    const balanceTestDate = '2027-01-23'; // Saturday within 60 days
    const splitHold = await bookings.holdSlot(
      {
        groundId,
        slotDate: balanceTestDate,
        startTime: '06:00',
        endTime: '09:00', // 15,000 PKR total, 4,500 advance -> 10,500 balance -> 5,250 each
        expectedPayersCount: 2,
        paymentShares: [
          { payerRef: 'club_x', clubName: 'Club X', expectedAdvancePkr: 2250 },
          { payerRef: 'club_y', clubName: 'Club Y', expectedAdvancePkr: 2250 },
        ],
        customer: { name: 'Balance Test', phone: '0300-2233445' },
      },
      BookingSource.CRICECO_APP,
      partnerClientId,
    );
    createdBookingIds.push(splitHold.bookingId);
    expect(splitHold.paymentShares?.[0].expectedBalancePkr).toBe(5250);
    expect(splitHold.paymentShares?.[1].expectedBalancePkr).toBe(5250);

    await bookings.submitPaymentProof(
      splitHold.bookingId,
      {
        paymentMethod: PaymentMethod.PARTNER_VERIFIED,
        transactionId: `PV-X-${testSuffix}`,
        claimedAmountPkr: 2250,
        payerRef: 'club_x',
      },
      partnerClientId,
    );
    await bookings.submitPaymentProof(
      splitHold.bookingId,
      {
        paymentMethod: PaymentMethod.PARTNER_VERIFIED,
        transactionId: `PV-Y-${testSuffix}`,
        claimedAmountPkr: 2250,
        payerRef: 'club_y',
      },
      partnerClientId,
    );

    const ownerPrincipal = {
      sub: ownerSub,
      email: `itest-${testSuffix}@criceco.test`,
      role: UserRole.GROUND_OWNER,
    };
    await ownerBookings.approveBooking(ownerPrincipal, splitHold.bookingId, {});

    // Mismatched balance amount for club_x must be rejected server-side
    await expect(
      ownerBookings.collectBalance(ownerPrincipal, splitHold.bookingId, {
        payerRef: 'club_x',
        amountPkr: 4000,
      }),
    ).rejects.toThrow(ValidationDomainError);

    // Exact agreed share succeeds
    const c1 = await ownerBookings.collectBalance(ownerPrincipal, splitHold.bookingId, {
      payerRef: 'club_x',
      amountPkr: 5250,
    });
    expect(c1.balanceDuePkr).toBe(5250);
    expect(c1.status).toBe(BookingStatus.CONFIRMED);

    const c2 = await ownerBookings.collectBalance(ownerPrincipal, splitHold.bookingId, {
      payerRef: 'club_y',
    });
    expect(c2.balanceDuePkr).toBe(0);
    expect(c2.status).toBe(BookingStatus.COMPLETED);
  }, 90_000);
});
