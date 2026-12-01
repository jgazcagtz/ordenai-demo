import React from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  containerClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, helperText, error, leftIcon, rightIcon, id, className = '', containerClassName = '', ...rest }, ref) => {
    const autoId = React.useId();
    const inputId = id ?? autoId;
    const describedBy = error ? `${inputId}-error` : helperText ? `${inputId}-help` : undefined;

    return (
      <div className={`flex flex-col gap-1.5 ${containerClassName}`}>
        {label && (
          <label htmlFor={inputId} className="text-sm font-semibold text-[color:var(--text-primary)]">
            {label}
          </label>
        )}
        <div className="relative">
          {leftIcon && (
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--text-muted)] pointer-events-none flex items-center">
              {leftIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            className={`w-full bg-[color:var(--bg-primary)] border border-[color:var(--border-color)] text-[color:var(--text-primary)] rounded-xl px-4 py-2.5 text-[15px] transition-all duration-150 placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent-color)] focus-visible:outline-none focus-visible:border-transparent focus-visible:ring-2 ${
              error
                ? 'focus-visible:ring-[color:var(--error-color)] border-[color:var(--error-color)]'
                : 'focus-visible:ring-[color:var(--accent-color)] hover:border-[color:var(--border-hover)]'
            } ${leftIcon ? 'pl-10!' : ''} ${rightIcon ? 'pr-10!' : ''} ${className}`}
            {...rest}
          />
          {rightIcon && (
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[color:var(--text-muted)] flex items-center">
              {rightIcon}
            </span>
          )}
        </div>
        {error ? (
          <span id={`${inputId}-error`} className="text-xs text-[color:var(--error-color)] font-medium">
            {error}
          </span>
        ) : helperText ? (
          <span id={`${inputId}-help`} className="text-xs text-[color:var(--text-muted)]">
            {helperText}
          </span>
        ) : null}
      </div>
    );
  }
);

Input.displayName = 'Input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
  containerClassName?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, helperText, error, id, className = '', containerClassName = '', ...rest }, ref) => {
    const autoId = React.useId();
    const inputId = id ?? autoId;
    const describedBy = error ? `${inputId}-error` : helperText ? `${inputId}-help` : undefined;

    return (
      <div className={`flex flex-col gap-1.5 ${containerClassName}`}>
        {label && (
          <label htmlFor={inputId} className="text-sm font-semibold text-[color:var(--text-primary)]">
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={inputId}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={`w-full bg-[color:var(--bg-primary)] border border-[color:var(--border-color)] text-[color:var(--text-primary)] rounded-xl px-4 py-3 text-[15px] transition-all duration-150 placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent-color)] focus-visible:outline-none focus-visible:border-transparent focus-visible:ring-2 resize-y min-h-[80px] ${
            error
              ? 'focus-visible:ring-[color:var(--error-color)] border-[color:var(--error-color)]'
              : 'focus-visible:ring-[color:var(--accent-color)] hover:border-[color:var(--border-hover)]'
          } ${className}`}
          {...rest}
        />
        {error ? (
          <span id={`${inputId}-error`} className="text-xs text-[color:var(--error-color)] font-medium">
            {error}
          </span>
        ) : helperText ? (
          <span id={`${inputId}-help`} className="text-xs text-[color:var(--text-muted)]">
            {helperText}
          </span>
        ) : null}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  helperText?: string;
  error?: string;
  containerClassName?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, helperText, error, id, className = '', containerClassName = '', children, ...rest }, ref) => {
    const autoId = React.useId();
    const inputId = id ?? autoId;
    const describedBy = error ? `${inputId}-error` : helperText ? `${inputId}-help` : undefined;

    return (
      <div className={`flex flex-col gap-1.5 ${containerClassName}`}>
        {label && (
          <label htmlFor={inputId} className="text-sm font-semibold text-[color:var(--text-primary)]">
            {label}
          </label>
        )}
        <select
          ref={ref}
          id={inputId}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={`w-full bg-[color:var(--bg-primary)] border border-[color:var(--border-color)] text-[color:var(--text-primary)] rounded-xl px-4 py-2.5 text-[15px] transition-all duration-150 focus:outline-none focus:border-[color:var(--accent-color)] focus-visible:outline-none focus-visible:border-transparent focus-visible:ring-2 appearance-none cursor-pointer ${
            error
              ? 'focus-visible:ring-[color:var(--error-color)] border-[color:var(--error-color)]'
              : 'focus-visible:ring-[color:var(--accent-color)] hover:border-[color:var(--border-hover)]'
          } ${className}`}
          style={{
            backgroundImage:
              "url(\"data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3e%3cpath fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' d='M1 1l5 5 5-5'/%3e%3c/svg%3e\")",
            backgroundRepeat: 'no-repeat',
            backgroundPosition: 'right 1rem center',
            paddingRight: '2.5rem',
          }}
          {...rest}
        >
          {children}
        </select>
        {error ? (
          <span id={`${inputId}-error`} className="text-xs text-[color:var(--error-color)] font-medium">
            {error}
          </span>
        ) : helperText ? (
          <span id={`${inputId}-help`} className="text-xs text-[color:var(--text-muted)]">
            {helperText}
          </span>
        ) : null}
      </div>
    );
  }
);

Select.displayName = 'Select';
