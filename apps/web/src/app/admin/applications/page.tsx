'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, XCircle } from 'lucide-react';
import { ApplicationStatus, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface ApplicationItem {
  id: string;
  trackingCode: string;
  applicantName: string;
  email: string;
  phone: string;
  cnicNumber: string;
  groundName: string;
  city: { id: number; name: string; province: string };
  address: string;
  documentPreviewUrl: string | null;
  status: ApplicationStatus;
  reviewNotes: string | null;
  createdAt: string;
}

export default function AdminApplicationsPage() {
  const { token } = useAuth();
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus>(ApplicationStatus.PENDING);
  const [items, setItems] = useState<ApplicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [provisionedCreds, setProvisionedCreds] = useState<{
    email: string;
    temporaryPassword: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ items: ApplicationItem[] }>(
        `/admin/applications?status=${statusFilter}`,
        { token },
      );
      setItems(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load applications.');
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleApprove(id: string) {
    if (!token) return;
    setBusyId(id);
    setError(null);
    try {
      const res = await apiFetch<{
        owner: { email: string };
        temporaryPassword: string | null;
      }>(`/admin/applications/${id}/approve`, { method: 'POST', token });
      setProvisionedCreds({
        email: res.owner.email,
        temporaryPassword: res.temporaryPassword,
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(id: string) {
    if (!token || rejectReason.trim().length < 3) return;
    setBusyId(id);
    setError(null);
    try {
      await apiFetch(`/admin/applications/${id}/reject`, {
        method: 'POST',
        token,
        body: { reason: rejectReason.trim() },
      });
      setRejectingId(null);
      setRejectReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Rejection failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.ADMIN}
      title="Ground Owner Applications"
      subtitle="Verify CNIC & ownership documents and activate ground owner accounts"
    >
      {/* Status Tabs */}
      <div className="flex gap-2 flex-wrap mb-5">
        {[
          { key: ApplicationStatus.PENDING, label: 'Pending Review' },
          { key: ApplicationStatus.APPROVED, label: 'Approved' },
          { key: ApplicationStatus.REJECTED, label: 'Rejected' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`rounded-[11px] px-4 py-2 text-xs font-bold border transition-colors ${
              statusFilter === tab.key
                ? 'bg-[var(--ce-brand-primary)] text-white border-[var(--ce-brand-primary)]'
                : 'bg-white text-[var(--ce-ink-muted)] border-[var(--ce-border)] hover:bg-[var(--ce-mint)]/50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {provisionedCreds && (
        <div className="mb-5 rounded-[16px] bg-[var(--ce-mint)] border border-[var(--ce-mint-2)] p-4">
          <div className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-brand-primary)]">
            Ground Owner Account Activated
          </div>
          <p className="mt-1 text-xs text-[var(--ce-ink)]">
            <strong>Email:</strong> {provisionedCreds.email}
            {provisionedCreds.temporaryPassword ? (
              <>
                {' '}· <strong>Temporary Password:</strong>{' '}
                <code className="bg-white px-2 py-0.5 rounded font-mono">
                  {provisionedCreds.temporaryPassword}
                </code>
              </>
            ) : (
              ' (existing account linked)'
            )}
          </p>
          <div className="mt-2 flex gap-2">
            {provisionedCreds.temporaryPassword && (
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard.writeText(provisionedCreds.temporaryPassword ?? '')
                }
                className="inline-flex items-center gap-1 rounded-[9px] bg-white border border-[var(--ce-border)] px-2.5 py-1 text-xs font-bold text-[var(--ce-brand-primary)]"
              >
                <Copy className="h-3 w-3" />
                Copy Temp Password
              </button>
            )}
            <button
              type="button"
              onClick={() => setProvisionedCreds(null)}
              className="text-xs font-semibold text-[var(--ce-ink-muted)] hover:underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-[var(--ce-ink-muted)]">Loading applications...</div>
      ) : items.length === 0 ? (
        <CeCard className="p-8 text-center text-sm text-[var(--ce-ink-muted)]">
          No applications in <strong>{statusFilter}</strong> status.
        </CeCard>
      ) : (
        <div className="space-y-4">
          {items.map((app) => (
            <CeCard key={app.id} className="p-5">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-[var(--ce-brand-primary)]">
                      {app.trackingCode}
                    </span>
                    <CeStatusChip
                      label={app.status.toUpperCase()}
                      tone={
                        app.status === ApplicationStatus.APPROVED
                          ? 'green'
                          : app.status === ApplicationStatus.REJECTED
                            ? 'red'
                            : 'amber'
                      }
                    />
                  </div>
                  <h3 className="font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
                    {app.groundName}
                  </h3>
                  <div className="text-xs text-[var(--ce-ink-muted)] space-y-0.5">
                    <div>
                      <strong>Applicant:</strong> {app.applicantName} · {app.email} · {app.phone}
                    </div>
                    <div>
                      <strong>CNIC:</strong> {app.cnicNumber}
                    </div>
                    <div>
                      <strong>Location:</strong> {app.address}, {app.city.name} ({app.city.province}
                      )
                    </div>
                  </div>
                  {app.documentPreviewUrl && (
                    <a
                      href={app.documentPreviewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 mt-2 rounded-[10px] bg-[var(--ce-mint)] px-3 py-1.5 text-xs font-bold text-[var(--ce-brand-primary)] hover:bg-[var(--ce-mint-2)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Preview Uploaded Document
                    </a>
                  )}
                  {app.reviewNotes && (
                    <div className="mt-2 text-xs text-[#C43B2F] font-semibold">
                      Rejection Note: {app.reviewNotes}
                    </div>
                  )}
                </div>

                {app.status === ApplicationStatus.PENDING && (
                  <div className="flex flex-col gap-2 shrink-0 min-w-[200px]">
                    <CeButton
                      disabled={busyId === app.id}
                      onClick={() => void handleApprove(app.id)}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {busyId === app.id ? 'Provisioning...' : 'Approve & Provision'}
                    </CeButton>
                    <CeButton
                      variant="danger"
                      disabled={busyId === app.id}
                      onClick={() => {
                        setRejectingId(app.id);
                        setRejectReason('');
                      }}
                    >
                      <XCircle className="h-4 w-4" />
                      Reject
                    </CeButton>
                  </div>
                )}
              </div>

              {rejectingId === app.id && (
                <div className="mt-4 pt-4 border-t border-[var(--ce-hairline)] space-y-3">
                  <textarea
                    rows={2}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Explain why this application is rejected (sent to applicant)..."
                    className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <CeButton
                      variant="danger"
                      disabled={busyId === app.id || rejectReason.trim().length < 3}
                      onClick={() => void handleReject(app.id)}
                    >
                      Confirm Rejection
                    </CeButton>
                    <CeButton variant="soft" onClick={() => setRejectingId(null)}>
                      Cancel
                    </CeButton>
                  </div>
                </div>
              )}
            </CeCard>
          ))}
        </div>
      )}
    </CePortalShell>
  );
}
