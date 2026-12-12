'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Calendar, CheckCircle2, Clock, MapPin, RefreshCw } from 'lucide-react';
import { BookingStatus, formatPkr } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { CeBrandLogo, CeButton, CeCard, CeDashedDivider, CeStatusChip } from '@/components/ui';

interface TrackedBooking {
  bookingCode: string;
  status: BookingStatus;
  paymentStatus: string;
  slotDate: string;
  slotStart: string;
  slotEnd: string;
  totalPricePkr: number;
  requiredAdvancePkr: number;
  verifiedPaidPkr: number;
  balanceDuePkr: number;
  rejectionReason: string | null;
  cancellationReason: string | null;
  cancelledBy: string | null;
  customer: { name: string; clubName: string | null };
  ground: { id: string; name: string; area: string; address: string; cityName: string };
  latestProof: {
    paymentMethod: string;
    claimedAmountPkr: number;
    verificationStatus: string;
  } | null;
}

export default function BookingConfirmationSlipPage() {
  const params = useParams<{ code: string }>();
  const code = params.code;
  const [booking, setBooking] = useState<TrackedBooking | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!code) return;
    setError(null);
    try {
      const data = await apiFetch<TrackedBooking>(
        `/public/bookings/track/${encodeURIComponent(code)}`,
      );
      setBooking(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Booking not found.');
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const tone =
    booking?.status === BookingStatus.CONFIRMED || booking?.status === BookingStatus.COMPLETED
      ? 'green'
      : booking?.status === BookingStatus.REJECTED || booking?.status === BookingStatus.CANCELLED
        ? 'red'
        : 'amber';

  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex flex-col">
      <header className="ce-brand-gradient text-white px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <CeBrandLogo size={34} onDark />
            <span className="font-[family-name:var(--font-sora)] font-bold text-base">
              CricEco Booking Slip
            </span>
          </Link>
          <Link href="/grounds" className="text-xs font-bold text-white/85 hover:text-white">
            Browse Grounds
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-4 py-10">
        {error ? (
          <CeCard className="p-8 text-center text-sm text-[#C43B2F]">{error}</CeCard>
        ) : !booking ? (
          <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
            Loading booking status...
          </CeCard>
        ) : (
          <CeCard className="p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--ce-ink-muted)]">
                  Booking Code
                </div>
                <h1 className="font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular text-[var(--ce-ink)]">
                  {booking.bookingCode}
                </h1>
              </div>
              <CeStatusChip label={booking.status.replace(/_/g, ' ').toUpperCase()} tone={tone} />
            </div>

            {booking.status === BookingStatus.PENDING_OWNER_APPROVAL && (
              <div className="rounded-[14px] ce-countdown-box p-4 text-xs font-semibold flex items-center gap-2.5">
                <Clock className="h-4 w-4 shrink-0" />
                Payment proof submitted! The ground owner is verifying your transfer receipt and
                TID. Refresh this page anytime for live confirmation.
              </div>
            )}

            {booking.status === BookingStatus.CONFIRMED && (
              <div className="rounded-[14px] bg-[var(--ce-mint)] p-4 text-xs font-bold text-[var(--ce-brand-primary)] flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Booking verified and confirmed by the ground owner! Show this slip at the venue.
              </div>
            )}

            {booking.rejectionReason && (
              <div className="rounded-[14px] bg-[#FBEAE7] border border-[#EFCFCB] p-4 text-xs font-semibold text-[#C43B2F]">
                Rejection Note: {booking.rejectionReason}
              </div>
            )}

            {booking.cancellationReason && (
              <div className="rounded-[14px] bg-[#FBEAE7] border border-[#EFCFCB] p-4 text-xs font-semibold text-[#C43B2F]">
                Cancelled{booking.cancelledBy ? ` by ${booking.cancelledBy}` : ''}:{' '}
                {booking.cancellationReason}
              </div>
            )}

            <div className="space-y-2 text-sm">
              <div className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                {booking.ground.name}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-[var(--ce-ink-muted)]">
                <MapPin className="h-3.5 w-3.5 text-[var(--ce-brand-primary)]" />
                {booking.ground.address}, {booking.ground.cityName}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-[var(--ce-ink-muted)]">
                <Calendar className="h-3.5 w-3.5 text-[var(--ce-brand-primary)]" />
                Date: <strong>{booking.slotDate}</strong> · Booker: <strong>{booking.customer.name}</strong>
              </div>
            </div>

            <CeDashedDivider />

            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--ce-ink-muted)]">Total Slot Price</span>
                <span className="font-bold ce-tabular">{formatPkr(booking.totalPricePkr)}</span>
              </div>
              <div className="flex justify-between text-[var(--ce-brand-primary)]">
                <span className="font-bold">Verified Paid</span>
                <span className="font-bold ce-tabular">{formatPkr(booking.verifiedPaidPkr)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--ce-ink-muted)]">Cash Balance Due at Ground</span>
                <span className="font-bold ce-tabular">{formatPkr(booking.balanceDuePkr)}</span>
              </div>
              {booking.latestProof && (
                <div className="flex justify-between">
                  <span className="text-[var(--ce-ink-muted)]">Payment Proof Status</span>
                  <span className="font-bold uppercase">{booking.latestProof.verificationStatus}</span>
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-between gap-3">
              <CeButton variant="soft" onClick={() => void load()}>
                <RefreshCw className="h-4 w-4" />
                Refresh Status
              </CeButton>
              <Link href="/grounds">
                <CeButton>Book Another Slot</CeButton>
              </Link>
            </div>
          </CeCard>
        )}
      </main>
    </div>
  );
}
