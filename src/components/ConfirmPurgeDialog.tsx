import { ConfirmDialog } from './ConfirmDialog';

interface ConfirmPurgeDialogProps {
  item: 'note' | 'annotation' | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmPurgeDialog({ item, onCancel, onConfirm }: ConfirmPurgeDialogProps) {
  return (
    <ConfirmDialog
      isOpen={item !== null}
      eyebrow="Permanently delete"
      title={`Permanently delete this ${item}?`}
      description="This cannot be undone."
      warning="Review prompts with no other source are deleted along with their review history."
      confirmLabel="Permanently delete"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
