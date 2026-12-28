import { Icon } from './icons';
import React, { useEffect, useState } from 'react';
import { QuickCopyButtons } from './QuickCopyButtons';
import type { EvidenceBlockRecord } from '../utils/evidenceTypes';
import { readEvidenceImageDataUrl } from '../utils/evidenceIo';
import { paletteColorFor, paletteLabelFor, type PaletteEntry } from '../utils/annotationTypes';

interface EvidenceBlockCardProps {
  block: EvidenceBlockRecord;
  documentTitle?: string;
  documentAuthor?: string;
  /** The user's semantic palette, for the colour label. */
  palette?: PaletteEntry[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
  onUpdateComment: (newComment: string) => void;
  onNavigateToSource: (block: EvidenceBlockRecord) => void;
  onRemember?: (block: EvidenceBlockRecord) => void;
}

export const EvidenceBlockCard: React.FC<EvidenceBlockCardProps> = ({
  block,
  documentTitle,
  documentAuthor,
  palette,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onDelete,
  onUpdateComment,
  onNavigateToSource,
  onRemember,
}) => {
  const [isEditingComment, setIsEditingComment] = useState(false);
  const [commentDraft, setCommentDraft] = useState(block.user_comment);
  const sourceDeleted = !block.document_id;
  const isImage = block.source_kind === 'area_image';
  // undefined while loading, null when the picture cannot be read.
  const [picture, setPicture] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isImage) return;
    let cancelled = false;
    setPicture(undefined);
    readEvidenceImageDataUrl(block.id)
      .then((url) => { if (!cancelled) setPicture(url); })
      .catch(() => { if (!cancelled) setPicture(null); });
    return () => { cancelled = true; };
  }, [block.id, isImage]);

  const handleSaveComment = () => {
    setIsEditingComment(false);
    if (commentDraft !== block.user_comment) {
      onUpdateComment(commentDraft);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      handleSaveComment();
    } else if (e.key === 'Escape') {
      setCommentDraft(block.user_comment);
      setIsEditingComment(false);
    }
  };

  return (
    <section
      className="evidence-card"
      data-testid={`evidence-block-${block.id}`}
      aria-label={`Source evidence, page ${block.page_label}`}
      style={block.color ? { borderLeftColor: paletteColorFor(block.color, palette) } : undefined}
    >
      <div className="evidence-card-header">
        <div className="evidence-card-meta">
          <span className="evidence-card-badge">
            {block.source_kind === 'area_image' ? 'Area Image' : 'Quote'}
          </span>
          <strong style={{ color: 'var(--color-text)' }}>
            {sourceDeleted ? block.source_title || 'Source book deleted' : documentTitle || 'Document'}
          </strong>
          {sourceDeleted && block.source_title && <span>Source book deleted</span>}
          {documentAuthor && <span>by {documentAuthor}</span>}
          <span className="evidence-card-page">p. {block.page_label}</span>
          {block.color && (
            <span className="evidence-card-colour">
              <i aria-hidden="true" style={{ background: paletteColorFor(block.color, palette) }} />
              {paletteLabelFor(block.color, palette)}
            </span>
          )}
        </div>

        <div className="evidence-card-controls">
          <button
            type="button"
            className="button micro"
            onClick={onMoveUp}
            disabled={!canMoveUp}
            title="Move Up"
            aria-label="Move evidence block up"
          >
            ↑
          </button>
          <button
            type="button"
            className="button micro"
            onClick={onMoveDown}
            disabled={!canMoveDown}
            title="Move Down"
            aria-label="Move evidence block down"
          >
            ↓
          </button>
          <button
            type="button"
            className="button micro danger-ghost"
            onClick={onDelete}
            title="Remove Evidence Block"
            aria-label="Remove evidence block"
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      </div>

      {isImage && picture && (
        <img
          className="evidence-card-image"
          src={picture}
          alt={`Area excerpt from ${(sourceDeleted ? block.source_title : documentTitle) || 'Document'}, page ${block.page_label}`}
        />
      )}
      {isImage && picture === null && <p className="dimmed">Image unavailable</p>}
      {(!isImage || block.quote) && (
        <blockquote className="evidence-card-quote">
          {block.quote || '(No quote text recorded)'}
        </blockquote>
      )}

      {block.tags.length > 0 && (
        <div className="badges-row">
          {block.tags.map((tag) => (
            <span key={tag} className="tag-badge">
              #{tag}
            </span>
          ))}
        </div>
      )}

      <div className="evidence-card-comment">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
          <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--color-text-muted)' }}>
            User Note / Interpretation:
          </span>
          {!isEditingComment && (
            <button
              type="button"
              className="button micro"
              onClick={() => {
                setCommentDraft(block.user_comment);
                setIsEditingComment(true);
              }}
            >
              {block.user_comment ? 'Edit' : '+ Add Note'}
            </button>
          )}
        </div>

        {isEditingComment ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <textarea
              className="input-field textarea"
              rows={2}
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Add your note or reflection on this evidence..."
              autoFocus
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
              <button
                type="button"
                className="button micro"
                onClick={() => {
                  setCommentDraft(block.user_comment);
                  setIsEditingComment(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button micro primary"
                onClick={handleSaveComment}
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          block.user_comment && (
            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--color-text)', whiteSpace: 'pre-wrap' }}>
              {block.user_comment}
            </p>
          )
        )}
      </div>

      <div className="evidence-card-footer">
        {sourceDeleted ? (
          <span>Source book deleted</span>
        ) : (
          <button
            type="button"
            className="button micro"
            onClick={() => onNavigateToSource(block)}
            title="Return to original document in reader at this exact location"
          >
            ↗ Open in Document (p. {block.page_label})
          </button>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <QuickCopyButtons item={() => ({
            kind: 'evidence', record: block,
            source: sourceDeleted ? undefined : { sourceTitle: documentTitle, sourceAuthor: documentAuthor },
          })} />
          {onRemember && (
            <button
              type="button"
              className="button micro"
              onClick={() => onRemember(block)}
              title="Create or edit a review prompt for spaced repetition"
            >
              Remember
            </button>
          )}
          <span style={{ fontSize: '0.625rem', color: 'var(--color-text-muted)' }}>
            {block.provenance}
          </span>
        </div>
      </div>
    </section>
  );
};
