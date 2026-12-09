'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  FileCheck2,
  Upload,
} from 'lucide-react';
import { cnicSchema, pakistanPhoneSchema } from '@criceco/shared';
import { apiFetch, ApiClientError, uploadFileToPresignedUrl } from '@/lib/api';
import { CeCitySelect, CityOption } from '@/components/forms/ce-city-select';
import { CeBrandLogo, CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface SubmittedApplication {
  trackingCode: string;
  groundName: string;
  cityName: string;
  province: string;
  status: string;
}

export default function RegisterGroundPage() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [applicantName, setApplicantName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [cnicNumber, setCnicNumber] = useState('');

  const [groundName, setGroundName] = useState('');
  const [city, setCity] = useState<CityOption | null>(null);
  const [address, setAddress] = useState('');

  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploadedDocKey, setUploadedDocKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedApplication | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleDocUpload(file: File) {
    setError(null);
    setDocFile(file);
    setUploading(true);
    try {
      const presigned = await apiFetch<{ s3Key: string; uploadUrl: string }>(
        '/public/applications/presign-doc',
        {
          method: 'POST',
          body: { contentType: file.type, fileName: file.name },
        },
      );
      await uploadFileToPresignedUrl(presigned.uploadUrl, file);
      setUploadedDocKey(presigned.s3Key);
    } catch (err) {
      setUploadedDocKey(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Document upload failed. Use JPEG, PNG, WebP, or PDF.',
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!city) {
      setError('Please select a city from the Pakistan city directory.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await apiFetch<SubmittedApplication>('/public/applications', {
        method: 'POST',
        body: {
          applicantName,
          email,
          phone,
          cnicNumber,
          groundName,
          cityId: city.id,
          address,
          ...(uploadedDocKey ? { documentS3Key: uploadedDocKey } : {}),
        },
      });
      setSubmitted(result);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to submit application right now.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex flex-col">
      <header className="ce-brand-gradient text-white px-6 py-5">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <CeBrandLogo size={36} onDark />
            <div>
              <div className="font-[family-name:var(--font-sora)] font-bold text-base">
                CricEco Grounds
              </div>
              <div className="text-[11px] text-[#8BBB92] font-semibold">
                Ground Owner Onboarding
              </div>
            </div>
          </Link>
          <div className="flex items-center gap-4 text-xs font-semibold">
            <Link href="/application-status" className="text-white/85 hover:text-white">
              Track Application
            </Link>
            <Link href="/login" className="text-white/85 hover:text-white">
              Portal Sign In
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-10">
        {submitted ? (
          <CeCard className="p-8 text-center">
            <div className="mx-auto h-14 w-14 rounded-full bg-[var(--ce-mint)] flex items-center justify-center text-[var(--ce-brand-primary)]">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h1 className="mt-4 font-[family-name:var(--font-sora)] font-bold text-2xl text-[var(--ce-ink)]">
              Application Submitted
            </h1>
            <p className="mt-2 text-sm text-[var(--ce-ink-muted)]">
              Your request to list <strong>{submitted.groundName}</strong> ({submitted.cityName},{' '}
              {submitted.province}) is now queued for CricEco verification.
            </p>

            <div className="mt-6 rounded-[16px] bg-[var(--ce-mint)] p-5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ce-brand-primary)]">
                Your Tracking Code
              </div>
              <div className="mt-1 font-[family-name:var(--font-sora)] font-bold text-2xl ce-tabular text-[var(--ce-ink)]">
                {submitted.trackingCode}
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(submitted.trackingCode);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-[10px] bg-white border border-[var(--ce-border)] px-3 py-1.5 text-xs font-bold text-[var(--ce-brand-primary)]"
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? 'Copied!' : 'Copy Tracking Code'}
              </button>
            </div>

            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link href={`/application-status?code=${encodeURIComponent(submitted.trackingCode)}`}>
                <CeButton>Track Live Status</CeButton>
              </Link>
              <Link href="/">
                <CeButton variant="soft">Return Home</CeButton>
              </Link>
            </div>
          </CeCard>
        ) : (
          <CeCard className="p-6 sm:p-8">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h1 className="font-[family-name:var(--font-sora)] font-bold text-2xl text-[var(--ce-ink)]">
                  List Your Cricket Ground
                </h1>
                <p className="text-sm text-[var(--ce-ink-muted)] mt-1">
                  Verified owners get their own portal, weekly slot/pricing control, and sync to
                  the CricEco ecosystem.
                </p>
              </div>
              <CeStatusChip label={`Step ${step} of 3`} tone="green" />
            </div>

            {/* Stepper */}
            <div className="mt-6 grid grid-cols-3 gap-2">
              {[
                { num: 1, label: 'Owner Identity' },
                { num: 2, label: 'Ground Location' },
                { num: 3, label: 'KYC Proof' },
              ].map((s) => (
                <div
                  key={s.num}
                  className={`rounded-[12px] px-3 py-2 text-xs font-bold border ${
                    step === s.num
                      ? 'bg-[var(--ce-brand-primary)] text-white border-[var(--ce-brand-primary)]'
                      : step > s.num
                        ? 'bg-[var(--ce-mint)] text-[var(--ce-brand-primary)] border-[var(--ce-mint-2)]'
                        : 'bg-white text-[var(--ce-ink-muted)] border-[var(--ce-border)]'
                  }`}
                >
                  {s.num}. {s.label}
                </div>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {step === 1 && (
                <>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      Owner Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={applicantName}
                      onChange={(e) => setApplicantName(e.target.value)}
                      placeholder="Full legal name as on CNIC"
                      className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                        Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@domain.com"
                        className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                        Pakistani Mobile (11 digits)
                      </label>
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0300-1234567"
                        className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      CNIC Number (13 digits)
                    </label>
                    <input
                      type="text"
                      required
                      value={cnicNumber}
                      onChange={(e) => setCnicNumber(e.target.value)}
                      placeholder="35202-1234567-1"
                      className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                    />
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      Cricket Ground Name
                    </label>
                    <input
                      type="text"
                      required
                      value={groundName}
                      onChange={(e) => setGroundName(e.target.value)}
                      placeholder="Official venue or complex name"
                      className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      City (436 Pakistan Cities)
                    </label>
                    <CeCitySelect value={city?.id ?? null} onChange={setCity} required />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[var(--ce-ink-muted)] mb-1.5">
                      Complete Ground Address
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street, block/sector, nearest landmark"
                      className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
                    />
                  </div>
                </>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="rounded-[16px] border-[1.5px] border-dashed border-[var(--ce-input-border)] bg-[var(--ce-bg-alt)] p-6 text-center">
                    <Upload className="h-8 w-8 mx-auto text-[var(--ce-brand-primary)]" />
                    <div className="mt-2 font-[family-name:var(--font-sora)] font-semibold text-sm text-[var(--ce-ink)]">
                      Upload CNIC Copy or Ground Ownership / Lease Proof
                    </div>
                    <p className="mt-1 text-xs text-[var(--ce-ink-muted)]">
                      Stored securely and privately. Only CricEco verification staff can review it.
                    </p>
                    <label className="mt-4 inline-flex items-center gap-2 cursor-pointer rounded-[12px] bg-white border border-[var(--ce-border)] px-4 py-2 text-xs font-bold text-[var(--ce-brand-primary)] hover:bg-[var(--ce-mint)]/50">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleDocUpload(file);
                        }}
                      />
                      {uploading ? 'Uploading document...' : 'Choose Image or PDF'}
                    </label>

                    {uploadedDocKey && docFile && (
                      <div className="mt-3 inline-flex items-center gap-2 rounded-[10px] bg-[var(--ce-mint)] px-3 py-1.5 text-xs font-bold text-[var(--ce-brand-primary)]">
                        <FileCheck2 className="h-4 w-4" />
                        Uploaded: {docFile.name}
                      </div>
                    )}
                  </div>

                  <div className="rounded-[14px] bg-[var(--ce-mint)]/60 p-4 text-xs text-[var(--ce-ink)] space-y-1">
                    <div className="font-bold text-[var(--ce-brand-primary)]">Review Summary</div>
                    <div>
                      <strong>Applicant:</strong> {applicantName} ({email} · {phone})
                    </div>
                    <div>
                      <strong>Venue:</strong> {groundName} — {city?.name}, {city?.province}
                    </div>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-3.5 py-2.5 text-xs font-semibold text-[#C43B2F]">
                  {error}
                </div>
              )}

              <div className="pt-2 flex items-center justify-between gap-3">
                {step > 1 ? (
                  <CeButton
                    type="button"
                    variant="soft"
                    onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Back
                  </CeButton>
                ) : (
                  <div />
                )}

                {step < 3 ? (
                  <CeButton
                    type="button"
                    onClick={() => {
                      setError(null);
                      if (step === 1) {
                        if (!applicantName.trim() || !email.trim() || !phone.trim() || !cnicNumber.trim()) {
                          setError('Complete all owner identity fields before continuing.');
                          return;
                        }
                        const phoneCheck = pakistanPhoneSchema.safeParse(phone);
                        if (!phoneCheck.success) {
                          setError(phoneCheck.error.issues[0]?.message ?? 'Enter a valid 11-digit Pakistani mobile number (e.g. 0300-1234567).');
                          return;
                        }
                        const cnicCheck = cnicSchema.safeParse(cnicNumber);
                        if (!cnicCheck.success) {
                          setError(cnicCheck.error.issues[0]?.message ?? 'Enter a valid 13-digit CNIC (e.g. 35202-1234567-1).');
                          return;
                        }
                      }
                      if (step === 2 && (!groundName.trim() || !city || !address.trim())) {
                        setError('Complete ground name, city, and address before continuing.');
                        return;
                      }
                      setStep((s) => (s === 1 ? 2 : 3));
                    }}
                  >
                    Continue
                    <ArrowRight className="h-4 w-4" />
                  </CeButton>
                ) : (
                  <CeButton type="submit" disabled={submitting || uploading}>
                    {submitting ? 'Submitting Application...' : 'Submit Application'}
                  </CeButton>
                )}
              </div>
            </form>
          </CeCard>
        )}
      </main>
    </div>
  );
}
