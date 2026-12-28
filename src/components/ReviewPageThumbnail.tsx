/** FR-11.6/11.7 — the source page, rendered locally once the answer is revealed. */

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  PdfPasswordError,
  cancelCanvasRender,
  evictPdfDocument,
  loadPdfDocument,
  releaseCanvasPixels,
  renderPdfPageToCanvas,
} from '../utils/pdfViewer';

const THUMBNAIL_WIDTH = 220;

const FALLBACKS = {
  missing: 'Page preview unavailable: the source file is missing.',
  changed: 'Page preview unavailable: the file has changed since this was captured.',
  password: 'Page preview unavailable: the file is password protected.',
  unavailable: 'Page preview unavailable: the page could not be rendered.',
} as const;

type Status = 'loading' | 'ready' | keyof typeof FALLBACKS;

// Private generations, far above any reader open, so these loads never share a cache entry.
let previewGeneration = 2 ** 40;

export interface ReviewPageThumbnailProps {
  documentId: string;
  documentVersionId?: string | null;
  /** Zero-based physical page. */
  pageIndex: number;
  pageLabel: string;
}

export function ReviewPageThumbnail({ documentId, documentVersionId, pageIndex, pageLabel }: ReviewPageThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    const generation = ++previewGeneration;
    setStatus('loading');

    const render = async (): Promise<Status> => {
      // Generation 0 reads the file state without displacing the reader's open request.
      const check = await invoke<{ status: string; current_version_id?: string | null }>(
        'db_check_document_version_state', { documentId, openGeneration: 0 });
      if (check.status === 'missing') return 'missing';
      const olderVersion = documentVersionId && check.current_version_id && documentVersionId !== check.current_version_id;
      if (check.status === 'changed' || olderVersion) return 'changed';
      if (cancelled || !canvas) return 'unavailable';

      const loaded = await loadPdfDocument(documentId, generation);
      if (!loaded) return 'unavailable';
      try {
        if (cancelled || pageIndex >= loaded.numPages) return 'unavailable';
        const page = await loaded.doc.getPage(pageIndex + 1);
        const scale = THUMBNAIL_WIDTH / page.getViewport({ scale: 1 }).width;
        const result = await renderPdfPageToCanvas({ pdfDoc: loaded.doc, pageNumber: pageIndex + 1, canvas, scale });
        return result.bitmap === 'rendered' ? 'ready' : 'unavailable';
      } finally {
        evictPdfDocument(`${documentId}:${generation}`);
      }
    };

    void render()
      .catch((error): Status => (error instanceof PdfPasswordError ? 'password' : 'unavailable'))
      .then((next) => { if (!cancelled) setStatus(next); });

    return () => {
      cancelled = true;
      if (canvas) {
        cancelCanvasRender(canvas);
        releaseCanvasPixels(canvas);
      }
    };
  }, [documentId, documentVersionId, pageIndex]);

  return (
    <div className="review-thumbnail">
      <canvas ref={canvasRef} role="img" aria-label={`Source page ${pageLabel}`} hidden={status !== 'ready'} />
      {status === 'loading' && <small role="status">Loading page preview…</small>}
      {status !== 'loading' && status !== 'ready' && <small role="status">{FALLBACKS[status]}</small>}
    </div>
  );
}
