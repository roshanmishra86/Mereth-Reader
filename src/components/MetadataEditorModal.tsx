import { Icon } from './icons';
import React, { useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { DocumentRecord } from '../utils/pdfImport';
import { CollectionItem } from '../utils/libraryUtils';
import { markMetadataReviewed, readPdfMetadata } from '../utils/documentMetadata';
import { evictPdfDocument, loadPdfDocument } from '../utils/pdfViewer';
import { useFocusTrap } from '../hooks/useFocusTrap';

// Private generations, so these loads never share the reader's cache entry.
let extractGeneration = 2 ** 41;

interface MetadataEditorModalProps {
  isOpen: boolean;
  document: DocumentRecord | null;
  collectionsList: CollectionItem[];
  onClose: () => void;
  onSave: (updatedDocument: DocumentRecord) => void;
}

export function MetadataEditorModal({
  isOpen,
  document: doc,
  collectionsList,
  onClose,
  onSave,
}: MetadataEditorModalProps) {
  const [title, setTitle] = useState(doc?.title || '');
  const [author, setAuthor] = useState(doc?.author || '');
  const [subject, setSubject] = useState(doc?.subject || '');
  const [keywords, setKeywords] = useState(doc?.keywords || '');
  const [creationDate, setCreationDate] = useState(doc?.creation_date || '');
  const [doi, setDoi] = useState(doc?.doi || '');
  const [isbn, setIsbn] = useState(doc?.isbn || '');
  const [isFavourite, setIsFavourite] = useState(Boolean(doc?.is_favourite));
  const [isArchived, setIsArchived] = useState(Boolean(doc?.is_archived));
  const [tagsInput, setTagsInput] = useState((doc?.tags || []).join(', '));
  const [selectedCollections, setSelectedCollections] = useState<string[]>(doc?.collections || []);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen || !doc) return null;

  const handleCollectionToggle = (colName: string) => {
    if (selectedCollections.includes(colName)) {
      setSelectedCollections(selectedCollections.filter((c) => c !== colName));
    } else {
      setSelectedCollections([...selectedCollections, colName]);
    }
  };

  const handleExtractEmbeddedMetadata = async () => {
    setError(null);
    const generation = ++extractGeneration;
    try {
      const loaded = await loadPdfDocument(doc.id, generation);
      if (!loaded) throw new Error('the file could not be opened');
      const found = await readPdfMetadata(loaded.doc);
      if (found.title) setTitle(found.title);
      if (found.author) setAuthor(found.author);
      if (found.subject) setSubject(found.subject);
      if (found.keywords) setKeywords(found.keywords);
      if (found.creation_date) setCreationDate(found.creation_date);
      if (found.doi) setDoi(found.doi);
      if (found.isbn) setIsbn(found.isbn);
    } catch (err) {
      setError(`Could not read the PDF metadata: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      evictPdfDocument(`${doc.id}:${generation}`);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    const parsedTags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const updatedDoc: DocumentRecord = {
      ...doc,
      title: title.trim() || doc.title,
      author: author.trim() || undefined,
      subject: subject.trim() || undefined,
      keywords: keywords.trim() || undefined,
      creation_date: creationDate.trim() || undefined,
      doi: doi.trim() || undefined,
      isbn: isbn.trim() || undefined,
      is_favourite: isFavourite,
      is_archived: isArchived,
      tags: parsedTags,
      collections: selectedCollections,
      updated_at: new Date().toISOString(),
    };

    try {
      await invoke('db_update_document_metadata', { doc: updatedDoc });
      await markMetadataReviewed(doc.id);
    } catch (err) {
      // Without Tauri (dev preview) there is no database, so the change stays in memory.
      if (isTauri()) {
        setError(`Could not save the metadata: ${err instanceof Error ? err.message : String(err)}`);
        setIsSaving(false);
        return;
      }
    }

    onSave(updatedDoc);
    setIsSaving(false);
    onClose();
  };

  // Closing mid-save would discard the typed values and hide a failure.
  const handleClose = () => {
    if (!isSaving) onClose();
  };

  const trapRef = useFocusTrap<HTMLDivElement>({ isOpen, onClose: handleClose });

  return (
    <div className="sheet-backdrop" onClick={handleClose}>
      <div
        ref={trapRef}
        className="sheet metadata-editor-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="metadata-editor-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sheet-header">
          <h3 id="metadata-editor-title">Edit Document Metadata (FR-7.4)</h3>
          <button className="icon-button" onClick={handleClose} aria-label="Close editor"><Icon name="x" /></button>
        </header>

        <form onSubmit={handleSave} className="sheet-body form-grid">
          <div className="metadata-actions-top">
            <button
              type="button"
              className="button secondary compact"
              onClick={handleExtractEmbeddedMetadata}
            >
              📥 Extract Embedded Metadata
            </button>
            <span className="dimmed micro">No network calls required</span>
          </div>

          <div className="form-group">
            <label htmlFor="meta-title">Title</label>
            <input
              id="meta-title"
              type="text"
              className="input-field"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="meta-author">Author(s)</label>
              <input
                id="meta-author"
                type="text"
                className="input-field"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="e.g. Jane Doe, John Smith"
              />
            </div>

            <div className="form-group">
              <label htmlFor="meta-date">Creation Date</label>
              <input
                id="meta-date"
                type="text"
                className="input-field"
                value={creationDate}
                onChange={(e) => setCreationDate(e.target.value)}
                placeholder="YYYY-MM-DD"
              />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="meta-doi">DOI (Digital Object Identifier)</label>
              <input
                id="meta-doi"
                type="text"
                className="input-field"
                value={doi}
                onChange={(e) => setDoi(e.target.value)}
                placeholder="10.xxxx/xxxx"
              />
            </div>

            <div className="form-group">
              <label htmlFor="meta-isbn">ISBN</label>
              <input
                id="meta-isbn"
                type="text"
                className="input-field"
                value={isbn}
                onChange={(e) => setIsbn(e.target.value)}
                placeholder="978-x-xxx-xxxxx-x"
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="meta-subject">Subject / Summary</label>
            <textarea
              id="meta-subject"
              className="input-field textarea"
              rows={2}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="meta-keywords">Keywords</label>
            <input
              id="meta-keywords"
              type="text"
              className="input-field"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="Comma-separated keywords"
            />
          </div>

          <div className="form-group">
            <label htmlFor="meta-tags">Tags (comma separated)</label>
            <input
              id="meta-tags"
              type="text"
              className="input-field"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Cognition, Paper, Urgent"
            />
          </div>

          {collectionsList.length > 0 && (
            <div className="form-group">
              <label>Collections</label>
              <div className="collections-checkbox-grid">
                {collectionsList.map((col) => (
                  <label key={col.id} className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={selectedCollections.includes(col.name)}
                      onChange={() => handleCollectionToggle(col.name)}
                    />
                    <span>{col.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="form-row checkboxes-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={isFavourite}
                onChange={(e) => setIsFavourite(e.target.checked)}
              />
              <span>⭐ Mark as Favourite</span>
            </label>

            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={isArchived}
                onChange={(e) => setIsArchived(e.target.checked)}
              />
              <span>📦 Move to Archive</span>
            </label>
          </div>

          <div className="file-info-bar">
            <span><strong>SHA-256:</strong> <code>{doc.sha256_hash.substring(0, 16)}...</code></span>
            <span><strong>Pages:</strong> {doc.page_count}</span>
            <span><strong>Path:</strong> {doc.filepath}</span>
          </div>

          {error && <div className="banner warning" role="alert">{error}</div>}

          <footer className="sheet-footer">
            <button type="button" className="button secondary" onClick={onClose} disabled={isSaving}>
              Cancel
            </button>
            <button type="submit" className="button primary" disabled={isSaving}>
              {isSaving ? 'Saving...' : 'Save Metadata'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
