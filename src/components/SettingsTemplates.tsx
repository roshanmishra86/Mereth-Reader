/** FR-10.7 — edit, preview, version and reset the note templates. */

import { useEffect, useState } from 'react';
import { renderTemplate } from '../utils/noteTemplates';
import { renderMarkdownToHtml } from '../utils/markdownRenderer';
import {
  EDITABLE_TEMPLATES, defaultTemplate, readStoredTemplates, saveTemplate, sourceVariables, templateBody, templateProblem, writeTemplates,
  type EditableTemplateType, type StoredTemplates,
} from '../utils/templateStore';

const SAMPLE_BOOK = { id: 'example', title: 'Example book', author: 'A. Author', doi: '10.1000/example' };
const SAMPLE = {
  source: sourceVariables(SAMPLE_BOOK),
  concept: { title: 'Recall strengthens memory', tags_json: [] },
  evidence_block: {
    comment: 'Your comment on the passage.', page_label: '12', source_title: SAMPLE_BOOK.title, source_author: SAMPLE_BOOK.author,
    citation_formatted: 'A. Author, p. 12', color_label: 'Claim', tags: ['memory'], mereth_annotation_url: 'mereth://document/example?page=11&annotation=a1',
  },
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function SettingsTemplates() {
  const [stored, setStored] = useState<StoredTemplates | null>(null);
  const [type, setType] = useState<EditableTemplateType>('source');
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readStoredTemplates()
      .then((loaded) => {
        if (cancelled) return;
        setStored(loaded);
        setDraft(templateBody(loaded, 'source'));
      })
      .catch((err) => { if (!cancelled) setError(`Could not load your templates: ${message(err)}`); });
    return () => { cancelled = true; };
  }, []);

  // Editing stays off until the saved templates are read, so a save cannot replace them blindly.
  if (!stored) return <div><h1>Templates</h1>{error ? <p className="error-text" role="alert">{error}</p> : <p role="status">Loading templates…</p>}</div>;

  const problem = templateProblem(type, draft);
  const entry = stored[type];
  const dirty = draft !== templateBody(stored, type);
  const definition = EDITABLE_TEMPLATES.find((t) => t.type === type)!;

  const select = (next: EditableTemplateType) => {
    setType(next);
    setDraft(templateBody(stored, next));
    setStatus('');
    setError(null);
  };

  const save = async (body: string, done: string) => {
    setStatus('');
    setError(null);
    const next = saveTemplate(stored, type, body, new Date().toISOString());
    try {
      if (next !== stored) await writeTemplates(next);
      setStored(next);
      setDraft(body);
      setStatus(done);
    } catch (err) {
      setError(`Could not save the template: ${message(err)}`);
    }
  };

  return (
    <div>
      <h1>Templates</h1>
      <p>What a new note starts with, and what your note on a passage starts with when you add an annotation. Existing notes are not changed.</p>
      <div role="radiogroup" aria-label="Template to edit">
        {EDITABLE_TEMPLATES.map((t) => (
          <label key={t.type} style={{ marginRight: '12px' }}>
            <input type="radio" name="template-type" checked={type === t.type} onChange={() => select(t.type)} /> {t.label}
          </label>
        ))}
      </div>
      <p className="form-help">{entry ? `Version ${entry.version}` : 'Default'} · Fields: {definition.variables.map((v) => `{{${v}}}`).join(' ')}</p>
      <textarea
        className="input-field textarea"
        aria-label="Template"
        rows={10}
        style={{ width: '100%' }}
        value={draft}
        onChange={(event) => { setDraft(event.target.value); setStatus(''); }}
      />
      {(problem || error) && <p className="error-text" role="alert">{problem || error}</p>}
      <div className="modal-actions">
        <button type="button" className="button" disabled={draft === defaultTemplate(type) && !dirty} onClick={() => void save(defaultTemplate(type), 'Reset to the default.')}>Reset to default</button>
        <button type="button" className="button primary" disabled={!dirty || Boolean(problem)} onClick={() => void save(draft, 'Template saved.')}>Save template</button>
      </div>
      {status && <p role="status">{status}</p>}
      <section aria-label="Preview">
        <h2>Preview with example values</h2>
        <div dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(renderTemplate(draft, SAMPLE[type])) }} />
      </section>
      {entry && entry.history.length > 0 && (
        <section aria-label="Earlier versions">
          <h2>Earlier versions</h2>
          {entry.history.map((old) => (
            <p key={old.version}>
              <button type="button" className="button micro" onClick={() => { setDraft(old.body); setStatus('Loaded. Save to use it.'); }}>Restore version {old.version}</button>{' '}
              <small>{new Date(old.savedAt).toLocaleString()}</small>
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
