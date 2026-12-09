import { BookingSource, PaymentPolicyType } from './enums';

/** CricEco standard platform commission rate in basis points (500 bps = 5.00%). */
export const PLATFORM_COMMISSION_BPS = 500;

export function formatPkr(amountPkr: number): string {
  const safe = Math.round(amountPkr);
  return `Rs ${safe.toLocaleString('en-PK')}`;
}

export function calculateRequiredAdvancePkr(
  totalPricePkr: number,
  policy: PaymentPolicyType,
  advancePercent: number,
): number {
  if (!Number.isInteger(totalPricePkr) || totalPricePkr < 0) {
    throw new RangeError('totalPricePkr must be a non-negative integer');
  }
  switch (policy) {
    case PaymentPolicyType.FULL_ADVANCE:
      return totalPricePkr;
    case PaymentPolicyType.PAY_AT_GROUND:
      return 0;
    case PaymentPolicyType.PARTIAL_ADVANCE: {
      const pct = Math.min(100, Math.max(0, Math.round(advancePercent)));
      return Math.round((totalPricePkr * pct) / 100);
    }
  }
}

export function calculateCommissionPkr(
  grossAmountPkr: number,
  source: BookingSource,
  rateBps: number = PLATFORM_COMMISSION_BPS,
): { rateBps: number; commissionAmountPkr: number; netOwnerAmountPkr: number } {
  if (!Number.isInteger(grossAmountPkr) || grossAmountPkr < 0) {
    throw new RangeError('grossAmountPkr must be a non-negative integer');
  }
  if (source === BookingSource.WALK_IN) {
    return {
      rateBps: 0,
      commissionAmountPkr: 0,
      netOwnerAmountPkr: grossAmountPkr,
    };
  }
  const commissionAmountPkr = Math.round((grossAmountPkr * rateBps) / 10_000);
  return {
    rateBps,
    commissionAmountPkr,
    netOwnerAmountPkr: grossAmountPkr - commissionAmountPkr,
  };
}
