/**
 * Pure domain errors — zero HTTP or framework coupling.
 * Mapped to HTTP status codes in interfaces/http/filters/domain-exception.filter.ts.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;
  abstract readonly httpStatus: number;

  constructor(
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class ValidationDomainError extends DomainError {
  readonly code = 'VALIDATION_ERROR';
  readonly httpStatus = 400;
}

export class UnauthorizedDomainError extends DomainError {
  readonly code = 'UNAUTHORIZED';
  readonly httpStatus = 401;
}

export class ForbiddenDomainError extends DomainError {
  readonly code = 'FORBIDDEN';
  readonly httpStatus = 403;
}

export class EntityNotFoundError extends DomainError {
  readonly code = 'NOT_FOUND';
  readonly httpStatus = 404;
}

export class SlotConflictError extends DomainError {
  readonly code = 'SLOT_CONFLICT';
  readonly httpStatus = 409;

  constructor(message = 'This time slot is already held or booked on this ground.') {
    super(message);
  }
}

export class DuplicateTransactionIdError extends DomainError {
  readonly code = 'DUPLICATE_TRANSACTION_ID';
  readonly httpStatus = 409;

  constructor(message = 'This payment Transaction ID has already been submitted for another booking.') {
    super(message);
  }
}

export class HoldExpiredError extends DomainError {
  readonly code = 'HOLD_EXPIRED';
  readonly httpStatus = 422;

  constructor(message = 'Your 30-minute slot reservation has expired. Please select a slot again.') {
    super(message);
  }
}

export class InvalidStateTransitionError extends DomainError {
  readonly code = 'INVALID_STATE_TRANSITION';
  readonly httpStatus = 422;

  constructor(from: string, to: string) {
    super(`Cannot transition booking from "${from}" to "${to}".`, { from, to });
  }
}

export class IdempotencyConflictError extends DomainError {
  readonly code = 'IDEMPOTENCY_CONFLICT';
  readonly httpStatus = 409;

  constructor(message = 'This Idempotency-Key was already used with a different request payload.') {
    super(message);
  }
}

export class RateLimitExceededError extends DomainError {
  readonly code = 'RATE_LIMITED';
  readonly httpStatus = 429;

  constructor(retryAfterSeconds: number) {
    super(`Too many requests. Please retry after ${retryAfterSeconds} seconds.`, {
      retryAfterSeconds,
    });
  }
}
