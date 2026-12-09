'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Wallet,
  XCircle,
} from 'lucide-react';
import { BookingStatus, formatPkr, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface OwnerDashboardStats {
  todayYmd: string;
  pendingApprovals: number;
  todayConfirmed: number;
  activeGrounds: number;
  monthlyGrossPkr: number;
  monthlyVerifiedPaidPkr: number;
  cashBalanceDueAtGroundPkr: number;
  unbilledPlatformFeePkr: number;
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
  customer: { name: string; phone: string; clubName?: string };
  ground: { id: string; name: string; cityName: string };
  paymentProofs: {
    id: string;
    paymentMethod: string;
    transactionId: string | null;
    claimedAmountPkr: number;
    receiptPreviewUrl: string | null;
  }[];
}

export default function OwnerDashboardPage() {
  const { token } = useAuth();
  const [stats, setStats] = useState<OwnerDashboardStats | null>(null);
  const [queue, setQueue] = useState<OwnerBookingRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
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

  async function approve(id: string) {
    if (!token) return;
    setBusyId(id);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ bookingCode: string }>(`/owner/bookings/${id}/approve`, {
        method: 'POST',
        token,
        body: {},
      });
      setMessage(`Booking ${res.bookingCode} verified and confirmed!`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function reject(id: string) {
    if (!token || rejectReason.trim().length < 3) return;
    setBusyId(id);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/owner/bookings/${id}/reject`, {
        method: 'POST',
        token,
        body: { reason: rejectReason.trim() },
      });
      setRejectId(null);
      setRejectReason('');
      setMessage('Booking rejected and slot released immediately.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Rejection failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="Ground Owner Dashboard"
      subtitle="Verify incoming transfer receipts and monitor daily venue operations"
      action={
        <Link href="/owner/bookings">
          <CeButton>Record Walk-In</CeButton>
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
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <CeCard className="p-5">
            <div className="flex items-center justify-between text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
              Pending Receipt Queue
              <Clock className="h-4 w-4 text-[var(--ce-amber)]" />
            </div>
            <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
              {stats.pendingApprovals}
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
              Monthly Gross Revenue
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
            View All Bookings
          </Link>
        </div>

        {queue.length === 0 ? (
          <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
            All caught up — no bookings waiting for payment receipt verification.
          </CeCard>
        ) : (
          queue.map((b) => {
            const proof = b.paymentProofs[0];
            return (
              <CeCard key={b.id} className="p-5">
                <div className="flex flex-col lg:flex-row justify-between gap-5">
                  <div className="space-y-2 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-brand-primary)]">
                        {b.bookingCode}
                      </span>
                      <CeStatusChip label={b.source.replace('_', ' ').toUpperCase()} tone="blue" />
                      <CeStatusChip label="Awaiting Verification" tone="amber" />
                    </div>
                    <div className="font-bold text-sm text-[var(--ce-ink)]">
                      {b.ground.name} ({b.ground.cityName}) · {b.slotDate}
                    </div>
                    <div className="text-xs text-[var(--ce-ink-muted)]">
                      Customer: <strong>{b.customer.name}</strong> ({b.customer.phone})
                      {b.customer.clubName ? ` · Club: ${b.customer.clubName}` : ''}
                    </div>
                    <div className="text-xs">
                      Slot Total: <strong>{formatPkr(b.totalPricePkr)}</strong> · Required Advance:{' '}
                      <strong>{formatPkr(b.requiredAdvancePkr)}</strong>
                    </div>

                    {proof && (
                      <div className="mt-2 rounded-[12px] bg-[var(--ce-bg-alt)] border border-[var(--ce-border)] p-3 text-xs space-y-1">
                        <div>
                          <strong>Method:</strong> {proof.paymentMethod.toUpperCase()} ·{' '}
                          <strong>Claimed:</strong> {formatPkr(proof.claimedAmountPkr)}
                        </div>
                        {proof.transactionId && (
                          <div>
                            <strong>Transaction ID (TID):</strong>{' '}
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
                            className="inline-flex items-center gap-1.5 mt-1 text-[var(--ce-brand-primary)] font-bold hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Inspect Uploaded Payment Receipt
                          </a>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 min-w-[200px] shrink-0">
                    <CeButton disabled={busyId === b.id} onClick={() => void approve(b.id)}>
                      <CheckCircle2 className="h-4 w-4" />
                      {busyId === b.id ? 'Confirming...' : 'Verify & Approve'}
                    </CeButton>
                    <CeButton
                      variant="danger"
                      disabled={busyId === b.id}
                      onClick={() => {
                        setRejectId(b.id);
                        setRejectReason('');
                      }}
                    >
                      <XCircle className="h-4 w-4" />
                      Reject & Release Slot
                    </CeButton>
                  </div>
                </div>

                {rejectId === b.id && (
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
                        disabled={busyId === b.id || rejectReason.trim().length < 3}
                        onClick={() => void reject(b.id)}
                      >
                        Confirm Reject
                      </CeButton>
                      <CeButton variant="soft" onClick={() => setRejectId(null)}>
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
