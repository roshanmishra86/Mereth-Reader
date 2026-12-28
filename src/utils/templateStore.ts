/**
 * FR-10.7 — the user's note templates, versioned, in the `note_templates`
 * setting (so backups carry them; restore.rs merges rather than overwrites).
 */

import { invoke } from '@tauri-apps/api/core';
import {
  DEFAULT_CONCEPT_TEMPLATE, DEFAULT_EVIDENCE_BLOCK_TEMPLATE, DEFAULT_SOURCE_TEMPLATE,
  buildMerethDeepLink, formatCitation, renderTemplate, type TemplateVariableMap,
} from './noteTemplates';

export const NOTE_TEMPLATES_SETTING_KEY = 'note_templates';
const MAX_HISTORY = 10;
export const MAX_TEMPLATE_LENGTH = 20_000;

export type EditableTemplateType = 'source' | 'concept' | 'evidence_block';

export const EDITABLE_TEMPLATES: ReadonlyArray<{ type: EditableTemplateType; label: string; variables: string[] }> = [
  { type: 'source', label: 'Source note', variables: ['title', 'source_title', 'source_author', 'doi', 'document_id', 'tags_json', 'citation_formatted', 'mereth_document_url'] },
  { type: 'concept', label: 'Concept note', variables: ['title', 'tags_json'] },
  { type: 'evidence_block', label: 'Annotation insertion', variables: ['comment', 'page_label', 'source_title', 'source_author', 'citation_formatted', 'color_label', 'tags', 'mereth_annotation_url'] },
];

export interface TemplateVersion {
  version: number;
  body: string;
  savedAt: string;
}

/** The current version, plus earlier ones newest first. */
export interface TemplateEntry extends TemplateVersion {
  history: TemplateVersion[];
}

export type StoredTemplates = Partial<Record<EditableTemplateType, TemplateEntry>>;

const DEFAULTS: Record<EditableTemplateType, string> = {
  source: DEFAULT_SOURCE_TEMPLATE,
  concept: DEFAULT_CONCEPT_TEMPLATE,
  evidence_block: DEFAULT_EVIDENCE_BLOCK_TEMPLATE,
};

export const defaultTemplate = (type: EditableTemplateType): string => DEFAULTS[type];

export const templateBody = (stored: StoredTemplates, type: EditableTemplateType): string => stored[type]?.body ?? DEFAULTS[type];

const isVersion = (value: unknown): value is TemplateVersion => {
  const v = value as Partial<TemplateVersion> | null;
  return !!v && typeof v.version === 'number' && typeof v.body === 'string' && typeof v.savedAt === 'string';
};

export function parseTemplates(raw: string | null | undefined): StoredTemplates {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(raw || '{}') ?? {};
  } catch {
    return {};
  }
  const stored: StoredTemplates = {};
  for (const { type } of EDITABLE_TEMPLATES) {
    const entry = parsed[type] as TemplateEntry | undefined;
    if (isVersion(entry)) {
      stored[type] = { version: entry.version, body: entry.body, savedAt: entry.savedAt, history: Array.isArray(entry.history) ? entry.history.filter(isVersion) : [] };
    }
  }
  return stored;
}

/** A new version of one template; unchanged text adds nothing. */
export function saveTemplate(stored: StoredTemplates, type: EditableTemplateType, body: string, savedAt: string): StoredTemplates {
  const current = stored[type];
  if (body === templateBody(stored, type)) return stored;
  const history = current
    ? [{ version: current.version, body: current.body, savedAt: current.savedAt }, ...current.history].slice(0, MAX_HISTORY)
    : [];
  return { ...stored, [type]: { version: (current?.version ?? 0) + 1, body, savedAt, history } };
}

/** Why a template cannot be saved, or null. */
export function templateProblem(type: EditableTemplateType, body: string): string | null {
  if (body.length > MAX_TEMPLATE_LENGTH) return `Templates are limited to ${MAX_TEMPLATE_LENGTH} characters.`;
  if (type === 'evidence_block' && /\{\{\s*quote\s*\}\}/.test(body)) {
    return 'The quoted passage is always kept apart from your note, so this template cannot repeat it.';
  }
  return null;
}

export async function readStoredTemplates(): Promise<StoredTemplates> {
  const rows = await invoke<Array<{ key: string; value: string }>>('db_get_settings');
  return parseTemplates(rows?.find((row) => row.key === NOTE_TEMPLATES_SETTING_KEY)?.value);
}

/** For creating notes, where an unreadable setting must not block the note. */
export async function loadTemplates(): Promise<StoredTemplates> {
  try {
    return await readStoredTemplates();
  } catch (error) {
    console.error('Could not load note templates; using the defaults:', error);
    return {};
  }
}

export async function writeTemplates(stored: StoredTemplates): Promise<void> {
  await invoke('db_save_settings', { key: NOTE_TEMPLATES_SETTING_KEY, value: JSON.stringify(stored) });
}

export interface TemplateBook {
  id: string;
  title: string;
  author?: string | null;
  doi?: string | null;
}

export function sourceVariables(book: TemplateBook): TemplateVariableMap {
  return {
    title: book.title,
    source_title: book.title,
    source_author: book.author?.trim() || 'Unknown',
    doi: book.doi ?? '',
    document_id: book.id,
    tags_json: [],
    citation_formatted: formatCitation(book.author ?? undefined, undefined, undefined, book.title),
    mereth_document_url: book.id ? buildMerethDeepLink('document', book.id) : '',
  };
}

export const sourceNoteBody = (stored: StoredTemplates, book: TemplateBook): string =>
  renderTemplate(templateBody(stored, 'source'), sourceVariables(book));

export const conceptNoteBody = (stored: StoredTemplates, title: string): string =>
  renderTemplate(templateBody(stored, 'concept'), { title, tags_json: [] });

export interface TemplateAnnotation {
  id: string;
  page_index: number;
  page_label: string;
  comment: string;
  tags: string[];
}

/** The text an inserted evidence block starts with in the user's own note field. */
export function evidenceComment(stored: StoredTemplates, annotation: TemplateAnnotation, book: TemplateBook, colorLabel: string): string {
  const pageLabel = annotation.page_label || String(annotation.page_index + 1);
  return renderTemplate(templateBody(stored, 'evidence_block'), {
    comment: annotation.comment,
    page_label: pageLabel,
    source_title: book.title,
    source_author: book.author ?? '',
    citation_formatted: formatCitation(book.author ?? undefined, undefined, pageLabel, book.title),
    color_label: colorLabel,
    tags: annotation.tags,
    mereth_annotation_url: buildMerethDeepLink('document', book.id, { page: annotation.page_index + 1, annotation: annotation.id }),
  }).trim();
}
