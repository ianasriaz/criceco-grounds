import { BookingStatus } from '@criceco/shared';
import { InvalidStateTransitionError } from '../errors/domain.error';

const ALLOWED_TRANSITIONS: Record<BookingStatus, ReadonlySet<BookingStatus>> = {
  [BookingStatus.HELD]: new Set([
    BookingStatus.PENDING_OWNER_APPROVAL,
    BookingStatus.EXPIRED,
    BookingStatus.CANCELLED,
  ]),
  [BookingStatus.PENDING_OWNER_APPROVAL]: new Set([
    BookingStatus.CONFIRMED,
    BookingStatus.REJECTED,
    BookingStatus.CANCELLED,
  ]),
  [BookingStatus.CONFIRMED]: new Set([
    BookingStatus.COMPLETED,
    BookingStatus.CANCELLED,
  ]),
  [BookingStatus.REJECTED]: new Set(),
  [BookingStatus.EXPIRED]: new Set(),
  [BookingStatus.CANCELLED]: new Set(),
  [BookingStatus.COMPLETED]: new Set(),
};

export function assertBookingTransition(from: BookingStatus, to: BookingStatus): void {
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new InvalidStateTransitionError(from, to);
  }
}

export function isActiveSlotBlockingStatus(status: BookingStatus): boolean {
  return (
    status === BookingStatus.HELD ||
    status === BookingStatus.PENDING_OWNER_APPROVAL ||
    status === BookingStatus.CONFIRMED
  );
}
