import { describe, expect, it } from 'vitest';
import { PaymentMethod, PaymentPolicyType } from '@criceco/shared';
import { ValidationDomainError } from '../errors/domain.error';
import { PaymentStrategyRegistry } from '../policies/payment-strategies.policy';
import { signWebhookPayload, verifyWebhookSignature } from '../policies/webhook-hmac.policy';

describe('Payment Verification Strategies', () => {
  const registry = new PaymentStrategyRegistry();

  it('validates manual JazzCash / EasyPaisa / Raast / Bank proofs', () => {
    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.JAZZCASH,
        transactionId: 'JC-99887766',
        receiptS3Key: 'receipts/booking-1/proof.jpg',
        claimedAmountPkr: 4500,
        requiredAdvancePkr: 4500,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).not.toThrow();

    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.EASYPAISA,
        transactionId: '',
        receiptS3Key: 'receipts/booking-1/proof.jpg',
        claimedAmountPkr: 4500,
        requiredAdvancePkr: 4500,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).toThrow(ValidationDomainError);

    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        transactionId: 'IBFT-12345',
        receiptS3Key: 'receipts/booking-1/proof.jpg',
        claimedAmountPkr: 2000,
        requiredAdvancePkr: 4500,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).toThrow(ValidationDomainError);
  });

  it('enforces ground policy for cash-at-ground submissions', () => {
    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.CASH_AT_GROUND,
        claimedAmountPkr: 0,
        requiredAdvancePkr: 0,
        groundPolicy: PaymentPolicyType.PAY_AT_GROUND,
      }),
    ).not.toThrow();

    expect(() =>
      registry.validate({
        paymentMethod: PaymentMethod.CASH_AT_GROUND,
        claimedAmountPkr: 0,
        requiredAdvancePkr: 3600,
        groundPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      }),
    ).toThrow(ValidationDomainError);
  });

  it('signs and verifies HMAC-SHA256 webhooks with replay protection', () => {
    const secret = 'whsec_test_secret_1234567890';
    const ts = 1_765_000_000;
    const rawBody = JSON.stringify({ event: 'booking.confirmed', bookingCode: 'CEG-998877' });
    const sig = signWebhookPayload(secret, ts, rawBody);

    expect(
      verifyWebhookSignature({
        secret,
        timestampSec: ts,
        rawBody,
        signatureHeader: sig,
        nowSec: ts + 30,
      }),
    ).toBe(true);

    // Tampered body fails
    expect(
      verifyWebhookSignature({
        secret,
        timestampSec: ts,
        rawBody: rawBody.replace('confirmed', 'cancelled'),
        signatureHeader: sig,
        nowSec: ts + 30,
      }),
    ).toBe(false);

    // Expired replay (> 300s skew) fails
    expect(
      verifyWebhookSignature({
        secret,
        timestampSec: ts,
        rawBody,
        signatureHeader: sig,
        nowSec: ts + 600,
      }),
    ).toBe(false);
  });
});
