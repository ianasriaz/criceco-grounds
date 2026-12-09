'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
import { UserRole } from '@criceco/shared';
import { ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CeBrandLogo, CeButton, CeCard } from '@/components/ui';

export default function LoginPage() {
  const { signIn, completeNewPassword } = useAuth();
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challengeSession, setChallengeSession] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const outcome = await signIn(email, password);
      if (outcome.status === 'NEW_PASSWORD_REQUIRED') {
        setChallengeSession(outcome.session);
        return;
      }
      router.push(outcome.principal.role === UserRole.ADMIN ? '/admin' : '/owner');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetPermanentPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (!challengeSession) return;
    setSubmitting(true);
    try {
      const principal = await completeNewPassword(email, challengeSession, newPassword);
      router.push(principal.role === UserRole.ADMIN ? '/admin' : '/owner');
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Could not update your password.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex flex-col">
      <div className="ce-brand-gradient text-white px-6 py-5">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <CeBrandLogo size={36} onDark />
            <div>
              <div className="font-[family-name:var(--font-sora)] font-bold text-base">
                CricEco Grounds
              </div>
              <div className="text-[11px] text-[#8BBB92] font-semibold">
                Owner & Admin Portal Sign In
              </div>
            </div>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/85 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Home
          </Link>
        </div>
      </div>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <CeCard className="p-6 sm:p-8">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--ce-brand-primary)]">
              <ShieldCheck className="h-4 w-4" />
              CricEco Verified Portal Access
            </div>

            {!challengeSession ? (
              <>
                <h1 className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl text-[var(--ce-ink)]">
                  Portal Sign In
                </h1>
                <p className="mt-1 text-sm text-[var(--ce-ink-muted)]">
                  Sign in with your approved Ground Owner or CricEco Admin email and password.
                </p>

                <form onSubmit={handleLogin} className="mt-6 space-y-4">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                      />
                    </div>
                  </div>

                  {error && (
                    <div className="rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-3.5 py-2.5 text-xs font-semibold text-[#C43B2F]">
                      {error}
                    </div>
                  )}

                  <CeButton type="submit" disabled={submitting} className="w-full justify-center">
                    {submitting ? 'Signing in...' : 'Sign In to Portal'}
                  </CeButton>
                </form>

                <div className="mt-6 pt-5 border-t border-[var(--ce-hairline)] text-center text-xs text-[var(--ce-ink-muted)]">
                  Own a cricket ground?{' '}
                  <Link
                    href="/register-ground"
                    className="font-bold text-[var(--ce-brand-primary)] hover:underline"
                  >
                    Apply to list your ground
                  </Link>
                </div>
              </>
            ) : (
              <>
                <h1 className="mt-2 font-[family-name:var(--font-sora)] font-bold text-2xl text-[var(--ce-ink)]">
                  Set Permanent Password
                </h1>
                <p className="mt-1 text-sm text-[var(--ce-ink-muted)]">
                  First-time sign-in detected for <strong>{email}</strong>. Choose a permanent
                  password (min 10 characters with uppercase, lowercase, digit, and symbol).
                </p>

                <form onSubmit={handleSetPermanentPassword} className="mt-6 space-y-4">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      New Permanent Password
                    </label>
                    <div className="relative">
                      <KeyRound className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        minLength={10}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Min 10 chars, upper, lower, digit, symbol"
                        className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      Confirm Permanent Password
                    </label>
                    <div className="relative">
                      <Lock className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        minLength={10}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your new password"
                        className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                      />
                    </div>
                  </div>

                  {error && (
                    <div className="rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-3.5 py-2.5 text-xs font-semibold text-[#C43B2F]">
                      {error}
                    </div>
                  )}

                  <CeButton type="submit" disabled={submitting} className="w-full justify-center">
                    {submitting ? 'Saving password...' : 'Save Password & Enter Portal'}
                  </CeButton>
                </form>
              </>
            )}
          </CeCard>
        </div>
      </main>
    </div>
  );
}
