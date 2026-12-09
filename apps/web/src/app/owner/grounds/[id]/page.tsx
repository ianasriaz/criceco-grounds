'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  CalendarOff,
  Clock,
  ImagePlus,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import {
  formatPkr,
  GroundStatus,
  PaymentPolicyType,
  SlotOverrideType,
  UserRole,
} from '@criceco/shared';
import { apiFetch, ApiClientError, uploadFileToPresignedUrl } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface GroundPhoto {
  id: string;
  s3Key: string;
  url: string;
  isCover: boolean;
}

interface SlotTemplateRow {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  pricePkr: number;
  label: string;
  isActive: boolean;
}

interface SlotOverrideRow {
  id: string;
  slotDate: string;
  startTime: string;
  endTime: string;
  overrideType: SlotOverrideType;
  overridePricePkr: number | null;
  reason: string | null;
}

interface OwnedGroundDetail {
  id: string;
  name: string;
  city: { id: number; name: string; province: string };
  area: string;
  address: string;
  pitchType: string;
  boundaryLength: string;
  outfieldRadius: string;
  practiceNets: number;
  amenities: string[];
  defaultHourlyRatePkr: number;
  paymentPolicy: PaymentPolicyType;
  advancePercent: number;
  status: GroundStatus;
  photos: GroundPhoto[];
  slotTemplates: SlotTemplateRow[];
  slotOverrides: SlotOverrideRow[];
}

