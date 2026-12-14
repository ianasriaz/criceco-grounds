import { BookingCancelledBy, BookingStatus } from '@criceco/shared';

export const LATE_CANCEL_CUTOFF_HOURS = 24;
export const LATE_CANCEL_FEE_PERCENT = 20;

export interface PaidProofShareInput {
  proofId: string;
  payerRef: string | null;
  payerClubName: string | null;
  paidAmountPkr: number;
}

export interface PerPayerRefundQuote {
  proofId: string;
  payerRef: string | null;
  payerClubName: string | null;
  paidAmountPkr: number;
  cancellationFeePkr: number;
  netRefundPkr: number;
}

export interface CancellationQuoteResult {
  policyCode: 'FREE_CANCEL_24H_OR_UNCONFIRMED' | 'LATE_CANCEL_20PCT_UNDER_24H' | 'OWNER_OR_ADMIN_ZERO_FEE';
  hoursUntilSlotStart: number;
  feePercentApplied: number;
  totalPaidPkr: number;
  totalCancellationFeePkr: number;
  totalNetRefundPkr: number;
  perPayerBreakdown: PerPayerRefundQuote[];
}

/**
 * Option A Cancellation Fee Policy:
 * - Owner/Admin cancellation, or cancelling while held/pending_owner_approval: 0% fee (full refund).
 * - Partner cancellation of a CONFIRMED booking >= 24h before slotStart: 0% fee (full refund).
 * - Partner cancellation of a CONFIRMED booking < 24h before slotStart:
 *   20% of totalPricePkr (capped at totalPaidPkr), split 50/50 across paying clubs with any odd PKR 1
 *   assigned to the original challenger (index 0, matching paymentShares[0] order).
 */
export function calculateCancellationQuote(params: {
  bookingStatus: BookingStatus;
  cancelledBy: BookingCancelledBy;
  totalPricePkr: number;
  slotStart: Date;
  now: Date;
  paidProofs: readonly PaidProofShareInput[];
  challengerPayerRef?: string | null;
}): CancellationQuoteResult {
  const msUntilStart = params.slotStart.getTime() - params.now.getTime();
  const hoursUntilSlotStart = Number((msUntilStart / (60 * 60 * 1000)).toFixed(2));
  const totalPaidPkr = params.paidProofs.reduce((s, p) => s + p.paidAmountPkr, 0);

  // Order proofs so challenger (paymentShares[0]) is first for odd-rupee allocation
  const ordered = [...params.paidProofs].sort((a, b) => {
    if (!params.challengerPayerRef) return 0;
    const normChallenger = params.challengerPayerRef.trim().toLowerCase();
    const aIsChallenger = a.payerRef?.trim().toLowerCase() === normChallenger ? 0 : 1;
    const bIsChallenger = b.payerRef?.trim().toLowerCase() === normChallenger ? 0 : 1;
    return aIsChallenger - bIsChallenger;
  });

  if (params.cancelledBy !== BookingCancelledBy.PARTNER) {
    return {
      policyCode: 'OWNER_OR_ADMIN_ZERO_FEE',
      hoursUntilSlotStart,
      feePercentApplied: 0,
      totalPaidPkr,
      totalCancellationFeePkr: 0,
      totalNetRefundPkr: totalPaidPkr,
      perPayerBreakdown: ordered.map((p) => ({
        ...p,
        cancellationFeePkr: 0,
        netRefundPkr: p.paidAmountPkr,
      })),
    };
  }

  const isConfirmed = params.bookingStatus === BookingStatus.CONFIRMED;
  const isLateCancel = isConfirmed && msUntilStart < LATE_CANCEL_CUTOFF_HOURS * 60 * 60 * 1000;

  if (!isLateCancel || totalPaidPkr === 0 || ordered.length === 0) {
    return {
      policyCode: 'FREE_CANCEL_24H_OR_UNCONFIRMED',
      hoursUntilSlotStart,
      feePercentApplied: 0,
      totalPaidPkr,
      totalCancellationFeePkr: 0,
      totalNetRefundPkr: totalPaidPkr,
      perPayerBreakdown: ordered.map((p) => ({
        ...p,
        cancellationFeePkr: 0,
        netRefundPkr: p.paidAmountPkr,
      })),
    };
  }

  const rawFee = Math.round((params.totalPricePkr * LATE_CANCEL_FEE_PERCENT) / 100);
  const cappedTotalFee = Math.min(totalPaidPkr, rawFee);

  // Split total cancellation fee equally across payers; any remainder (odd PKR 1) goes to index 0 (challenger)
  const count = ordered.length;
  const baseShare = Math.floor(cappedTotalFee / count);
  const remainder = cappedTotalFee - baseShare * count;

  let unallocatedFee = 0;
  const initial = ordered.map((p, idx) => {
    const desired = baseShare + (idx === 0 ? remainder : 0);
    const fee = Math.min(p.paidAmountPkr, desired);
    if (desired > fee) unallocatedFee += desired - fee;
    return { ...p, cancellationFeePkr: fee };
  });

  // If one payer had paid less than their share of the fee, absorb remaining fee from other payers
  if (unallocatedFee > 0) {
    for (const item of initial) {
      if (unallocatedFee <= 0) break;
      const room = item.paidAmountPkr - item.cancellationFeePkr;
      if (room > 0) {
        const extra = Math.min(room, unallocatedFee);
        item.cancellationFeePkr += extra;
        unallocatedFee -= extra;
      }
    }
  }

  const perPayerBreakdown: PerPayerRefundQuote[] = initial.map((item) => ({
    ...item,
    netRefundPkr: Math.max(0, item.paidAmountPkr - item.cancellationFeePkr),
  }));

  const totalCancellationFeePkr = perPayerBreakdown.reduce((s, x) => s + x.cancellationFeePkr, 0);
  const totalNetRefundPkr = perPayerBreakdown.reduce((s, x) => s + x.netRefundPkr, 0);

  return {
    policyCode: 'LATE_CANCEL_20PCT_UNDER_24H',
    hoursUntilSlotStart,
    feePercentApplied: LATE_CANCEL_FEE_PERCENT,
    totalPaidPkr,
    totalCancellationFeePkr,
    totalNetRefundPkr,
    perPayerBreakdown,
  };
}

/**
 * Splits a positive integer amount 50/50 across N payers with any remainder (odd PKR 1)
 * allocated to payer index 0 (original challenger).
 */
export function splitPkrWithChallengerOddRupee(totalPkr: number, count: number): number[] {
  if (count <= 1) return [totalPkr];
  const base = Math.floor(totalPkr / count);
  const remainder = totalPkr - base * count;
  return Array.from({ length: count }, (_, idx) => base + (idx === 0 ? remainder : 0));
}
