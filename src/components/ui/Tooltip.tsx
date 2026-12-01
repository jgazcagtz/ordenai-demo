import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

type Side = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  side?: Side;
  delay?: number;
  className?: string;
  disabled?: boolean;
}

const sideClasses: Record<Side, string> = {
  top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
  bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
  left: 'right-full top-1/2 -translate-y-1/2 mr-2',
  right: 'left-full top-1/2 -translate-y-1/2 ml-2',
};

const arrowClasses: Record<Side, string> = {
  top: 'top-full left-1/2 -translate-x-1/2 border-t-[color:var(--bg-primary)] border-x-transparent border-b-transparent',
  bottom:
    'bottom-full left-1/2 -translate-x-1/2 border-b-[color:var(--bg-primary)] border-x-transparent border-t-transparent',
  left: 'left-full top-1/2 -translate-y-1/2 border-l-[color:var(--bg-primary)] border-y-transparent border-r-transparent',
  right:
    'right-full top-1/2 -translate-y-1/2 border-r-[color:var(--bg-primary)] border-y-transparent border-l-transparent',
};

const motionInitial: Record<Side, { opacity: number; y?: number; x?: number }> = {
  top: { opacity: 0, y: 4 },
  bottom: { opacity: 0, y: -4 },
  left: { opacity: 0, x: 4 },
  right: { opacity: 0, x: -4 },
};

export const Tooltip: React.FC<TooltipProps> = ({ content, children, side = 'top', delay = 200, className = '', disabled = false }) => {
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const show = () => {
    if (disabled) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(true), delay);
  };

  const hide = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setOpen(false);
  };

  return (
    <span className="relative inline-flex" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      <AnimatePresence>
        {open && (
          <motion.span
            role="tooltip"
            initial={motionInitial[side]}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={motionInitial[side]}
            transition={{ duration: 0.15 }}
            className={`absolute z-50 pointer-events-none ${sideClasses[side]} ${className}`}
          >
            <span className="relative block px-2.5 py-1.5 bg-[color:var(--bg-primary)] text-[color:var(--text-primary)] text-xs font-medium rounded-lg border border-[color:var(--border-color)] shadow-elevation-3 whitespace-nowrap">
              {content}
              <span className={`absolute w-0 h-0 border-4 ${arrowClasses[side]}`} />
            </span>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
};
