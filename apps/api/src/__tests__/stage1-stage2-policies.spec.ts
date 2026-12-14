import { describe, expect, it } from 'vitest';
import { BookingCancelledBy, BookingStatus, PaymentMethod, PaymentPolicyType } from '@criceco/shared';
import {
  calculateCancellationQuote,
  splitPkrWithChallengerOddRupee,
} from '../domain/policies/cancellation-fee.policy';
import { PaymentStrategyRegistry } from '../domain/policies/payment-strategies.policy';
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
} from '../infrastructure/security/webhook-secret-crypto';
import { UuidParamPipe } from '../interfaces/http/pipes/uuid-param.pipe';

describe('Stage 1 & Stage 2 Domain & Security Primitives', () => {
  it('encrypts and decrypts webhook signing secrets with AES-256-GCM and supports legacy plaintext rows', () => {
    const masterKey = 'super-secret-master-key-for-unit-test';
    const raw = 'whsec_0b2915476d66faa82f45ae6a53582dc804c74dc07cf4013e';

    const encrypted = encryptWebhookSecret(raw, masterKey);
    expect(encrypted.startsWith('enc:v1:')).toBe(true);
    expect(encrypted).not.toContain(raw);
    expect(decryptWebhookSecret(encrypted, masterKey)).toBe(raw);

    // Backward compatibility for unrotated plaintext rows
    expect(decryptWebhookSecret(raw, masterKey)).toBe(raw);
  });

  it('validates per-club share amount on 2-club split bookings including odd-rupee splits', () => {
    const registry = new PaymentStrategyRegistry();

    // Odd-rupee 50/50 split of PKR 4,001 advance: challenger pays 2,001, opponent pays 2,000
    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.JAZZCASH,
        transactionId: 'JC-SPLIT-001',
        receiptS3Key: 'receipts/abc/1.jpg',
        claimedAmountPkr: 2001,
        requiredAdvancePkr: 4001,
        minimumRequiredAmountPkr: 2001,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).not.toThrow();

    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.EASYPAISA,
        transactionId: 'EP-SPLIT-002',
        receiptS3Key: 'receipts/abc/2.jpg',
        claimedAmountPkr: 2000,
        requiredAdvancePkr: 4001,
        minimumRequiredAmountPkr: 2000,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).not.toThrow();

    // Paying below the club's own expected share must still fail
    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.EASYPAISA,
        transactionId: 'EP-SPLIT-003',
        receiptS3Key: 'receipts/abc/3.jpg',
        claimedAmountPkr: 1500,
        requiredAdvancePkr: 4001,
        minimumRequiredAmountPkr: 2000,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).toThrow(/less than the required amount/i);
  });

  it('validates UUID path params cleanly and rejects malformed IDs with 400 ValidationDomainError', () => {
    const pipe = new UuidParamPipe('bookingId');
    expect(pipe.transform('550e8400-e29b-41d4-a716-446655440000')).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
    expect(() => pipe.transform('not-a-uuid')).toThrow(/must be a valid UUID/i);
  });

  it('computes Option A cancellation fee split (0% >=24h, 20% <24h split 50/50 + odd PKR 1 to challenger)', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    const paidProofs = [
      { proofId: 'p2', payerRef: 'club_b', payerClubName: 'Gulberg XI', paidAmountPkr: 2500 },
      { proofId: 'p1', payerRef: 'club_a', payerClubName: 'Model Town CC', paidAmountPkr: 2501 },
    ];

    // Confirmed, partner cancels 12h before match (<24h): 20% of 15,005 = 3,001 -> challenger 1,501, opponent 1,500
    const lateQuote = calculateCancellationQuote({
      bookingStatus: BookingStatus.CONFIRMED,
      cancelledBy: BookingCancelledBy.PARTNER,
      totalPricePkr: 15005,
      slotStart: new Date(now.getTime() + 12 * 60 * 60 * 1000),
      now,
      paidProofs,
      challengerPayerRef: 'club_a',
    });
    expect(lateQuote.policyCode).toBe('LATE_CANCEL_20PCT_UNDER_24H');
    expect(lateQuote.totalCancellationFeePkr).toBe(3001);
    expect(lateQuote.perPayerBreakdown[0].payerRef).toBe('club_a');
    expect(lateQuote.perPayerBreakdown[0].cancellationFeePkr).toBe(1501);
    expect(lateQuote.perPayerBreakdown[0].netRefundPkr).toBe(1000);
    expect(lateQuote.perPayerBreakdown[1].payerRef).toBe('club_b');
    expect(lateQuote.perPayerBreakdown[1].cancellationFeePkr).toBe(1500);
    expect(lateQuote.perPayerBreakdown[1].netRefundPkr).toBe(1000);

    // Confirmed, partner cancels 30h before match (>=24h): 0% fee
    const earlyQuote = calculateCancellationQuote({
      bookingStatus: BookingStatus.CONFIRMED,
      cancelledBy: BookingCancelledBy.PARTNER,
      totalPricePkr: 15005,
      slotStart: new Date(now.getTime() + 30 * 60 * 60 * 1000),
      now,
      paidProofs,
      challengerPayerRef: 'club_a',
    });
    expect(earlyQuote.totalCancellationFeePkr).toBe(0);
    expect(earlyQuote.totalNetRefundPkr).toBe(5001);

    // Owner cancels <24h before match: 0% fee (full refund)
    const ownerCancelQuote = calculateCancellationQuote({
      bookingStatus: BookingStatus.CONFIRMED,
      cancelledBy: BookingCancelledBy.OWNER,
      totalPricePkr: 15005,
      slotStart: new Date(now.getTime() + 4 * 60 * 60 * 1000),
      now,
      paidProofs,
      challengerPayerRef: 'club_a',
    });
    expect(ownerCancelQuote.policyCode).toBe('OWNER_OR_ADMIN_ZERO_FEE');
    expect(ownerCancelQuote.totalCancellationFeePkr).toBe(0);

    // Odd-rupee balance share helper
    expect(splitPkrWithChallengerOddRupee(13999, 2)).toEqual([7000, 6999]);
  });
});
