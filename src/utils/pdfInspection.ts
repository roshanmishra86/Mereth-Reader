import { invoke } from '@tauri-apps/api/core';
import { detectDuplicateDocument, validatePdfFilePath, type DocumentRecord, type ImportCandidate } from './pdfImport';

export type InspectedPdf = ImportCandidate & { page_count: number };

/** The one check every open route runs before a file can enter the library. */
export async function inspectPdf(path: string): Promise<InspectedPdf> {
  const validation = validatePdfFilePath(path);
  if (!validation.valid) throw new Error(validation.error);
  const metadata = await invoke<InspectedPdf>('import_compute_file_metadata', { filepath: path });
  if (!metadata.exists) throw new Error(`The PDF no longer exists at ${path}`);
  return metadata;
}

/** Library records come first, so they win over a removed one with the same bytes. */
export function findSamePdf(
  sha256Hash: string,
  documents: DocumentRecord[],
  removedDocuments: DocumentRecord[]
): DocumentRecord | undefined {
  return detectDuplicateDocument(sha256Hash, [...documents, ...removedDocuments]).existingDocument;
}
