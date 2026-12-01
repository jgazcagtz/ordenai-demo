import React from 'react';

type Shape = 'rect' | 'circle' | 'text' | 'rounded';

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  shape?: Shape;
  width?: string | number;
  height?: string | number;
  lines?: number;
}

const shapeClasses: Record<Shape, string> = {
  rect: 'rounded-md',
  circle: 'rounded-full',
  text: 'rounded h-4',
  rounded: 'rounded-2xl',
};

export const Skeleton: React.FC<SkeletonProps> = ({
  shape = 'rect',
  width,
  height,
  lines,
  className = '',
  style,
  ...rest
}) => {
  const base =
    'relative overflow-hidden bg-[color:var(--bg-secondary)] border border-[color:var(--border-color)]/50';
  const shimmer =
    "before:absolute before:inset-0 before:-translate-x-full before:animate-[shimmer_2s_infinite] before:bg-gradient-to-r before:from-transparent before:via-[color:var(--bg-hover)] before:to-transparent";

  if (lines && lines > 1) {
    return (
      <div className={`flex flex-col gap-2 ${className}`} {...rest}>
        {Array.from({ length: lines }).map((_, i) => (
          <div
            key={i}
            className={`${base} ${shimmer} ${shapeClasses['text']}`}
            style={{
              width: i === lines - 1 ? '70%' : '100%',
            }}
          />
        ))}
      </div>
    );
  }

  const mergedStyle: React.CSSProperties = {
    width,
    height,
    ...style,
  };

  return <div className={`${base} ${shimmer} ${shapeClasses[shape]} ${className}`} style={mergedStyle} {...rest} />;
};

export const SkeletonCard: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    className={`p-5 rounded-2xl bg-[color:var(--card-bg)] border border-[color:var(--border-color)] flex flex-col gap-4 ${className}`}
  >
    <div className="flex items-center gap-3">
      <Skeleton shape="circle" width={40} height={40} />
      <div className="flex-1 flex flex-col gap-2">
        <Skeleton shape="text" width="60%" />
        <Skeleton shape="text" width="40%" />
      </div>
    </div>
    <Skeleton lines={3} />
  </div>
);
