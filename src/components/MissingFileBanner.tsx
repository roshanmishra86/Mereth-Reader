import React, { useRef, useState } from 'react';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { DocumentRecord, validateRelocatedFile } from '../utils/pdfImport';
import { ConfirmDialog } from './ConfirmDialog';

interface MissingFileBannerProps {
  document: DocumentRecord;
  onFileRelocated: (updatedDoc: DocumentRecord) => void;
  onDeleteRecord?: (docId: string) => void;
}

export function MissingFileBanner({
  document,
  onFileRelocated,
  onDeleteRecord,
}: MissingFileBannerProps) {
  const [isLocating, setIsLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A file with a different fingerprint, waiting for the user's consent.
  const [pending, setPending] = useState<{ docId: string; filepath: string; sha256_hash: string } | null>(null);
  const locateButtonRef = useRef<HTMLButtonElement>(null);
  // Never offer one document's replacement file to another.
  const mismatch = pending?.docId === document.id ? pending : null;

  async function relocate(file: { filepath: string; sha256_hash: string }) {
    try {
      await invoke('db_update_document_filepath', {
        id: document.id,
        newFilepath: file.filepath,
        newHash: file.sha256_hash,
      });
    } catch (err) {
      // Outside Tauri (dev preview) there is no database to update.
      if (isTauri()) {
        setError(`Failed to relocate file: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    onFileRelocated({
      ...document,
      filepath: file.filepath,
      sha256_hash: file.sha256_hash,
      updated_at: new Date().toISOString(),
      is_missing: false,
    });
  }

  function cancelRelocation() {
    setPending(null);
    locateButtonRef.current?.focus();
  }

  async function handleLocateFile() {
    setIsLocating(true);
    setError(null);

    try {
      const selected = await openFileDialog({
        multiple: false,
        directory: false,
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });

      if (!selected || typeof selected !== 'string') {
        setIsLocating(false);
        return;
      }

      let metadata: {
        filepath: string;
        filename: string;
        sha256_hash: string;
        exists: boolean;
      };

      try {
        metadata = await invoke('import_compute_file_metadata', { filepath: selected });
      } catch (err) {
        // Assuming a matching fingerprint is only safe in the dev preview.
        if (isTauri()) throw err;
        metadata = {
          filepath: selected,
          filename: selected.split(/[\\/]/).pop() || selected,
          sha256_hash: document.sha256_hash,
          exists: true,
        };
      }

      if (!metadata.exists) {
        setError(`Selected file does not exist at path: ${selected}`);
        setIsLocating(false);
        return;
      }

      const validation = validateRelocatedFile(document.sha256_hash, metadata.sha256_hash);

      if (!validation.hashMatches) {
        setPending({ docId: document.id, filepath: metadata.filepath, sha256_hash: metadata.sha256_hash });
        return;
      }

      await relocate(metadata);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`Failed to relocate file: ${msg}`);
    } finally {
      setIsLocating(false);
    }
  }

  return (
    <div className="missing-file-card">
      <div className="missing-file-icon">⚠️</div>
      <div className="missing-file-content">
        <h4>File Moved or Missing (FR-7.2)</h4>
        <p>The open-in-place PDF document could not be found at its recorded path:</p>
        <code className="missing-path">{document.filepath}</code>
        {error && <p className="missing-error" role="alert">{error}</p>}
        <div className="missing-file-actions">
          <button ref={locateButtonRef} className="button primary compact" onClick={handleLocateFile} disabled={isLocating}>
            {isLocating ? 'Locating...' : '🔍 Locate File'}
          </button>
          {onDeleteRecord && (
            <button className="button secondary compact" onClick={() => onDeleteRecord(document.id)}>
              Remove Record from Library
            </button>
          )}
        </div>
      </div>
      <ConfirmDialog
        isOpen={mismatch !== null}
        eyebrow="Different file"
        title="Re-anchor this document to a different file?"
        description={`The selected file's fingerprint (${mismatch?.sha256_hash.substring(0, 8)}) differs from the original document record (${document.sha256_hash.substring(0, 8)}).`}
        warning="Do you want to re-anchor this document record to the new file?"
        confirmLabel="Re-anchor"
        onCancel={cancelRelocation}
        onConfirm={() => {
          if (!mismatch) return;
          setPending(null);
          void relocate(mismatch);
        }}
      />
    </div>
  );
}
