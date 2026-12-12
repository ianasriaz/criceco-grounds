import { PaymentMethod, PaymentPolicyType } from '@criceco/shared';
import {
  PaymentProofCandidate,
  PaymentVerificationStrategy,
} from '../../application/ports/payment.port';
import { ValidationDomainError } from '../errors/domain.error';

const MANUAL_TRANSFER_METHODS: ReadonlySet<PaymentMethod> = new Set([
  PaymentMethod.JAZZCASH,
  PaymentMethod.EASYPAISA,
  PaymentMethod.RAAST,
  PaymentMethod.BANK_TRANSFER,
]);

export class ManualTransferProofStrategy implements PaymentVerificationStrategy {
  supports(method: PaymentMethod): boolean {
    return MANUAL_TRANSFER_METHODS.has(method);
  }

  validateSubmission(candidate: PaymentProofCandidate): void {
    if (!candidate.transactionId || candidate.transactionId.trim().length < 4) {
      throw new ValidationDomainError(
        'Enter the Transaction ID (TID) from your JazzCash, EasyPaisa, Raast, or Bank transfer.',
      );
    }
    if (!candidate.receiptS3Key || candidate.receiptS3Key.trim().length < 5) {
      throw new ValidationDomainError('Upload a clear screenshot or photo of your transfer receipt.');
    }
    const minRequired = candidate.minimumRequiredAmountPkr ?? candidate.requiredAdvancePkr;
    if (candidate.claimedAmountPkr < minRequired) {
      throw new ValidationDomainError(
        `Transferred amount (PKR ${candidate.claimedAmountPkr.toLocaleString('en-PK')}) is less than the required amount (PKR ${minRequired.toLocaleString('en-PK')}).`,
      );
    }
  }
}

export class PayAtGroundStrategy implements PaymentVerificationStrategy {
  supports(method: PaymentMethod): boolean {
    return method === PaymentMethod.CASH_AT_GROUND;
  }

  validateSubmission(candidate: PaymentProofCandidate): void {
    if (candidate.groundPolicy !== PaymentPolicyType.PAY_AT_GROUND) {
      throw new ValidationDomainError(
        'This ground requires an advance transfer; pay-at-ground is not enabled for this venue.',
      );
    }
  }
}

export class PartnerReferenceStrategy implements PaymentVerificationStrategy {
  supports(method: PaymentMethod): boolean {
    return method === PaymentMethod.PARTNER_VERIFIED;
  }

  validateSubmission(candidate: PaymentProofCandidate): void {
    if (!candidate.transactionId || candidate.transactionId.trim().length < 4) {
      throw new ValidationDomainError('Partner verified submission requires a unique partner reference ID.');
    }
    const minRequired = candidate.minimumRequiredAmountPkr ?? candidate.requiredAdvancePkr;
    if (candidate.claimedAmountPkr < minRequired) {
      throw new ValidationDomainError(
        `Partner payment amount (PKR ${candidate.claimedAmountPkr}) is below required amount (PKR ${minRequired}).`,
      );
    }
  }
}

export class PaymentStrategyRegistry {
  private readonly strategies: readonly PaymentVerificationStrategy[] = [
    new ManualTransferProofStrategy(),
    new PayAtGroundStrategy(),
    new PartnerReferenceStrategy(),
  ];

  validate(candidate: PaymentProofCandidate): void {
    const strategy = this.strategies.find((s) => s.supports(candidate.paymentMethod));
    if (!strategy) {
      throw new ValidationDomainError(`Unsupported payment method: ${candidate.paymentMethod}`);
    }
    strategy.validateSubmission(candidate);
  }
}
