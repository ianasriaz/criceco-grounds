'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  FileCheck2,
  MapPin,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  DayAvailabilityStatus,
  formatPkr,
  OwnerPaymentAccount,
  PaymentMethod,
  PaymentPolicyType,
  SlotAvailabilityStatus,
} from '@criceco/shared';
import { apiFetch, ApiClientError, uploadFileToPresignedUrl } from '@/lib/api';
import {
  CeBrandLogo,
  CeButton,
  CeCard,
  CeDayStyle,
  CeHoldCountdown,
  CeMonthCalendar,
  CeSlotChip,
  CeStatusChip,
  SlotVisualState,
} from '@/components/ui';

interface GroundDetail {
  id: string;
  name: string;
  city: { id: number; name: string; province: string };
  area: string;
  address: string;
  pitchType: string;
  boundaryLength: string;
  outfieldRadius: string;
  practiceNets: number;
  amenities: string[];
  minSlotPricePkr: number;
  paymentPolicy: PaymentPolicyType;
  advancePercent: number;
  photos: { id: string; url: string; isCover: boolean }[];
}

interface ComputedSlot {
  startTime: string;
  endTime: string;
  label: string;
  pricePkr: number;
  status: SlotAvailabilityStatus;
  overrideReason?: string;
}

interface HoldResponse {
  bookingId: string;
  bookingCode: string;
  holdExpiresAt: string;
  pricing: {
    totalPricePkr: number;
    requiredAdvancePkr: number;
    balanceDueAtGroundPkr: number;
  };
  ownerPaymentAccounts: OwnerPaymentAccount[];
  slot: { date: string; startTime: string; endTime: string; label: string };
}

