import { useEffect, useState } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  EXPORT_DEFINITIONS,
  exportProgressFor,
  getExportDefinition,
  type ExportFormat,
  type ExportProgressStage,
  type ExportSelection,
} from '../utils/exportJob';
import { ExportScopePicker } from './ExportScopePicker';

export interface ExportModalProps {
  progress?: { done: number; total: number } | null;
  /** Stops the running export before it commits anything. */
  onCancelExport?: () => void;
  /** The open book, which an annotated PDF copy is made from. */
  annotatedTitle?: string;
  isOpen: boolean;
  onClose: () => void;
  /** `selection` is null for everything; only a Markdown package takes one. */
  onExport: (format: ExportFormat, destination: string, selection: ExportSelection | null) => void | Promise<void>;
  onChooseDestination: (format: ExportFormat) => Promise<string | null>;
}

export type { ExportFormat } from '../utils/exportJob';

export function ExportModal({ isOpen, onClose, onExport, onChooseDestination, annotatedTitle, progress, onCancelExport }: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [destination, setDestination] = useState('');
  const [selection, setSelection] = useState<ExportSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<ExportProgressStage>('idle');
  const trapRef = useFocusTrap<HTMLDivElement>({ isOpen, onClose });

  useEffect(() => { if (isOpen) { setFormat('markdown'); setDestination(''); setSelection(null); setBusy(false); setError(null); setStage('idle'); } }, [isOpen]);
  if (!isOpen) return null;

  const definition = getExportDefinition(format);
  const nothingSelected = format === 'markdown' && selection !== null && !selection.documentIds.length && !selection.noteIds.length;

  const chooseDestination = async () => {
    setBusy(true); setError(null); setStage('choosing_destination');
    try {
      const selected = await onChooseDestination(format);
      if (selected) setDestination(selected);
      setStage('idle');
    } catch (err) {
      setStage('failed');
      setError(`Native destination picker failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally { setBusy(false); }
  };

  const submit = async () => {
    if (!destination) { setError('Choose a native destination first.'); return; }
    setBusy(true); setError(null);
    setStage('exporting');
    try {
      await onExport(format, destination, format === 'markdown' ? selection : null);
      setStage('completed');
      onClose();
    } catch (err) {
      setStage('failed');
      // Native commands reject with plain strings.
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  };

  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="export-modal-title">
    <div ref={trapRef} className="modal" style={{ width: 'min(560px, 100%)' }}>
      <button className="modal-close" type="button" onClick={onClose} aria-label="Close export dialog">x</button>
      <h2 id="export-modal-title">Export your work</h2>
      <p>Choose a format and where to save it.</p>
      <div role="radiogroup" aria-label="Export format">
        {EXPORT_DEFINITIONS.map((option) => <label key={option.format} className={`import-choice ${format === option.format ? 'selected' : ''}`}>
          <input type="radio" name="export-format" disabled={busy || (option.format === 'annotated_pdf' && !annotatedTitle)} checked={format === option.format} onChange={() => { setFormat(option.format); setDestination(''); setError(null); setStage('idle'); }} />
          <span><b>{option.label}</b><small>{option.description}{option.format === 'annotated_pdf' && (annotatedTitle ? ` Book: ${annotatedTitle}.` : ' Open a book first.')}</small></span>
        </label>)}
      </div>
      {format === 'markdown' && <ExportScopePicker value={selection} onChange={setSelection} disabled={busy} />}
      {nothingSelected && <p role="status">Choose at least one book or note.</p>}
      <div className="field-label">
        <span>Destination</span>
        <div className="modal-actions">
          <button className="button" type="button" onClick={() => void chooseDestination()} disabled={busy}>{destination ? 'Choose another…' : definition.destinationKind === 'directory' ? 'Choose folder…' : 'Choose file…'}</button>
          {destination && <span role="status" aria-live="polite">{destination}</span>}
        </div>
      </div>
      {stage !== 'idle' && stage !== 'completed' && <p role="status" aria-live="polite">{exportProgressFor(stage).message}</p>}
      <p className="form-help">Files are written completely before they replace anything. Cancelling stops the export before it changes anything. Keep Mereth open until it finishes.</p>
      {stage === 'exporting' && progress && <progress value={progress.done} max={progress.total} aria-label="Export progress" />}
      {error && <div className="banner" role="alert">{error}</div>}
      <div className="modal-actions">{stage === 'exporting' && onCancelExport
        ? <button className="button" type="button" onClick={onCancelExport}>Cancel export</button>
        : <button className="button" type="button" onClick={onClose} disabled={busy}>Cancel</button>}<button className="button primary" type="button" onClick={() => void submit()} disabled={busy || nothingSelected}>{busy ? 'Exporting…' : 'Export'}</button></div>
    </div>
  </div>;
}
