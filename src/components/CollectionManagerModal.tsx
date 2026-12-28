import { Icon } from './icons';
import React, { useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { CollectionItem, createCollection, isCollectionNameTaken } from '../utils/libraryUtils';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { ConfirmDialog } from './ConfirmDialog';

interface CollectionManagerModalProps {
  isOpen: boolean;
  collections: CollectionItem[];
  onClose: () => void;
  onUpdateCollections: (collections: CollectionItem[]) => void;
  onRenameCollection?: (oldName: string, newName: string) => void;
  onDeleteCollection?: (name: string) => void;
}

export function CollectionManagerModal({
  isOpen,
  collections,
  onClose,
  onUpdateCollections,
  onRenameCollection,
  onDeleteCollection,
}: CollectionManagerModalProps) {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<CollectionItem | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // While the delete confirmation is open it alone handles Escape and Tab.
  const trapRef = useFocusTrap<HTMLDivElement>({ isOpen, onClose, suspended: pendingDelete !== null });

  if (!isOpen) return null;

  // False when the native write failed. Outside Tauri (dev preview) there is no
  // database, so the change is applied in memory only.
  const persist = async (action: string, command: string, args: Record<string, unknown>) => {
    try {
      await invoke(command, args);
    } catch (err) {
      if (isTauri()) {
        setError(`Could not ${action} the collection: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    }
    return true;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;

    if (collections.some((c) => c.name.toLowerCase() === newName.trim().toLowerCase())) {
      setError(`A collection named "${newName.trim()}" already exists.`);
      return;
    }

    setError(null);
    const item = createCollection(newName, newDesc);

    if (!(await persist('create', 'db_add_collection', { collection: item }))) return;

    onUpdateCollections([...collections, item]);
    setNewName('');
    setNewDesc('');
  };

  const handleRename = async (id: string) => {
    const name = editName.trim();
    const previous = collections.find((col) => col.id === id);
    if (!name || !previous) return;
    setError(null);

    if (isCollectionNameTaken(collections, id, name)) {
      setError(`A collection named "${name}" already exists.`);
      return;
    }

    if (!(await persist('rename', 'db_rename_collection', { id, name }))) return;

    const updated = collections.map((col) => (col.id === id ? { ...col, name } : col));
    onUpdateCollections(updated);
    onRenameCollection?.(previous.name, name);
    setEditingId(null);
    setEditName('');
  };

  const handleDelete = async (id: string) => {
    setPendingDelete(null);
    setError(null);

    if (!(await persist('delete', 'db_delete_collection', { id }))) return;

    const filtered = collections.filter((c) => c.id !== id);
    onUpdateCollections(filtered);
    const deleted = collections.find((c) => c.id === id);
    if (deleted) onDeleteCollection?.(deleted.name);
    // The row's Delete button is gone, so keep focus inside the manager.
    nameInputRef.current?.focus();
  };

  return (
    <>
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={trapRef}
        className="sheet collection-manager-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="collection-manager-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sheet-header">
          <h3 id="collection-manager-title">Collection Manager (FR-7.5)</h3>
          <button className="icon-button" onClick={onClose} aria-label="Close manager"><Icon name="x" /></button>
        </header>

        <div className="sheet-body">
          {error && <div className="banner warning" role="alert">{error}</div>}

          <form onSubmit={handleCreate} className="create-collection-form">
            <h4>Create New Collection</h4>
            <div className="form-row">
              <input
                ref={nameInputRef}
                type="text"
                className="input-field"
                placeholder="Collection Name (e.g. Cognitive Science)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
              />
              <input
                type="text"
                className="input-field"
                placeholder="Description (Optional)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
              <button type="submit" className="button primary compact">
                + Create
              </button>
            </div>
          </form>

          <hr className="divider" />

          <h4>Existing Collections ({collections.length})</h4>

          {collections.length === 0 ? (
            <p className="dimmed">No collections created yet. Create one above to organize your documents.</p>
          ) : (
            <div className="collections-list">
              {collections.map((col) => (
                <div key={col.id} className="collection-row">
                  {editingId === col.id ? (
                    <div className="edit-collection-box">
                      <input
                        type="text"
                        className="input-field"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        autoFocus
                      />
                      <button className="button primary micro" onClick={() => handleRename(col.id)}>Save</button>
                      <button className="button secondary micro" onClick={() => setEditingId(null)}>Cancel</button>
                    </div>
                  ) : (
                    <>
                      <div className="col-info">
                        <strong>📁 {col.name}</strong>
                        {col.description && <span className="dimmed micro">{col.description}</span>}
                      </div>
                      <div className="col-actions">
                        <button
                          className="button secondary micro"
                          onClick={() => {
                            setEditingId(col.id);
                            setEditName(col.name);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          className="button danger micro"
                          onClick={(e) => {
                            // Not every webview focuses a clicked button; focus returns here on cancel.
                            e.currentTarget.focus();
                            setPendingDelete(col);
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <footer className="sheet-footer">
          <button className="button secondary" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
    <ConfirmDialog
      isOpen={pendingDelete !== null}
      eyebrow="Delete collection"
      title={`Are you sure you want to delete the collection "${pendingDelete?.name}"?`}
      description="Documents in it stay in your library and are not deleted. The collection name is removed from their entries, including archived and recently removed ones."
      confirmLabel="Delete collection"
      onCancel={() => setPendingDelete(null)}
      onConfirm={() => pendingDelete && handleDelete(pendingDelete.id)}
    />
    </>
  );
}
