import { describe, expect, it } from 'vitest';
import { BookingSource, BookingStatus, PaymentPolicyType } from '@criceco/shared';
import { MoneyPkr } from '../value-objects/money-pkr.vo';
import { generateApplicationTrackingCode, generateBookingCode } from '../value-objects/booking-code.vo';
import { assertBookingTransition, isActiveSlotBlockingStatus } from '../policies/booking-state.policy';
import { InvalidStateTransitionError, ValidationDomainError } from '../errors/domain.error';

describe('API Domain Layer (Clean Architecture)', () => {
  it('enforces integer non-negative PKR invariants', () => {
    expect(() => MoneyPkr.of(-100)).toThrow(ValidationDomainError);
    expect(() => MoneyPkr.of(12.5)).toThrow(ValidationDomainError);
    const total = MoneyPkr.of(12000);
    expect(total.requiredAdvance(PaymentPolicyType.PARTIAL_ADVANCE, 30).amount).toBe(3600);
    expect(total.requiredAdvance(PaymentPolicyType.FULL_ADVANCE, 30).amount).toBe(12000);
    expect(total.requiredAdvance(PaymentPolicyType.PAY_AT_GROUND, 30).amount).toBe(0);
    expect(total.commission(BookingSource.CRICECO_APP).commission.amount).toBe(600);
    expect(total.commission(BookingSource.WALK_IN).commission.amount).toBe(0);
  });

  it('generates collision-resistant unambiguous codes', () => {
    expect(generateBookingCode()).toMatch(/^CEG-[A-HJ-NP-Z2-9]{6}$/);
    expect(generateApplicationTrackingCode()).toMatch(/^APP-[A-HJ-NP-Z2-9]{6}$/);
  });

  it('enforces the Escrow-First Manual Owner Approval booking state machine', () => {
    expect(() => assertBookingTransition(BookingStatus.HELD, BookingStatus.PENDING_OWNER_APPROVAL)).not.toThrow();
    expect(() => assertBookingTransition(BookingStatus.PENDING_OWNER_APPROVAL, BookingStatus.CONFIRMED)).not.toThrow();
    expect(() => assertBookingTransition(BookingStatus.PENDING_OWNER_APPROVAL, BookingStatus.REJECTED)).not.toThrow();
    expect(() => assertBookingTransition(BookingStatus.HELD, BookingStatus.CONFIRMED)).toThrow(
      InvalidStateTransitionError,
    );
    expect(() => assertBookingTransition(BookingStatus.REJECTED, BookingStatus.CONFIRMED)).toThrow(
      InvalidStateTransitionError,
    );

    expect(isActiveSlotBlockingStatus(BookingStatus.HELD)).toBe(true);
    expect(isActiveSlotBlockingStatus(BookingStatus.PENDING_OWNER_APPROVAL)).toBe(true);
    expect(isActiveSlotBlockingStatus(BookingStatus.CONFIRMED)).toBe(true);
    expect(isActiveSlotBlockingStatus(BookingStatus.REJECTED)).toBe(false);
    expect(isActiveSlotBlockingStatus(BookingStatus.EXPIRED)).toBe(false);
  });
});
