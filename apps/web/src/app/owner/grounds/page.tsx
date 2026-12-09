'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { MapPin, Plus, Settings2 } from 'lucide-react';
import {
  formatPkr,
  GroundStatus,
  PaymentPolicyType,
  PitchType,
  UserRole,
} from '@criceco/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CeCitySelect, CityOption } from '@/components/forms/ce-city-select';
import { CePortalShell } from '@/components/portal/ce-portal-shell';
import { CeButton, CeCard, CeStatusChip } from '@/components/ui';

const AMENITY_OPTIONS = [
  'Floodlights',
  'Parking',
  'Change Rooms',
  'Washrooms',
  'Scoreboard',
  'Practice Nets',
  'Cafeteria',
  'First Aid',
  'Sight Screen',
  'Seating Pavilion',
];

interface OwnerGroundSummary {
  id: string;
  name: string;
  city: { id: number; name: string; province: string };
  area: string;
  pitchType: PitchType;
  defaultHourlyRatePkr: number;
  paymentPolicy: PaymentPolicyType;
  advancePercent: number;
  status: GroundStatus;
  coverPhotoUrl: string | null;
  photoCount: number;
  slotTemplateCount: number;
  bookingCount: number;
}

export default function OwnerGroundsPage() {
  const { token } = useAuth();
  const [grounds, setGrounds] = useState<OwnerGroundSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create form state
  const [name, setName] = useState('');
  const [city, setCity] = useState<CityOption | null>(null);
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');
  const [pitchType, setPitchType] = useState<PitchType>(PitchType.TURF);
  const [boundaryLength, setBoundaryLength] = useState('65m');
  const [outfieldRadius, setOutfieldRadius] = useState('45m');
  const [practiceNets, setPracticeNets] = useState(2);
  const [amenities, setAmenities] = useState<string[]>(['Floodlights', 'Parking']);
  const [defaultHourlyRatePkr, setDefaultHourlyRatePkr] = useState(5000);
  const [paymentPolicy, setPaymentPolicy] = useState<PaymentPolicyType>(
    PaymentPolicyType.PARTIAL_ADVANCE,
  );
  const [advancePercent, setAdvancePercent] = useState(30);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ items: OwnerGroundSummary[] }>('/owner/grounds', { token });
      setGrounds(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load your grounds.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleAmenity(label: string) {
    setAmenities((prev) =>
      prev.includes(label) ? prev.filter((a) => a !== label) : [...prev, label],
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !city) {
      setError('Select a city from the Pakistan city directory.');
      return;
    }
    setError(null);
    setCreating(true);
    try {
      await apiFetch('/owner/grounds', {
        method: 'POST',
        token,
        body: {
          name,
          cityId: city.id,
          area,
          address,
          pitchType,
          boundaryLength,
          outfieldRadius,
          practiceNets,
          amenities,
          defaultHourlyRatePkr,
          paymentPolicy,
          advancePercent:
            paymentPolicy === PaymentPolicyType.FULL_ADVANCE
              ? 100
              : paymentPolicy === PaymentPolicyType.PAY_AT_GROUND
                ? 0
                : advancePercent,
        },
      });
      setShowCreate(false);
      setName('');
      setArea('');
      setAddress('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create ground.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <CePortalShell
      requiredRole={UserRole.GROUND_OWNER}
      title="My Cricket Grounds"
      subtitle="Manage venues, photo galleries, weekly slots, dynamic pricing & publish status"
      action={
        <CeButton onClick={() => setShowCreate((v) => !v)}>
          <Plus className="h-4 w-4" />
          {showCreate ? 'Close Form' : 'Add Ground'}
        </CeButton>
      }
    >
      {error && (
        <div className="mb-4 rounded-[12px] bg-[#FBEAE7] border border-[#EFCFCB] px-4 py-3 text-xs font-semibold text-[#C43B2F]">
          {error}
        </div>
      )}

      {showCreate && (
        <CeCard className="p-6 mb-6">
          <h2 className="font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
            Add New Cricket Ground
          </h2>
          <p className="text-xs text-[var(--ce-ink-muted)] mt-1">
            New grounds start in Draft mode so you can upload photos and configure weekly slots
            before publishing live.
          </p>

          <form onSubmit={handleCreate} className="mt-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Ground Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Official venue name"
                  className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  City
                </label>
                <CeCitySelect value={city?.id ?? null} onChange={setCity} required />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Area / Sector
                </label>
                <input
                  type="text"
                  required
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  placeholder="e.g. Block M, Model Town"
                  className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Pitch Type
                </label>
                <select
                  value={pitchType}
                  onChange={(e) => setPitchType(e.target.value as PitchType)}
                  className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm bg-white"
                >
                  <option value={PitchType.TURF}>Turf</option>
                  <option value={PitchType.ASTRO}>Astro Turf</option>
                  <option value={PitchType.CEMENT}>Cement</option>
                  <option value={PitchType.MATTING}>Matting</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                Full Address
              </label>
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Complete street address & landmark"
                className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
              />
            </div>

            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Boundary
                </label>
                <input
                  type="text"
                  value={boundaryLength}
                  onChange={(e) => setBoundaryLength(e.target.value)}
                  className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Outfield Radius
                </label>
                <input
                  type="text"
                  value={outfieldRadius}
                  onChange={(e) => setOutfieldRadius(e.target.value)}
                  className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Practice Nets
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={practiceNets}
                  onChange={(e) => setPracticeNets(Number(e.target.value))}
                  className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Base Rate (PKR)
                </label>
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={defaultHourlyRatePkr}
                  onChange={(e) => setDefaultHourlyRatePkr(Number(e.target.value))}
                  className="w-full rounded-[12px] border-[1.5px] border-[var(--ce-input-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                  Booking Payment Policy
                </label>
                <select
                  value={paymentPolicy}
                  onChange={(e) => setPaymentPolicy(e.target.value as PaymentPolicyType)}
                  className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm bg-white"
                >
                  <option value={PaymentPolicyType.PARTIAL_ADVANCE}>
                    Partial Advance + Cash Balance at Ground
                  </option>
                  <option value={PaymentPolicyType.FULL_ADVANCE}>100% Full Advance Transfer</option>
                  <option value={PaymentPolicyType.PAY_AT_GROUND}>Pay Full Cash at Ground</option>
                </select>
              </div>
              {paymentPolicy === PaymentPolicyType.PARTIAL_ADVANCE && (
                <div>
                  <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-1">
                    Advance Percentage (10% - 90%)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={90}
                    value={advancePercent}
                    onChange={(e) => setAdvancePercent(Number(e.target.value))}
                    className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-3.5 py-2.5 text-sm"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-[var(--ce-ink-muted)] mb-2">
                Venue Amenities
              </label>
              <div className="flex flex-wrap gap-2">
                {AMENITY_OPTIONS.map((item) => {
                  const selected = amenities.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAmenity(item)}
                      className={`rounded-full px-3 py-1.5 text-xs font-bold border transition-colors ${
                        selected
                          ? 'bg-[var(--ce-brand-primary)] text-white border-[var(--ce-brand-primary)]'
                          : 'bg-white text-[var(--ce-ink-muted)] border-[var(--ce-border)]'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <CeButton type="button" variant="soft" onClick={() => setShowCreate(false)}>
                Cancel
              </CeButton>
              <CeButton type="submit" disabled={creating}>
                {creating ? 'Creating...' : 'Create Ground (Draft)'}
              </CeButton>
            </div>
          </form>
        </CeCard>
      )}

      {loading ? (
        <div className="text-sm text-[var(--ce-ink-muted)]">Loading your grounds...</div>
      ) : grounds.length === 0 ? (
        <CeCard className="p-10 text-center">
          <h3 className="font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
            No cricket grounds added yet
          </h3>
          <p className="mt-1 text-sm text-[var(--ce-ink-muted)]">
            Click <strong>Add Ground</strong> above to register your venue, upload venue photos,
            configure weekly slots &amp; pricing, and publish live.
          </p>
        </CeCard>
      ) : (
        <div className="grid sm:grid-cols-2 gap-5">
          {grounds.map((g) => (
            <CeCard key={g.id} className="overflow-hidden flex flex-col">
              <div className="h-40 bg-[var(--ce-mint)] relative">
                {g.coverPhotoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={g.coverPhotoUrl}
                    alt={g.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="h-full w-full flex items-center justify-center text-xs font-bold text-[var(--ce-brand-primary)]">
                    No cover photo uploaded yet
                  </div>
                )}
                <div className="absolute top-3 left-3">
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
              </div>
              <div className="p-5 flex-1 flex flex-col">
                <h3 className="font-[family-name:var(--font-sora)] font-bold text-base text-[var(--ce-ink)]">
                  {g.name}
                </h3>
                <div className="mt-1 flex items-center gap-1 text-xs text-[var(--ce-ink-muted)]">
                  <MapPin className="h-3.5 w-3.5 text-[var(--ce-brand-primary)]" />
                  {g.area}, {g.city.name}
                </div>
                <div className="mt-3 text-xs text-[var(--ce-ink-muted)] flex flex-wrap gap-3">
                  <span>Base: {formatPkr(g.defaultHourlyRatePkr)}</span>
                  <span>{g.photoCount} photos</span>
                  <span>{g.slotTemplateCount} weekly slots</span>
                </div>
                <div className="mt-4 pt-3 border-t border-[var(--ce-hairline)]">
                  <Link href={`/owner/grounds/${g.id}`}>
                    <CeButton className="w-full justify-center">
                      <Settings2 className="h-4 w-4" />
                      Manage Photos, Slots & Publish
                    </CeButton>
                  </Link>
                </div>
              </div>
            </CeCard>
          ))}
        </div>
      )}
    </CePortalShell>
  );
}
