import React from 'react';

/**
 * 1:1 mirror of CeBrandHero & CeHeroGlassCard from criceco/lib/shared/widgets/ce_surfaces.dart
 * and ce_dashboard_hero.dart — includes the signature cricket boundary-arc motif.
 */
export function CeBrandHero({
  children,
  withStadiumPhoto = false,
  className = '',
}: {
  children: React.ReactNode;
  withStadiumPhoto?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-[22px] text-white ce-hero-shadow ${
        withStadiumPhoto ? 'bg-[var(--ce-deep)]' : 'ce-brand-gradient'
      } ${className}`}
    >
      {withStadiumPhoto && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/branding/splash_stadium.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[center_28%]"
          />
          <div className="ce-stadium-overlay pointer-events-none absolute inset-0" />
        </>
      )}

      {/* Signature CricEco cricket boundary-arc motif */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-24 h-[280px] w-[280px] rounded-full border-[1.5px] border-[#8bbb92]/35 shadow-[0_0_0_22px_rgba(139,187,146,0.06)]"
      />
      <div className="relative z-10">{children}</div>
    </div>
  );
}

export function CeHeroPill({
  label,
  icon,
  dotColor,
}: {
  label: string;
  icon?: React.ReactNode;
  dotColor?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/18 px-2.5 py-1 text-[11.5px] font-bold text-white">
      {icon}
      {dotColor && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dotColor }} />}
      <span>{label}</span>
    </span>
  );
}

export function CeHeroGlassCard({
  title,
  subtitle,
  leading,
  pills,
  stats,
  className = '',
}: {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  pills?: React.ReactNode;
  stats: Array<{ value: string; label: string }>;
  className?: string;
}) {
  return (
    <div className={`ce-glass-panel rounded-[22px] p-4 sm:p-5 ${className}`}>
      <div className="flex items-start gap-3">
        {leading}
        <div className="min-w-0 flex-1">
          <div className="font-display text-[17px] font-bold leading-snug text-white">{title}</div>
          {subtitle && <div className="mt-0.5 text-[12.5px] text-white/80">{subtitle}</div>}
          {pills && <div className="mt-2.5 flex flex-wrap gap-1.5">{pills}</div>}
        </div>
      </div>

      <div className="my-3.5 h-px bg-white/16" />

      <div className="grid divide-x divide-white/16" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
        {stats.map((s) => (
          <div key={s.label} className="px-2 text-center">
            <div className="ce-tabular font-display text-[18px] font-bold leading-tight text-white">{s.value}</div>
            <div className="mt-0.5 truncate text-[11px] font-semibold text-white/75">{s.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
