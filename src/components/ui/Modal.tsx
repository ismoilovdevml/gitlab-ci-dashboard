'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ModalProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Extra line under the title. */
  subtitle?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** Blocks Escape, backdrop click and the close button (e.g. while a request runs). */
  closeDisabled?: boolean;
}

const WIDTH = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl' } as const;

/** Pajamas modal: raised surface, header with close button, optional right-aligned footer. */
export function Modal({ title, subtitle, onClose, children, footer, size = 'sm', closeDisabled = false }: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);

  useEffect(() => {
    onCloseRef.current = onClose;
    closeDisabledRef.current = closeDisabled;
  });

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeDisabledRef.current) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        data-testid="modal-backdrop"
        className="absolute inset-0 bg-black/50"
        onClick={closeDisabled ? undefined : onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'relative w-full max-h-[90vh] flex flex-col bg-gl-raised border border-gl-border rounded-lg shadow-lg focus:outline-none',
          WIDTH[size]
        )}
      >
        <div className="flex items-start gap-3 px-4 py-3 border-b border-gl-border">
          <div className="flex-1 min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-gl-text">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-sm text-gl-text-subtle">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close"
            className="-mr-1 w-8 h-8 shrink-0 flex items-center justify-center rounded-md text-gl-text-subtle hover:bg-gl-hover hover:text-gl-text disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-gl-border bg-gl-subtle rounded-b-lg">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
