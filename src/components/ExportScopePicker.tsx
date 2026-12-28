/** FR-14.2 — which books and notes a Markdown package holds. */

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listNotes } from '../utils/notesIo';
import type { DocumentRecord } from '../utils/pdfImport';
import type { ExportSelection } from '../utils/exportJob';

interface Item { id: string; title: string }

export interface ExportScopePickerProps {
  /** null means everything. */
  value: ExportSelection | null;
  onChange: (value: ExportSelection | null) => void;
  disabled?: boolean;
}

const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

export function ExportScopePicker({ value, onChange, disabled }: ExportScopePickerProps) {
  const [library, setLibrary] = useState<{ books: Item[]; notes: Item[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chooseSome = async () => {
    setError(null);
    try {
      const [books, notes] = await Promise.all([invoke<DocumentRecord[]>('db_get_documents'), listNotes()]);
      const loaded = { books: books ?? [], notes: notes.filter((note) => note.note_type !== 'scratch') };
      setLibrary(loaded);
      onChange({ documentIds: loaded.books.map((b) => b.id), noteIds: loaded.notes.map((n) => n.id) });
    } catch (err) {
      setError(`Could not list your books and notes: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const group = (label: string, items: Item[], key: keyof ExportSelection) => value && (
    <fieldset disabled={disabled}>
      <legend>{label}</legend>
      {items.length === 0 && <small>None yet.</small>}
      {items.map((item) => (
        <label key={item.id} style={{ display: 'block' }}>
          <input type="checkbox" checked={value[key].includes(item.id)} onChange={() => onChange({ ...value, [key]: toggle(value[key], item.id) })} /> {item.title}
        </label>
      ))}
    </fieldset>
  );

  return (
    <div role="radiogroup" aria-label="What to export">
      <label><input type="radio" name="export-scope" disabled={disabled} checked={!value} onChange={() => onChange(null)} /> All books and notes</label>{' '}
      <label><input type="radio" name="export-scope" disabled={disabled} checked={Boolean(value)} onChange={() => void chooseSome()} /> Choose books and notes</label>
      {value && library && (
        <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
          {group('Books', library.books, 'documentIds')}
          {group('Notes', library.notes, 'noteIds')}
        </div>
      )}
      {value && <p className="form-help">Review prompts are included for the books and notes you choose. Files from an earlier export into the same folder are kept; the manifest lists this one.</p>}
      {error && <div className="banner" role="alert">{error}</div>}
    </div>
  );
}
