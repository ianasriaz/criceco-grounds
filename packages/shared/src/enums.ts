export enum UserRole {
  ADMIN = 'admin',
  GROUND_OWNER = 'ground_owner',
}

export enum ApplicationStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum OwnerStatus {
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
}

export enum GroundStatus {
  DRAFT = 'draft',
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
}

export enum PitchType {
  TURF = 'turf',
  CEMENT = 'cement',
  ASTRO = 'astro',
  MATTING = 'matting',
}

export enum PaymentPolicyType {
  FULL_ADVANCE = 'full_advance',
  PARTIAL_ADVANCE = 'partial_advance',
  PAY_AT_GROUND = 'pay_at_ground',
}

export enum PaymentMethod {
  JAZZCASH = 'jazzcash',
  EASYPAISA = 'easypaisa',
  RAAST = 'raast',
  BANK_TRANSFER = 'bank_transfer',
  CASH_AT_GROUND = 'cash_at_ground',
  PARTNER_VERIFIED = 'partner_verified',
}

export enum PaymentStatus {
  UNPAID = 'unpaid',
  PROOF_SUBMITTED = 'proof_submitted',
  PARTIAL_VERIFIED = 'partial_verified',
  FULLY_PAID = 'fully_paid',
  PAY_AT_GROUND = 'pay_at_ground',
  REJECTED = 'rejected',
  REFUNDED = 'refunded',
}

export enum ProofVerificationStatus {
  PENDING = 'pending',
  VERIFIED = 'verified',
  REJECTED = 'rejected',
  VOIDED = 'voided',
}

export enum PaymentStage {
  ADVANCE = 'advance',
  BALANCE = 'balance',
}

export enum RefundStatus {
  PENDING = 'pending',
  INITIATED = 'initiated',
  COMPLETED = 'completed',
  DISPUTED = 'disputed',
}

export enum BookingCancelledBy {
  PARTNER = 'partner',
  OWNER = 'owner',
  ADMIN = 'admin',
}

export enum BookingSource {
  WEB_DIRECT = 'web_direct',
  CRICECO_APP = 'criceco_app',
  WALK_IN = 'walk_in',
}

export enum BookingStatus {
  HELD = 'held',
  PENDING_OWNER_APPROVAL = 'pending_owner_approval',
  CONFIRMED = 'confirmed',
  REJECTED = 'rejected',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
  COMPLETED = 'completed',
}

export enum SlotOverrideType {
  BLOCKED = 'blocked',
  MAINTENANCE = 'maintenance',
  SPECIAL_PRICE = 'special_price',
}

export enum SlotAvailabilityStatus {
  OPEN = 'open',
  HELD = 'held',
  BOOKED = 'booked',
  BLOCKED = 'blocked',
  PASSED = 'passed',
}

export enum DayAvailabilityStatus {
  AVAILABLE = 'available',
  PARTIAL = 'partial',
  FULL = 'full',
}

export enum CommissionSettlementStatus {
  UNBILLED = 'unbilled',
  INVOICED = 'invoiced',
  PAID = 'paid',
  VOIDED = 'voided',
}

export enum ApiClientStatus {
  ACTIVE = 'active',
  REVOKED = 'revoked',
}
