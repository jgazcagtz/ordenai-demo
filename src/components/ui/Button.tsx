import React from 'react';
import { Link, type LinkProps } from 'react-router';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link' | 'ai' | 'success';
type Size = 'sm' | 'md' | 'lg' | 'xl';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  fullWidth?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export interface ButtonLinkProps extends LinkProps {
  variant?: Variant;
  size?: Size;
  fullWidth?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const sizeClasses: Record<Size, string> = {
  sm: 'px-3 py-1.5 text-sm gap-1.5 rounded-lg',
  md: 'px-4 py-2.5 text-sm gap-2 rounded-xl',
  lg: 'px-6 py-3 text-base gap-2 rounded-xl',
  xl: 'px-8 py-4 text-lg gap-2.5 rounded-2xl',
};

const variantClasses: Record<Variant, string> = {
  primary:
    'text-white shadow-elevation-1 hover:shadow-elevation-3 hover:-translate-y-0.5 active:translate-y-0',
  secondary:
    'border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] text-[color:var(--text-primary)] hover:bg-[color:var(--bg-hover)] hover:border-[color:var(--accent-color)]',
  ghost:
    'bg-transparent text-[color:var(--text-primary)] hover:bg-[color:var(--bg-hover)]',
  danger:
    'bg-[color:var(--error-color)] text-white shadow-elevation-1 hover:brightness-110 hover:shadow-elevation-3 hover:-translate-y-0.5',
  link:
    'bg-transparent text-[color:var(--accent-color)] hover:underline underline-offset-4 p-0 shadow-none',
  ai:
    'text-white shadow-elevation-1 hover:shadow-glow-indigo hover:-translate-y-0.5',
  success:
    'text-white shadow-elevation-1 hover:shadow-glow-emerald hover:-translate-y-0.5',
};

const primaryStyle: React.CSSProperties = {
  backgroundImage: 'var(--accent-gradient)',
};
const aiStyle: React.CSSProperties = {
  backgroundImage: 'var(--ai-gradient)',
};
const successStyle: React.CSSProperties = {
  backgroundImage: 'var(--emerald-gradient)',
};

const getButtonStyle = (variant: Variant, style?: React.CSSProperties) => {
  const variantStyle =
    variant === 'primary' ? primaryStyle : variant === 'ai' ? aiStyle : variant === 'success' ? successStyle : undefined;

  return { ...variantStyle, ...style };
};

const getButtonClassName = ({
  variant,
  size,
  fullWidth,
  className,
}: {
  variant: Variant;
  size: Size;
  fullWidth?: boolean;
  className?: string;
}) => {
  const base =
    'inline-flex min-w-0 max-w-full items-center justify-center break-words whitespace-normal text-center leading-snug font-semibold transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[color:var(--accent-color)] focus-visible:ring-offset-[color:var(--bg-primary)] disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none select-none active:scale-[0.98]';

  return `${base} ${sizeClasses[size]} ${variantClasses[variant]} ${fullWidth ? 'w-full' : ''} ${className ?? ''}`;
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      fullWidth = false,
      leftIcon,
      rightIcon,
      disabled,
      className = '',
      style,
      children,
      ...rest
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={getButtonClassName({ variant, size, fullWidth, className })}
        style={getButtonStyle(variant, style)}
        {...rest}
      >
        {loading ? (
          <Loader2 className="animate-spin" size={size === 'sm' ? 14 : size === 'lg' || size === 'xl' ? 20 : 16} />
        ) : (
          leftIcon
        )}
        {children}
        {!loading && rightIcon}
      </button>
    );
  }
);

Button.displayName = 'Button';

export const ButtonLink = React.forwardRef<HTMLAnchorElement, ButtonLinkProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      fullWidth = false,
      leftIcon,
      rightIcon,
      className = '',
      style,
      children,
      ...rest
    },
    ref
  ) => (
    <Link
      ref={ref}
      className={getButtonClassName({ variant, size, fullWidth, className })}
      style={getButtonStyle(variant, style)}
      {...rest}
    >
      {leftIcon}
      {children}
      {rightIcon}
    </Link>
  )
);

ButtonLink.displayName = 'ButtonLink';
