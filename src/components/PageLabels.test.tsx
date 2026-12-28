// @vitest-environment happy-dom
/** FR-8.1 / FR-7.4: what the app does with the open PDF's labels and metadata. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../main';
import { loadPdfDocument } from '../utils/pdfViewer';
import type { DocumentRecord } from '../utils/pdfImport';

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
  loadPdfDocument: vi.fn(),
  renderPdfPageToCanvas: vi.fn(async () => ({ bitmap: 'cancelled' })),
  getPdfPageEmbeddedAnnotations: vi.fn(async () => []),
  getPdfPageBaseSize: vi.fn(async () => ({ width: 600, height: 800 })),
}));

const BOOK = {
  id: 'doc-1', title: 'deep-work', filepath: '/books/deep-work.pdf', sha256_hash: 'a'.repeat(64),
  page_count: 4, ownership_mode: 'open_in_place',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
} as DocumentRecord;

const pdf = {
  numPages: 4,
  getPage: vi.fn(async () => ({
    rotate: 0, getViewport: () => ({ width: 600, height: 800 }),
    getAnnotations: async () => [], getTextContent: async () => ({ items: [] }),
  })),
  getMetadata: vi.fn(async () => ({ info: { Title: 'Deep Work', Author: 'Cal Newport' }, metadata: null })),
};

const argsOf = (name: string) => invoke.mock.calls.filter(([command]) => command === name).map(([, args]) => args);

beforeEach(() => {
  vi.mocked(loadPdfDocument).mockResolvedValue({
    doc: pdf as never, numPages: 4, outline: [],
    pageLabels: { 1: { customLabel: 'i' }, 2: { customLabel: 'ii' }, 3: { customLabel: '1' }, 4: { customLabel: '2' } },
  });
  invoke.mockReset().mockImplementation(async (command: string) => {
    switch (command) {
      case 'db_get_documents': return [BOOK];
      case 'db_get_removed_documents':
      case 'db_get_collections':
      case 'db_get_jobs':
      case 'db_get_settings':
      case 'db_get_cached_page_numbers_for_version':
      case 'db_list_notes': return [];
      case 'verify_document_file_exists': return true;
      case 'db_get_document_versions': return [{ id: 'v1', sha256_hash: BOOK.sha256_hash }];
      case 'db_get_annotations_for_document': return [];
      default: return undefined;
    }
  });
});
afterEach(cleanup);

async function openBook() {
  render(<App />);
  await waitFor(() => expect(argsOf('db_get_removed_documents').length).toBeGreaterThan(0));
  await act(async () => {});
  fireEvent.click((await screen.findAllByText('deep-work'))[0]);
  if (!screen.queryByLabelText('Target page number')) {
    const openButtons = screen.queryAllByRole('button', { name: /^(Open|Read)/ });
    if (openButtons[0]) fireEvent.click(openButtons[0]);
  }
  return await screen.findByLabelText('Target page number') as HTMLInputElement;
}

describe('opened PDF labels and metadata', () => {
  it('fills the record from the PDF on first open', async () => {
    await openBook();
    await waitFor(() => expect(argsOf('db_update_document_metadata')).toHaveLength(1));
    expect(argsOf('db_update_document_metadata')[0]).toMatchObject({ doc: { id: 'doc-1', title: 'Deep Work', author: 'Cal Newport' } });
  });

  it('shows printed labels in the page field and jumps to a typed label', async () => {
    const field = await openBook();
    await waitFor(() => expect(field.value).toBe('i'));
    fireEvent.change(field, { target: { value: '2' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(field.value).toBe('2'));
    expect(field.parentElement!.textContent).toContain('p. 4');
  });

  it('records the printed label on a bookmark', async () => {
    const field = await openBook();
    await waitFor(() => expect(field.value).toBe('i'));
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark' }));
    await waitFor(() => expect(argsOf('db_add_annotation').length).toBe(1));
    expect(JSON.stringify(argsOf('db_add_annotation')[0])).toContain('"page_label":"i"');
  });
});
