import { createPortal } from 'react-dom';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface ConfirmPurgeDialogProps {
  item: 'note' | 'annotation' | null;
  onCancel: () => void;
  onConfirm: () => void;
}

// An in-app dialog: in Tauri, window.confirm returns a Promise and so cannot gate a delete.
export function ConfirmPurgeDialog({ item, onCancel, onConfirm }: ConfirmPurgeDialogProps) {
  const trapRef = useFocusTrap<HTMLElement>({ isOpen: item !== null, onClose: onCancel });
  if (item === null) return null;

  return createPortal(
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section ref={trapRef} className="modal remove-book-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-purge-title" aria-describedby="confirm-purge-description">
        <span className="eyebrow">Permanently delete</span>
        <h2 id="confirm-purge-title">Permanently delete this {item}?</h2>
        <p id="confirm-purge-description">This cannot be undone.</p>
        <p className="remove-book-warning">Review prompts with no other source are deleted along with their review history.</p>
        <div className="modal-actions">
          <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
          <button className="button primary" type="button" onClick={onConfirm}>Permanently delete</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
