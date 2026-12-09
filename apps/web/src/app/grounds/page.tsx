'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { MapPin, Search, ShieldCheck } from 'lucide-react';
import { formatPkr, PitchType } from '@criceco/shared';
import { apiFetch } from '@/lib/api';
import { CeBrandLogo, CeButton, CeCard, CeStatusChip } from '@/components/ui';

interface PublicGroundCard {
  id: string;
  name: string;
  city: { id: number; name: string; province: string };
  area: string;
  pitchType: PitchType;
  boundaryLength: string;
  outfieldRadius: string;
  practiceNets: number;
  amenities: string[];
  minSlotPricePkr: number;
  paymentPolicy: string;
  advancePercent: number;
  coverPhotoUrl: string | null;
}

function PublicGroundsDirectoryInner() {
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [pitchType, setPitchType] = useState<string>('');
  const [grounds, setGrounds] = useState<PublicGroundCard[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set('search', search.trim());
        if (pitchType) qs.set('pitchType', pitchType);
        const res = await apiFetch<{ items: PublicGroundCard[] }>(
          `/public/grounds?${qs.toString()}`,
        );
        if (active) setGrounds(res.items);
      } catch {
        if (active) setGrounds([]);
      } finally {
        if (active) setLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, pitchType]);

  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex flex-col">
      <header className="ce-brand-gradient text-white px-6 py-5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-3">
            <CeBrandLogo size={36} onDark />
            <div>
              <div className="font-[family-name:var(--font-sora)] font-bold text-base">
                CricEco Grounds
              </div>
              <div className="text-[11px] text-[#8BBB92] font-semibold">
                Verified Cricket Grounds Directory
              </div>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href="/register-ground"
              className="text-xs font-bold text-white/90 hover:text-white"
            >
              List Your Ground
            </Link>
            <Link
              href="/login"
              className="rounded-[11px] bg-white/15 hover:bg-white/20 px-3.5 py-2 text-xs font-bold text-white"
            >
              Portal Sign In
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        <CeCard className="p-4 sm:p-5 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by ground name, area, or city across Pakistan..."
              className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-[var(--ce-brand-primary)]"
            />
          </div>
          <select
            value={pitchType}
            onChange={(e) => setPitchType(e.target.value)}
            className="rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] px-4 py-2.5 text-sm font-semibold text-[var(--ce-ink)] bg-white"
          >
            <option value="">All Pitch Types</option>
            <option value={PitchType.TURF}>Turf</option>
            <option value={PitchType.ASTRO}>Astro Turf</option>
            <option value={PitchType.CEMENT}>Cement</option>
            <option value={PitchType.MATTING}>Matting</option>
          </select>
        </CeCard>

        {loading ? (
          <div className="mt-8 text-center text-sm text-[var(--ce-ink-muted)]">
            Loading verified grounds...
          </div>
        ) : grounds.length === 0 ? (
          <CeCard className="mt-8 p-10 text-center">
            <ShieldCheck className="h-10 w-10 mx-auto text-[var(--ce-brand-primary)]" />
            <h2 className="mt-3 font-[family-name:var(--font-sora)] font-bold text-lg text-[var(--ce-ink)]">
              No active grounds match right now
            </h2>
            <p className="mt-1 text-sm text-[var(--ce-ink-muted)] max-w-md mx-auto">
              Real cricket grounds appear here immediately once an approved ground owner sets
              weekly slots and publishes their venue live.
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <Link href="/register-ground">
                <CeButton>Apply as Ground Owner</CeButton>
              </Link>
              <Link href="/login">
                <CeButton variant="soft">Owner / Admin Sign In</CeButton>
              </Link>
            </div>
          </CeCard>
        ) : (
          <div className="mt-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {grounds.map((g) => (
              <Link key={g.id} href={`/grounds/${g.id}`} className="block group">
              <CeCard className="overflow-hidden flex flex-col h-full group-hover:border-[var(--ce-brand-primary)] transition-colors">
                <div className="h-44 bg-[var(--ce-mint)] relative overflow-hidden">
                  {g.coverPhotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={g.coverPhotoUrl}
                      alt={g.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-xs font-bold text-[var(--ce-brand-primary)]">
                      CricEco Verified Venue
                    </div>
                  )}
                  <div className="absolute top-3 left-3">
                    <CeStatusChip label={g.pitchType.toUpperCase()} tone="green" />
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
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-[10px] bg-[var(--ce-mint)]/70 py-1.5 px-2">
                      <div className="text-[10px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Boundary
                      </div>
                      <div className="text-xs font-bold text-[var(--ce-ink)]">
                        {g.boundaryLength}
                      </div>
                    </div>
                    <div className="rounded-[10px] bg-[var(--ce-mint)]/70 py-1.5 px-2">
                      <div className="text-[10px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Radius
                      </div>
                      <div className="text-xs font-bold text-[var(--ce-ink)]">
                        {g.outfieldRadius}
                      </div>
                    </div>
                    <div className="rounded-[10px] bg-[var(--ce-mint)]/70 py-1.5 px-2">
                      <div className="text-[10px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Nets
                      </div>
                      <div className="text-xs font-bold text-[var(--ce-ink)]">
                        {g.practiceNets}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 pt-3 border-t border-[var(--ce-hairline)] flex items-center justify-between">
                    <div>
                      <div className="text-[10px] font-bold uppercase text-[var(--ce-ink-muted)]">
                        Slots From
                      </div>
                      <div className="font-[family-name:var(--font-sora)] font-bold text-base ce-tabular text-[var(--ce-brand-primary)]">
                        {formatPkr(g.minSlotPricePkr)}
                      </div>
                    </div>
                    <CeStatusChip
                      label={
                        g.paymentPolicy === 'pay_at_ground'
                          ? 'Pay at Ground'
                          : `${g.advancePercent}% Advance`
                      }
                      tone="neutral"
                    />
                  </div>
                </div>
              </CeCard>
              </Link>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

export default function PublicGroundsDirectoryPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--ce-bg)]" />}>
      <PublicGroundsDirectoryInner />
    </Suspense>
  );
}
