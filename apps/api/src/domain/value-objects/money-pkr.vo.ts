import {
  BookingSource,
  PaymentPolicyType,
  PLATFORM_COMMISSION_BPS,
  calculateCommissionPkr,
  calculateRequiredAdvancePkr,
  formatPkr,
} from '@criceco/shared';
import { ValidationDomainError } from '../errors/domain.error';

/** Immutable integer Pakistani Rupee value object (zero floating-point drift). */
export class MoneyPkr {
  private constructor(public readonly amount: number) {}

  static of(amount: number): MoneyPkr {
    if (!Number.isInteger(amount) || amount < 0) {
      throw new ValidationDomainError(`Amount must be a non-negative integer PKR value, got ${amount}`);
    }
    return new MoneyPkr(amount);
  }

  static zero(): MoneyPkr {
    return new MoneyPkr(0);
  }

  add(other: MoneyPkr): MoneyPkr {
    return MoneyPkr.of(this.amount + other.amount);
  }

  subtract(other: MoneyPkr): MoneyPkr {
    if (other.amount > this.amount) {
      throw new ValidationDomainError('MoneyPkr subtraction cannot result in a negative balance.');
    }
    return MoneyPkr.of(this.amount - other.amount);
  }

  requiredAdvance(policy: PaymentPolicyType, advancePercent: number): MoneyPkr {
    return MoneyPkr.of(calculateRequiredAdvancePkr(this.amount, policy, advancePercent));
  }

  commission(source: BookingSource, rateBps: number = PLATFORM_COMMISSION_BPS) {
    const result = calculateCommissionPkr(this.amount, source, rateBps);
    return {
      rateBps: result.rateBps,
      commission: MoneyPkr.of(result.commissionAmountPkr),
      netOwner: MoneyPkr.of(result.netOwnerAmountPkr),
    };
  }

  format(): string {
    return formatPkr(this.amount);
  }
}
