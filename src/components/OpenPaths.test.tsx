// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../main';
import type { DocumentRecord } from '../utils/pdfImport';

const invoke = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
const drag = vi.hoisted(() => ({ handlers: new Set<(event: { payload: unknown }) => void>() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn(async (handler) => {
      drag.handlers.add(handler);
      return () => drag.handlers.delete(handler);
    }),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open, save: vi.fn() }));

const BOOK = {
  id: 'doc-1', title: 'Deep Work', filepath: '/books/deep-work.pdf', sha256_hash: 'a'.repeat(64),
  page_count: 3, ownership_mode: 'open_in_place',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
} as DocumentRecord;

function mockNative(docs: DocumentRecord[], removed: DocumentRecord[], hash = 'b'.repeat(64)) {
  invoke.mockImplementation(async (command: string, args?: { filepath?: string; doc?: DocumentRecord }) => {
    switch (command) {
      case 'db_get_documents': return docs;
      case 'db_get_removed_documents': return removed;
      case 'db_get_collections':
      case 'db_get_jobs': return [];
      case 'verify_document_file_exists': return false;
      case 'import_compute_file_metadata':
        return { filepath: args!.filepath, filename: args!.filepath!.split('/').pop(), sha256_hash: hash, file_size_bytes: 10, page_count: 3, exists: true };
      case 'import_managed_document': return { ...args!.doc, filepath: '/app/documents/copy.pdf' };
      default: return undefined;
    }
  });
}

const argsOf = (name: string) => invoke.mock.calls.filter(([command]) => command === name).map(([, args]) => args);
const emit = (payload: unknown) => act(async () => {
  for (const handler of [...drag.handlers]) handler({ payload });
});
const drop = (...paths: string[]) => emit({ type: 'drop', paths });

async function start(docs: DocumentRecord[], removed: DocumentRecord[] = [], hash?: string) {
  mockNative(docs, removed, hash);
  render(<App />);
  await waitFor(() => expect(argsOf('db_get_removed_documents').length).toBeGreaterThan(0));
  await act(async () => {});
}

describe('opening a PDF (task 6.9)', () => {
  beforeEach(() => {
    invoke.mockReset();
    open.mockReset();
    drag.handlers.clear();
    isTauri.mockReset().mockReturnValue(true);
  });
  afterEach(cleanup);

  it('opens a PDF dropped anywhere in the window', async () => {
    await start([]);
    await emit({ type: 'enter', paths: ['/downloads/new.pdf'] });
    expect(screen.getByText('Drop the PDF to open it')).toBeTruthy();
    await drop('/downloads/new.pdf');
    await waitFor(() => expect(argsOf('db_add_document')).toHaveLength(1));
    expect(screen.queryByText('Drop the PDF to open it')).toBeNull();
  });

  it('restores a removed book that is dropped', async () => {
    await start([], [{ ...BOOK, removed_at: '2026-02-01T00:00:00Z' }], BOOK.sha256_hash);
    await drop('/downloads/copy.pdf');
    await waitFor(() => expect(argsOf('db_restore_document')).toEqual([{ id: 'doc-1' }]));
    expect(argsOf('db_add_document')).toHaveLength(0);
  });

  it('says why a dropped file was not opened', async () => {
    await start([]);
    await drop('/downloads/notes.txt');
    expect((await screen.findByRole('alert')).textContent).toContain('Only PDF documents are supported');
    expect(argsOf('import_compute_file_metadata')).toHaveLength(0);
  });

  it('hands a drop to the open import dialog without saving anything', async () => {
    await start([BOOK]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Import a copy' })[0]);
    await drop('/downloads/new.pdf');
    expect(await screen.findByRole('button', { name: 'Import PDF' })).toBeTruthy();
    expect(argsOf('db_add_document')).toHaveLength(0);
    expect(argsOf('import_managed_document')).toHaveLength(0);
  });

  it('imports another copy of a book once, without asking again', async () => {
    await start([BOOK], [], BOOK.sha256_hash);
    open.mockResolvedValue('/downloads/copy.pdf');
    fireEvent.click(screen.getAllByRole('button', { name: 'Import a copy' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Choose PDF' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import PDF' }));
    await waitFor(() => expect(argsOf('import_managed_document')).toHaveLength(1));
    await act(async () => {});
    expect(screen.queryByRole('dialog', { name: /PDF|Duplicate/i })).toBeNull();
  });
});
