import { PaymentPolicyType } from '@criceco/shared';
import { ValidationDomainError } from '../errors/domain.error';

export function normalizePaymentPolicy(
  policy: PaymentPolicyType,
  advancePercent: number,
): { paymentPolicy: PaymentPolicyType; advancePercent: number } {
  if (policy === PaymentPolicyType.FULL_ADVANCE) {
    return { paymentPolicy: policy, advancePercent: 100 };
  }
  if (policy === PaymentPolicyType.PAY_AT_GROUND) {
    return { paymentPolicy: policy, advancePercent: 0 };
  }
  if (!Number.isInteger(advancePercent) || advancePercent < 10 || advancePercent > 90) {
    throw new ValidationDomainError(
      'Partial advance percentage must be an integer between 10% and 90%.',
    );
  }
  return { paymentPolicy: policy, advancePercent };
}
