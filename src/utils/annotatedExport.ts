import { invoke } from '@tauri-apps/api/core';
import { loadDocumentAnnotations } from './annotationIo';
import { paletteLabelFor, type PaletteEntry } from './annotationTypes';
import type { DocumentRecord } from './pdfImport';
import { listReviewPrompts } from './promptsIo';

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Embeds one book's annotations in a new PDF and writes it with a sidecar manifest. */
export async function exportAnnotatedCopy(params: {
  source: DocumentRecord;
  destination: string;
  approvedFingerprint: string | null;
  palette?: PaletteEntry[];
  isCancelled?: () => boolean;
}): Promise<{ embedded: number; skipped: number }> {
  const { source, destination, approvedFingerprint, palette } = params;
  const bytes = new Uint8Array(await invoke<ArrayBuffer>('db_read_pdf_for_export', { documentId: source.id }));
  const fingerprint = await sha256(bytes);
  const [versions, annotations, prompts, { buildAnnotatedPdf }] = await Promise.all([
    invoke<Array<{ id: string; sha256_hash: string }>>('db_get_document_versions', { documentId: source.id }),
    loadDocumentAnnotations(source.id),
    listReviewPrompts(),
    import('./annotatedPdf'),
  ]);
  const versionId = versions.find((version) => version.sha256_hash === fingerprint)?.id ?? null;
  const copy = await buildAnnotatedPdf(bytes, annotations, { versionId, palette });

  const ids = new Set(annotations.map((annotation) => annotation.id));
  const header = new TextEncoder().encode(JSON.stringify({
    destination,
    approvedFingerprint,
    // Reader-only metadata travels here instead of being dropped (FR-14.3).
    sidecar: {
      exported_at: new Date().toISOString(),
      source: { document_id: source.id, title: source.title, sha256: fingerprint },
      annotations: annotations.map((annotation) => ({
        ...annotation,
        color_label: paletteLabelFor(annotation.color, palette),
        embedded: copy.embedded.includes(annotation.id),
        not_embedded_reason: copy.skipped.find((item) => item.id === annotation.id)?.reason ?? null,
      })),
      review_prompts: prompts.filter((prompt) => prompt.annotation_id && ids.has(prompt.annotation_id)),
    },
  }));
  const body = new Uint8Array(4 + header.length + copy.bytes.length);
  new DataView(body.buffer).setUint32(0, header.length, true);
  body.set(header, 4);
  body.set(copy.bytes, 4 + header.length);
  // The last point at which nothing has been written.
  if (params.isCancelled?.()) throw new Error('Export cancelled. Nothing was changed.');
  await invoke('db_write_annotated_pdf', body);
  return { embedded: copy.embedded.length, skipped: copy.skipped.length };
}
