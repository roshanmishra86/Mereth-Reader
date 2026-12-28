// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../main';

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
      case 'db_get_settings':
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
async function bookmark() {
  const before = rows.length;
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /^Bookmark$/ })); });
  await waitFor(() => expect(rows.length).toBe(before + 1));
  await screen.findByRole('button', { name: /Bookmarked/ });
}

describe('end-of-session recall (PRD 11.4)', () => {
  it('is not offered when nothing was annotated this session', async () => {
    await start();
    await openBook('Deep Work');
    await screen.findByRole('button', { name: /^Bookmark$/ });
    rail('Library');
    expect(banner()).toBeNull();
  });

  it('offers, without forcing, a source-hidden recall of this session only', async () => {
    await start();
    await openBook('Deep Work');
    await bookmark();
    expect(banner()).toBeNull();
    rail('Library');
    expect(banner()!.textContent).toContain('Deep Work');
    expect(screen.queryByRole('dialog', { name: 'End-of-session synthesis' })).toBeNull();

    fireEvent.click(within(banner()!).getByRole('button', { name: 'Start recall' }));
    const dialog = screen.getByRole('dialog', { name: 'End-of-session synthesis' });
    for (const question of [
      'What were the most important claims?',
      'What changed your mind or remains unresolved?',
      'How would you apply or test one idea?',
      'Which one or two ideas are worth remembering?',
    ]) expect(dialog.textContent).toContain(question);
    expect(dialog.textContent).not.toContain('bookmark');
    const reveal = within(dialog).getByRole('button', { name: 'Reveal session sources' }) as HTMLButtonElement;
    expect(reveal.disabled).toBe(true);
    fireEvent.change(within(dialog).getAllByRole('textbox')[0], { target: { value: 'Depth is rare' } });
    fireEvent.click(reveal);
    expect(dialog.textContent).toContain('bookmark');
    expect(dialog.textContent).not.toContain('from last week');

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save as synthesis note' })); });
    expect(invoke.mock.calls.find(([c]) => c === 'db_add_note')![1].note.document_id).toBe('doc-1');
  });

  it('can be skipped and is not repeated for the same annotations', async () => {
    await start();
    await openBook('Deep Work');
    await bookmark();
    rail('Library');
    fireEvent.click(within(banner()!).getByRole('button', { name: 'Not now' }));
    expect(banner()).toBeNull();
    await openBook('Deep Work');
    rail('Library');
    expect(banner()).toBeNull();
  });

  it('is offered on switching and closing without blocking either', async () => {
    await start();
    await openBook('Deep Work');
    await bookmark();
    await openBook('Range');
    expect(banner()!.textContent).toContain('Deep Work');
    expect(screen.getByRole('button', { name: /^Bookmark$/ })).toBeTruthy();
    fireEvent.click(within(banner()!).getByRole('button', { name: 'Not now' }));
    await bookmark();
    await act(async () => { fireEvent.keyDown(window, { key: 'w', ctrlKey: true }); });
    expect(banner()!.textContent).toContain('Range');
  });
});
