import { PaymentMethod, PaymentPolicyType } from '@criceco/shared';

export interface PaymentProofCandidate {
  paymentMethod: PaymentMethod;
  transactionId?: string;
  receiptS3Key?: string;
  claimedAmountPkr: number;
  requiredAdvancePkr: number;
  groundPolicy: PaymentPolicyType;
}

/**
 * Strategy Pattern port for payment verification.
 * Active: ManualTransferProofStrategy (JazzCash/EasyPaisa/Raast/Bank), PayAtGroundStrategy, PartnerReferenceStrategy.
 * Future: OnlineGatewayStrategy (PayFast / Safepay / Stripe) plugs in with zero domain rewrites.
 */
export interface PaymentVerificationStrategy {
  supports(method: PaymentMethod): boolean;
  validateSubmission(candidate: PaymentProofCandidate): void;
}
