import type { AnnotationRecord } from './annotationTypes';
import type { EvidenceBlockRecord } from './evidenceTypes';
import type { NoteRecord } from './notesTypes';
import type { ReviewPromptRecord } from './promptTypes';
import { renderClozeCard } from './cloze';
import { buildMerethDeepLink, formatCitation } from './noteTemplates';

export type QuickCopyFormat = 'markdown' | 'plain';

export interface QuickCopySource {
  documentId?: string | null;
  sourceTitle?: string | null;
  sourceAuthor?: string | null;
  sourceYear?: number | string | null;
  pageIndex?: number | null;
  pageLabel?: string | null;
  annotationId?: string | null;
  noteId?: string | null;
}

export type QuickCopyItem =
  | { kind: 'annotation'; record: AnnotationRecord; source?: QuickCopySource }
  | { kind: 'evidence'; record: EvidenceBlockRecord; source?: QuickCopySource }
  | { kind: 'note'; record: NoteRecord; source?: QuickCopySource; evidence?: EvidenceBlockRecord[] }
  | { kind: 'prompt'; record: ReviewPromptRecord; source?: QuickCopySource };

function sourceFor(item: QuickCopyItem): QuickCopySource {
  const source = item.source ?? {};
  if (item.kind === 'annotation') {
    return { ...source, documentId: source.documentId ?? item.record.document_id, pageIndex: source.pageIndex ?? item.record.page_index,
      pageLabel: source.pageLabel ?? item.record.page_label, annotationId: source.annotationId ?? item.record.id };
  }
  if (item.kind === 'evidence') {
    return { ...source, documentId: source.documentId ?? item.record.document_id, pageIndex: source.pageIndex ?? item.record.page_index,
      sourceTitle: source.sourceTitle ?? (item.record.source_title || undefined),
      pageLabel: source.pageLabel ?? item.record.page_label, annotationId: source.annotationId ?? item.record.annotation_id, noteId: source.noteId ?? item.record.note_id };
  }
  if (item.kind === 'note') return { ...source, documentId: source.documentId ?? item.record.document_id, noteId: source.noteId ?? item.record.id };
  return { ...source, annotationId: source.annotationId ?? item.record.annotation_id, noteId: source.noteId ?? item.record.note_id };
}

function reference(source: QuickCopySource): string {
  if (!source.sourceTitle && !source.sourceAuthor && !source.pageLabel && source.pageIndex == null) return '';
  const citation = formatCitation(source.sourceAuthor ?? undefined, source.sourceYear ?? undefined, source.pageLabel ?? undefined, source.sourceTitle ?? undefined);
  const page = source.pageLabel ? '' : source.pageIndex !== undefined && source.pageIndex !== null ? `Page ${source.pageIndex + 1}` : '';
  return [citation, page].filter(Boolean).join(' · ');
}

/** A note or prompt links to itself; a passage links to its place in the book. */
function deepLink(item: QuickCopyItem, source: QuickCopySource): string | null {
  if (item.kind === 'note') return buildMerethDeepLink('note', item.record.id);
  if (item.kind === 'prompt') return buildMerethDeepLink('review', item.record.id);
  if (source.documentId) return buildMerethDeepLink('document', source.documentId, { page: source.pageIndex != null ? source.pageIndex + 1 : undefined, annotation: source.annotationId ?? undefined });
  if (source.noteId) return buildMerethDeepLink('note', source.noteId);
  return null;
}

/** `unquoted` stands in for a missing passage, so it is never styled as a quotation. */
function quoteAndComment(quote: string, comment: string, unquoted: string, format: QuickCopyFormat): string {
  const passage = quote.trim();
  if (format === 'plain') return [passage ? `QUOTATION\n\n${passage}` : unquoted, comment.trim() ? `USER COMMENT\n${comment.trim()}` : ''].filter(Boolean).join('\n\n');
  const quoted = passage ? passage.split('\n').map((line) => `> ${line}`).join('\n') : unquoted;
  return [quoted, comment.trim() ? `**User comment:** ${comment.trim()}` : ''].filter(Boolean).join('\n\n');
}

function evidenceBody(block: EvidenceBlockRecord, format: QuickCopyFormat): string {
  return quoteAndComment(block.quote, block.user_comment, block.source_kind === 'area_image' ? 'Area excerpt (image not copied)' : '', format);
}

function referenceLine(ref: string, format: QuickCopyFormat): string {
  if (!ref) return '';
  return format === 'plain' ? `SOURCE REFERENCE\n${ref}` : `**Source reference:** ${ref}`;
}

function linkLine(link: string | null, format: QuickCopyFormat): string {
  if (!link) return '';
  return format === 'plain' ? `OPEN IN MERETH\n${link}` : `[Open in Mereth Reader](${link})`;
}

function promptBody(record: ReviewPromptRecord, format: QuickCopyFormat): string {
  const question = record.prompt_type === 'cloze'
    ? renderClozeCard(record.question, undefined, false).plainTextPrompt
    : record.question;
  return format === 'plain' ? `QUESTION\n${question}\n\nANSWER\n${record.answer}` : `**Question:** ${question}\n\n**Answer:** ${record.answer}`;
}

export function formatQuickCopy(item: QuickCopyItem, format: QuickCopyFormat = 'markdown'): string {
  const source = sourceFor(item);
  let title: string;
  let body: string;
  if (item.kind === 'annotation') {
    title = `Annotation — ${item.record.annotation_type}`;
    const unquoted = item.record.annotation_type === 'area' ? 'Area capture (image not copied)' : '';
    body = quoteAndComment(item.record.quote, item.record.comment, unquoted, format);
  } else if (item.kind === 'evidence') {
    title = 'Evidence block';
    body = evidenceBody(item.record, format);
  } else if (item.kind === 'note') {
    title = item.record.title || 'Untitled note';
    const evidence = (item.evidence ?? []).map((block) => {
      const own = sourceFor({ kind: 'evidence', record: block, source: item.source?.documentId === block.document_id ? { sourceTitle: item.source?.sourceTitle, sourceAuthor: item.source?.sourceAuthor } : undefined });
      return [format === 'plain' ? 'EVIDENCE' : '## Evidence', evidenceBody(block, format), referenceLine(reference(own), format), linkLine(deepLink({ kind: 'evidence', record: block }, own), format)]
        .filter(Boolean).join('\n\n');
    });
    body = [item.record.body_markdown.trim(), ...evidence].filter(Boolean).join('\n\n');
  } else {
    const { status } = item.record;
    title = status === 'adopted' ? 'Review prompt' : `Review prompt (${status})`;
    body = promptBody(item.record, format);
  }
  const ref = referenceLine(reference(source), format);
  const link = linkLine(deepLink(item, source), format);
  return [format === 'plain' ? title : `# ${title}`, body, ref, link].filter(Boolean).join('\n\n');
}

export async function copyQuickCopy(item: QuickCopyItem, format: QuickCopyFormat = 'markdown'): Promise<string> {
  const text = formatQuickCopy(item, format);
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable. Copy the generated text manually.');
  await navigator.clipboard.writeText(text);
  return text;
}
