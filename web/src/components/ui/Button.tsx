import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: (string | undefined | null | false)[]) {
  return twMerge(clsx(inputs));
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className,
  children,
  disabled,
  ...props
}) => {
  const variants = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-500 border border-indigo-500/40',
    secondary: 'bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700/80',
    outline: 'bg-transparent text-slate-300 hover:bg-slate-800/70 hover:text-white border border-slate-700/80',
    ghost: 'bg-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent',
    danger: 'bg-rose-600/90 text-white hover:bg-rose-500 border border-rose-500/40',
    success: 'bg-emerald-600/90 text-white hover:bg-emerald-500 border border-emerald-500/40',
  };

  const sizes = {
    sm: 'h-8 px-2.5 text-xs gap-1.5',
    md: 'h-9 px-3.5 text-sm gap-2',
    lg: 'h-10 px-4 text-sm gap-2',
  };

  return (
    <button
      disabled={disabled}
      className={cn(
        'inline-flex items-center justify-center rounded-md font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
};

