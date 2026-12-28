/** Looks up where a review prompt came from, for its page/source reference (FR-14.1). */

import { invoke } from '@tauri-apps/api/core';
import type { AnnotationRecord } from './annotationTypes';
import { getNote } from './notesIo';
import type { DocumentRecord } from './pdfImport';
import type { ReviewPromptRecord } from './promptTypes';
import type { QuickCopySource } from './quickCopy';

export async function resolvePromptSource(prompt: ReviewPromptRecord): Promise<QuickCopySource> {
  const annotation = prompt.annotation_id
    ? await invoke<AnnotationRecord | null>('db_get_annotation', { id: prompt.annotation_id })
    : null;
  const note = !annotation && prompt.note_id ? await getNote(prompt.note_id) : null;
  const documentId = annotation?.document_id ?? note?.document_id;
  const book = documentId
    ? (await invoke<DocumentRecord[]>('db_get_documents'))?.find((doc) => doc.id === documentId)
    : undefined;
  return {
    documentId,
    sourceTitle: book?.title ?? (note ? `Note: ${note.title}` : undefined),
    sourceAuthor: book?.author,
    pageIndex: annotation?.page_index,
    pageLabel: annotation?.page_label,
  };
}
