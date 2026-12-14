'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, Ban, ExternalLink, Plus, RotateCcw, UserCheck } from 'lucide-react';
import { BookingStatus, formatPkr, RefundStatus, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface GroundOption {
  id: string;
  name: string;
}

interface ActorInfo {
  name: string;
  role: string;
  clubName?: string;
}

interface PaymentShareItem {
  payerRef: string;
  clubName: string;
  expectedAdvancePkr: number;
  expectedBalancePkr?: number;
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

interface BookingRow {
  id: string;
  bookingCode: string;
  source: string;
  status: BookingStatus;
  paymentStatus: string;
  slotDate: string;
  totalPricePkr: number;
  verifiedPaidPkr: number;
  balanceDuePkr: number;
  expectedPayersCount: number;
  paymentShares: PaymentShareItem[] | null;
  cancelledBy: string | null;
  cancellationReason: string | null;
  holdActor: ActorInfo | null;
  cancelledByActor: ActorInfo | null;
  customer: { name: string; phone: string; clubName?: string; opponentClubName?: string };
  ground: { id: string; name: string };
  paymentProofs: PaymentProofItem[];
}

interface RefundRow {
  id: string;
  bookingCode: string;
  groundName: string;
  slotDate: string;
  payerRef: string | null;
  payerClubName: string | null;
  amountPkr: number;
  cancellationFeePkr: number;
  netRefundPkr: number;
  status: RefundStatus;
  reason: string;
  refundTransactionId: string | null;
  customer: { name: string; phone: string };
}

export default function OwnerBookingsPage() {
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState<'bookings' | 'refunds'>('bookings');
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [grounds, setGrounds] = useState<GroundOption[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Owner cancel modal state
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Partial / per-club balance collection state
  const [balanceTargetId, setBalanceTargetId] = useState<string | null>(null);
  const [balanceAmount, setBalanceAmount] = useState<number>(0);
  const [balancePayerRef, setBalancePayerRef] = useState('');

  // Refund completion state
  const [refundCompleteId, setRefundCompleteId] = useState<string | null>(null);
  const [refundTid, setRefundTid] = useState('');

  // Walk-in form state
  const [groundId, setGroundId] = useState('');
  const [slotDate, setSlotDate] = useState('');
  const [startTime, setStartTime] = useState('06:00');
  const [endTime, setEndTime] = useState('09:00');
  const [pricePkr, setPricePkr] = useState(12000);
  const [paidNowPkr, setPaidNowPkr] = useState(0);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const qs = statusFilter ? `?status=${statusFilter}` : '';
      const [bRes, gRes, rRes] = await Promise.all([
        apiFetch<{ items: BookingRow[] }>(`/owner/bookings${qs}`, { token }),
        apiFetch<{ items: GroundOption[] }>('/owner/grounds', { token }),
        apiFetch<{ items: RefundRow[] }>('/owner/refunds', { token }),
      ]);
      setBookings(bRes.items);
      setGrounds(gRes.items);
      setRefunds(rRes.items);
      if (!groundId && gRes.items[0]) setGroundId(gRes.items[0].id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load bookings.');
    }
  }, [token, statusFilter, groundId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function recordWalkIn(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !groundId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ bookingCode: string }>('/owner/bookings/walk-in', {
        method: 'POST',
        token,
        body: {
          groundId,
          slotDate,
          startTime,
          endTime,
          pricePkr,
          paidNowPkr,
          customer: { name: custName, phone: custPhone },
        },
      });
      setMessage(`Walk-in ${res.bookingCode} confirmed (0% fee) — slot locked across all channels.`);
      setShowWalkIn(false);
      setCustName('');
      setCustPhone('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create walk-in booking.');
    } finally {
      setBusy(false);
    }
  }

  async function collectBalance(id: string, partial?: { payerRef: string; amountPkr?: number }) {
    if (!token) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ balanceDuePkr: number; collectedAmountPkr: number }>(
        `/owner/bookings/${id}/collect-balance`,
        {
          method: 'POST',
          token,
          body: partial
            ? {
                payerRef: partial.payerRef.trim(),
                ...(partial.amountPkr !== undefined ? { amountPkr: partial.amountPkr } : {}),
              }
            : {},
        },
      );
      setBalanceTargetId(null);
      setBalancePayerRef('');
      setMessage(
        res.balanceDuePkr === 0
          ? 'Match-day balance fully collected and booking marked completed.'
          : `Collected ${formatPkr(res.collectedAmountPkr)}. Remaining balance due: ${formatPkr(res.balanceDuePkr)}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  }

  async function ownerCancelBooking(id: string) {
    if (!token || cancelReason.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ bookingCode: string; refundsCreatedCount: number }>(
        `/owner/bookings/${id}/cancel`,
        {
          method: 'POST',
          token,
          body: { reason: cancelReason.trim() },
        },
      );
      setCancelId(null);
      setCancelReason('');
      setMessage(
        `Booking ${res.bookingCode} cancelled by owner.${
          res.refundsCreatedCount > 0
            ? ` ${res.refundsCreatedCount} refund item(s) added to the Refunds tab.`
            : ''
        }`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not cancel booking.');
    } finally {
      setBusy(false);
    }
  }

  async function updateRefundStatus(
    refundId: string,
    status: RefundStatus,
    refundTransactionId?: string,
  ) {
    if (!token) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/owner/refunds/${refundId}`, {
        method: 'PATCH',
        token,
        body: {
          status,
          ...(refundTransactionId?.trim()
            ? { refundTransactionId: refundTransactionId.trim() }
            : {}),
        },
      });
      setRefundCompleteId(null);
      setRefundTid('');
      setMessage(`Refund status updated to ${status.toUpperCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update refund.');
    } finally {
      setBusy(false);
    }
  }

  const openRefundsCount = refunds.filter(
    (r) => r.status === RefundStatus.PENDING || r.status === RefundStatus.INITIATED,
  ).length;

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="Bookings, Refunds & Walk-Ins"
      subtitle="Manage reservations, match-day balance collection, owner cancellations, and manual refunds"
      action={
        <CeButton onClick={() => setShowWalkIn((v) => !v)}>
          <Plus className="h-4 w-4" />
          {showWalkIn ? 'Close Walk-In Form' : 'Record Walk-In'}
        </CeButton>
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

      {showWalkIn && (
        <CeCard className="p-6 mb-6">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
            Record Offline Walk-In Booking (0% Commission)
          </h2>
          <form onSubmit={recordWalkIn} className="mt-4 grid sm:grid-cols-3 gap-3">
            <select
              required
              value={groundId}
              onChange={(e) => setGroundId(e.target.value)}
              className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm bg-white"
            >
              {grounds.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              required
              value={slotDate}
              onChange={(e) => setSlotDate(e.target.value)}
              className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-2.5 py-2 text-sm"
              />
              <input
                type="time"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-2.5 py-2 text-sm"
              />
            </div>
            <input
              type="text"
              required
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              placeholder="Captain Name"
              className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
            />
            <input
              type="tel"
              required
              value={custPhone}
              onChange={(e) => setCustPhone(e.target.value)}
              placeholder="Mobile (0300-1234567)"
              className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={500}
                value={pricePkr}
                onChange={(e) => setPricePkr(Number(e.target.value))}
                placeholder="Total PKR"
                className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-2.5 py-2 text-sm"
              />
              <input
                type="number"
                min={0}
                value={paidNowPkr}
                onChange={(e) => setPaidNowPkr(Number(e.target.value))}
                placeholder="Cash Paid"
                className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-2.5 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-3 flex justify-end gap-2">
              <CeButton type="submit" disabled={busy}>
                {busy ? 'Saving...' : 'Confirm Walk-In & Block Slot'}
              </CeButton>
            </div>
          </form>
        </CeCard>
      )}

      {/* Main View Switcher */}
      <div className="flex items-center gap-2 mb-5 border-b border-[var(--ce-hairline)] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('bookings')}
          className={`rounded-[10px] px-4 py-2 text-xs font-bold ${
            activeTab === 'bookings'
              ? 'bg-[var(--ce-brand-primary)] text-white'
              : 'bg-white text-[var(--ce-ink-muted)] border border-[var(--ce-border)]'
          }`}
        >
          Bookings ({bookings.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('refunds')}
          className={`rounded-[10px] px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 ${
            activeTab === 'refunds'
              ? 'bg-[var(--ce-brand-primary)] text-white'
              : 'bg-white text-[var(--ce-ink-muted)] border border-[var(--ce-border)]'
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Refunds Queue ({openRefundsCount} open)
        </button>
      </div>

      {activeTab === 'bookings' ? (
        <>
          <div className="flex gap-2 flex-wrap mb-4">
            {[
              { key: '', label: 'All' },
              { key: BookingStatus.PENDING_OWNER_APPROVAL, label: 'Pending Verification' },
              { key: BookingStatus.CONFIRMED, label: 'Confirmed' },
              { key: BookingStatus.COMPLETED, label: 'Completed' },
              { key: BookingStatus.CANCELLED, label: 'Cancelled' },
              { key: BookingStatus.REJECTED, label: 'Rejected' },
            ].map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setStatusFilter(f.key)}
                className={`rounded-[10px] px-3.5 py-1.5 text-xs font-bold border ${
                  statusFilter === f.key
                    ? 'bg-[var(--ce-brand-primary)] text-white border-[var(--ce-brand-primary)]'
                    : 'bg-white text-[var(--ce-ink-muted)] border-[var(--ce-border)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {bookings.length === 0 ? (
            <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
              No bookings found for this filter.
            </CeCard>
          ) : (
            <div className="space-y-3">
              {bookings.map((b) => (
                <CeCard key={b.id} className="p-4 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-brand-primary)]">
                          {b.bookingCode}
                        </span>
                        <CeStatusChip
                          label={b.status.replace(/_/g, ' ').toUpperCase()}
                          tone={
                            b.status === BookingStatus.CONFIRMED ||
                            b.status === BookingStatus.COMPLETED
                              ? 'green'
                              : b.status === BookingStatus.REJECTED ||
                                  b.status === BookingStatus.CANCELLED
                                ? 'red'
                                : 'amber'
                          }
                        />
                        <CeStatusChip
                          label={b.source.replace('_', ' ').toUpperCase()}
                          tone="neutral"
                        />
                        {b.cancelledBy && (
                          <CeStatusChip
                            label={`BY ${b.cancelledBy.toUpperCase()}`}
                            tone="red"
                          />
                        )}
                      </div>
                      <div className="text-xs font-semibold text-[var(--ce-ink)]">
                        {b.ground.name} · {b.slotDate} · {b.customer.name} ({b.customer.phone})
                        {b.customer.clubName ? ` · ${b.customer.clubName}` : ''}
                        {b.customer.opponentClubName ? ` vs ${b.customer.opponentClubName}` : ''}
                      </div>
                      {b.holdActor && (
                        <div className="text-[11px] text-[var(--ce-ink-muted)]">
                          Booked By: <strong>{b.holdActor.name}</strong> ({b.holdActor.role})
                        </div>
                      )}
                      {b.cancellationReason && (
                        <div className="text-[11px] text-[#C43B2F]">
                          Cancellation Note: {b.cancellationReason}
                          {b.cancelledByActor
                            ? ` — ${b.cancelledByActor.name} (${b.cancelledByActor.role})`
                            : ''}
                        </div>
                      )}
                      <div className="text-xs text-[var(--ce-ink-muted)]">
                        Total: {formatPkr(b.totalPricePkr)} · Paid: {formatPkr(b.verifiedPaidPkr)} ·
                        Due: <strong>{formatPkr(b.balanceDuePkr)}</strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {b.status === BookingStatus.CONFIRMED && b.balanceDuePkr > 0 && (
                        <>
                          <CeButton
                            dense
                            disabled={busy}
                            onClick={() => void collectBalance(b.id)}
                          >
                            <Banknote className="h-4 w-4" />
                            Collect Full ({formatPkr(b.balanceDuePkr)})
                          </CeButton>
                          {b.expectedPayersCount > 1 && (
                            <CeButton
                              dense
                              variant="soft"
                              disabled={busy}
                              onClick={() => {
                                setBalanceTargetId(b.id);
                                setBalanceAmount(Math.ceil(b.balanceDuePkr / 2));
                                setBalancePayerRef('');
                              }}
                            >
                              Collect Club Share
                            </CeButton>
                          )}
                        </>
                      )}

                      {(b.status === BookingStatus.CONFIRMED ||
                        b.status === BookingStatus.PENDING_OWNER_APPROVAL) && (
                        <CeButton
                          dense
                          variant="danger"
                          disabled={busy}
                          onClick={() => {
                            setCancelId(b.id);
                            setCancelReason('');
                          }}
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Cancel Booking
                        </CeButton>
                      )}
                    </div>
                  </div>

                  {b.paymentProofs && b.paymentProofs.length > 0 && (
                    <div className="pt-2.5 border-t border-[var(--ce-hairline)] grid sm:grid-cols-2 gap-2.5">
                      {b.paymentProofs.map((proof, idx) => (
                        <div
                          key={proof.id}
                          className="rounded-[10px] bg-[var(--ce-bg-alt)] border border-[var(--ce-border)] p-2.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[var(--ce-ink)]">
                              {proof.payerClubName || proof.payerRef || `Payment #${idx + 1}`}{' '}
                              <span className="font-normal text-[var(--ce-ink-muted)]">
                                ({proof.paymentStage})
                              </span>
                            </span>
                            <CeStatusChip
                              label={proof.verificationStatus.toUpperCase()}
                              tone={
                                proof.verificationStatus === 'verified'
                                  ? 'green'
                                  : proof.verificationStatus === 'rejected'
                                    ? 'red'
                                    : 'amber'
                              }
                            />
                          </div>
                          <div>
                            {proof.paymentMethod.toUpperCase()} ·{' '}
                            <strong>{formatPkr(proof.claimedAmountPkr)}</strong>
                            {proof.transactionId ? ` · TID: ${proof.transactionId}` : ''}
                          </div>
                          {proof.actor && (
                            <div className="inline-flex items-center gap-1 text-[11px] text-[var(--ce-brand-primary)] font-semibold">
                              <UserCheck className="h-3 w-3" />
                              Actor: {proof.actor.name} ({proof.actor.role}
                              {proof.actor.clubName ? ` · ${proof.actor.clubName}` : ''})
                            </div>
                          )}
                          {proof.receiptPreviewUrl && (
                            <div>
                              <a
                                href={proof.receiptPreviewUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ce-brand-primary)] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Inspect Receipt
                              </a>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {balanceTargetId === b.id && (
                    <div className="pt-3 border-t border-[var(--ce-hairline)] space-y-2">
                      {b.paymentShares && b.paymentShares.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-[var(--ce-ink-muted)]">
                            Collect exact agreed club balance share:
                          </span>
                          {b.paymentShares.map((share) => {
                            const collected = b.paymentProofs
                              .filter(
                                (p) =>
                                  p.paymentStage === 'balance' &&
                                  p.verificationStatus === 'verified' &&
                                  p.payerRef?.toLowerCase() === share.payerRef.toLowerCase(),
                              )
                              .reduce((s, p) => s + p.claimedAmountPkr, 0);
                            const remaining = Math.max(0, (share.expectedBalancePkr ?? 0) - collected);
                            return (
                              <CeButton
                                key={share.payerRef}
                                dense
                                disabled={busy || remaining === 0}
                                onClick={() =>
                                  void collectBalance(b.id, {
                                    payerRef: share.payerRef,
                                    amountPkr: remaining,
                                  })
                                }
                              >
                                {remaining === 0
                                  ? `${share.clubName} (Paid)`
                                  : `Collect ${share.clubName} (${formatPkr(remaining)})`}
                              </CeButton>
                            );
                          })}
                          <CeButton dense variant="soft" onClick={() => setBalanceTargetId(null)}>
                            Close
                          </CeButton>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={balancePayerRef}
                            onChange={(e) => setBalancePayerRef(e.target.value)}
                            placeholder="Club / Payer Ref (e.g. challenger)"
                            className="rounded-[10px] border border-[var(--ce-input-border)] px-3 py-1.5 text-xs"
                          />
                          <input
                            type="number"
                            min={1}
                            max={b.balanceDuePkr}
                            value={balanceAmount}
                            onChange={(e) => setBalanceAmount(Number(e.target.value))}
                            className="w-32 rounded-[10px] border border-[var(--ce-input-border)] px-3 py-1.5 text-xs"
                          />
                          <CeButton
                            dense
                            disabled={busy || balanceAmount <= 0 || !balancePayerRef.trim()}
                            onClick={() =>
                              void collectBalance(b.id, {
                                amountPkr: balanceAmount,
                                payerRef: balancePayerRef,
                              })
                            }
                          >
                            Record Share
                          </CeButton>
                          <CeButton dense variant="soft" onClick={() => setBalanceTargetId(null)}>
                            Close
                          </CeButton>
                        </div>
                      )}
                    </div>
                  )}

                  {cancelId === b.id && (
                    <div className="pt-3 border-t border-[var(--ce-hairline)] space-y-2">
                      <textarea
                        rows={2}
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Reason for owner cancellation (e.g. Heavy rain / pitch maintenance)..."
                        className="w-full rounded-[10px] border border-[var(--ce-input-border)] px-3 py-2 text-xs"
                      />
                      <div className="flex gap-2">
                        <CeButton
                          dense
                          variant="danger"
                          disabled={busy || cancelReason.trim().length < 3}
                          onClick={() => void ownerCancelBooking(b.id)}
                        >
                          Confirm Owner Cancellation
                        </CeButton>
                        <CeButton dense variant="soft" onClick={() => setCancelId(null)}>
                          Back
                        </CeButton>
                      </div>
                    </div>
                  )}
                </CeCard>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-3">
          {refunds.length === 0 ? (
            <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
              No refund records yet.
            </CeCard>
          ) : (
            refunds.map((r) => (
              <CeCard key={r.id} className="p-4 space-y-2.5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-brand-primary)]">
                        {r.bookingCode}
                      </span>
                      <CeStatusChip
                        label={r.status.toUpperCase()}
                        tone={
                          r.status === RefundStatus.COMPLETED
                            ? 'green'
                            : r.status === RefundStatus.DISPUTED
                              ? 'red'
                              : 'amber'
                        }
                      />
                      {r.payerClubName && <CeStatusChip label={r.payerClubName} tone="blue" />}
                    </div>
                    <div className="text-xs font-semibold text-[var(--ce-ink)]">
                      {r.groundName} · {r.slotDate} · Refund Due:{' '}
                      <span className="text-[var(--ce-brand-primary)]">
                        {formatPkr(r.netRefundPkr)}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--ce-ink-muted)]">
                      Customer: {r.customer.name} ({r.customer.phone}) · Reason: {r.reason}
                    </div>
                    {r.refundTransactionId && (
                      <div className="text-xs">
                        Refund TID:{' '}
                        <code className="bg-[var(--ce-bg-alt)] px-1.5 py-0.5 rounded font-mono font-bold">
                          {r.refundTransactionId}
                        </code>
                      </div>
                    )}
                  </div>

                  {r.status !== RefundStatus.COMPLETED && (
                    <div className="flex items-center gap-2 flex-wrap">
                      {r.status === RefundStatus.PENDING && (
                        <CeButton
                          dense
                          variant="soft"
                          disabled={busy}
                          onClick={() => void updateRefundStatus(r.id, RefundStatus.INITIATED)}
                        >
                          Mark Initiated
                        </CeButton>
                      )}
                      <CeButton
                        dense
                        disabled={busy}
                        onClick={() => {
                          setRefundCompleteId(r.id);
                          setRefundTid(r.refundTransactionId ?? '');
                        }}
                      >
                        Mark Completed
                      </CeButton>
                    </div>
                  )}
                </div>

                {refundCompleteId === r.id && (
                  <div className="pt-3 border-t border-[var(--ce-hairline)] flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={refundTid}
                      onChange={(e) => setRefundTid(e.target.value)}
                      placeholder="Enter refund JazzCash / Bank TID..."
                      className="min-w-[260px] rounded-[10px] border border-[var(--ce-input-border)] px-3 py-1.5 text-xs font-mono"
                    />
                    <CeButton
                      dense
                      disabled={busy || refundTid.trim().length < 4}
                      onClick={() =>
                        void updateRefundStatus(r.id, RefundStatus.COMPLETED, refundTid)
                      }
                    >
                      Confirm Refund Completed
                    </CeButton>
                    <CeButton dense variant="soft" onClick={() => setRefundCompleteId(null)}>
                      Cancel
                    </CeButton>
                  </div>
                )}
              </CeCard>
            ))
          )}
        </div>
      )}
    </CePortalShell>
  );
}
