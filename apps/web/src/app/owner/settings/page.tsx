'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, Plus, Star, Trash2 } from 'lucide-react';
import { OwnerPaymentAccount, PaymentMethod, UserRole } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

export default function OwnerPaymentSettingsPage() {
  const { token } = useAuth();
  const [accounts, setAccounts] = useState<OwnerPaymentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add account form
  const [method, setMethod] = useState<OwnerPaymentAccount['method']>(PaymentMethod.JAZZCASH);
  const [accountTitle, setAccountTitle] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [bankName, setBankName] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ paymentAccounts: OwnerPaymentAccount[] }>(
        '/owner/profile/payment-accounts',
        { token },
      );
      setAccounts(res.paymentAccounts);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load payment accounts.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function persist(next: OwnerPaymentAccount[]) {
    if (!token) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ paymentAccounts: OwnerPaymentAccount[] }>(
        '/owner/profile/payment-accounts',
        { method: 'PATCH', token, body: { paymentAccounts: next } },
      );
      setAccounts(res.paymentAccounts);
      setMessage('Payment accounts saved. Bookers will see these details during slot checkout.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not save payment accounts.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const nextAccount: OwnerPaymentAccount = {
      id: `pa_${Date.now()}`,
      method,
      accountTitle: accountTitle.trim(),
      accountNumber: accountNumber.trim(),
      ...(method === PaymentMethod.BANK_TRANSFER && bankName.trim()
        ? { bankName: bankName.trim() }
        : {}),
      isDefault: accounts.length === 0,
    };
    await persist([...accounts, nextAccount]);
    setAccountTitle('');
    setAccountNumber('');
    setBankName('');
  }

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="Payment Accounts"
      subtitle="JazzCash, EasyPaisa, Raast & Bank IBAN accounts shown to captains during booking checkout"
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

      <div className="grid lg:grid-cols-2 gap-6">
        <CeCard className="p-6">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)] flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-[var(--ce-brand-primary)]" />
            Add Payout Account
          </h2>
          <form onSubmit={handleAdd} className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                Payment Channel
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as OwnerPaymentAccount['method'])}
                className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm bg-white"
              >
                <option value={PaymentMethod.JAZZCASH}>JazzCash</option>
                <option value={PaymentMethod.EASYPAISA}>EasyPaisa</option>
                <option value={PaymentMethod.RAAST}>Raast ID</option>
                <option value={PaymentMethod.BANK_TRANSFER}>Bank Transfer (IBAN)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                Account Title
              </label>
              <input
                type="text"
                required
                value={accountTitle}
                onChange={(e) => setAccountTitle(e.target.value)}
                placeholder="Exact account holder name"
                className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                {method === PaymentMethod.BANK_TRANSFER
                  ? 'IBAN / Account Number'
                  : 'Mobile Wallet / Raast Number'}
              </label>
              <input
                type="text"
                required
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder={
                  method === PaymentMethod.BANK_TRANSFER
                    ? 'PK00MEZN0000000000000000'
                    : '0300-1234567'
                }
                className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
              />
            </div>
            {method === PaymentMethod.BANK_TRANSFER && (
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Bank Name
                </label>
                <input
                  type="text"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g. Meezan Bank, HBL, UBL"
                  className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
                />
              </div>
            )}
            <CeButton type="submit" disabled={saving}>
              <Plus className="h-4 w-4" />
              {saving ? 'Saving...' : 'Add Payment Account'}
            </CeButton>
          </form>
        </CeCard>

        <CeCard className="p-6">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
            Active Accounts ({accounts.length})
          </h2>
          {loading ? (
            <div className="mt-4 text-xs text-[var(--ce-ink-muted)]">Loading...</div>
          ) : accounts.length === 0 ? (
            <div className="mt-4 rounded-[14px] bg-[var(--ce-bg-alt)] border border-dashed border-[var(--ce-input-border)] p-6 text-xs text-[var(--ce-ink-muted)]">
              No payout accounts added yet. Add at least one JazzCash, EasyPaisa, Raast, or Bank
              IBAN before publishing advance-payment grounds.
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="rounded-[14px] border border-[var(--ce-border)] p-4 flex items-start justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <CeStatusChip label={acc.method.replace('_', ' ').toUpperCase()} tone="green" />
                      {acc.isDefault && <CeStatusChip label="Default" tone="blue" />}
                    </div>
                    <div className="mt-2 font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-ink)]">
                      {acc.accountTitle}
                    </div>
                    <div className="text-xs font-mono text-[var(--ce-ink-muted)] mt-0.5">
                      {acc.accountNumber}
                      {acc.bankName ? ` · ${acc.bankName}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {!acc.isDefault && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void persist(
                            accounts.map((a) => ({ ...a, isDefault: a.id === acc.id })),
                          )
                        }
                        className="p-1.5 text-[var(--ce-brand-primary)] hover:bg-[var(--ce-mint)] rounded-[8px]"
                        title="Set as default"
                      >
                        <Star className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void persist(accounts.filter((a) => a.id !== acc.id))}
                      className="p-1.5 text-[#C43B2F] hover:bg-[#FBEAE7] rounded-[8px]"
                      title="Remove account"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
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
