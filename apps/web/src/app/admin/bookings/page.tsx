'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { BookingStatus, formatPkr, UserRole } from '@criceco/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeCard, CeStatusChip } from '@/components/ui';

interface AuditBooking {
  id: string;
  bookingCode: string;
  source: string;
  status: BookingStatus;
  slotDate: string;
  totalPricePkr: number;
  verifiedPaidPkr: number;
  customer: { name: string; phone: string };
  ground: { name: string; cityName: string; ownerName: string };
  latestProof: {
    paymentMethod: string;
    transactionId: string | null;
    receiptPreviewUrl: string | null;
  } | null;
}

export default function AdminBookingsAuditPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<AuditBooking[]>([]);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ items: AuditBooking[] }>('/admin/bookings', { token })
      .then((res) => setItems(res.items))
      .catch(() => {});
  }, [token]);

  return (
    <CePortalShell
      requiredRole={UserRole.ADMIN}
      title="Platform Bookings & Receipt Audit"
      subtitle="Unified view across Web Direct, CricEco App Sync & Owner Walk-Ins"
    >
      {items.length === 0 ? (
        <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
          No bookings recorded across the platform yet.
        </CeCard>
      ) : (
        <div className="space-y-3">
          {items.map((b) => (
            <CeCard key={b.id} className="p-4 flex flex-col md:flex-row justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-brand-primary)]">
                    {b.bookingCode}
                  </span>
                  <CeStatusChip label={b.source.replace('_', ' ').toUpperCase()} tone="blue" />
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
                </div>
                <div className="text-xs font-semibold text-[var(--ce-ink)]">
                  {b.ground.name} ({b.ground.cityName}) · Owner: {b.ground.ownerName}
                </div>
                <div className="text-xs text-[var(--ce-ink-muted)]">
                  Date: {b.slotDate} · Booker: {b.customer.name} ({b.customer.phone}) · Total:{' '}
                  {formatPkr(b.totalPricePkr)} · Paid: {formatPkr(b.verifiedPaidPkr)}
                </div>
              </div>
              {b.latestProof?.receiptPreviewUrl && (
                <a
                  href={b.latestProof.receiptPreviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 self-start rounded-[10px] bg-[var(--ce-mint)] px-3 py-1.5 text-xs font-bold text-[var(--ce-brand-primary)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Inspect Receipt ({b.latestProof.transactionId ?? b.latestProof.paymentMethod})
                </a>
              )}
            </CeCard>
          ))}
        </div>
      )}
    </CePortalShell>
  );
}
