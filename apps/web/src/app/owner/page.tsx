'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  RotateCcw,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { BookingStatus, formatPkr, ProofVerificationStatus, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface OwnerDashboardStats {
  todayYmd: string;
  pendingApprovals: number;
  pendingRefunds: number;
  todayConfirmed: number;
  activeGrounds: number;
  monthlyGrossPkr: number;
  monthlyVerifiedPaidPkr: number;
  cashBalanceDueAtGroundPkr: number;
  unbilledPlatformFeePkr: number;
}

interface ActorInfo {
  name: string;
  role: string;
  clubName?: string;
}

interface PaymentProofItem {
  id: string;
  payerRef: string | null;
  payerClubName: string | null;
  paymentStage: string;
  paymentMethod: string;
  transactionId: string | null;
  claimedAmountPkr: number;
  verificationStatus: string;
  actor: ActorInfo | null;
  receiptPreviewUrl: string | null;
}

interface OwnerBookingRow {
  id: string;
  bookingCode: string;
  source: string;
  status: BookingStatus;
  slotDate: string;
  totalPricePkr: number;
  requiredAdvancePkr: number;
  verifiedPaidPkr: number;
  balanceDuePkr: number;
  expectedPayersCount: number;
  holdActor: ActorInfo | null;
  customer: { name: string; phone: string; clubName?: string; opponentClubName?: string };
  ground: { id: string; name: string; cityName: string };
  paymentProofs: PaymentProofItem[];
}

