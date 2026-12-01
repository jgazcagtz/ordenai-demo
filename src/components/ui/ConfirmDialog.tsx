import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';

export interface ConfirmDialogProps {
  open: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  confirmLabel?: React.ReactNode;
  cancelLabel?: React.ReactNode;
  loading?: boolean;
  tone?: 'danger' | 'primary';
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  loading = false,
  tone = 'danger',
  onClose,
  onConfirm,
}) => {
  const handleClose = () => {
    if (!loading) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={title}
      size="sm"
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={handleClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description && (
        <div className={`flex items-start gap-3 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4`}>
          <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
            tone === 'danger'
              ? 'bg-[color:var(--error-light)] text-[color:var(--error-color)]'
              : 'bg-[color:var(--accent-light)] text-[color:var(--accent-color)]'
          }`}>
            <AlertTriangle size={18} />
          </div>
          <p className="m-0 text-sm leading-6 text-[color:var(--text-secondary)]">{description}</p>
        </div>
      )}
    </Modal>
  );
};
