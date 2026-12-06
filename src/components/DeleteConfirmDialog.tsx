'use client';

import { AlertTriangle } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { buttonClass } from '@/components/ui/button-classes';

interface DeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  jobName: string;
  isDeleting?: boolean;
}

export default function DeleteConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  jobName,
  isDeleting = false,
}: DeleteConfirmDialogProps) {
  if (!isOpen) return null;

  return (
    <Modal
      title={title}
      onClose={onClose}
      closeDisabled={isDeleting}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={isDeleting} className={buttonClass('secondary')}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={isDeleting} className={buttonClass('danger')}>
            {isDeleting && (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden="true" />
            )}
            {isDeleting ? 'Deleting...' : 'Delete'}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-gl-danger" aria-hidden="true" />
        <p className="text-sm text-gl-text">{description}</p>
      </div>
      <p className="mt-3 px-3 py-2 rounded-md border border-gl-danger/30 bg-gl-danger-bg font-mono text-sm text-gl-text break-all">
        {jobName}
      </p>
    </Modal>
  );
}
