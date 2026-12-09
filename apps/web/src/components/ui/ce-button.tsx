import React from 'react';

type ButtonVariant = 'primary' | 'soft' | 'danger';

interface CeButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  dense?: boolean;
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  loading?: boolean;
}

/**
 * 1:1 Web mirror of lib/shared/widgets/ce_buttons.dart (CeButton).
 * Primary: #12544F (#0E4642 pressed), Sora Bold, radius 16px, zero drop shadow.
 * Soft: white, #092328 Manrope Bold, 1.5px #D5E3DA border.
 * Danger: white, #C43B2F, 1.5px #EFCFCB border.
 */
export function CeButton({
  variant = 'primary',
  dense = false,
  icon,
  trailingIcon,
  loading = false,
  disabled,
  className = '',
  children,
  ...props
}: CeButtonProps) {
  const variantClasses: Record<ButtonVariant, string> = {
    primary:
      'bg-[var(--ce-teal)] text-white hover:bg-[var(--ce-teal-pressed)] active:bg-[var(--ce-teal-pressed)] font-display font-bold border border-transparent',
    soft: 'bg-white text-[var(--ce-ink)] hover:bg-[var(--ce-surface-alt)] border-[1.5px] border-[var(--ce-line2)] font-sans font-bold',
    danger:
      'bg-white text-[var(--ce-red)] hover:bg-[var(--ce-red-soft)] border-[1.5px] border-[var(--ce-red-border)] font-sans font-bold',
  };

  const sizeClasses = dense
    ? 'min-h-[40px] rounded-[11px] px-3.5 py-2 text-[13px]'
    : variant === 'primary'
      ? 'min-h-[50px] rounded-[16px] px-5 py-3 text-[15px]'
      : 'min-h-[48px] rounded-[16px] px-5 py-2.5 text-[14px]';

  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${variantClasses[variant]} ${sizeClasses} ${className}`}
      {...props}
    >
      {loading ? (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : (
        <>
          {icon}
          <span>{children}</span>
          {trailingIcon}
        </>
      )}
    </button>
  );
}
