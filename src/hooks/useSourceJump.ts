/**
 * The one way to follow a link back to a source (FR-10.2, PRD §10.3): open the
 * document, select and centre the annotation, and remember where to return to.
 */
import { useCallback, useRef, useState } from 'react';
import type { ReturnTarget } from '../components/ReturnToSourceBar';
import type { SourceFocus } from '../utils/annotationFocus';
import type { DocumentRecord } from '../utils/pdfImport';

export interface SourceJumpRequest {
  documentId: string;
  annotationId?: string | null;
  /** 1-based physical page. */
  page?: number | null;
  /** Where to offer a way back to. Omitted keeps the current one; null drops it. */
  returnTo?: ReturnTarget | null;
}

export interface SourceJumpDeps {
  findDocument: (id: string) => DocumentRecord | undefined;
  /** The document that is open or being opened, if any. */
  currentDocumentId: () => string | null;
  openDocument: (doc: DocumentRecord) => void;
  showReader: () => void;
  setSelected: (annotationId: string) => void;
  setTargetPage: (page: number) => void;
}

export function useSourceJump(deps: SourceJumpDeps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const nonceRef = useRef(0);
  const [focus, setFocus] = useState<SourceFocus | null>(null);
  // Selected by a jump from another view: the detail pane stays closed, since
  // it would cover the annotation that was just centred.
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [returnState, setReturnState] = useState<{ documentId: string; target: ReturnTarget } | null>(null);

  const jump = useCallback((request: SourceJumpRequest) => {
    const d = depsRef.current;
    const doc = d.findDocument(request.documentId);
    if (!doc) return false;
    // openDocument clears the previous selection synchronously, so it must
    // come before the selection below. A missing file is checked again.
    if (d.currentDocumentId() !== doc.id || doc.is_missing) d.openDocument(doc);
    d.showReader();
    if (request.returnTo !== undefined) {
      setReturnState(request.returnTo ? { documentId: doc.id, target: request.returnTo } : null);
    }
    setRevealedId(request.returnTo !== undefined ? request.annotationId ?? null : null);
    if (request.annotationId) {
      d.setSelected(request.annotationId);
      setFocus({
        documentId: doc.id,
        annotationId: request.annotationId,
        page: request.page ?? undefined,
        nonce: ++nonceRef.current,
      });
    } else if (request.page) {
      setFocus(null);
      d.setTargetPage(request.page);
    }
    return true;
  }, []);

  const clearFocus = useCallback(() => setFocus(null), []);
  const clearReturn = useCallback(() => setReturnState(null), []);
  const clearRevealed = useCallback(() => setRevealedId(null), []);

  return { jump, focus, clearFocus, returnState, clearReturn, revealedId, clearRevealed };
}
