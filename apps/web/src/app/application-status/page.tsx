'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { ApplicationStatus } from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { CeBrandLogo, CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface ApplicationLookupResult {
  trackingCode: string;
  applicantName: string;
  groundName: string;
  cityName: string;
  province: string;
  status: ApplicationStatus;
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

function ApplicationStatusInner() {
  const searchParams = useSearchParams();
  const initialCode = searchParams.get('code') ?? '';

  const [code, setCode] = useState(initialCode);
  const [result, setResult] = useState<ApplicationLookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function lookup(targetCode: string) {
    const trimmed = targetCode.trim();
    if (!trimmed) return;
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<ApplicationLookupResult>(
        `/public/applications/${encodeURIComponent(trimmed)}`,
      );
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiClientError ? err.message : 'Application not found.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialCode) void lookup(initialCode);
  }, [initialCode]);

  const tone =
    result?.status === ApplicationStatus.APPROVED
      ? 'green'
      : result?.status === ApplicationStatus.REJECTED
        ? 'red'
        : 'amber';

  return (
    <CeCard className="p-6 sm:p-8">
      <h1 className="font-[family-name:var(--font-sora)] font-bold text-2xl text-[var(--ce-ink)]">
        Track Ground Owner Application
      </h1>
      <p className="mt-1 text-sm text-[var(--ce-ink-muted)]">
        Enter the tracking code issued when you applied (e.g. `CE-APP-...`).
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void lookup(code);
        }}
        className="mt-5 flex gap-2.5"
      >
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="CE-APP-YYYYMMDD-XXXX"
            className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] pl-10 pr-4 py-2.5 text-sm uppercase focus:outline-none focus:border-[var(--ce-brand-primary)]"
          />
        </div>
        <CeButton type="submit" disabled={loading}>
          {loading ? 'Checking...' : 'Check'}
        </CeButton>
      </form>

      {error && (
        <div className="mt-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      {result && (
        <div className="mt-6 rounded-[16px] border border-[var(--ce-border)] bg-[var(--ce-bg-alt)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="text-xs font-bold text-[var(--ce-ink-muted)] uppercase">
                {result.trackingCode}
              </div>
              <div className="font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
                {result.groundName}
              </div>
              <div className="text-xs text-[var(--ce-ink-muted)]">
                {result.applicantName} · {result.cityName}, {result.province}
              </div>
            </div>
            <CeStatusChip label={result.status.toUpperCase()} tone={tone} />
          </div>

          {result.reviewNotes && (
            <div className="rounded-[12px] bg-white border border-[var(--ce-border)] p-3 text-xs text-[var(--ce-ink)]">
              <strong>Review Note:</strong> {result.reviewNotes}
            </div>
          )}

          {result.status === ApplicationStatus.APPROVED && (
            <div className="pt-2">
              <Link href="/login">
                <CeButton>Sign In to Ground Owner Portal</CeButton>
              </Link>
            </div>
          )}
        </div>
      )}
    </CeCard>
  );
}

export default function ApplicationStatusPage() {
  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex flex-col">
      <header className="ce-brand-gradient text-white px-6 py-5">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <CeBrandLogo size={36} onDark />
            <span className="font-[family-name:var(--font-sora)] font-bold text-base">
              CricEco Grounds
            </span>
          </Link>
          <Link href="/register-ground" className="text-xs font-semibold text-white/85 hover:text-white">
            Apply to List Ground
          </Link>
        </div>
      </header>
      <main className="flex-1 max-w-xl w-full mx-auto px-4 py-10">
        <Suspense fallback={<div className="text-sm text-[var(--ce-ink-muted)]">Loading...</div>}>
          <ApplicationStatusInner />
        </Suspense>
      </main>
    </div>
  );
}
