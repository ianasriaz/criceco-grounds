'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CommissionSettlementStatus, formatPkr, UserRole } from '@criceco/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface CommissionEntry {
  id: string;
  statementMonth: string;
  settlementStatus: CommissionSettlementStatus;
  grossAmountPkr: number;
  commissionAmountPkr: number;
  bookingCode: string;
  groundName: string;
  slotDate: string;
  source: string;
  owner: { fullName: string; email: string };
}

export default function AdminCommissionsPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<CommissionEntry[]>([]);
  const [totalCommission, setTotalCommission] = useState(0);
  const [totalGross, setTotalGross] = useState(0);

  const load = useCallback(async () => {
    if (!token) return;
    const res = await apiFetch<{
      summary: { totalGrossPkr: number; totalCommissionPkr: number };
      items: CommissionEntry[];
    }>('/admin/commissions', { token });
    setItems(res.items);
    setTotalGross(res.summary.totalGrossPkr);
    setTotalCommission(res.summary.totalCommissionPkr);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setStatus(id: string, settlementStatus: CommissionSettlementStatus) {
    if (!token) return;
    await apiFetch(`/admin/commissions/${id}/status`, {
      method: 'PATCH',
      token,
      body: { settlementStatus },
    });
    await load();
  }

  return (
    <CePortalShell
      requiredRole={UserRole.ADMIN}
      title="5% Platform Commission Ledger"
      subtitle="Track and reconcile monthly referral fees across online-referred bookings"
    >
      <div className="grid sm:grid-cols-2 gap-4 mb-6">
        <CeCard className="p-5">
          <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
            Referred Gross Volume
          </div>
          <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular">
            {formatPkr(totalGross)}
          </div>
        </CeCard>
        <CeCard className="p-5">
          <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
            Total 5% Platform Fees
          </div>
          <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular text-[var(--ce-brand-primary)]">
            {formatPkr(totalCommission)}
          </div>
        </CeCard>
      </div>

      {items.length === 0 ? (
        <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
          No commission entries recorded yet. Entries are logged automatically when owners confirm
          Web Direct or CricEco App bookings.
        </CeCard>
      ) : (
        <div className="space-y-3">
          {items.map((c) => (
            <CeCard
              key={c.id}
              className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-[family-name:var(--font-sora)] font-bold text-sm">
                    {c.statementMonth} · {c.bookingCode}
                  </span>
                  <CeStatusChip
                    label={c.settlementStatus.toUpperCase()}
                    tone={
                      c.settlementStatus === CommissionSettlementStatus.PAID
                        ? 'green'
                        : c.settlementStatus === CommissionSettlementStatus.INVOICED
                          ? 'blue'
                          : 'amber'
                    }
                  />
                </div>
                <div className="text-xs text-[var(--ce-ink-muted)]">
                  {c.groundName} · Owner: {c.owner.fullName} ({c.owner.email})
                </div>
                <div className="text-xs">
                  Gross: {formatPkr(c.grossAmountPkr)} · 5% Fee:{' '}
                  <strong className="text-[var(--ce-brand-primary)]">
                    {formatPkr(c.commissionAmountPkr)}
                  </strong>
                </div>
              </div>
              <div className="flex gap-2">
                {c.settlementStatus === CommissionSettlementStatus.UNBILLED && (
                  <CeButton
                    dense
                    variant="soft"
                    onClick={() => void setStatus(c.id, CommissionSettlementStatus.INVOICED)}
                  >
                    Mark Invoiced
                  </CeButton>
                )}
                {c.settlementStatus !== CommissionSettlementStatus.PAID && (
                  <CeButton
                    dense
                    onClick={() => void setStatus(c.id, CommissionSettlementStatus.PAID)}
                  >
                    Mark Paid
                  </CeButton>
                )}
              </div>
            </CeCard>
          ))}
        </div>
      )}
    </CePortalShell>
  );
}
