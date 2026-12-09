'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Building2,
  CalendarCheck,
  ClipboardCheck,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Receipt,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { UserRole } from '@criceco/shared';
import { useAuth } from '@/lib/auth-context';
import { CeBrandLogo, CeStatusChip } from '@/components/ui';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const OWNER_NAV: NavItem[] = [
  { href: '/owner', label: 'Dashboard & Queue', icon: LayoutDashboard },
  { href: '/owner/grounds', label: 'My Grounds', icon: MapPin },
  { href: '/owner/bookings', label: 'Bookings & Walk-ins', icon: CalendarCheck },
  { href: '/owner/financials', label: 'Financials & Fees', icon: Wallet },
  { href: '/owner/settings', label: 'Payment Settings', icon: CreditCard },
];

const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'National Overview', icon: LayoutDashboard },
  { href: '/admin/applications', label: 'Owner Applications', icon: ClipboardCheck },
  { href: '/admin/grounds', label: 'Ground Directory', icon: Building2 },
  { href: '/admin/bookings', label: 'Bookings Audit', icon: CalendarCheck },
  { href: '/admin/api-clients', label: 'Partner API Keys', icon: KeyRound },
  { href: '/admin/commissions', label: '5% Commissions', icon: Receipt },
];

export function CePortalShell({
  requiredRole,
  title,
  subtitle,
  action,
  children,
}: {
  requiredRole: UserRole;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { principal, isHydrating, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (isHydrating) return;
    if (!principal) {
      router.replace('/login');
      return;
    }
    if (principal.role !== requiredRole) {
      router.replace(principal.role === UserRole.ADMIN ? '/admin' : '/owner');
    }
  }, [isHydrating, principal, requiredRole, router]);

  if (isHydrating || !principal || principal.role !== requiredRole) {
    return (
      <div className="min-h-screen bg-[var(--ce-bg)] flex items-center justify-center p-6">
        <div className="rounded-[18px] bg-white border border-[var(--ce-border)] px-6 py-5 text-sm font-semibold text-[var(--ce-ink-muted)]">
          Verifying CricEco portal session...
        </div>
      </div>
    );
  }

  const navItems = requiredRole === UserRole.ADMIN ? ADMIN_NAV : OWNER_NAV;
  const roleLabel = requiredRole === UserRole.ADMIN ? 'CricEco Admin' : 'Ground Owner';

  const sidebarContent = (
    <div className="relative h-full flex flex-col ce-brand-gradient text-white p-5 overflow-hidden">
      {/* Subtle cricket boundary-arc motif matching CricEco mobile hero */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 h-[260px] w-[260px] rounded-full border-[1.5px] border-[#8BBB92]/30"
      />
      <div className="relative z-10 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-3">
          <CeBrandLogo size={38} onDark />
          <div>
            <div className="font-[family-name:var(--font-sora)] font-bold text-base tracking-tight">
              CricEco
            </div>
            <div className="text-[11px] font-semibold text-[#8BBB92] uppercase tracking-wider">
              Grounds Platform
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-[10px] bg-white/10 text-white"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Frosted glass principal card matching CeHeroGlassCard */}
      <div className="relative z-10 mt-6 rounded-[18px] ce-glass-panel p-4">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#8BBB92]">
          <ShieldCheck className="h-3.5 w-3.5" />
          {roleLabel}
        </div>
        <div className="mt-1.5 font-[family-name:var(--font-sora)] font-semibold text-sm text-white truncate">
          {principal.fullName ?? principal.email}
        </div>
        <div className="text-xs text-white/75 truncate">{principal.email}</div>
      </div>

      <nav className="relative z-10 mt-6 flex-1 space-y-1.5">
        {navItems.map((item) => {
          const active =
            item.href === '/admin' || item.href === '/owner'
              ? pathname === item.href
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-[12px] text-sm font-semibold transition-colors ${
                active
                  ? 'bg-white text-[#092328]'
                  : 'text-white/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="relative z-10 pt-4 border-t border-white/15 space-y-2">
        <Link
          href="/grounds"
          className="block text-center text-xs font-semibold text-white/80 hover:text-white py-1.5"
        >
          View Public Directory
        </Link>
        <button
          type="button"
          onClick={() => {
            signOut();
            router.push('/login');
          }}
          className="w-full flex items-center justify-center gap-2 rounded-[12px] bg-white/10 hover:bg-white/15 border border-white/15 px-3.5 py-2.5 text-xs font-bold text-white transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--ce-bg)] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[272px] h-full shadow-xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[var(--ce-border)] px-4 sm:px-8 py-4">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-2 rounded-[11px] border border-[var(--ce-border)] text-[var(--ce-ink)]"
                aria-label="Open navigation"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="font-[family-name:var(--font-sora)] font-bold text-xl text-[var(--ce-ink)] truncate">
                    {title}
                  </h1>
                  <CeStatusChip
                    label={roleLabel}
                    tone={requiredRole === UserRole.ADMIN ? 'blue' : 'green'}
                  />
                </div>
                {subtitle && (
                  <p className="text-xs sm:text-sm text-[var(--ce-ink-muted)] mt-0.5 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
            {action && <div className="shrink-0">{action}</div>}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6">
          <div className="max-w-6xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
