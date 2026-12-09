'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  ClipboardCheck,
  Globe2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { formatPkr, UserRole } from '@criceco/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard } from '@/components/ui';

interface AdminOverview {
  pendingApplications: number;
  verifiedOwners: number;
  activeGrounds: number;
  draftGrounds: number;
  suspendedGrounds: number;
  citiesCovered: number;
  confirmedBookingsCount: number;
  statementMonth: string;
  monthlyGmvPkr: number;
  monthlyCommissionPkr: number;
  unbilledCommissionPkr: number;
}

export default function AdminOverviewPage() {
  const { token } = useAuth();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    apiFetch<AdminOverview>('/admin/overview', { token })
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load KPIs.'));
  }, [token]);

  const kpis = data
    ? [
        {
          label: 'Pending Applications',
          value: String(data.pendingApplications),
          icon: ClipboardCheck,
          sub: 'Awaiting KYC review',
        },
        {
          label: 'Active Grounds',
          value: String(data.activeGrounds),
          icon: Building2,
          sub: `${data.draftGrounds} draft · ${data.suspendedGrounds} suspended`,
        },
        {
          label: 'Verified Owners',
          value: String(data.verifiedOwners),
          icon: Users,
          sub: 'Active venue partners',
        },
        {
          label: 'Cities Covered',
          value: String(data.citiesCovered),
          icon: Globe2,
          sub: 'Across Pakistan',
        },
        {
          label: `Monthly GMV (${data.statementMonth})`,
          value: formatPkr(data.monthlyGmvPkr),
          icon: TrendingUp,
          sub: `5% Fee: ${formatPkr(data.monthlyCommissionPkr)}`,
        },
      ]
    : [];

  return (
    <CePortalShell
      requiredRole={UserRole.ADMIN}
      title="National Overview"
      subtitle="Live operational telemetry across Pakistan's CricEco Grounds network"
      action={
        <Link href="/admin/applications">
          <CeButton>Review Applications</CeButton>
        </Link>
      }
    >
      {error && (
        <div className="mb-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      {!data ? (
        <div className="text-sm text-[var(--ce-ink-muted)]">Loading live overview metrics...</div>
      ) : (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {kpis.map((kpi) => {
              const Icon = kpi.icon;
              return (
                <CeCard key={kpi.label} className="p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--ce-ink-muted)]">
                      {kpi.label}
                    </span>
                    <span className="h-9 w-9 rounded-[11px] bg-[var(--ce-mint)] text-[var(--ce-brand-primary)] flex items-center justify-center">
                      <Icon className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-3 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular text-[var(--ce-ink)]">
                    {kpi.value}
                  </div>
                  <div className="mt-1 text-xs text-[var(--ce-ink-muted)]">{kpi.sub}</div>
                </CeCard>
              );
            })}
          </div>

          <div className="mt-6 grid md:grid-cols-2 gap-4">
            <CeCard className="p-5">
              <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                Onboarding Queue
              </h2>
              <p className="mt-1 text-sm text-[var(--ce-ink-muted)]">
                Review uploaded CNIC and ground ownership documents and activate new
                ground owner portal accounts in one click.
              </p>
              <div className="mt-4">
                <Link href="/admin/applications">
                  <CeButton>Open Applications Queue ({data.pendingApplications})</CeButton>
                </Link>
              </div>
            </CeCard>

            <CeCard className="p-5">
              <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                Ground Directory & Moderation
              </h2>
              <p className="mt-1 text-sm text-[var(--ce-ink-muted)]">
                Inspect all cricket grounds nationwide, verify active slot setups, and suspend or
                reactivate listings.
              </p>
              <div className="mt-4">
                <Link href="/admin/grounds">
                  <CeButton variant="soft">Manage Grounds</CeButton>
                </Link>
              </div>
            </CeCard>
          </div>
        </>
      )}
    </CePortalShell>
  );
}
