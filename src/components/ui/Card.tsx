import React from 'react';

type Variant = 'plain' | 'elevated' | 'glass' | 'bento';
type Padding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: Variant;
  padding?: Padding;
  hoverable?: boolean;
  as?: React.ElementType;
}

const paddingClasses: Record<Padding, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-5',
  lg: 'p-7',
};

const variantClasses: Record<Variant, string> = {
  plain:
    'bg-[color:var(--card-bg)] border border-[color:var(--border-color)] rounded-2xl',
  elevated:
    'bg-[color:var(--card-bg)] border border-[color:var(--border-color)] rounded-2xl shadow-elevation-2',
  glass:
    'bg-[color:var(--glass-bg)] backdrop-blur-xl border border-[color:var(--glass-border)] rounded-2xl shadow-elevation-3',
  bento:
    'bg-[color:var(--card-bg)] border border-[color:var(--border-color)] rounded-2xl shadow-elevation-1 relative overflow-hidden',
};

const hoverClasses: Record<Variant, string> = {
  plain: 'hover:border-[color:var(--border-hover)]',
  elevated:
    'hover:-translate-y-0.5 hover:shadow-elevation-3 hover:border-[color:var(--accent-color)]',
  glass:
    'hover:-translate-y-0.5 hover:shadow-elevation-4 hover:border-[color:var(--accent-color)]',
  bento:
    'hover:-translate-y-1 hover:shadow-elevation-3 hover:border-[color:var(--accent-color)]',
};

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  (
    { variant = 'plain', padding = 'md', hoverable = false, as: Component = 'div', className = '', children, ...rest },
    ref
  ) => {
    return (
      <Component
        ref={ref}
        className={`transition-all duration-200 ease-out ${variantClasses[variant]} ${paddingClasses[padding]} ${
          hoverable ? hoverClasses[variant] : ''
        } ${className}`}
        {...rest}
      >
        {children}
      </Component>
    );
  }
);

Card.displayName = 'Card';

export const CardHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', children, ...rest }) => (
  <div className={`flex items-start justify-between gap-4 mb-4 ${className}`} {...rest}>
    {children}
  </div>
);

export const CardTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({ className = '', children, ...rest }) => (
  <h3 className={`text-lg font-bold text-[color:var(--text-primary)] ${className}`} {...rest}>
    {children}
  </h3>
);

export const CardDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <p className={`text-sm text-[color:var(--text-secondary)] ${className}`} {...rest}>
    {children}
  </p>
);

export const CardContent: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', children, ...rest }) => (
  <div className={className} {...rest}>
    {children}
  </div>
);

export const CardFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', children, ...rest }) => (
  <div className={`mt-4 pt-4 border-t border-[color:var(--border-color)] ${className}`} {...rest}>
    {children}
  </div>
);
