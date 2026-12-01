import React from 'react';
import { motion } from 'framer-motion';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  className?: string;
  compact?: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className = '',
  compact = false,
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className={`flex flex-col items-center justify-center text-center ${
        compact ? 'py-8 px-4' : 'py-16 px-6'
      } ${className}`}
    >
      {icon && (
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.4, ease: [0.34, 1.56, 0.64, 1], delay: 0.05 }}
          className={`flex items-center justify-center rounded-2xl bg-[color:var(--bg-secondary)] border border-[color:var(--border-color)] text-[color:var(--accent-color)] mb-4 ${
            compact ? 'w-12 h-12' : 'w-16 h-16'
          }`}
        >
          {icon}
        </motion.div>
      )}
      <h3
        className={`font-bold text-[color:var(--text-primary)] mb-2 ${
          compact ? 'text-base' : 'text-xl'
        }`}
      >
        {title}
      </h3>
      {description && (
        <p
          className={`text-[color:var(--text-secondary)] max-w-md mb-6 ${
            compact ? 'text-sm' : 'text-base leading-relaxed'
          }`}
        >
          {description}
        </p>
      )}
      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {action}
          {secondaryAction}
        </div>
      )}
    </motion.div>
  );
};
