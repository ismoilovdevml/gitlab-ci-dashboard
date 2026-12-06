import { cn } from '@/lib/utils';

/** Pajamas button styles (compact, 32px high). */
const BASE =
  'inline-flex items-center justify-center gap-2 h-8 px-3 rounded-md border text-sm font-medium transition-colors ' +
  'disabled:opacity-50 disabled:cursor-not-allowed';

const VARIANTS = {
  primary: 'bg-gl-blue border-gl-blue text-white hover:bg-gl-blue-hover hover:border-gl-blue-hover',
  secondary: 'bg-gl-raised border-gl-border-strong text-gl-text hover:bg-gl-hover',
  danger: 'bg-gl-danger border-gl-danger text-white hover:opacity-90',
  tertiary: 'bg-transparent border-transparent text-gl-text hover:bg-gl-hover',
} as const;

export type ButtonVariant = keyof typeof VARIANTS;

export function buttonClass(variant: ButtonVariant = 'secondary', className?: string): string {
  return cn(BASE, VARIANTS[variant], className);
}

/** Pajamas text input. */
export const inputClass =
  'w-full h-8 px-3 rounded-md border border-gl-border-strong bg-gl-raised text-sm text-gl-text placeholder-gl-text-muted ' +
  'focus:outline-none focus:border-gl-focus focus:ring-2 focus:ring-gl-focus/30 disabled:opacity-50';
