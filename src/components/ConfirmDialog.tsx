import { useId } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface ConfirmDialogProps {
  isOpen: boolean;
  eyebrow: string;
  title: string;
  description: string;
  warning?: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}

// An in-app dialog: in Tauri, window.confirm returns a Promise and so cannot gate an action.
export function ConfirmDialog({ isOpen, eyebrow, title, description, warning, confirmLabel, onCancel, onConfirm }: ConfirmDialogProps) {
  const trapRef = useFocusTrap<HTMLElement>({ isOpen, onClose: onCancel });
  const id = useId();
  if (!isOpen) return null;

  return createPortal(
    <div className="modal-backdrop confirm-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section ref={trapRef} className="modal remove-book-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}>
        <span className="eyebrow">{eyebrow}</span>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-description`}>{description}</p>
        {warning && <p className="remove-book-warning">{warning}</p>}
        <div className="modal-actions">
          <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
          <button className="button primary" type="button" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
