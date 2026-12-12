'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, RefreshCw } from 'lucide-react';
import { ApiClientStatus, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface ApiClientRow {
  id: string;
  name: string;
  clientId: string;
  webhookUrl: string | null;
  status: ApiClientStatus;
  bookingsCount: number;
  webhookEventsCount: number;
}

export default function AdminApiClientsPage() {
  const { token } = useAuth();
  const [clients, setClients] = useState<ApiClientRow[]>([]);
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newlyCreated, setNewlyCreated] = useState<{
    clientId: string;
    apiKey: string;
    webhookSecret: string;
  } | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const res = await apiFetch<{ items: ApiClientRow[] }>('/admin/api-clients', { token });
    setClients(res.items);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{
        clientId: string;
        apiKey: string;
        webhookSecret: string;
      }>('/admin/api-clients', {
        method: 'POST',
        token,
        body: {
          name,
          clientId,
          ...(webhookUrl.trim() ? { webhookUrl: webhookUrl.trim() } : {}),
        },
      });
      setNewlyCreated(res);
      setName('');
      setClientId('');
      setWebhookUrl('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create API client.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(c: ApiClientRow) {
    if (!token) return;
    const nextStatus =
      c.status === ApiClientStatus.ACTIVE ? ApiClientStatus.REVOKED : ApiClientStatus.ACTIVE;
    await apiFetch(`/admin/api-clients/${c.id}`, {
      method: 'PATCH',
      token,
      body: { status: nextStatus },
    });
    await load();
  }

  async function rotateCredentials(c: ApiClientRow) {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{
        clientId: string;
        apiKey: string;
        webhookSecret: string;
      }>(`/admin/api-clients/${c.id}/rotate`, {
        method: 'POST',
        token,
        body: {
          rotateApiKey: true,
          rotateWebhookSecret: true,
          revokePreviousImmediately: false,
        },
      });
      setNewlyCreated(res);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Credential rotation failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.ADMIN}
      title="Connected Apps & Integrations"
      subtitle="Manage access keys and booking status notifications for the CricEco mobile app and authorized partners"
    >
      {newlyCreated && (
        <div className="mb-5 rounded-[16px] bg-[var(--ce-mint)] border border-[var(--ce-mint-2)] p-5 space-y-2">
          <div className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-brand-primary)]">
            Save These Credentials Now (Shown Only Once)
          </div>
          <div className="text-xs font-mono space-y-1">
            <div>
              <strong>X-Client-Id:</strong> {newlyCreated.clientId}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <strong>X-API-Key:</strong>{' '}
              <code className="bg-white px-2 py-0.5 rounded">{newlyCreated.apiKey}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(newlyCreated.apiKey)}
                className="inline-flex items-center gap-1 text-[var(--ce-brand-primary)] font-sans font-bold"
              >
                <Copy className="h-3 w-3" /> Copy
              </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <strong>Signing Secret:</strong>{' '}
              <code className="bg-white px-2 py-0.5 rounded">{newlyCreated.webhookSecret}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(newlyCreated.webhookSecret)}
                className="inline-flex items-center gap-1 text-[var(--ce-brand-primary)] font-sans font-bold"
              >
                <Copy className="h-3 w-3" /> Copy
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setNewlyCreated(null)}
            className="text-xs font-bold text-[var(--ce-ink-muted)] hover:underline"
          >
            I have saved these secrets — Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <CeCard className="lg:col-span-5 p-6">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-base flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--ce-brand-primary)]" />
            Register New Partner Client
          </h2>
          <form onSubmit={handleCreate} className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                Partner Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. CricEco Mobile App"
                className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                Client ID (Slug)
              </label>
              <input
                type="text"
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="criceco-mobile-app"
                className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                Webhook Endpoint URL (Optional)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://api.example.com/webhooks/grounds"
                className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
              />
            </div>
            <CeButton type="submit" disabled={busy}>
              <Plus className="h-4 w-4" />
              {busy ? 'Generating Key...' : 'Generate API Key & Secret'}
            </CeButton>
          </form>
        </CeCard>

        <CeCard className="lg:col-span-7 p-6">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-base mb-4">
            Registered Partner Clients ({clients.length})
          </h2>
          {clients.length === 0 ? (
            <div className="text-xs text-[var(--ce-ink-muted)]">
              No partner API clients created yet.
            </div>
          ) : (
            <div className="space-y-3">
              {clients.map((c) => (
                <div
                  key={c.id}
                  className="rounded-[12px] border border-[var(--ce-border)] p-4 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-[family-name:var(--font-sora)] font-bold text-sm">
                        {c.name}
                      </span>
                      <CeStatusChip
                        label={c.status.toUpperCase()}
                        tone={c.status === ApiClientStatus.ACTIVE ? 'green' : 'red'}
                      />
                    </div>
                    <div className="text-xs font-mono text-[var(--ce-ink-muted)] mt-0.5">
                      X-Client-Id: {c.clientId}
                    </div>
                    {c.webhookUrl && (
                      <div className="text-xs text-[var(--ce-ink-muted)] truncate max-w-md">
                        Webhook: {c.webhookUrl}
                      </div>
                    )}
                    <div className="text-xs text-[var(--ce-ink-muted)] mt-0.5">
                      {c.bookingsCount} synced bookings · {c.webhookEventsCount} webhook deliveries
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <CeButton
                      dense
                      variant="soft"
                      disabled={busy}
                      onClick={() => void rotateCredentials(c)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Rotate Keys
                    </CeButton>
                    <CeButton
                      dense
                      variant={c.status === ApiClientStatus.ACTIVE ? 'danger' : 'soft'}
                      onClick={() => void toggleStatus(c)}
                    >
                      {c.status === ApiClientStatus.ACTIVE ? 'Revoke' : 'Reactivate'}
                    </CeButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CeCard>
      </div>
    </CePortalShell>
  );
}
