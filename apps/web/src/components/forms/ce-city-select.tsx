'use client';

import React, { useEffect, useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { apiFetch } from '@/lib/api';

export interface CityOption {
  id: number;
  name: string;
  qualifier: string | null;
  province: string;
  featuredRank: number | null;
}

export function CeCitySelect({
  value,
  onChange,
  placeholder = 'Search Pakistan city (e.g. Lahore, Karachi, Islamabad)',
  required,
}: {
  value: number | null;
  onChange: (city: CityOption) => void;
  placeholder?: string;
  required?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<CityOption[]>([]);
  const [selectedLabel, setSelectedLabel] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ items: CityOption[] }>(
          `/public/cities?q=${encodeURIComponent(query)}&limit=12`,
        );
        if (active) {
          setOptions(res.items);
          if (value && !selectedLabel) {
            const match = res.items.find((c) => c.id === value);
            if (match) setSelectedLabel(`${match.name}, ${match.province}`);
          }
        }
      } catch {
        // Keep last options on transient network errors
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, value, selectedLabel]);

  return (
    <div className="relative">
      <div className="relative">
        <Search className="h-4 w-4 text-[var(--ce-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={open ? query : selectedLabel || query}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedLabel('');
            setOpen(true);
          }}
          placeholder={placeholder}
          required={required && !value}
          className="w-full rounded-[14px] border-[1.5px] border-[var(--ce-input-border)] bg-white pl-10 pr-4 py-2.5 text-sm text-[var(--ce-ink)] focus:outline-none focus:border-[var(--ce-brand-primary)]"
        />
      </div>

      {open && options.length > 0 && (
        <div className="absolute z-30 mt-1.5 w-full max-h-60 overflow-y-auto rounded-[14px] bg-white border border-[var(--ce-border)] shadow-sm divide-y divide-[var(--ce-hairline)]">
          {options.map((city) => (
            <button
              key={city.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setSelectedLabel(
                  city.qualifier
                    ? `${city.name} (${city.qualifier}), ${city.province}`
                    : `${city.name}, ${city.province}`,
                );
                setQuery('');
                setOpen(false);
                onChange(city);
              }}
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-[var(--ce-mint)]/50 transition-colors"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-[var(--ce-ink)]">
                <MapPin className="h-3.5 w-3.5 text-[var(--ce-brand-primary)]" />
                {city.name}
                {city.qualifier ? (
                  <span className="text-xs font-normal text-[var(--ce-ink-muted)]">
                    ({city.qualifier})
                  </span>
                ) : null}
              </span>
              <span className="text-xs font-semibold text-[var(--ce-ink-muted)]">
                {city.province}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
