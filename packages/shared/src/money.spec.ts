import { describe, expect, it } from 'vitest';
import {
  BookingSource,
  PaymentPolicyType,
  calculateCommissionPkr,
  calculateRequiredAdvancePkr,
  formatPkr,
} from './index';

describe('@criceco/shared money & policy calculations', () => {
  it('formats integer PKR cleanly', () => {
    expect(formatPkr(6200)).toBe('Rs 6,200');
    expect(formatPkr(0)).toBe('Rs 0');
  });

  it('calculates required advance for all payment policies', () => {
    expect(calculateRequiredAdvancePkr(10000, PaymentPolicyType.FULL_ADVANCE, 30)).toBe(10000);
    expect(calculateRequiredAdvancePkr(10000, PaymentPolicyType.PARTIAL_ADVANCE, 30)).toBe(3000);
    expect(calculateRequiredAdvancePkr(10000, PaymentPolicyType.PAY_AT_GROUND, 50)).toBe(0);
  });

  it('charges 5% commission for web/app bookings and 0% for walk-ins', () => {
    expect(calculateCommissionPkr(10000, BookingSource.CRICECO_APP)).toEqual({
      rateBps: 500,
      commissionAmountPkr: 500,
      netOwnerAmountPkr: 9500,
    });
    expect(calculateCommissionPkr(10000, BookingSource.WEB_DIRECT)).toEqual({
      rateBps: 500,
      commissionAmountPkr: 500,
      netOwnerAmountPkr: 9500,
    });
    expect(calculateCommissionPkr(10000, BookingSource.WALK_IN)).toEqual({
      rateBps: 0,
      commissionAmountPkr: 0,
      netOwnerAmountPkr: 10000,
    });
  });
});
