// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../main';
import type { DocumentRecord } from '../utils/pdfImport';

const invoke = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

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

const WRITES = ['db_toggle_favourite', 'db_toggle_archive', 'db_update_document_metadata'];

beforeEach(() => {
  isTauri.mockReset().mockReturnValue(true);
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (WRITES.includes(command)) throw 'disk is full';
    switch (command) {
      case 'db_get_documents': return [BOOK];
      case 'db_get_removed_documents':
      case 'db_get_collections':
      case 'db_get_jobs': return [];
      default: return undefined;
    }
  });
});
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const loaded = async () => {
  render(<App />);
  await screen.findByRole('button', { name: 'Deep Work' });
};

describe('failed favourite and archive toggles', () => {
  it('shows a failed favourite and leaves the document unmarked', async () => {
    await loaded();
    fireEvent.click(screen.getByTitle('Mark as favourite'));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not favourite this document: disk is full');
    expect(screen.getByTitle('Mark as favourite')).toBeTruthy();
    expect(screen.queryByTitle('Unmark favourite')).toBeNull();
  });

  it('shows a failed archive and keeps the document in the library', async () => {
    await loaded();
    fireEvent.click(screen.getByTitle('Archive'));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not archive this document: disk is full');
    expect(button('Deep Work')).toBeTruthy();
    expect(screen.getByTitle('Archive')).toBeTruthy();
  });

  it('still applies toggles in the dev preview without Tauri', async () => {
    isTauri.mockReturnValue(false);
    await loaded();
    fireEvent.click(screen.getByTitle('Mark as favourite'));
    expect(await screen.findByTitle('Unmark favourite')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Archive'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Deep Work' })).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('failed metadata save', () => {
  const editTitle = async () => {
    await loaded();
    fireEvent.click(screen.getByTitle('Edit document metadata'));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Shallow Work' } });
    fireEvent.click(button('Save Metadata'));
  };

  it('keeps the dialog open with the typed values and leaves the library unchanged', async () => {
    await editTitle();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save the metadata: disk is full');
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Shallow Work');
    expect((button('Save Metadata') as HTMLButtonElement).disabled).toBe(false);
    expect(button('Deep Work')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Shallow Work' })).toBeNull();
  });

  it('cannot be dismissed while the save is still running', async () => {
    let fail: (reason: string) => void = () => {};
    const native = invoke.getMockImplementation()!;
    invoke.mockImplementation((command: string) =>
      command === 'db_update_document_metadata'
        ? new Promise((_resolve, reject) => { fail = reject; })
        : native(command));
    await editTitle();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(button('Close editor'));
    expect(screen.getByRole('dialog', { name: /Edit Document Metadata/ })).toBeTruthy();
    fail('disk is full');
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(button('Close editor'));
    expect(screen.queryByRole('dialog', { name: /Edit Document Metadata/ })).toBeNull();
  });

  it('still saves in the dev preview without Tauri', async () => {
    isTauri.mockReturnValue(false);
    await editTitle();
    expect(await screen.findByRole('button', { name: 'Shallow Work' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /Edit Document Metadata/ })).toBeNull();
  });
});
