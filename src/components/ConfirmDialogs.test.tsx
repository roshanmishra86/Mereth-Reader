// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { CollectionManagerModal } from './CollectionManagerModal';
import { MissingFileBanner } from './MissingFileBanner';
import type { DocumentRecord } from '../utils/pdfImport';

const invoke = vi.hoisted(() => vi.fn());
const openFile = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: openFile }));

const NEW_HASH = 'b'.repeat(64);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) =>
    command === 'import_compute_file_metadata'
      ? { filepath: '/new.pdf', filename: 'new.pdf', sha256_hash: NEW_HASH, exists: true }
      : undefined,
  );
  openFile.mockReset();
  openFile.mockResolvedValue('/new.pdf');
});
afterEach(cleanup);

const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
const confirmDialog = (name: RegExp) => screen.queryByRole('dialog', { name });
const dismissals: Array<[string, () => void]> = [
  ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
  ['Escape', escape],
  ['backdrop click', () => fireEvent.mouseDown(document.querySelector('.confirm-backdrop')!)],
];

describe('deleting a collection', () => {
  const collections = [{ id: 'col-1', name: 'Systems', created_at: '2026-01-01T00:00:00Z' }];

  function open() {
    const onClose = vi.fn();
    const onUpdateCollections = vi.fn();
    const view = render(
      <CollectionManagerModal isOpen collections={collections} onClose={onClose} onUpdateCollections={onUpdateCollections} />,
    );
    const deleteButton = screen.getByRole('button', { name: 'Delete' });
    fireEvent.click(deleteButton);
    return { onClose, onUpdateCollections, deleteButton, view };
  }

  it('deletes only after explicit confirmation, keeping focus in the manager', async () => {
    const { onUpdateCollections } = open();
    expect(confirmDialog(/collection "Systems"/)).toBeTruthy();
    expect(invoke).not.toHaveBeenCalled();

    // Let the traps' delayed initial focus run first, as it would before any human click.
    await act(() => new Promise((resolve) => setTimeout(resolve, 40)));
    fireEvent.click(screen.getByRole('button', { name: 'Delete collection' }));

    await waitFor(() => expect(onUpdateCollections).toHaveBeenCalledWith([]));
    expect(invoke).toHaveBeenCalledWith('db_delete_collection', { id: 'col-1' });
    expect(confirmDialog(/collection "Systems"/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByPlaceholderText(/Collection Name/));
  });

  it.each(dismissals)('does nothing on %s and leaves the manager open', (_label, dismiss) => {
    const { onClose, onUpdateCollections, deleteButton } = open();

    dismiss();

    expect(confirmDialog(/collection "Systems"/)).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    expect(onUpdateCollections).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(deleteButton);

    // The manager's own Escape handling resumes.
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside the confirmation', async () => {
    open();
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 40)));
    expect(document.activeElement).toBe(cancel);

    // jsdom does not move focus itself; neither trap may pull it off a middle or first element.
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    cancel.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(cancel);
  });
});

describe('re-anchoring to a different file', () => {
  const doc = { id: 'doc-1', filepath: '/old.pdf', sha256_hash: 'a'.repeat(64) } as DocumentRecord;
  const title = /different file/i;

  async function open() {
    const onFileRelocated = vi.fn();
    const view = render(<MissingFileBanner document={doc} onFileRelocated={onFileRelocated} />);
    const locate = screen.getByRole('button', { name: /Locate File/ });
    fireEvent.click(locate);
    await screen.findByRole('dialog', { name: title });
    await act(async () => {}); // the dialog's key handler is attached in an effect
    return { onFileRelocated, locate, view };
  }
  const updated = () => invoke.mock.calls.filter(([command]) => command === 'db_update_document_filepath');

  it('re-anchors only after explicit confirmation', async () => {
    const { onFileRelocated } = await open();
    expect(screen.getByText(/\(bbbbbbbb\).*\(aaaaaaaa\)/)).toBeTruthy();
    expect(updated()).toHaveLength(0);
    expect(onFileRelocated).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Re-anchor' }));

    await waitFor(() => expect(onFileRelocated).toHaveBeenCalledTimes(1));
    expect(updated()).toEqual([['db_update_document_filepath', { id: 'doc-1', newFilepath: '/new.pdf', newHash: NEW_HASH }]]);
    expect(confirmDialog(title)).toBeNull();
  });

  it.each(dismissals)('does nothing on %s', async (_label, dismiss) => {
    const { onFileRelocated, locate } = await open();

    dismiss();

    expect(confirmDialog(title)).toBeNull();
    expect(updated()).toHaveLength(0);
    expect(onFileRelocated).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(locate);
  });

  it('drops the question when another document is shown', async () => {
    const { view, onFileRelocated } = await open();

    view.rerender(<MissingFileBanner document={{ ...doc, id: 'doc-2' }} onFileRelocated={onFileRelocated} />);

    expect(confirmDialog(title)).toBeNull();
    expect(updated()).toHaveLength(0);
  });
});
