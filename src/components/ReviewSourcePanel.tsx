/** FR-11.7 — the exact source evidence shown beside the answer. Mount only after reveal. */

import type { AnnotationRecord } from '../utils/annotationTypes';
import { ReviewPageThumbnail } from './ReviewPageThumbnail';

export interface ReviewSourceContext {
  label: string;
  excerpt: string;
  annotation?: AnnotationRecord;
  noteId?: string;
}

export interface ReviewSourcePanelProps {
  source: ReviewSourceContext | null;
  onOpenAnnotation?: (annotation: AnnotationRecord) => void;
  onOpenNote?: (noteId: string) => void;
  disabled?: boolean;
}

export function ReviewSourcePanel({ source, onOpenAnnotation, onOpenNote, disabled }: ReviewSourcePanelProps) {
  const annotation = source?.annotation;
  const nearby = annotation && annotation.quote && (annotation.prefix_text || annotation.suffix_text);

  return (
    <div className="evidence-block review-source-panel">
      <div className="review-source-heading">
        <b>Linked source</b>
        {annotation && onOpenAnnotation && (
          <button
            type="button"
            className="button micro primary"
            onClick={() => onOpenAnnotation(annotation)}
            title="Jump to the source page in the PDF reader (Shortcut: J)"
            disabled={disabled}
          >
            Open page in PDF (J)
          </button>
        )}
        {source?.noteId && onOpenNote && (
          <button
            type="button"
            className="button micro primary"
            onClick={() => onOpenNote(source.noteId!)}
            title="Jump to note in Knowledge view (Shortcut: J)"
            disabled={disabled}
          >
            Open note (J)
          </button>
        )}
      </div>
      {source ? (
        <>
          <small>{source.label}</small>
          {annotation && (
            <ReviewPageThumbnail
              key={annotation.id}
              documentId={annotation.document_id}
              documentVersionId={annotation.document_version_id}
              pageIndex={annotation.page_index}
              pageLabel={annotation.page_label || String(annotation.page_index + 1)}
            />
          )}
          {nearby ? (
            <p className="review-source-context">
              …{annotation.prefix_text.trim()} <mark>{annotation.quote}</mark> {annotation.suffix_text.trim()}…
            </p>
          ) : (
            <p>{source.excerpt || 'The linked source has no excerpt text.'}</p>
          )}
        </>
      ) : (
        <small>The linked source could not be resolved.</small>
      )}
    </div>
  );
}