function formatMonth(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function PublicGroundDetailBookingPage() {
  const params = useParams<{ id: string }>();
  const groundId = params.id;
  const router = useRouter();

  const [ground, setGround] = useState<GroundDetail | null>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [monthCursor, setMonthCursor] = useState(() => new Date());
  const [monthDays, setMonthDays] = useState<Record<string, DayAvailabilityStatus>>({});
  const [selectedDate, setSelectedDate] = useState<string>(() => formatYmd(new Date()));
  const [daySlots, setDaySlots] = useState<ComputedSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<ComputedSlot | null>(null);

  // Booker details
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [clubName, setClubName] = useState('');

  // Hold & Payment Proof
  const [hold, setHold] = useState<HoldResponse | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(PaymentMethod.JAZZCASH);
  const [transactionId, setTransactionId] = useState('');
  const [claimedAmount, setClaimedAmount] = useState(0);
  const [receiptKey, setReceiptKey] = useState<string | null>(null);
  const [receiptFileName, setReceiptFileName] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!groundId) return;
    apiFetch<GroundDetail>(`/public/grounds/${groundId}`)
      .then((g) => {
        setGround(g);
        if (g.paymentPolicy === PaymentPolicyType.PAY_AT_GROUND) {
          setPaymentMethod(PaymentMethod.CASH_AT_GROUND);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Ground not found.'));
  }, [groundId]);

  useEffect(() => {
    if (!groundId) return;
    const month = formatMonth(monthCursor);
    apiFetch<{ days: Record<string, DayAvailabilityStatus> }>(
      `/public/grounds/${groundId}/availability?month=${month}`,
    )
      .then((res) => setMonthDays(res.days))
      .catch(() => setMonthDays({}));
  }, [groundId, monthCursor]);

  useEffect(() => {
    if (!groundId || !selectedDate) return;
    setSelectedSlot(null);
    apiFetch<{ slots: ComputedSlot[] }>(`/public/grounds/${groundId}/slots?date=${selectedDate}`)
      .then((res) => setDaySlots(res.slots))
      .catch(() => setDaySlots([]));
  }, [groundId, selectedDate]);

  useEffect(() => {
    if (!hold?.holdExpiresAt) return;
    const tick = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(hold.holdExpiresAt).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(diff);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [hold]);

  const formattedCountdown = useMemo(() => {
    const mins = Math.floor(secondsLeft / 60);
    const secs = secondsLeft % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, [secondsLeft]);

  async function handleHoldSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!ground || !selectedSlot) return;
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<HoldResponse>('/public/bookings/hold', {
        method: 'POST',
        body: {
          groundId: ground.id,
          slotDate: selectedDate,
          startTime: selectedSlot.startTime,
          endTime: selectedSlot.endTime,
          customer: {
            name: customerName,
            phone: customerPhone,
            ...(customerEmail.trim() ? { email: customerEmail.trim() } : {}),
            ...(clubName.trim() ? { clubName: clubName.trim() } : {}),
          },
        },
      });
      setHold(res);
      setClaimedAmount(res.pricing.requiredAdvancePkr);
      if (ground.paymentPolicy === PaymentPolicyType.PAY_AT_GROUND) {
        setPaymentMethod(PaymentMethod.CASH_AT_GROUND);
      } else if (res.ownerPaymentAccounts[0]) {
        setPaymentMethod(res.ownerPaymentAccounts[0].method);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to hold slot.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadReceipt(file: File) {
    if (!hold) return;
    setError(null);
    setUploadingReceipt(true);
    try {
      const presigned = await apiFetch<{ s3Key: string; uploadUrl: string }>(
        `/public/bookings/${hold.bookingId}/receipt-presign`,
        { method: 'POST', body: { contentType: file.type, fileName: file.name } },
      );
      await uploadFileToPresignedUrl(presigned.uploadUrl, file);
      setReceiptKey(presigned.s3Key);
      setReceiptFileName(file.name);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Receipt upload failed.');
    } finally {
      setUploadingReceipt(false);
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!hold) return;
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/public/bookings/${hold.bookingId}/submit-payment`, {
        method: 'POST',
        body: {
          paymentMethod,
          ...(paymentMethod !== PaymentMethod.CASH_AT_GROUND
            ? {
                transactionId: transactionId.trim(),
                receiptS3Key: receiptKey ?? undefined,
                claimedAmountPkr: claimedAmount,
              }
            : { claimedAmountPkr: 0 }),
        },
      });
      router.push(`/bookings/${encodeURIComponent(hold.bookingCode)}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not submit payment proof.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex flex-col">
      <header className="ce-brand-gradient text-white px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <CeBrandLogo size={34} onDark />
            <span className="font-[family-name:var(--font-sora)] font-bold text-base">
              CricEco Grounds
            </span>
          </Link>
          <Link
            href="/grounds"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-white/85 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Grounds
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-7">
        {!ground ? (
          <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
            {error ?? 'Loading cricket ground...'}
          </CeCard>
        ) : (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: 1:1 Mirror of criceco GroundDetailsScreen */}
            <div className="lg:col-span-7 space-y-5">
              <CeCard className="overflow-hidden">
                <div className="h-64 sm:h-80 bg-[var(--ce-mint)] relative">
                  {ground.photos[activePhotoIdx] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={ground.photos[activePhotoIdx].url}
                      alt={ground.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-sm font-bold text-[var(--ce-brand-primary)]">
                      Verified CricEco Ground
                    </div>
                  )}
                  <div className="absolute top-3 left-3 flex gap-2">
                    <CeStatusChip label={ground.pitchType.toUpperCase()} tone="green" />
                    <CeStatusChip
                      label={
                        ground.paymentPolicy === PaymentPolicyType.PAY_AT_GROUND
                          ? 'Pay at Ground'
                          : `${ground.advancePercent}% Advance`
                      }
                      tone="blue"
                    />
                  </div>
                </div>

                {ground.photos.length > 1 && (
                  <div className="p-3 flex gap-2 overflow-x-auto bg-[var(--ce-bg-alt)] border-t border-[var(--ce-hairline)]">
                    {ground.photos.map((p, idx) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setActivePhotoIdx(idx)}
                        className={`h-14 w-20 rounded-[10px] overflow-hidden border-2 shrink-0 ${
                          idx === activePhotoIdx
                            ? 'border-[var(--ce-brand-primary)]'
                            : 'border-transparent opacity-75'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.url} alt="" className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}

                <div className="p-6">
                  <h1 className="font-[family-name:var(--font-sora)] font-bold text-2xl text-[var(--ce-ink)]">
                    {ground.name}
                  </h1>
                  <div className="mt-1.5 flex items-center gap-1.5 text-sm text-[var(--ce-ink-muted)]">
                    <MapPin className="h-4 w-4 text-[var(--ce-brand-primary)]" />
                    {ground.address} ({ground.city.name}, {ground.city.province})
                  </div>

                  {/* 3-Tile Mint Specs Bar matching criceco */}
                  <div className="mt-5 grid grid-cols-3 gap-3">
                    <div className="rounded-[14px] bg-[var(--ce-mint)] p-3 text-center">
                      <div className="text-[11px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Boundary
                      </div>
                      <div className="mt-0.5 font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                        {ground.boundaryLength}
                      </div>
                    </div>
                    <div className="rounded-[14px] bg-[var(--ce-mint)] p-3 text-center">
                      <div className="text-[11px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Outfield Radius
                      </div>
                      <div className="mt-0.5 font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                        {ground.outfieldRadius}
                      </div>
                    </div>
                    <div className="rounded-[14px] bg-[var(--ce-mint)] p-3 text-center">
                      <div className="text-[11px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Practice Nets
                      </div>
                      <div className="mt-0.5 font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                        {ground.practiceNets}
                      </div>
                    </div>
                  </div>

                  {ground.amenities.length > 0 && (
                    <div className="mt-5">
                      <div className="text-xs font-bold uppercase tracking-wider text-[var(--ce-ink-muted)] mb-2">
                        Amenities
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {ground.amenities.map((a) => (
                          <span
                            key={a}
                            className="rounded-full bg-[var(--ce-bg-alt)] border border-[var(--ce-border)] px-3 py-1 text-xs font-semibold text-[var(--ce-ink)]"
                          >
                            {a}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </CeCard>
            </div>

            {/* Right Column: Live Calendar + Dynamic Slots OR 30-Min Hold & Transfer Proof */}
            <div className="lg:col-span-5 space-y-5">
              {!hold ? (
                <CeCard className="p-5 sm:p-6 space-y-5">
                  <div className="flex items-center justify-between">
                    <h2 className="font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
                      Select Date & Slot
                    </h2>
                    <CeStatusChip label="30-Min Lock" tone="amber" />
                  </div>

                  <CeMonthCalendar
                    visibleMonth={monthCursor}
                    selectedDate={new Date(`${selectedDate}T00:00:00`)}
                    onSelectDate={(d) => setSelectedDate(formatYmd(d))}
                    onMonthChange={setMonthCursor}
                    isEnabled={(d) => {
                      const todayStart = new Date();
                      todayStart.setHours(0, 0, 0, 0);
                      return d >= todayStart;
                    }}
                    styleOf={(d): CeDayStyle => {
                      const key = formatYmd(d);
                      const status = monthDays[key];
                      if (status === DayAvailabilityStatus.AVAILABLE) return 'available';
                      if (status === DayAvailabilityStatus.PARTIAL) return 'partial';
                      if (status === DayAvailabilityStatus.FULL) return 'full';
                      return 'normal';
                    }}
                  />

                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-[var(--ce-ink-muted)] mb-2">
                      Available Slots for {selectedDate}
                    </div>
                    {daySlots.length === 0 ? (
                      <div className="rounded-[12px] bg-[var(--ce-bg-alt)] border border-[var(--ce-border)] p-4 text-xs text-[var(--ce-ink-muted)]">
                        No slots configured on this day.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2.5">
                        {daySlots.map((slot) => {
                          const isSelected =
                            selectedSlot?.startTime === slot.startTime &&
                            selectedSlot?.endTime === slot.endTime;
                          const visualState: SlotVisualState = isSelected
                            ? 'selected'
                            : slot.status === SlotAvailabilityStatus.OPEN
                              ? 'open'
                              : slot.status === SlotAvailabilityStatus.HELD
                                ? 'held'
                                : slot.status === SlotAvailabilityStatus.BOOKED
                                  ? 'booked'
                                  : 'blocked';
                          return (
                            <CeSlotChip
                              key={`${slot.startTime}-${slot.endTime}`}
                              timeRange={`${slot.startTime} - ${slot.endTime}`}
                              label={slot.label}
                              pricePkr={slot.pricePkr}
                              state={visualState}
                              onClick={() => {
                                if (slot.status === SlotAvailabilityStatus.OPEN) {
                                  setSelectedSlot(slot);
                                }
                              }}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {selectedSlot && (
                    <form
                      onSubmit={handleHoldSlot}
                      className="pt-4 border-t border-[var(--ce-hairline)] space-y-3"
                    >
                      <div className="rounded-[12px] bg-[var(--ce-mint)] p-3.5 text-xs">
                        <div className="font-bold text-[var(--ce-brand-primary)]">
                          {selectedSlot.label} ({selectedSlot.startTime} - {selectedSlot.endTime})
                        </div>
                        <div className="mt-1 font-[family-name:var(--font-sora)] font-bold text-base ce-tabular text-[var(--ce-ink)]">
                          Total: {formatPkr(selectedSlot.pricePkr)}
                        </div>
                      </div>

                      <input
                        type="text"
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Captain / Booker Full Name"
                        className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
                      />
                      <input
                        type="tel"
                        required
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="Pakistani Mobile (e.g. 0300-1234567)"
                        className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="email"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          placeholder="Email (optional)"
                          className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                        />
                        <input
                          type="text"
                          value={clubName}
                          onChange={(e) => setClubName(e.target.value)}
                          placeholder="Club Name (optional)"
                          className="rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                        />
                      </div>

                      {error && (
                        <div className="rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-3 py-2 text-xs font-semibold text-[#C43B2F]">
                          {error}
                        </div>
                      )}

                      <CeButton type="submit" disabled={busy} className="w-full justify-center">
                        {busy ? 'Locking Slot...' : 'Lock Slot for 30 Minutes'}
                      </CeButton>
                    </form>
                  )}
                </CeCard>
              ) : (
                <CeCard className="p-6 space-y-5">
                  {/* Warm Amber Countdown Box matching criceco */}
                  <CeHoldCountdown
                    formattedRemaining={formattedCountdown}
                    caption={`Booking Code ${hold.bookingCode} · Transfer & upload receipt before timer expires, or the slot is automatically released.`}
                  />

                  <div className="rounded-[14px] bg-[var(--ce-bg-alt)] border border-[var(--ce-border)] p-4 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[var(--ce-ink-muted)]">Total Slot Fee</span>
                      <span className="font-bold ce-tabular">
                        {formatPkr(hold.pricing.totalPricePkr)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[var(--ce-brand-primary)]">
                      <span className="font-bold">Required Advance Now</span>
                      <span className="font-bold ce-tabular">
                        {formatPkr(hold.pricing.requiredAdvancePkr)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--ce-ink-muted)]">Balance Due at Ground</span>
                      <span className="font-semibold ce-tabular">
                        {formatPkr(hold.pricing.balanceDueAtGroundPkr)}
                      </span>
                    </div>
                  </div>

                  {ground.paymentPolicy !== PaymentPolicyType.PAY_AT_GROUND && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold uppercase tracking-wider text-[var(--ce-ink-muted)]">
                        Transfer Directly to Ground Owner
                      </div>
                      {hold.ownerPaymentAccounts.map((acc) => (
                        <div
                          key={acc.id}
                          className="rounded-[12px] border border-[var(--ce-border)] p-3 flex items-center justify-between gap-2 bg-white"
                        >
                          <div className="text-xs">
                            <div className="font-bold text-[var(--ce-brand-primary)] uppercase">
                              {acc.method.replace('_', ' ')}
                              {acc.bankName ? ` · ${acc.bankName}` : ''}
                            </div>
                            <div className="font-semibold text-[var(--ce-ink)]">
                              {acc.accountTitle}
                            </div>
                            <div className="font-mono text-[var(--ce-ink-muted)]">
                              {acc.accountNumber}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void navigator.clipboard.writeText(acc.accountNumber)}
                            className="p-2 rounded-[9px] bg-[var(--ce-mint)] text-[var(--ce-brand-primary)]"
                            title="Copy account number"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleSubmitPayment} className="space-y-3.5">
                    {ground.paymentPolicy === PaymentPolicyType.PAY_AT_GROUND ? (
                      <div className="rounded-[12px] bg-[var(--ce-mint)] p-3.5 text-xs text-[var(--ce-brand-primary)] font-semibold flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                        This ground supports Pay-at-Ground. Submit your request for instant owner
                        confirmation.
                      </div>
                    ) : (
                      <>
                        <div>
                          <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                            Payment Channel Used
                          </label>
                          <select
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                            className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm bg-white"
                          >
                            <option value={PaymentMethod.JAZZCASH}>JazzCash</option>
                            <option value={PaymentMethod.EASYPAISA}>EasyPaisa</option>
                            <option value={PaymentMethod.RAAST}>Raast</option>
                            <option value={PaymentMethod.BANK_TRANSFER}>Bank Transfer</option>
                          </select>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                              Transaction ID (TID)
                            </label>
                            <input
                              type="text"
                              required
                              value={transactionId}
                              onChange={(e) => setTransactionId(e.target.value)}
                              placeholder="Unique TID"
                              className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                              Amount Sent (PKR)
                            </label>
                            <input
                              type="number"
                              required
                              min={hold.pricing.requiredAdvancePkr}
                              value={claimedAmount}
                              onChange={(e) => setClaimedAmount(Number(e.target.value))}
                              className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm ce-tabular"
                            />
                          </div>
                        </div>

                        <div className="rounded-[14px] border-[1.5px] border-dashed border-[var(--ce-input-border)] p-4 text-center">
                          <label className="inline-flex items-center gap-2 cursor-pointer rounded-[10px] bg-white border border-[var(--ce-border)] px-3.5 py-2 text-xs font-bold text-[var(--ce-brand-primary)]">
                            <Upload className="h-3.5 w-3.5" />
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,application/pdf"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void handleUploadReceipt(file);
                              }}
                            />
                            {uploadingReceipt ? 'Uploading Receipt...' : 'Upload Transfer Receipt'}
                          </label>
                          {receiptKey && receiptFileName && (
                            <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ce-brand-primary)]">
                              <FileCheck2 className="h-4 w-4" />
                              {receiptFileName}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {error && (
                      <div className="rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-3 py-2 text-xs font-semibold text-[#C43B2F]">
                        {error}
                      </div>
                    )}

                    <CeButton
                      type="submit"
                      disabled={busy || uploadingReceipt || secondsLeft === 0}
                      className="w-full justify-center"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {busy ? 'Submitting...' : 'Submit for Owner Verification'}
                    </CeButton>
                  </form>
                </CeCard>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
