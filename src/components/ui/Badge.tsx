import React from 'react';

type Variant = 'default' | 'success' | 'warning' | 'error' | 'info' | 'ai' | 'accent' | 'outline';
type Size = 'sm' | 'md' | 'lg';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: Variant;
  size?: Size;
  dot?: boolean;
  pulse?: boolean;
  wrap?: boolean;
}

const sizeClasses: Record<Size, string> = {
  sm: 'text-[10px] px-2 py-0.5 gap-1',
  md: 'text-xs px-2.5 py-1 gap-1.5',
  lg: 'text-sm px-3 py-1.5 gap-2',
};

const variantClasses: Record<Variant, string> = {
  default:
    'bg-[color:var(--bg-secondary)] text-[color:var(--text-secondary)] border border-[color:var(--border-color)]',
  success:
    'bg-[color:var(--success-light)] text-[color:var(--success-color)] border border-[color:var(--success-color)]/30',
  warning:
    'bg-[color:var(--warning-light)] text-[color:var(--warning-color)] border border-[color:var(--warning-color)]/30',
  error:
    'bg-[color:var(--error-light)] text-[color:var(--error-color)] border border-[color:var(--error-color)]/30',
  info:
    'bg-[color:var(--info-light)] text-[color:var(--info-color)] border border-[color:var(--info-color)]/30',
  ai:
    'bg-[color:var(--ai-light)] text-[color:var(--ai-color)] border border-[color:var(--ai-color)]/30',
  accent:
    'bg-[color:var(--accent-light)] text-[color:var(--accent-color)] border border-[color:var(--accent-color)]/30',
  outline:
    'bg-transparent text-[color:var(--text-primary)] border border-[color:var(--border-color)]',
};

const dotColorClasses: Record<Variant, string> = {
  default: 'bg-[color:var(--text-muted)]',
  success: 'bg-[color:var(--success-color)]',
  warning: 'bg-[color:var(--warning-color)]',
  error: 'bg-[color:var(--error-color)]',
  info: 'bg-[color:var(--info-color)]',
  ai: 'bg-[color:var(--ai-color)]',
  accent: 'bg-[color:var(--accent-color)]',
  outline: 'bg-[color:var(--text-primary)]',
};

export const Badge: React.FC<BadgeProps> = ({
  variant = 'default',
  size = 'md',
  dot = false,
  pulse = false,
  wrap = false,
  className = '',
  children,
  ...rest
}) => {
  return (
    <span
      className={`inline-flex items-center font-medium rounded-full ${wrap ? 'whitespace-normal text-center justify-center max-w-full' : 'whitespace-nowrap'} ${sizeClasses[size]} ${variantClasses[variant]} ${className}`}
      {...rest}
    >
      {dot && (
        <span className="relative flex">
          <span className={`inline-block h-1.5 w-1.5 rounded-full ${dotColorClasses[variant]}`} />
          {pulse && (
            <span
              className={`absolute inset-0 inline-flex h-1.5 w-1.5 rounded-full ${dotColorClasses[variant]} opacity-75 animate-ping`}
            />
          )}
        </span>
      )}
      {children}
    </span>
  );
};
