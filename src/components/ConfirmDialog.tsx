'use client';

import { AlertTriangle, Info } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { buttonClass } from '@/components/ui/button-classes';
import { cn } from '@/lib/utils';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void;
  onCancel: () => void;
  type?: 'danger' | 'warning' | 'info';
}

const TYPE_STYLES = {
  danger: { icon: AlertTriangle, iconColor: 'text-gl-danger', button: 'danger' },
  warning: { icon: AlertTriangle, iconColor: 'text-gl-warning', button: 'primary' },
  info: { icon: Info, iconColor: 'text-gl-info', button: 'primary' },
} as const;

export default function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmText = 'Delete',
  cancelText = 'Cancel',
  onConfirm,
  onCancel,
  type = 'danger',
}: ConfirmDialogProps) {
  if (!isOpen) return null;

  const { icon: Icon, iconColor, button } = TYPE_STYLES[type];

  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel} className={buttonClass('secondary')}>
            {cancelText}
          </button>
          <button type="button" onClick={onConfirm} className={buttonClass(button)}>
            {confirmText}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <Icon className={cn('w-4 h-4 mt-0.5 shrink-0', iconColor)} aria-hidden="true" />
        <p className="text-sm text-gl-text">{message}</p>
      </div>
    </Modal>
  );
}