export default function OwnerGroundDetailPage() {
  const params = useParams<{ id: string }>();
  const groundId = params.id;
  const { token } = useAuth();

  const [ground, setGround] = useState<OwnedGroundDetail | null>(null);
  const [tab, setTab] = useState<'details' | 'photos' | 'slots' | 'overrides'>('details');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Editable details
  const [paymentPolicy, setPaymentPolicy] = useState<PaymentPolicyType>(
    PaymentPolicyType.PARTIAL_ADVANCE,
  );
  const [advancePercent, setAdvancePercent] = useState(30);
  const [defaultRate, setDefaultRate] = useState(5000);
  const [savingDetails, setSavingDetails] = useState(false);

  // Photos
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Weekly slots editor
  const [slots, setSlots] = useState<SlotTemplateRow[]>([]);
  const [savingSlots, setSavingSlots] = useState(false);

  // Override form
  const [ovDate, setOvDate] = useState('');
  const [ovType, setOvType] = useState<SlotOverrideType>(SlotOverrideType.MAINTENANCE);
  const [ovStart, setOvStart] = useState('');
  const [ovEnd, setOvEnd] = useState('');
  const [ovPrice, setOvPrice] = useState(18000);
  const [ovReason, setOvReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);

  const load = useCallback(async () => {
    if (!token || !groundId) return;
    setLoading(true);
    try {
      const data = await apiFetch<OwnedGroundDetail>(`/owner/grounds/${groundId}`, { token });
      setGround(data);
      setPaymentPolicy(data.paymentPolicy);
      setAdvancePercent(data.advancePercent);
      setDefaultRate(data.defaultHourlyRatePkr);
      setSlots(
        data.slotTemplates.map((s) => ({
          dayOfWeek: s.dayOfWeek,
          startTime: s.startTime,
          endTime: s.endTime,
          pricePkr: s.pricePkr,
          label: s.label,
          isActive: s.isActive,
        })),
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load ground.');
    } finally {
      setLoading(false);
    }
  }, [token, groundId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveDetails(nextStatus?: GroundStatus.ACTIVE | GroundStatus.DRAFT) {
    if (!token || !ground) return;
    setError(null);
    setMessage(null);
    setSavingDetails(true);
    try {
      await apiFetch(`/owner/grounds/${ground.id}`, {
        method: 'PATCH',
        token,
        body: {
          defaultHourlyRatePkr: defaultRate,
          paymentPolicy,
          advancePercent:
            paymentPolicy === PaymentPolicyType.FULL_ADVANCE
              ? 100
              : paymentPolicy === PaymentPolicyType.PAY_AT_GROUND
                ? 0
                : advancePercent,
          ...(nextStatus ? { status: nextStatus } : {}),
        },
      });
      setMessage(
        nextStatus === GroundStatus.ACTIVE
          ? 'Ground published live and ready for bookings!'
          : nextStatus === GroundStatus.DRAFT
            ? 'Ground moved back to Draft mode.'
            : 'Ground settings saved.',
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update ground.');
    } finally {
      setSavingDetails(false);
    }
  }

  async function handlePhotoUpload(file: File) {
    if (!token || !ground) return;
    setError(null);
    setMessage(null);
    setUploadingPhoto(true);
    try {
      const presigned = await apiFetch<{ s3Key: string; uploadUrl: string }>(
        `/owner/grounds/${ground.id}/photos/presign`,
        { method: 'POST', token, body: { contentType: file.type, fileName: file.name } },
      );
      await uploadFileToPresignedUrl(presigned.uploadUrl, file);
      await apiFetch(`/owner/grounds/${ground.id}/photos`, {
        method: 'POST',
        token,
        body: { s3Key: presigned.s3Key },
      });
      setMessage('Photo uploaded and added to gallery.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Photo upload failed.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function setCover(photoId: string) {
    if (!token || !ground) return;
    await apiFetch(`/owner/grounds/${ground.id}/photos/${photoId}/cover`, {
      method: 'PATCH',
      token,
    });
    await load();
  }

  async function deletePhoto(photoId: string) {
    if (!token || !ground) return;
    await apiFetch(`/owner/grounds/${ground.id}/photos/${photoId}`, {
      method: 'DELETE',
      token,
    });
    await load();
  }

  function addSlotRow(dayOfWeek: number) {
    setSlots((prev) => [
      ...prev,
      {
        dayOfWeek,
        startTime: '06:00',
        endTime: '09:00',
        pricePkr: defaultRate || 5000,
        label: 'Morning Session',
        isActive: true,
      },
    ]);
  }

  function applyStandardPreset() {
    const base = defaultRate || 5000;
    const preset: SlotTemplateRow[] = [];
    for (let dow = 0; dow <= 6; dow++) {
      const weekendBonus = dow === 0 || dow === 6 ? 2500 : 0;
      preset.push(
        {
          dayOfWeek: dow,
          startTime: '06:00',
          endTime: '09:00',
          pricePkr: base * 2 + weekendBonus,
          label: 'Morning Session',
          isActive: true,
        },
        {
          dayOfWeek: dow,
          startTime: '14:30',
          endTime: '17:30',
          pricePkr: base * 2 + weekendBonus,
          label: 'Afternoon Session',
          isActive: true,
        },
        {
          dayOfWeek: dow,
          startTime: '18:30',
          endTime: '21:30',
          pricePkr: Math.round(base * 2.6) + weekendBonus,
          label: 'Floodlight Night',
          isActive: true,
        },
      );
    }
    setSlots(preset);
  }

  async function saveSlots() {
    if (!token || !ground) return;
    setError(null);
    setMessage(null);
    setSavingSlots(true);
    try {
      await apiFetch(`/owner/grounds/${ground.id}/slot-templates`, {
        method: 'PUT',
        token,
        body: { slots },
      });
      setMessage(`Saved ${slots.length} weekly slot templates.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not save weekly slots.');
    } finally {
      setSavingSlots(false);
    }
  }

  async function addOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !ground || !ovDate) return;
    setError(null);
    setMessage(null);
    setSavingOverride(true);
    try {
      await apiFetch(`/owner/grounds/${ground.id}/slot-overrides`, {
        method: 'POST',
        token,
        body: {
          slotDate: ovDate,
          ...(ovStart && ovEnd ? { startTime: ovStart, endTime: ovEnd } : {}),
          overrideType: ovType,
          ...(ovType === SlotOverrideType.SPECIAL_PRICE ? { overridePricePkr: ovPrice } : {}),
          ...(ovReason.trim() ? { reason: ovReason.trim() } : {}),
        },
      });
      setOvDate('');
      setOvStart('');
      setOvEnd('');
      setOvReason('');
      setMessage('Date override saved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create override.');
    } finally {
      setSavingOverride(false);
    }
  }

  async function removeOverride(overrideId: string) {
    if (!token || !ground) return;
    await apiFetch(`/owner/grounds/${ground.id}/slot-overrides/${overrideId}`, {
      method: 'DELETE',
      token,
    });
    await load();
  }

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title={ground?.name ?? 'Manage Ground'}
      subtitle={ground ? `${ground.area}, ${ground.city.name} (${ground.city.province})` : ''}
      action={
        <Link href="/owner/grounds">
          <CeButton variant="soft">
            <ArrowLeft className="h-4 w-4" />
            All Grounds
          </CeButton>
        </Link>
      }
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

      {loading || !ground ? (
        <div className="text-sm text-[var(--ce-ink-muted)]">Loading ground configuration...</div>
      ) : (
        <>
          {/* Tabs */}
          <div className="flex gap-2 flex-wrap mb-5">
            {[
              { id: 'details' as const, label: 'Details & Publish' },
              { id: 'photos' as const, label: `Photos (${ground.photos.length})` },
              { id: 'slots' as const, label: `Weekly Slots (${ground.slotTemplates.length})` },
              { id: 'overrides' as const, label: `Date Overrides (${ground.slotOverrides.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-[11px] px-4 py-2 text-xs font-bold border transition-colors ${
                  tab === t.id
                    ? 'bg-[var(--ce-brand-primary)] text-white border-[var(--ce-brand-primary)]'
                    : 'bg-white text-[var(--ce-ink-muted)] border-[var(--ce-border)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'details' && (
            <CeCard className="p-6 space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <div className="text-xs font-bold uppercase text-[var(--ce-ink-muted)]">
                    Listing Status
                  </div>
                  <div className="mt-1">
                    <CeStatusChip
                      label={ground.status.toUpperCase()}
                      tone={
                        ground.status === GroundStatus.ACTIVE
                          ? 'green'
                          : ground.status === GroundStatus.SUSPENDED
                            ? 'red'
                            : 'amber'
                      }
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  {ground.status === GroundStatus.DRAFT && (
                    <CeButton
                      disabled={savingDetails}
                      onClick={() => void saveDetails(GroundStatus.ACTIVE)}
                    >
                      Publish Ground Live
                    </CeButton>
                  )}
                  {ground.status === GroundStatus.ACTIVE && (
                    <CeButton
                      variant="soft"
                      disabled={savingDetails}
                      onClick={() => void saveDetails(GroundStatus.DRAFT)}
                    >
                      Move to Draft
                    </CeButton>
                  )}
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4 pt-3 border-t border-[var(--ce-hairline)]">
                <div>
                  <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                    Base Hourly Rate (PKR)
                  </label>
                  <input
                    type="number"
                    min={500}
                    step={500}
                    value={defaultRate}
                    onChange={(e) => setDefaultRate(Number(e.target.value))}
                    className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                    Payment Policy
                  </label>
                  <select
                    value={paymentPolicy}
                    onChange={(e) => setPaymentPolicy(e.target.value as PaymentPolicyType)}
                    className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm bg-white"
                  >
                    <option value={PaymentPolicyType.PARTIAL_ADVANCE}>Partial Advance</option>
                    <option value={PaymentPolicyType.FULL_ADVANCE}>100% Full Advance</option>
                    <option value={PaymentPolicyType.PAY_AT_GROUND}>Pay at Ground</option>
                  </select>
                </div>
                {paymentPolicy === PaymentPolicyType.PARTIAL_ADVANCE && (
                  <div>
                    <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                      Advance %
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={90}
                      value={advancePercent}
                      onChange={(e) => setAdvancePercent(Number(e.target.value))}
                      className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              <div>
                <CeButton disabled={savingDetails} onClick={() => void saveDetails()}>
                  {savingDetails ? 'Saving...' : 'Save Policy & Rate'}
                </CeButton>
              </div>
            </CeCard>
          )}

          {tab === 'photos' && (
            <CeCard className="p-6 space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                    Ground Photo Gallery
                  </h2>
                  <p className="text-xs text-[var(--ce-ink-muted)]">
                    Upload clear photos of the pitch, outfield, floodlights, and pavilion.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer rounded-[14px] bg-[var(--ce-brand-primary)] text-white px-4 py-2.5 text-xs font-bold">
                  <ImagePlus className="h-4 w-4" />
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handlePhotoUpload(file);
                    }}
                  />
                  {uploadingPhoto ? 'Uploading...' : 'Upload Photo'}
                </label>
              </div>

              {ground.photos.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-[var(--ce-input-border)] p-8 text-center text-xs text-[var(--ce-ink-muted)]">
                  No photos uploaded yet.
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {ground.photos.map((photo) => (
                    <div
                      key={photo.id}
                      className="rounded-[14px] border border-[var(--ce-border)] overflow-hidden bg-white"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.url} alt="" className="h-40 w-full object-cover" />
                      <div className="p-3 flex items-center justify-between">
                        {photo.isCover ? (
                          <CeStatusChip label="Cover Photo" tone="green" />
                        ) : (
                          <button
                            type="button"
                            onClick={() => void setCover(photo.id)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-[var(--ce-brand-primary)]"
                          >
                            <Star className="h-3.5 w-3.5" />
                            Set Cover
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void deletePhoto(photo.id)}
                          className="p-1.5 text-[#C43B2F] hover:bg-[#FBEAE7] rounded-[8px]"
                          aria-label="Delete photo"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CeCard>
          )}

          {tab === 'slots' && (
            <CeCard className="p-6 space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                    Weekly Recurring Slots & Dynamic Pricing
                  </h2>
                  <p className="text-xs text-[var(--ce-ink-muted)]">
                    Configure Morning, Afternoon, and Floodlight Night slots with weekday vs
                    weekend rates.
                  </p>
                </div>
                <div className="flex gap-2">
                  <CeButton type="button" variant="soft" onClick={applyStandardPreset}>
                    <Clock className="h-4 w-4" />
                    Generate 7-Day Standard Schedule
                  </CeButton>
                  <CeButton disabled={savingSlots} onClick={() => void saveSlots()}>
                    {savingSlots ? 'Saving...' : 'Save All Slots'}
                  </CeButton>
                </div>
              </div>

              <div className="space-y-4">
                {DAY_NAMES.map((dayName, dow) => {
                  const dayRows = slots
                    .map((s, idx) => ({ s, idx }))
                    .filter((x) => x.s.dayOfWeek === dow);
                  return (
                    <div
                      key={dayName}
                      className="rounded-[14px] border border-[var(--ce-border)] p-4 bg-[var(--ce-bg-alt)]"
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-ink)]">
                          {dayName}
                        </div>
                        <button
                          type="button"
                          onClick={() => addSlotRow(dow)}
                          className="inline-flex items-center gap-1 rounded-[9px] bg-white border border-[var(--ce-border)] px-2.5 py-1 text-xs font-bold text-[var(--ce-brand-primary)]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Slot
                        </button>
                      </div>

                      {dayRows.length === 0 ? (
                        <div className="text-xs text-[var(--ce-ink-muted)]">
                          Closed / no slots configured.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {dayRows.map(({ s, idx }) => (
                            <div
                              key={idx}
                              className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center bg-white rounded-[12px] p-2.5 border border-[var(--ce-hairline)]"
                            >
                              <input
                                type="text"
                                value={s.label}
                                onChange={(e) =>
                                  setSlots((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, label: e.target.value } : row,
                                    ),
                                  )
                                }
                                placeholder="Session Label"
                                className="col-span-2 sm:col-span-4 rounded-[10px] border border-[var(--ce-input-border)] px-2.5 py-1.5 text-xs font-semibold"
                              />
                              <input
                                type="time"
                                value={s.startTime}
                                onChange={(e) =>
                                  setSlots((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, startTime: e.target.value } : row,
                                    ),
                                  )
                                }
                                className="sm:col-span-2 rounded-[10px] border border-[var(--ce-input-border)] px-2 py-1.5 text-xs"
                              />
                              <input
                                type="time"
                                value={s.endTime}
                                onChange={(e) =>
                                  setSlots((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, endTime: e.target.value } : row,
                                    ),
                                  )
                                }
                                className="sm:col-span-2 rounded-[10px] border border-[var(--ce-input-border)] px-2 py-1.5 text-xs"
                              />
                              <input
                                type="number"
                                min={500}
                                step={500}
                                value={s.pricePkr}
                                onChange={(e) =>
                                  setSlots((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? { ...row, pricePkr: Number(e.target.value) }
                                        : row,
                                    ),
                                  )
                                }
                                className="sm:col-span-3 rounded-[10px] border border-[var(--ce-input-border)] px-2.5 py-1.5 text-xs font-bold ce-tabular"
                              />
                              <button
                                type="button"
                                onClick={() => setSlots((prev) => prev.filter((_, i) => i !== idx))}
                                className="sm:col-span-1 justify-self-end p-1.5 text-[#C43B2F] hover:bg-[#FBEAE7] rounded-[8px]"
                                aria-label="Remove slot"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </CeCard>
          )}

          {tab === 'overrides' && (
            <div className="space-y-5">
              <CeCard className="p-6">
                <h2 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)] flex items-center gap-2">
                  <CalendarOff className="h-4 w-4 text-[var(--ce-brand-primary)]" />
                  Add Date Block, Maintenance, or Special Price
                </h2>
                <form onSubmit={addOverride} className="mt-4 grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                      Date
                    </label>
                    <input
                      type="date"
                      required
                      value={ovDate}
                      onChange={(e) => setOvDate(e.target.value)}
                      className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                      Override Type
                    </label>
                    <select
                      value={ovType}
                      onChange={(e) => setOvType(e.target.value as SlotOverrideType)}
                      className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm bg-white"
                    >
                      <option value={SlotOverrideType.MAINTENANCE}>Maintenance Block</option>
                      <option value={SlotOverrideType.BLOCKED}>Blocked / Private Event</option>
                      <option value={SlotOverrideType.SPECIAL_PRICE}>Special Holiday Price</option>
                    </select>
                  </div>
                  {ovType === SlotOverrideType.SPECIAL_PRICE ? (
                    <div>
                      <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                        Override Price (PKR)
                      </label>
                      <input
                        type="number"
                        min={500}
                        step={500}
                        value={ovPrice}
                        onChange={(e) => setOvPrice(Number(e.target.value))}
                        className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                        Reason (Optional)
                      </label>
                      <input
                        type="text"
                        value={ovReason}
                        onChange={(e) => setOvReason(e.target.value)}
                        placeholder="e.g. Pitch rolling / Eid holiday"
                        className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                      Start Time (blank = full day)
                    </label>
                    <input
                      type="time"
                      value={ovStart}
                      onChange={(e) => setOvStart(e.target.value)}
                      className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                      End Time (blank = full day)
                    </label>
                    <input
                      type="time"
                      value={ovEnd}
                      onChange={(e) => setOvEnd(e.target.value)}
                      className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex items-end">
                    <CeButton type="submit" disabled={savingOverride} className="w-full justify-center">
                      {savingOverride ? 'Saving...' : 'Add Override'}
                    </CeButton>
                  </div>
                </form>
              </CeCard>

              <CeCard className="p-5">
                <h3 className="font-[family-name:var(--font-sora)] font-bold text-sm text-[var(--ce-ink)] mb-3">
                  Active Overrides
                </h3>
                {ground.slotOverrides.length === 0 ? (
                  <div className="text-xs text-[var(--ce-ink-muted)]">No overrides configured.</div>
                ) : (
                  <div className="space-y-2">
                    {ground.slotOverrides.map((ov) => (
                      <div
                        key={ov.id}
                        className="flex items-center justify-between rounded-[12px] border border-[var(--ce-hairline)] p-3"
                      >
                        <div className="text-xs">
                          <span className="font-bold text-[var(--ce-ink)]">{ov.slotDate}</span> ·{' '}
                          <span>
                            {ov.startTime === '00:00' && ov.endTime === '23:59'
                              ? 'Full Day'
                              : `${ov.startTime} - ${ov.endTime}`}
                          </span>{' '}
                          ·{' '}
                          <span className="font-bold text-[var(--ce-brand-primary)]">
                            {ov.overrideType === SlotOverrideType.SPECIAL_PRICE &&
                            ov.overridePricePkr
                              ? formatPkr(ov.overridePricePkr)
                              : ov.overrideType.toUpperCase()}
                          </span>
                          {ov.reason ? ` (${ov.reason})` : ''}
                        </div>
                        <button
                          type="button"
                          onClick={() => void removeOverride(ov.id)}
                          className="p-1.5 text-[#C43B2F] hover:bg-[#FBEAE7] rounded-[8px]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </CeCard>
            </div>
          )}
        </>
      )}
    </CePortalShell>
  );
}
