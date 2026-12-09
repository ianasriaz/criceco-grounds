import React from 'react';

interface CeBrandLogoProps {
  size?: number;
  onDark?: boolean;
  className?: string;
}

/**
 * Approved CricEco logo tile (1:1 mirror of lib/shared/widgets/ce_brand_logo.dart).
 * Flat rounded tile with 18.5% corner radius; framed with a subtle white hairline on dark surfaces.
 */
export function CeBrandLogo({ size = 44, onDark = false, className = '' }: CeBrandLogoProps) {
  const radius = Math.round(size * 0.185);
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        ...(onDark
          ? {
              border: '1.2px solid rgba(255,255,255,0.28)',
              boxShadow: '0 6px 18px -8px rgba(9,35,40,0.28)',
            }
          : {}),
      }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/branding/criceco_logo.png"
        alt="CricEco"
        width={size}
        height={size}
        className="h-full w-full object-contain"
      />
    </div>
  );
}
