/** The way back after following a source link (FR-10.2). */
export type ReturnTarget =
  | { kind: 'note'; noteId: string }
  | { kind: 'review' };

export function ReturnToSourceBar({ target, onReturn, onDismiss }: {
  target: ReturnTarget;
  onReturn: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="banner info return-to-source-bar" role="status">
      <span>Opened from {target.kind === 'note' ? 'a note' : 'review'}.</span>
      <button type="button" className="button micro primary" onClick={onReturn}>
        {target.kind === 'note' ? 'Back to note' : 'Back to review'}
      </button>
      <button type="button" className="button micro" onClick={onDismiss} aria-label="Dismiss the way back">
        Stay here
      </button>
    </div>
  );
}
