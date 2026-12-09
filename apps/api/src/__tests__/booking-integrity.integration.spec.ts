import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BookingSource,
  BookingStatus,
  GroundStatus,
  PaymentMethod,
  PaymentPolicyType,
  PitchType,
  UserRole,
} from '@criceco/shared';
import { BookingsUseCase } from '../application/use-cases/bookings/bookings.use-case';
import { OwnerBookingsUseCase } from '../application/use-cases/owner/owner-bookings.use-case';
import { OwnerGroundsUseCase } from '../application/use-cases/owner/owner-grounds.use-case';
import {
  DuplicateTransactionIdError,
  SlotConflictError,
} from '../domain/errors/domain.error';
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
  const storage = new LocalStorageAdapter();
  const ownerGrounds = new OwnerGroundsUseCase(prisma, storage);
  const bookings = new BookingsUseCase(prisma, storage);
  const ownerBookings = new OwnerBookingsUseCase(prisma, ownerGrounds, storage);

  const testSuffix = crypto.randomBytes(4).toString('hex');
  let ownerId = '';
  let ownerSub = `itest-owner-${testSuffix}`;
  let groundId = '';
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
  }, 20_000);
});
