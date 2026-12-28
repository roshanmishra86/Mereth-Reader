/** Offers the end-of-session recall as a banner; the recall opens only on request. */
import { useState } from 'react';
import type { RecallOffer } from '../hooks/useSessionRecall';
import { SessionSynthesisModal } from './SessionSynthesisModal';

export function SessionRecall({ offer, readingDocumentId, onDismiss, onSaveNote }: {
  offer: RecallOffer | null;
  /** The document on screen; its own offer waits until the user leaves again. */
  readingDocumentId: string | null;
  onDismiss: () => void;
  onSaveNote: (documentId: string, title: string, bodyMarkdown: string) => Promise<void>;
}) {
  // Held separately so a recall in progress is not replaced by a newer offer.
  const [active, setActive] = useState<RecallOffer | null>(null);
  const count = offer?.annotations.length ?? 0;

  return (
    <>
      {offer && offer.documentId !== readingDocumentId && !active && (
        <div className="banner info session-recall-banner" role="status" aria-label="Session recall">
          <span>
            You made {count} annotation{count === 1 ? '' : 's'} in {offer.documentTitle}. Try a short recall from memory?
          </span>
          <button type="button" className="button micro primary" onClick={() => { setActive(offer); onDismiss(); }}>
            Start recall
          </button>
          <button type="button" className="button micro" onClick={onDismiss}>Not now</button>
        </div>
      )}
      <SessionSynthesisModal
        isOpen={active !== null}
        annotations={active?.annotations ?? []}
        onClose={() => setActive(null)}
        onSaveNote={(title, body) => (active ? onSaveNote(active.documentId, title, body) : undefined)}
      />
    </>
  );
}
