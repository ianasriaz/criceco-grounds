'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  MapPin,
  Receipt,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  CeBrandHero,
  CeBrandLogo,
  CeButton,
  CeCard,
  CeDashedDivider,
  CeHeroGlassCard,
  CeHeroPill,
  CeIconWell,
  CeSectionHeader,
} from '@/components/ui';

export default function HomePage() {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingCode, setBookingCode] = useState('');

  function handleGroundSearch(e: React.FormEvent) {
    e.preventDefault();
    const qs = searchQuery.trim() ? `?search=${encodeURIComponent(searchQuery.trim())}` : '';
    router.push(`/grounds${qs}`);
  }

  function handleTrackBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingCode.trim()) return;
    router.push(`/bookings/${encodeURIComponent(bookingCode.trim().toUpperCase())}`);
  }

  return (
    <div className="min-h-screen bg-[var(--ce-bg)]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--ce-line)] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <CeBrandLogo size={36} />
            <div>
              <span className="font-display text-[17px] font-bold tracking-[-0.02em] text-[var(--ce-ink)]">
                CricEco <span className="text-[var(--ce-green)]">Grounds</span>
              </span>
              <span className="block text-[10.5px] font-semibold text-[var(--ce-muted)]">
                Cricket Ground Booking Platform
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-6 text-[13px] font-bold text-[var(--ce-ink2)] md:flex">
            <Link href="/grounds" className="hover:text-[var(--ce-teal)]">
              Browse Grounds
            </Link>
            <Link href="/register-ground" className="hover:text-[var(--ce-teal)]">
              List Your Ground
            </Link>
            <Link href="/application-status" className="hover:text-[var(--ce-teal)]">
              Track Application
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link href="/login">
              <CeButton variant="soft" dense>
                Portal Sign In
              </CeButton>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Stadium Hero matching CricEco Mobile App */}
        <CeBrandHero withStadiumPhoto className="p-6 sm:p-10">
          <div className="grid items-center gap-8 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <CeHeroPill label="Verified Cricket Venues" dotColor="#3A9A72" />
                <CeHeroPill label="436 Pakistan Cities" icon={<MapPin className="h-3 w-3" />} />
                <CeHeroPill label="Zero Double-Booking" icon={<ShieldCheck className="h-3 w-3" />} />
              </div>

              <h1 className="font-display text-[30px] font-bold leading-[1.12] tracking-[-0.02em] text-white sm:text-[40px]">
                Book Verified Cricket Grounds{' '}
                <span className="text-[var(--ce-sage)]">Across Pakistan</span>
              </h1>
              <p className="mt-3.5 max-w-xl text-[14px] font-medium leading-relaxed text-white/85">
                Discover turf, astro, and floodlight cricket grounds in your city, view live daily
                slot availability with transparent morning and night pricing, and reserve your match
                with instant slot protection.
              </p>

              {/* Live Venue Search Bar */}
              <form
                onSubmit={handleGroundSearch}
                className="mt-6 flex flex-col sm:flex-row gap-2.5 max-w-xl"
              >
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-white/70 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search city, area, or ground name..."
                    className="w-full min-h-[48px] rounded-[14px] bg-white/15 border border-white/25 pl-10 pr-4 text-sm font-medium text-white placeholder:text-white/70 focus:outline-none focus:bg-white/20"
                  />
                </div>
                <CeButton
                  type="submit"
                  trailingIcon={<ArrowRight className="h-4 w-4" />}
                  className="bg-white !text-[var(--ce-deep)] hover:bg-[var(--ce-mint)] shrink-0"
                >
                  Find Grounds
                </CeButton>
              </form>

              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-semibold text-white/80">
                <Link href="/register-ground" className="underline underline-offset-4 hover:text-white">
                  Own a cricket ground? List your venue
                </Link>
                <span>·</span>
                <Link href="/application-status" className="underline underline-offset-4 hover:text-white">
                  Check owner application status
                </Link>
              </div>
            </div>

            <div className="lg:col-span-5">
              <CeHeroGlassCard
                leading={<CeBrandLogo size={48} onDark />}
                title="CricEco Grounds"
                subtitle="Verified Venues · Live Slots · Direct Owner Payments"
                pills={
                  <>
                    <CeHeroPill label="30-Min Slot Lock" icon={<CalendarCheck className="h-3 w-3" />} />
                    <CeHeroPill label="JazzCash · EasyPaisa · Bank" icon={<Receipt className="h-3 w-3" />} />
                  </>
                }
                stats={[
                  { value: '436', label: 'Cities' },
                  { value: '30m', label: 'Slot Hold' },
                  { value: '24/7', label: 'Live Slots' },
                  { value: '100%', label: 'Verified' },
                ]}
              />
            </div>
          </div>
        </CeBrandHero>

        {/* How CricEco Grounds Works */}
        <section className="mt-8">
          <CeSectionHeader
            title="Built for Teams, Clubs & Ground Owners"
            className="mb-3.5"
          />

          <div className="grid gap-4 md:grid-cols-3">
            <CeCard>
              <div className="flex items-start justify-between">
                <CeIconWell>
                  <Users className="h-5 w-5" />
                </CeIconWell>
              </div>
              <h3 className="mt-3.5 font-display text-[15px] font-bold text-[var(--ce-ink)]">
                For Captains &amp; Clubs
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ce-muted)]">
                Compare boundary sizes, pitch surfaces, practice nets, and amenities. Pick an open
                date on the calendar and reserve your match window without phone-call back-and-forth.
              </p>
              <CeDashedDivider className="my-3.5" />
              <div className="text-[11.5px] font-bold text-[var(--ce-teal)]">
                Live availability · Morning &amp; Floodlight sessions
              </div>
            </CeCard>

            <CeCard>
              <div className="flex items-start justify-between">
                <CeIconWell tone="amber">
                  <Receipt className="h-5 w-5" />
                </CeIconWell>
              </div>
              <h3 className="mt-3.5 font-display text-[15px] font-bold text-[var(--ce-ink)]">
                Simple, Transparent Payments
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ce-muted)]">
                Your slot stays locked for 30 minutes while you transfer directly to the ground
                owner via JazzCash, EasyPaisa, Raast, or Bank IBAN and upload your receipt — or pay
                at the ground where offered.
              </p>
              <CeDashedDivider className="my-3.5" />
              <div className="text-[11.5px] font-bold text-[var(--ce-amber-ink)]">
                Full advance · Partial advance · Pay at ground
              </div>
            </CeCard>

            <CeCard>
              <div className="flex items-start justify-between">
                <CeIconWell tone="blue">
                  <Building2 className="h-5 w-5" />
                </CeIconWell>
              </div>
              <h3 className="mt-3.5 font-display text-[15px] font-bold text-[var(--ce-ink)]">
                For Cricket Ground Owners
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ce-muted)]">
                Apply once to verify your venue, manage weekly schedules and weekend or holiday
                rates, verify incoming transfer receipts in one click, and log offline walk-in
                bookings effortlessly.
              </p>
              <CeDashedDivider className="my-3.5" />
              <div className="text-[11.5px] font-bold text-[var(--ce-blue)]">
                Online bookings · Walk-in tracking · Revenue ledger
              </div>
            </CeCard>
          </div>
        </section>

        {/* Track Existing Booking & List Ground Strip */}
        <section className="mt-8 grid gap-4 md:grid-cols-2">
          <CeCard className="p-6">
            <h2 className="font-display text-base font-bold text-[var(--ce-ink)]">
              Track Your Booking
            </h2>
            <p className="mt-1 text-xs text-[var(--ce-muted)]">
              Already reserved a ground? Enter your booking code to check confirmation status and
              view your match slip.
            </p>
            <form onSubmit={handleTrackBooking} className="mt-4 flex gap-2.5">
              <input
                type="text"
                required
                value={bookingCode}
                onChange={(e) => setBookingCode(e.target.value)}
                placeholder="Enter code (e.g. CEG-XXXXXX)"
                className="flex-1 rounded-[12px] border-[1.5px] border-[var(--ce-line2)] px-3.5 py-2 text-sm uppercase focus:outline-none focus:border-[var(--ce-teal)]"
              />
              <CeButton type="submit" dense>
                Track
              </CeButton>
            </form>
          </CeCard>

          <CeCard className="p-6 flex flex-col justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[var(--ce-ink)]">
                Partner Your Cricket Ground with CricEco
              </h2>
              <p className="mt-1 text-xs text-[var(--ce-muted)]">
                Reach local clubs and tournament organizers across Pakistan, eliminate double
                bookings, and manage all your slots from one owner dashboard.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <Link href="/register-ground">
                <CeButton dense>Apply as Ground Owner</CeButton>
              </Link>
              <Link href="/login">
                <CeButton variant="soft" dense>
                  Owner Sign In
                </CeButton>
              </Link>
            </div>
          </CeCard>
        </section>
      </main>
    </div>
  );
}
