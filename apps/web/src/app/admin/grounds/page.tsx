'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatPkr, GroundStatus, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface AdminGroundItem {
  id: string;
  name: string;
  city: { id: number; name: string; province: string };
  area: string;
  pitchType: string;
  paymentPolicy: string;
  advancePercent: number;
  defaultHourlyRatePkr: number;
  status: GroundStatus;
  owner: { id: string; fullName: string; email: string; phone: string };
  slotTemplateCount: number;
  bookingCount: number;
}

export default function AdminGroundsPage() {
  const { token } = useAuth();
  const [grounds, setGrounds] = useState<AdminGroundItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ items: AdminGroundItem[] }>('/admin/grounds', { token });
      setGrounds(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load grounds.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStatus(id: string, status: GroundStatus) {
    if (!token) return;
    setBusyId(id);
    setError(null);
    try {
      await apiFetch(`/admin/grounds/${id}/status`, {
        method: 'PATCH',
        token,
        body: { status },
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Status update failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.ADMIN}
      title="Nationwide Ground Directory"
      subtitle="Moderate listed cricket grounds across all cities"
    >
      {error && (
        <div className="mb-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-[var(--ce-ink-muted)]">Loading ground directory...</div>
      ) : grounds.length === 0 ? (
        <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
          No grounds have been created by verified ground owners yet.
        </CeCard>
      ) : (
        <div className="space-y-3">
          {grounds.map((g) => (
            <CeCard
              key={g.id}
              className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                    {g.name}
                  </h3>
                  <CeStatusChip
                    label={g.status.toUpperCase()}
                    tone={
                      g.status === GroundStatus.ACTIVE
                        ? 'green'
                        : g.status === GroundStatus.SUSPENDED
                          ? 'red'
                          : 'amber'
                    }
                  />
                </div>
                <div className="mt-1 text-xs text-[var(--ce-ink-muted)]">
                  {g.area}, {g.city.name} ({g.city.province}) · Owner: {g.owner.fullName} (
                  {g.owner.email})
                </div>
                <div className="mt-1 text-xs text-[var(--ce-ink-muted)]">
                  Base: {formatPkr(g.defaultHourlyRatePkr)} · {g.slotTemplateCount} weekly slots ·{' '}
                  {g.bookingCount} bookings
                </div>
              </div>

              <div className="flex gap-2 shrink-0">
                {g.status !== GroundStatus.ACTIVE && (
                  <CeButton
                    disabled={busyId === g.id}
                    onClick={() => void changeStatus(g.id, GroundStatus.ACTIVE)}
                  >
                    Activate
                  </CeButton>
                )}
                {g.status !== GroundStatus.SUSPENDED && (
                  <CeButton
                    variant="danger"
                    disabled={busyId === g.id}
                    onClick={() => void changeStatus(g.id, GroundStatus.SUSPENDED)}
                  >
                    Suspend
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
