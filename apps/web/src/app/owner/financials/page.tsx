'use client';

import React, { useEffect, useState } from 'react';
import { formatPkr, UserRole } from '@criceco/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeCard, CeStatusChip } from '@/components/ui';

interface FinancialsData {
  summary: {
    totalConfirmedBookings: number;
    totalGrossRevenuePkr: number;
    totalVerifiedCollectedPkr: number;
    cashBalanceDueAtGroundPkr: number;
    walkInBookingsCount: number;
    walkInRevenuePkr: number;
  };
  monthlyStatements: {
    statementMonth: string;
    bookingsCount: number;
    grossAmountPkr: number;
    commissionAmountPkr: number;
    unbilledPkr: number;
    invoicedPkr: number;
    paidPkr: number;
  }[];
}

export default function OwnerFinancialsPage() {
  const { token } = useAuth();
  const [data, setData] = useState<FinancialsData | null>(null);

  useEffect(() => {
    if (!token) return;
    apiFetch<FinancialsData>('/owner/financials', { token }).then(setData).catch(() => {});
  }, [token]);

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="Financials & 5% Commission Statements"
      subtitle="Confirmed venue earnings, match-day cash due & monthly CricEco referral ledger (walk-ins are 0%)"
    >
      {!data ? (
        <div className="text-sm text-[var(--ce-ink-muted)]">Loading financial ledger...</div>
      ) : (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <CeCard className="p-5">
              <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
                Gross Confirmed Revenue
              </div>
              <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular text-[var(--ce-brand-primary)]">
                {formatPkr(data.summary.totalGrossRevenuePkr)}
              </div>
              <div className="text-xs text-[var(--ce-ink-muted)] mt-1">
                {data.summary.totalConfirmedBookings} confirmed bookings
              </div>
            </CeCard>
            <CeCard className="p-5">
              <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
                Verified Collected
              </div>
              <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
                {formatPkr(data.summary.totalVerifiedCollectedPkr)}
              </div>
            </CeCard>
            <CeCard className="p-5">
              <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
                Cash Due at Ground
              </div>
              <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
                {formatPkr(data.summary.cashBalanceDueAtGroundPkr)}
              </div>
            </CeCard>
            <CeCard className="p-5">
              <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
                Walk-In Revenue (0% Fee)
              </div>
              <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
                {formatPkr(data.summary.walkInRevenuePkr)}
              </div>
              <div className="text-xs text-[var(--ce-ink-muted)] mt-1">
                {data.summary.walkInBookingsCount} walk-ins
              </div>
            </CeCard>
          </div>

          <CeCard className="p-6">
            <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)] mb-4">
              Monthly 5% Platform Commission Statements
            </h2>
            {data.monthlyStatements.length === 0 ? (
              <div className="text-xs text-[var(--ce-ink-muted)]">
                No online-referred commission statements generated yet.
              </div>
            ) : (
              <div className="space-y-3">
                {data.monthlyStatements.map((s) => (
                  <div
                    key={s.statementMonth}
                    className="rounded-[12px] border border-[var(--ce-border)] p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-[family-name:var(--font-sora)] font-bold text-sm">
                        {s.statementMonth} ({s.bookingsCount} referred bookings)
                      </div>
                      <div className="text-xs text-[var(--ce-ink-muted)]">
                        Gross: {formatPkr(s.grossAmountPkr)} · 5% Fee:{' '}
                        <strong>{formatPkr(s.commissionAmountPkr)}</strong>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {s.unbilledPkr > 0 && (
                        <CeStatusChip label={`Unbilled: ${formatPkr(s.unbilledPkr)}`} tone="amber" />
                      )}
                      {s.invoicedPkr > 0 && (
                        <CeStatusChip label={`Invoiced: ${formatPkr(s.invoicedPkr)}`} tone="blue" />
                      )}
                      {s.paidPkr > 0 && (
                        <CeStatusChip label={`Paid: ${formatPkr(s.paidPkr)}`} tone="green" />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CeCard>
        </div>
      )}
    </CePortalShell>
  );
}
