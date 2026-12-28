// @vitest-environment happy-dom
/** FR-7.4: the metadata editor reads the PDF and remembers hand edits. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MetadataEditorModal } from './MetadataEditorModal';
import { loadPdfDocument, evictPdfDocument } from '../utils/pdfViewer';
import type { DocumentRecord } from '../utils/pdfImport';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('../utils/pdfViewer', () => ({ loadPdfDocument: vi.fn(), evictPdfDocument: vi.fn() }));

const BOOK = {
  id: 'doc-1', title: 'My title', author: 'Me', filepath: '/books/a.pdf', sha256_hash: 'a'.repeat(64),
  page_count: 1, ownership_mode: 'open_in_place',
} as DocumentRecord;

const show = () => render(
  <MetadataEditorModal isOpen document={BOOK} collectionsList={[]} onClose={vi.fn()} onSave={vi.fn()} />,
);
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

beforeEach(() => { invoke.mockReset().mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('MetadataEditorModal', () => {
  it('fills the form from the PDF when asked, saving nothing by itself', async () => {
    vi.mocked(loadPdfDocument).mockResolvedValue({
      doc: { getMetadata: async () => ({ info: { Title: 'Embedded Title', Author: 'A. Writer' }, metadata: null }) } as never,
      numPages: 1, outline: [],
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Extract Embedded Metadata/ }));
    await waitFor(() => expect(value('Title')).toBe('Embedded Title'));
    expect(value('Author(s)')).toBe('A. Writer');
    expect(evictPdfDocument).toHaveBeenCalledWith(`doc-1:${vi.mocked(loadPdfDocument).mock.calls[0][1]}`);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('says so when the PDF cannot be read, keeping what was typed', async () => {
    vi.mocked(loadPdfDocument).mockResolvedValue(null);
    show();
    fireEvent.click(screen.getByRole('button', { name: /Extract Embedded Metadata/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not read/i);
    expect(value('Title')).toBe('My title');
  });

  it('marks a saved book as reviewed so opening it will not refill cleared fields', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Save Metadata' }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('db_save_settings', { key: 'metadata_reviewed:doc-1', value: '1' }));
  });
});
