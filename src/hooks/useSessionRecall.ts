/**
 * End-of-session recall (PRD §11.4): remembers what was annotated while the app
 * has been running and offers a recall when the user leaves that document.
 * Offering never blocks: it only sets state for a banner.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnnotationRecord } from '../utils/annotationTypes';

export interface RecallOffer {
  documentId: string;
  documentTitle: string;
  annotations: AnnotationRecord[];
}

interface Tracked {
  record: AnnotationRecord;
  trashed: boolean;
  offered: boolean;
}

export function useSessionRecall({ reading, annotations, trashed }: {
  /** The document on screen in the reader, or null. */
  reading: { id: string; title: string } | null;
  /** Current annotation rows of the open document. */
  annotations: AnnotationRecord[];
  trashed: AnnotationRecord[];
}) {
  const tracked = useRef(new Map<string, Tracked>());
  const [offer, setOffer] = useState<RecallOffer | null>(null);
  const previous = useRef(reading);

  const recordCreated = useCallback((record: AnnotationRecord) => {
    tracked.current.set(record.id, { record, trashed: false, offered: false });
  }, []);

  // Follow later edits, trash and restore. A row that is merely not loaded is
  // left alone: the lists are cleared while another document opens.
  useEffect(() => {
    const update = (rows: AnnotationRecord[], isTrashed: boolean) => {
      for (const record of rows) {
        const entry = tracked.current.get(record.id);
        if (entry) Object.assign(entry, { record, trashed: isTrashed });
      }
    };
    update(annotations, false);
    update(trashed, true);
  }, [annotations, trashed]);

  useEffect(() => {
    const left = previous.current;
    previous.current = reading;
    if (!left || left.id === reading?.id) return;
    const fresh = [...tracked.current.values()].filter(
      (entry) => entry.record.document_id === left.id && !entry.trashed && !entry.offered
    );
    if (fresh.length === 0) return;
    for (const entry of fresh) entry.offered = true;
    setOffer((pending) => ({
      documentId: left.id,
      documentTitle: left.title,
      // An unanswered offer for the same book keeps its annotations.
      annotations: [
        ...(pending?.documentId === left.id ? pending.annotations : []),
        ...fresh.map((entry) => entry.record),
      ],
    }));
  }, [reading?.id]);

  const dismissOffer = useCallback(() => setOffer(null), []);

  return { offer, recordCreated, dismissOffer };
}
