import React from 'react';
import { cn } from './Button';

export type BadgeVariant = 'default' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const styles: Record<BadgeVariant, string> = {
  default: 'bg-slate-800 text-slate-300 border-slate-700',
  success: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25',
  warning: 'bg-amber-500/10 text-amber-400 border-amber-500/25',
  danger: 'bg-rose-500/10 text-rose-400 border-rose-500/25',
  info: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/25',
  neutral: 'bg-slate-800/70 text-slate-400 border-slate-700/70',
};

const dotColors: Record<BadgeVariant, string> = {
  default: 'bg-slate-400',
  success: 'bg-emerald-400',
  warning: 'bg-amber-400',
  danger: 'bg-rose-400',
  info: 'bg-indigo-400',
  neutral: 'bg-slate-500',
};

export const Badge: React.FC<{
  variant?: BadgeVariant;
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}> = ({ variant = 'default', dot = false, className, children }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium border leading-tight',
      styles[variant],
      className
    )}
  >
    {dot && <span className={cn('h-1.5 w-1.5 rounded-full', dotColors[variant])} />}
    {children}
  </span>
);

export function statusVariant(status: string): BadgeVariant {
  switch (status) {
    case 'succeeded':
    case 'allow':
    case 'completed':
    case 'ok':
      return 'success';
    case 'processing':
    case 'pending':
    case 'in_flight':
      return 'info';
    case 'requires_review':
    case 'review':
    case 'refunded':
      return 'warning';
    case 'failed':
    case 'dead':
    case 'block':
    case 'unhealthy':
      return 'danger';
    default:
      return 'neutral';
  }
}

export const StatusBadge: React.FC<{ status: string; className?: string }> = ({ status, className }) => (
  <Badge variant={statusVariant(status)} dot className={className}>
    {status}
  </Badge>
);

