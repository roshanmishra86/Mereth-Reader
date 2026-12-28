/**
 * Embedded PDF metadata (FR-7.4): read from the open document (XMP first, then
 * the Info dictionary), filled into empty library fields once per book.
 */

import { invoke } from '@tauri-apps/api/core';
import type * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDoiFromString, extractIsbnFromString, parsePdfDate, type PdfMetadataFields } from './metadataUtils';
import { extractFilenameFromPath, type DocumentRecord } from './pdfImport';

const FIELDS = ['author', 'subject', 'keywords', 'creation_date', 'doi', 'isbn'] as const;

/** Set once a book's fields were filled or edited by hand, so cleared fields stay cleared. */
const reviewedKey = (documentId: string) => `metadata_reviewed:${documentId}`;

function cleanText(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim()).join(', ') : value;
  if (typeof raw !== 'string' || raw.includes('\uFFFD')) return undefined;
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return text && !/^(untitled|unknown|none|null|\(anonymous\)|anonymous)$/i.test(text) ? text : undefined;
}

export const filenameTitle = (path: string): string => extractFilenameFromPath(path).replace(/\.pdf$/i, '');

/** Undefined for the placeholders and file names producers leave in the title. */
export function cleanTitle(value: unknown, filenames: string[]): string | undefined {
  const title = cleanText(value)?.replace(/^microsoft (word|powerpoint|excel) - /i, '');
  if (!title || title.length < 2) return undefined;
  if (/^(untitled|document|presentation|slide|title|book)[\s_-]*\d*$/i.test(title)) return undefined;
  if (/\.(docx?|pptx?|xlsx?|indd|tex|dvi|ps|pdf|qxd|qxp|pages|odt|rtf|fm|wpd)$/i.test(title)) return undefined;
  if (/^([a-z]:)?[\\/]/i.test(title)) return undefined;
  // A long run of digits is an identifier; a four-digit title can be a year.
  if (/^[\d\W_]+$/.test(title) && !/^\d{4}$/.test(title)) return undefined;
  if (filenames.some((name) => name.toLowerCase() === title.toLowerCase())) return undefined;
  return title;
}

function creationDate(...candidates: unknown[]): string | undefined {
  for (const value of candidates) {
    if (typeof value !== 'string') continue;
    // Keep the day as the author's clock had it rather than converting to UTC.
    const match = value.trim().match(/^(?:D:)?(\d{4})-?(\d{2})-?(\d{2})/);
    const date = match ? `${match[1]}-${match[2]}-${match[3]}` : parsePdfDate(value)?.slice(0, 10);
    if (date) return date;
  }
  return undefined;
}

export async function readPdfMetadata(doc: pdfjsLib.PDFDocumentProxy): Promise<PdfMetadataFields> {
  const { info, metadata } = await doc.getMetadata();
  const fields = (info ?? {}) as Record<string, unknown>;
  const custom = Object.fromEntries(
    Object.entries((fields.Custom ?? {}) as Record<string, unknown>).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const xmp = (name: string): unknown => metadata?.get(name) ?? undefined;

  const subject = cleanText(xmp('dc:description')) ?? cleanText(fields.Subject);
  const keywords = cleanText(xmp('dc:subject')) ?? cleanText(xmp('pdf:keywords')) ?? cleanText(fields.Keywords);
  const identifiers = [xmp('prism:doi'), custom.doi, xmp('dc:identifier'), subject, keywords]
    .map(cleanText).filter(Boolean) as string[];
  // Bare digit runs look like ISBN-10s, so free text must say it is one.
  const isbnIn = (text: unknown) => {
    const value = cleanText(text);
    return value && /isbn|\b97[89][- ]?\d/i.test(value) ? extractIsbnFromString(value) : undefined;
  };

  const found: PdfMetadataFields = {
    title: cleanTitle(xmp('dc:title'), []) ?? cleanTitle(fields.Title, []),
    author: cleanText(xmp('dc:creator')) ?? cleanText(fields.Author),
    subject,
    keywords,
    creation_date: creationDate(xmp('xmp:createdate'), fields.CreationDate),
    doi: identifiers.map(extractDoiFromString).find(Boolean),
    isbn: cleanText(xmp('prism:isbn')) ?? cleanText(custom.isbn) ?? identifiers.map(isbnIn).find(Boolean),
  };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value));
}

/** The changes to apply: empty fields, plus a title that is still the file name. */
export function mergeEmbeddedMetadata(record: DocumentRecord, found: PdfMetadataFields): Partial<DocumentRecord> {
  const patch: Partial<DocumentRecord> = {};
  for (const field of FIELDS) {
    if (!record[field]?.trim() && found[field]) patch[field] = found[field];
  }
  const filenames = [record.filepath, record.original_filepath ?? '']
    .map(filenameTitle).filter(Boolean);
  const title = cleanTitle(found.title, filenames);
  if (title && (!record.title.trim() || filenames.includes(record.title))) patch.title = title;
  return patch;
}

export async function markMetadataReviewed(documentId: string): Promise<void> {
  await invoke('db_save_settings', { key: reviewedKey(documentId), value: '1' });
}

/**
 * Runs on a book's first open. `getRecord` is read after the PDF is parsed so
 * an edit made meanwhile wins. Returns the saved changes, if any.
 */
export async function fillEmbeddedMetadata(
  doc: pdfjsLib.PDFDocumentProxy,
  getRecord: () => DocumentRecord | undefined,
): Promise<Partial<DocumentRecord> | null> {
  const id = getRecord()?.id;
  if (!id) return null;
  const settings = await invoke<Array<{ key: string }>>('db_get_settings');
  if (settings?.some((row) => row.key === reviewedKey(id))) return null;

  const found = await readPdfMetadata(doc);
  const record = getRecord();
  if (!record || record.id !== id) return null;
  const patch = mergeEmbeddedMetadata(record, found);
  const changed = Object.keys(patch).length > 0;
  if (changed) await invoke('db_update_document_metadata', { doc: { ...record, ...patch } });
  await markMetadataReviewed(id);
  return changed ? patch : null;
}
