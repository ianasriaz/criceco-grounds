import { describe, expect, it } from 'vitest';
import { PaymentMethod, PaymentPolicyType } from '@criceco/shared';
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
});
