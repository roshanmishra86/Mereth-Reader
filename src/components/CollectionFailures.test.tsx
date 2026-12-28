// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { CollectionManagerModal } from './CollectionManagerModal';
import { MissingFileBanner } from './MissingFileBanner';
import { LibraryView } from './LibraryView';
import type { DocumentRecord } from '../utils/pdfImport';
import { removeCollectionFromDocument, renameCollectionInDocument } from '../utils/libraryUtils';

const invoke = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
const openFile = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: openFile }));

const HASH = 'a'.repeat(64);
const collections = [{ id: 'col-1', name: 'Systems', created_at: '2026-01-01T00:00:00Z' }];

beforeEach(() => {
  invoke.mockReset().mockRejectedValue('disk is full');
  isTauri.mockReset().mockReturnValue(true);
  openFile.mockReset().mockResolvedValue('/new.pdf');
});
afterEach(cleanup);

const create = () => {
  fireEvent.change(screen.getByPlaceholderText(/Collection Name/), { target: { value: 'Biology' } });
  fireEvent.click(screen.getByRole('button', { name: '+ Create' }));
};
const rename = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
  fireEvent.change(screen.getByDisplayValue('Systems'), { target: { value: 'Networks' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};
const remove = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete collection' }));
};

describe('collection manager failures', () => {
  function open() {
    const onUpdateCollections = vi.fn();
    const onRenameCollection = vi.fn();
    render(
      <CollectionManagerModal
        isOpen
        collections={collections}
        onClose={vi.fn()}
        onUpdateCollections={onUpdateCollections}
        onRenameCollection={onRenameCollection}
      />,
    );
    return { onUpdateCollections, onRenameCollection };
  }

  it.each([
    ['create', create],
    ['rename', rename],
    ['delete', remove],
  ])('shows a failed %s and leaves the list unchanged', async (action, act) => {
    const { onUpdateCollections, onRenameCollection } = open();

    act();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(`Could not ${action} the collection: disk is full`);
    expect(onUpdateCollections).not.toHaveBeenCalled();
    expect(onRenameCollection).not.toHaveBeenCalled();
  });

  it('still applies changes in the dev preview without Tauri', async () => {
    isTauri.mockReturnValue(false);
    const { onUpdateCollections, onRenameCollection } = open();

    rename();

    await waitFor(() => expect(onRenameCollection).toHaveBeenCalledWith('Systems', 'Networks'));
    expect(onUpdateCollections).toHaveBeenCalledWith([{ ...collections[0], name: 'Networks' }]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('re-attach failures', () => {
  const doc = { id: 'doc-1', filepath: '/old.pdf', sha256_hash: HASH } as DocumentRecord;

  it.each(['import_compute_file_metadata', 'db_update_document_filepath'])(
    'shows a failed %s and does not mark the file as found',
    async (failing) => {
      invoke.mockImplementation(async (command: string) => {
        if (command === failing) throw 'disk is full';
        return { filepath: '/new.pdf', filename: 'new.pdf', sha256_hash: HASH, exists: true };
      });
      const onFileRelocated = vi.fn();
      render(<MissingFileBanner document={doc} onFileRelocated={onFileRelocated} />);

      fireEvent.click(screen.getByRole('button', { name: /Locate File/ }));

      expect((await screen.findByRole('alert')).textContent).toBe('Failed to relocate file: disk is full');
      expect(onFileRelocated).not.toHaveBeenCalled();
    },
  );
});

describe('renaming a collection in memory', () => {
  it('renames without duplicating entries', () => {
    expect(renameCollectionInDocument({ collections: ['B', 'A'] }, 'A', 'B').collections).toEqual(['B']);
  });

  it('keeps the active collection filter on the renamed collection', async () => {
    invoke.mockResolvedValue(undefined);
    const doc = {
      id: 'doc-1', title: 'Paper', filepath: '/p.pdf', sha256_hash: HASH, page_count: 1,
      created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', collections: ['Systems'],
    } as DocumentRecord;
    const noop = vi.fn();
    let documents = [doc];
    let list = collections;
    const view = () => (
      <LibraryView
        documents={documents} removedDocuments={[]} collections={list} activeJobsCount={0}
        onOpenDocument={noop} onOpenPdf={noop} onOpenImportModal={noop} onOpenJobQueue={noop}
        onToggleFavourite={noop} onToggleArchive={noop} onUpdateDocument={noop}
        onUpdateCollections={(next) => { list = next; }}
        onRenameCollection={(from, to) => { documents = documents.map((d) => renameCollectionInDocument(d, from, to)); }}
        onDeleteCollection={noop}
        onRemoveDocument={noop} onRestoreDocument={noop} onPurgeDocument={async () => {}}
      />
    );
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole('button', { name: /📁 Systems/ }));
    fireEvent.click(screen.getByTitle('Manage collections'));

    rename();
    await waitFor(() => expect(list[0].name).toBe('Networks'));
    rerender(view());

    expect(screen.getByText(/Collection: Networks/)).toBeTruthy();
    expect(screen.getByText('Paper')).toBeTruthy();
  });
});

describe('duplicate names on rename', () => {
  const pair = [...collections, { id: 'col-2', name: 'Bio', created_at: '2026-01-01T00:00:00Z' }];
  function renameSystems(to: string) {
    const onRenameCollection = vi.fn();
    render(
      <CollectionManagerModal
        isOpen collections={pair} onClose={vi.fn()} onUpdateCollections={vi.fn()}
        onRenameCollection={onRenameCollection}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Rename' })[0]);
    fireEvent.change(screen.getByDisplayValue('Systems'), { target: { value: to } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    return onRenameCollection;
  }

  it('blocks a name that differs only in case from another collection', async () => {
    const onRenameCollection = renameSystems('  bIO ');

    expect((await screen.findByRole('alert')).textContent).toBe('A collection named "bIO" already exists.');
    expect(invoke).not.toHaveBeenCalled();
    expect(onRenameCollection).not.toHaveBeenCalled();
  });

  it('allows changing the case of its own name', async () => {
    invoke.mockResolvedValue(undefined);
    const onRenameCollection = renameSystems('SYSTEMS');

    await waitFor(() => expect(onRenameCollection).toHaveBeenCalledWith('Systems', 'SYSTEMS'));
  });
});

describe('deleting a collection in memory', () => {
  const doc = {
    id: 'doc-1', title: 'Paper', filepath: '/p.pdf', sha256_hash: HASH, page_count: 1,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', collections: ['Systems', 'systems'],
  } as DocumentRecord;

  it('removes only the exact name', () => {
    expect(removeCollectionFromDocument(doc, 'Systems').collections).toEqual(['systems']);
  });

  it.each([true, false])('leaves the filtered view only on success (%s)', async (succeeds) => {
    if (succeeds) invoke.mockResolvedValue(undefined);
    const noop = vi.fn();
    const onDeleteCollection = vi.fn();
    render(
      <LibraryView
        documents={[doc]} removedDocuments={[]} collections={collections} activeJobsCount={0}
        onOpenDocument={noop} onOpenPdf={noop} onOpenImportModal={noop} onOpenJobQueue={noop}
        onToggleFavourite={noop} onToggleArchive={noop} onUpdateDocument={noop}
        onUpdateCollections={noop} onRenameCollection={noop} onDeleteCollection={onDeleteCollection}
        onRemoveDocument={noop} onRestoreDocument={noop} onPurgeDocument={async () => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /📁 Systems/ }));
    fireEvent.click(screen.getByTitle('Manage collections'));

    remove();

    if (succeeds) {
      await waitFor(() => expect(onDeleteCollection).toHaveBeenCalledWith('Systems'));
      expect(screen.queryByText(/Collection: Systems/)).toBeNull();
    } else {
      await screen.findByRole('alert');
      expect(onDeleteCollection).not.toHaveBeenCalled();
      expect(screen.getByText(/Collection: Systems/)).toBeTruthy();
    }
  });
});