export default function OwnerDashboardPage() {
  const { token } = useAuth();
  const [stats, setStats] = useState<OwnerDashboardStats | null>(null);
  const [queue, setQueue] = useState<OwnerBookingRow[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<{ bookingId: string; proofId?: string } | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [dash, pending] = await Promise.all([
        apiFetch<OwnerDashboardStats>('/owner/dashboard', { token }),
        apiFetch<{ items: OwnerBookingRow[] }>(
          `/owner/bookings?status=${BookingStatus.PENDING_OWNER_APPROVAL}`,
          { token },
        ),
      ]);
      setStats(dash);
      setQueue(pending.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load dashboard.');
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function approve(bookingId: string, proofId?: string) {
    if (!token) return;
    const key = proofId ? `${bookingId}:${proofId}` : bookingId;
    setBusyKey(key);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ bookingCode: string; confirmed: boolean }>(
        `/owner/bookings/${bookingId}/approve`,
        {
          method: 'POST',
          token,
          body: proofId ? { proofId } : {},
        },
      );
      setMessage(
        res.confirmed
          ? `Booking ${res.bookingCode} verified and confirmed!`
          : `Payment verified for ${res.bookingCode}. Waiting on remaining club proof verification.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Approval failed.');
    } finally {
      setBusyKey(null);
    }
  }

  async function reject() {
    if (!token || !rejectTarget || rejectReason.trim().length < 3) return;
    setBusyKey(rejectTarget.bookingId);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/owner/bookings/${rejectTarget.bookingId}/reject`, {
        method: 'POST',
        token,
        body: {
          reason: rejectReason.trim(),
          ...(rejectTarget.proofId ? { proofId: rejectTarget.proofId } : {}),
        },
      });
      setRejectTarget(null);
      setRejectReason('');
      setMessage('Booking rejected, slot released, and any already-verified payer queued for refund.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Rejection failed.');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="Ground Owner Dashboard"
      subtitle="Verify incoming transfer receipts, inspect acting club members, and monitor daily venue operations"
      action={
        <Link href="/owner/bookings">
          <CeButton>Bookings &amp; Refunds</CeButton>
        </Link>
      }
    >
      {message && (
        <div className="mb-4 rounded-[12px] bg-[var(--ce-mint)] border border-[var(--ce-mint-2)] px-4 py-3 text-xs font-bold text-[var(--ce-brand-primary)]">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      {stats && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
          <CeCard className="p-5">
            <div className="flex items-center justify-between text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
              Pending Receipts
              <Clock className="h-4 w-4 text-[var(--ce-amber)]" />
            </div>
            <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
              {stats.pendingApprovals}
            </div>
          </CeCard>
          <CeCard className="p-5">
            <div className="flex items-center justify-between text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
              Pending Refunds
              <RotateCcw className="h-4 w-4 text-[#C43B2F]" />
            </div>
            <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
              {stats.pendingRefunds}
            </div>
          </CeCard>
          <CeCard className="p-5">
            <div className="flex items-center justify-between text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
              Today&apos;s Matches
              <CalendarCheck className="h-4 w-4 text-[var(--ce-brand-primary)]" />
            </div>
            <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
              {stats.todayConfirmed}
            </div>
          </CeCard>
          <CeCard className="p-5">
            <div className="flex items-center justify-between text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
              Monthly Gross
              <Wallet className="h-4 w-4 text-[var(--ce-brand-primary)]" />
            </div>
            <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular text-[var(--ce-brand-primary)]">
              {formatPkr(stats.monthlyGrossPkr)}
            </div>
          </CeCard>
          <CeCard className="p-5">
            <div className="flex items-center justify-between text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
              Cash Balance Due
              <Wallet className="h-4 w-4 text-[var(--ce-amber)]" />
            </div>
            <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
              {formatPkr(stats.cashBalanceDueAtGroundPkr)}
            </div>
          </CeCard>
        </div>
      )}

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
            Receipt Verification Queue ({queue.length})
          </h2>
          <Link
            href="/owner/bookings"
            className="text-xs font-bold text-[var(--ce-brand-primary)] hover:underline"
          >
            View All Bookings &amp; Refunds
          </Link>
        </div>

        {queue.length === 0 ? (
          <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
            All caught up — no bookings waiting for payment receipt verification.
          </CeCard>
        ) : (
          queue.map((b) => {
            const advanceProofs = b.paymentProofs.filter((p) => p.paymentStage === 'advance');
            const isSplit = b.expectedPayersCount > 1 || advanceProofs.length > 1;
            return (
              <CeCard key={b.id} className="p-5">
                <div className="flex flex-col lg:flex-row justify-between gap-5">
                  <div className="space-y-2 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-brand-primary)]">
                        {b.bookingCode}
                      </span>
                      <CeStatusChip label={b.source.replace('_', ' ').toUpperCase()} tone="blue" />
                      {isSplit && (
                        <CeStatusChip
                          label={`SPLIT MATCH (${b.expectedPayersCount} CLUBS)`}
                          tone="neutral"
                        />
                      )}
                      <CeStatusChip label="Awaiting Verification" tone="amber" />
                    </div>
                    <div className="font-bold text-sm text-[var(--ce-ink)]">
                      {b.ground.name} ({b.ground.cityName}) · {b.slotDate}
                    </div>
                    <div className="text-xs text-[var(--ce-ink-muted)]">
                      Customer: <strong>{b.customer.name}</strong> ({b.customer.phone})
                      {b.customer.clubName ? ` · Club: ${b.customer.clubName}` : ''}
                      {b.customer.opponentClubName ? ` vs ${b.customer.opponentClubName}` : ''}
                    </div>
                    {b.holdActor && (
                      <div className="inline-flex items-center gap-1.5 text-xs text-[var(--ce-brand-primary)] bg-[var(--ce-mint)] px-2.5 py-1 rounded-md font-semibold">
                        <UserCheck className="h-3.5 w-3.5" />
                        Hold Created By: {b.holdActor.name} ({b.holdActor.role}
                        {b.holdActor.clubName ? ` · ${b.holdActor.clubName}` : ''})
                      </div>
                    )}
                    <div className="text-xs">
                      Slot Total: <strong>{formatPkr(b.totalPricePkr)}</strong> · Required Advance:{' '}
                      <strong>{formatPkr(b.requiredAdvancePkr)}</strong> · Verified So Far:{' '}
                      <strong>{formatPkr(b.verifiedPaidPkr)}</strong>
                    </div>

                    <div className="mt-2 grid sm:grid-cols-2 gap-3">
                      {advanceProofs.map((proof, idx) => (
                        <div
                          key={proof.id}
                          className="rounded-[12px] bg-[var(--ce-bg-alt)] border border-[var(--ce-border)] p-3 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[var(--ce-ink)]">
                              {proof.payerClubName || proof.payerRef || `Payment #${idx + 1}`}
                            </span>
                            <CeStatusChip
                              label={proof.verificationStatus.toUpperCase()}
                              tone={
                                proof.verificationStatus === ProofVerificationStatus.VERIFIED
                                  ? 'green'
                                  : proof.verificationStatus === ProofVerificationStatus.REJECTED
                                    ? 'red'
                                    : 'amber'
                              }
                            />
                          </div>
                          <div>
                            <strong>Method:</strong> {proof.paymentMethod.toUpperCase()} ·{' '}
                            <strong>Claimed:</strong> {formatPkr(proof.claimedAmountPkr)}
                          </div>
                          {proof.actor && (
                            <div className="text-[11px] text-[var(--ce-ink-muted)]">
                              Submitted By: <strong>{proof.actor.name}</strong> ({proof.actor.role}
                              {proof.actor.clubName ? ` · ${proof.actor.clubName}` : ''})
                            </div>
                          )}
                          {proof.transactionId && (
                            <div>
                              <strong>TID:</strong>{' '}
                              <code className="bg-white px-1.5 py-0.5 rounded font-mono font-bold">
                                {proof.transactionId}
                              </code>
                            </div>
                          )}
                          {proof.receiptPreviewUrl && (
                            <a
                              href={proof.receiptPreviewUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 text-[var(--ce-brand-primary)] font-bold hover:underline"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Inspect Receipt
                            </a>
                          )}
                          {isSplit && proof.verificationStatus === ProofVerificationStatus.PENDING && (
                            <div className="pt-1.5 flex gap-2">
                              <CeButton
                                dense
                                disabled={busyKey === `${b.id}:${proof.id}`}
                                onClick={() => void approve(b.id, proof.id)}
                              >
                                Verify Share
                              </CeButton>
                              <CeButton
                                dense
                                variant="danger"
                                disabled={busyKey === b.id}
                                onClick={() => {
                                  setRejectTarget({ bookingId: b.id, proofId: proof.id });
                                  setRejectReason('');
                                }}
                              >
                                Reject Share
                              </CeButton>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 min-w-[205px] shrink-0">
                    <CeButton disabled={busyKey === b.id} onClick={() => void approve(b.id)}>
                      <CheckCircle2 className="h-4 w-4" />
                      {busyKey === b.id
                        ? 'Confirming...'
                        : isSplit
                          ? 'Verify All & Confirm'
                          : 'Verify & Approve'}
                    </CeButton>
                    <CeButton
                      variant="danger"
                      disabled={busyKey === b.id}
                      onClick={() => {
                        setRejectTarget({ bookingId: b.id });
                        setRejectReason('');
                      }}
                    >
                      <XCircle className="h-4 w-4" />
                      Reject &amp; Release Slot
                    </CeButton>
                  </div>
                </div>

                {rejectTarget?.bookingId === b.id && (
                  <div className="mt-4 pt-4 border-t border-[var(--ce-hairline)] space-y-2.5">
                    <textarea
                      rows={2}
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Reason for rejecting (e.g. transfer not received in JazzCash account)..."
                      className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                    />
                    <div className="flex gap-2">
                      <CeButton
                        variant="danger"
                        disabled={busyKey === b.id || rejectReason.trim().length < 3}
                        onClick={() => void reject()}
                      >
                        Confirm Reject
                      </CeButton>
                      <CeButton variant="soft" onClick={() => setRejectTarget(null)}>
                        Cancel
                      </CeButton>
                    </div>
                  </div>
                )}
              </CeCard>
            );
          })
        )}
      </div>
    </CePortalShell>
  );
}
