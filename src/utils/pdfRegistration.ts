import { invoke } from '@tauri-apps/api/core';
import { createDocumentRecord, type DocumentRecord, type ImportCandidate, type OwnershipMode } from './pdfImport';

/**
 * The single path from an inspected PDF to a saved library record, shared by
 * the import dialog and every direct-open route.
 */
export async function registerPdf(
  file: Pick<ImportCandidate, 'filepath' | 'filename' | 'sha256_hash' | 'page_count'>,
  ownershipMode: OwnershipMode
): Promise<DocumentRecord> {
  const managed = ownershipMode === 'managed_library';
  const record = createDocumentRecord({
    title: file.filename.replace(/\.pdf$/i, ''),
    filepath: file.filepath,
    original_filepath: managed ? file.filepath : undefined,
    sha256_hash: file.sha256_hash,
    page_count: Math.max(1, file.page_count ?? 1),
    ownership_mode: ownershipMode,
  });
  if (!managed) {
    await invoke('db_add_document', { doc: record });
    return record;
  }
  // The native command copies and registers together, and picks the final path.
  const saved = await invoke<DocumentRecord>('import_managed_document', { doc: record });
  return { ...record, filepath: saved.filepath, original_filepath: saved.original_filepath };
}
