// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../main';
import type { DocumentRecord } from '../utils/pdfImport';

const invoke = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const evict = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open, save: vi.fn() }));
vi.mock('../utils/pdfViewer', async (original) => ({
  ...(await original<typeof import('../utils/pdfViewer')>()),
  evictPdfDocument: evict,
}));

const BOOK: DocumentRecord = {
  id: 'doc-1',
  title: 'Deep Work',
  filepath: '/books/deep-work.pdf',
  sha256_hash: 'a'.repeat(64),
  page_count: 3,
  ownership_mode: 'open_in_place',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as DocumentRecord;
const REMOVED: DocumentRecord = { ...BOOK, removed_at: '2026-02-01T00:00:00Z' };

function mockNative(docs: DocumentRecord[], removed: DocumentRecord[], failing: string[] = []) {
  invoke.mockImplementation(async (command: string) => {
    if (failing.includes(command)) throw new Error('disk is read-only');
    switch (command) {
      case 'db_get_documents': return docs;
      case 'db_get_removed_documents': return removed;
      case 'db_get_collections':
      case 'db_get_jobs': return [];
      // A missing file keeps the PDF renderer out of these tests.
      case 'verify_document_file_exists': return false;
      case 'import_compute_file_metadata':
        return { filepath: '/downloads/copy.pdf', filename: 'copy.pdf', sha256_hash: BOOK.sha256_hash, file_size_bytes: 10, page_count: 3, exists: true };
      default: return undefined;
    }
  });
}

const commands = () => invoke.mock.calls.map(([command]) => command as string);
const argsOf = (name: string) => invoke.mock.calls.filter(([command]) => command === name).map(([, args]) => args);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const showRemoved = () => fireEvent.click(button(/Recently Removed/));
const card = () => screen.queryByRole('button', { name: 'Deep Work' });

function expectNoDuplicate() {
  expect(commands()).not.toContain('db_add_document');
  expect(commands()).not.toContain('import_managed_document');
}

describe('Library removal (task 6.11)', () => {
  beforeEach(() => {
    invoke.mockReset();
    open.mockReset();
    evict.mockReset();
    isTauri.mockReset().mockReturnValue(false);
  });
  afterEach(cleanup);

  it('Remove is recoverable and never purges', async () => {
    mockNative([BOOK], []);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(card()).toBeNull());
    expect(argsOf('db_remove_document')).toEqual([{ id: 'doc-1' }]);
    expect(commands()).not.toContain('db_purge_document');
    expect(screen.queryByRole('dialog', { name: /Deep Work/ })).toBeNull();
    showRemoved();
    expect(card()).not.toBeNull();
  });

  it('keeps the record visible and shows the error when removal fails', async () => {
    mockNative([BOOK], [], ['db_remove_document']);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect((await screen.findByRole('alert')).textContent).toContain('disk is read-only');
    expect(card()).not.toBeNull();
    expect(evict).not.toHaveBeenCalled();
  });

  it('removing the open document evicts it and returns to Library', async () => {
    mockNative([BOOK], []);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Read' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Record from Library' }));
    await screen.findByRole('heading', { name: 'All documents' });
    expect(argsOf('db_remove_document')).toEqual([{ id: 'doc-1' }]);
    expect(evict).toHaveBeenCalledWith('doc-1');
    expect(screen.getByText('Local-first PDF reader')).toBeTruthy();
    expect(commands()).not.toContain('db_purge_document');
  });

  it('Restore brings the book back', async () => {
    mockNative([], [REMOVED]);
    render(<App />);
    await waitFor(() => expect(button(/Recently Removed/).textContent).toContain('1'));
    showRemoved();
    fireEvent.click(button('Restore'));
    await waitFor(() => expect(card()).toBeNull());
    expect(argsOf('db_restore_document')).toEqual([{ id: 'doc-1' }]);
    fireEvent.click(button(/All documents/));
    expect(card()).not.toBeNull();
  });

  it('Permanently Delete purges only after confirmation', async () => {
    mockNative([], [REMOVED]);
    render(<App />);
    await waitFor(() => expect(button(/Recently Removed/).textContent).toContain('1'));
    showRemoved();
    fireEvent.click(button('Permanently Delete'));
    const dialog = within(screen.getByRole('dialog', { name: /Permanently delete/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(commands()).not.toContain('db_purge_document');

    fireEvent.click(button('Permanently Delete'));
    const again = within(screen.getByRole('dialog', { name: /Permanently delete/ }));
    fireEvent.click(again.getByRole('radio', { name: /Delete notes/ }));
    fireEvent.click(again.getByRole('button', { name: 'Permanently delete' }));
    await waitFor(() => expect(card()).toBeNull());
    expect(argsOf('db_purge_document')).toEqual([{ id: 'doc-1', keepNotes: false }]);
  });

  async function openFromPicker() {
    mockNative([], [REMOVED]);
    open.mockResolvedValue('/downloads/copy.pdf');
    render(<App />);
    await waitFor(() => expect(button(/Recently Removed/).textContent).toContain('1'));
  }

  it('reopening a removed PDF restores it instead of adding a duplicate', async () => {
    await openFromPicker();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open PDF' })[0]);
    await waitFor(() => expect(document.querySelector('.titlebar-document')?.textContent).toBe('Deep Work'));
    expect(argsOf('db_restore_document')).toEqual([{ id: 'doc-1' }]);
    expectNoDuplicate();
  });

  it('the Ctrl+O listener registered at startup also restores', async () => {
    await openFromPicker();
    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.titlebar-document')?.textContent).toBe('Deep Work'));
    expect(argsOf('db_restore_document')).toEqual([{ id: 'doc-1' }]);
    expectNoDuplicate();
  });

  it('importing a removed PDF offers only to restore it', async () => {
    await openFromPicker();
    // Without this the dialog substitutes preview metadata for the real hash.
    isTauri.mockReturnValue(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Import a copy' })[0]);
    fireEvent.click(button('Choose PDF'));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore and open' }));
    await waitFor(() => expect(document.querySelector('.titlebar-document')?.textContent).toBe('Deep Work'));
    expect(argsOf('db_restore_document')).toEqual([{ id: 'doc-1' }]);
    expectNoDuplicate();
  });
});
