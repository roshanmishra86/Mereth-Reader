// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../main';
import { NotesView } from './NotesView';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('../utils/pdfViewer', async (original) => ({
  ...(await original<typeof import('../utils/pdfViewer')>()),
  loadPdfDocument: async () => ({ doc: { numPages: 3, getPage: () => new Promise(() => {}) }, numPages: 3, outline: [] }),
  getPdfPageEmbeddedAnnotations: async () => [],
  evictPdfDocument: () => {},
}));
vi.mock('./ReaderCanvas', () => ({ ReaderCanvas: () => null }));

const doc = (id: string, title: string) => ({
  id, title, filepath: `/books/${id}.pdf`, sha256_hash: id.padEnd(64, 'a'), page_count: 3,
  ownership_mode: 'open_in_place', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
});
const DOCS = [doc('doc-1', 'Deep Work'), doc('doc-2', 'Range')];
const OLD = {
  id: 'old', document_id: 'doc-1', document_version_id: 'v-1', checksum: 'c', annotation_type: 'comment',
  page_index: 1, page_label: '2', rects: [], quote: '', prefix_text: '', suffix_text: '',
  text_layer_checksum: null, comment: 'from last week', color: 'claim', tags: [], deleted_at: null,
  created_at: '2025-12-01T00:00:00Z', updated_at: '2025-12-01T00:00:00Z', provenance: 'user',
};

const entry = (body: string) => ({ version: 1, body, savedAt: '2026-01-01T00:00:00Z', history: [] });
const TEMPLATES = [{ key: 'note_templates', value: JSON.stringify({
  source: entry('My notes on {{source_title}}'),
  concept: entry('## Claim about {{title}}'),
  evidence_block: entry('{{comment}}\n\nWhy it matters (p. {{page_label}}):'),
}) }];

let rows: Array<typeof OLD>;
beforeEach(() => {
  rows = [OLD];
  invoke.mockReset().mockImplementation(async (command: string, args?: { annotation?: typeof OLD; documentId?: string }) => {
    switch (command) {
      case 'db_get_documents': return DOCS;
      case 'db_get_document_versions': return [{ id: 'v-1' }];
      case 'db_get_annotations_for_document': return rows.filter((r) => r.document_id === args!.documentId);
      case 'db_add_annotation': rows = [...rows, args!.annotation!]; return undefined;
      case 'db_add_note': return args;
      case 'verify_document_file_exists': return true;
      case 'db_check_document_version_state': return { status: 'unchanged', document_sha256_hash: 'x' };
      case 'db_get_settings': return TEMPLATES;
      case 'db_capture_annotation_to_source_note': return { note: { id: 'n1' }, evidence_block: {} };
      case 'db_get_removed_documents':
      case 'db_get_collections':
      case 'db_get_jobs':
      case 'db_list_notes':
      case 'db_get_linked_annotation_ids':
      case 'db_list_review_prompts':
      case 'db_list_note_source_anchors':
      case 'db_get_cached_page_numbers_for_version': return [];
      default: return undefined;
    }
  });
});
afterEach(cleanup);

const rail = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const banner = () => screen.queryByRole('status', { name: 'Session recall' });

async function start() {
  render(<App />);
  await waitFor(() => expect(invoke.mock.calls.some(([c]) => c === 'db_get_jobs')).toBe(true));
  await act(async () => {});
}
async function openBook(title: string) {
  rail('Library');
  await act(async () => { fireEvent.click(screen.getAllByText(title)[0]); });
  // The library opens a book from its detail action when a single click only selects it.
  const openButton = screen.queryByRole('button', { name: /^(Open|Continue reading|Open book)$/ });
  if (openButton) await act(async () => { fireEvent.click(openButton); });
}
describe('templates in use (FR-10.7)', () => {
  it('uses the source and annotation templates when an annotation is added to a note', async () => {
    await start();
    await openBook('Deep Work');
    await act(async () => { fireEvent.click(await screen.findByTitle('from last week')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add to note' })); });
    const [, args] = invoke.mock.calls.find(([c]) => c === 'db_capture_annotation_to_source_note')!;
    expect(args.noteBody).toBe('My notes on Deep Work');
    expect(args.block.user_comment).toBe('from last week\n\nWhy it matters (p. 2):');
  });

  it('uses the concept template for a new concept note', async () => {
    render(<NotesView />);
    await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '+ New note' })); });
    await waitFor(() => expect(invoke.mock.calls.some(([c]) => c === 'db_add_note')).toBe(true));
    expect(invoke.mock.calls.find(([c]) => c === 'db_add_note')![1].note.body_markdown).toBe('## Claim about New Concept Claim');
  });
});
