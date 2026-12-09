'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, Plus } from 'lucide-react';
import { BookingStatus, formatPkr, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface GroundOption {
  id: string;
  name: string;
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
  customer: { name: string; phone: string };
  ground: { id: string; name: string };
}

export default function OwnerBookingsPage() {
  const { token } = useAuth();
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [grounds, setGrounds] = useState<GroundOption[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      const [bRes, gRes] = await Promise.all([
        apiFetch<{ items: BookingRow[] }>(`/owner/bookings${qs}`, { token }),
        apiFetch<{ items: GroundOption[] }>('/owner/grounds', { token }),
      ]);
      setBookings(bRes.items);
      setGrounds(gRes.items);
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

  async function collectBalance(id: string) {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/owner/bookings/${id}/collect-balance`, { method: 'POST', token });
      setMessage('Remaining match-day cash balance marked fully collected.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="Bookings & Walk-Ins"
      subtitle="Manage online reservations, match-day cash collection & offline walk-in blocks"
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

      <div className="flex gap-2 flex-wrap mb-4">
        {[
          { key: '', label: 'All' },
          { key: BookingStatus.PENDING_OWNER_APPROVAL, label: 'Pending Verification' },
          { key: BookingStatus.CONFIRMED, label: 'Confirmed' },
          { key: BookingStatus.COMPLETED, label: 'Completed' },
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
            <CeCard
              key={b.id}
              className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-brand-primary)]">
                    {b.bookingCode}
                  </span>
                  <CeStatusChip
                    label={b.status.replace(/_/g, ' ').toUpperCase()}
                    tone={
                      b.status === BookingStatus.CONFIRMED || b.status === BookingStatus.COMPLETED
                        ? 'green'
                        : b.status === BookingStatus.REJECTED
                          ? 'red'
                          : 'amber'
                    }
                  />
                  <CeStatusChip label={b.source.replace('_', ' ').toUpperCase()} tone="neutral" />
                </div>
                <div className="text-xs font-semibold text-[var(--ce-ink)]">
                  {b.ground.name} · {b.slotDate} · {b.customer.name} ({b.customer.phone})
                </div>
                <div className="text-xs text-[var(--ce-ink-muted)]">
                  Total: {formatPkr(b.totalPricePkr)} · Paid: {formatPkr(b.verifiedPaidPkr)} · Due:{' '}
                  <strong>{formatPkr(b.balanceDuePkr)}</strong>
                </div>
              </div>

              {b.status === BookingStatus.CONFIRMED && b.balanceDuePkr > 0 && (
                <CeButton
                  dense
                  disabled={busy}
                  onClick={() => void collectBalance(b.id)}
                >
                  <Banknote className="h-4 w-4" />
                  Mark Cash Balance Collected ({formatPkr(b.balanceDuePkr)})
                </CeButton>
              )}
            </CeCard>
          ))}
        </div>
      )}
    </CePortalShell>
  );
}
