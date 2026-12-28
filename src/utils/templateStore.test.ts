import { describe, expect, it } from 'vitest';
import {
  EDITABLE_TEMPLATES, defaultTemplate, evidenceComment, parseTemplates, saveTemplate, sourceNoteBody, templateBody, templateProblem,
} from './templateStore';

const book = { id: 'd1', title: 'Make It Stick', author: 'Brown', doi: '' };
const annotation = { id: 'a1', document_id: 'd1', page_index: 3, page_label: 'iv', comment: 'Mine.', color: 'claim', tags: ['memory'] };

describe('editable note templates (FR-10.7)', () => {
  it('matches what capture wrote before templates were editable', () => {
    expect(sourceNoteBody({}, book)).toBe('# Make It Stick\n\n*By Brown*\n\n## Excerpts & Notes\n');
    expect(sourceNoteBody({}, { ...book, author: ' ' })).toContain('*By Unknown*');
    expect(evidenceComment({}, annotation, book, 'Claim')).toBe('Mine.');
    expect(evidenceComment({}, { ...annotation, comment: '' }, book, 'Claim')).toBe('');
  });

  it('versions each save, keeps earlier bodies, and resets to the default as a new version', () => {
    let stored = saveTemplate({}, 'concept', 'one', '2026-01-01T00:00:00Z');
    stored = saveTemplate(stored, 'concept', 'two', '2026-01-02T00:00:00Z');
    expect(stored.concept).toMatchObject({ version: 2, body: 'two', savedAt: '2026-01-02T00:00:00Z' });
    expect(stored.concept!.history).toEqual([{ version: 1, body: 'one', savedAt: '2026-01-01T00:00:00Z' }]);
    stored = saveTemplate(stored, 'concept', defaultTemplate('concept'), '2026-01-03T00:00:00Z');
    expect(templateBody(stored, 'concept')).toBe(defaultTemplate('concept'));
    expect(stored.concept!.version).toBe(3);
    expect(stored.concept!.history.map((h) => h.body)).toEqual(['two', 'one']);
    expect(saveTemplate(stored, 'concept', defaultTemplate('concept'), 'later')).toBe(stored);
  });

  it('bounds the history', () => {
    let stored = {};
    for (let i = 0; i < 30; i += 1) stored = saveTemplate(stored, 'source', `v${i}`, `${i}`);
    expect(parseTemplates(JSON.stringify(stored)).source!.history).toHaveLength(10);
  });

  it('renders the annotation template with its fields', () => {
    const stored = saveTemplate({}, 'evidence_block', '{{comment}}\n\n{{color_label}} p. {{page_label}} {{tags}} {{source_title}}', 'now');
    expect(evidenceComment(stored, annotation, book, 'Claim')).toBe('Mine.\n\nClaim p. iv memory Make It Stick');
  });

  it('never lets the annotation template copy the quotation into the user note', () => {
    expect(templateProblem('evidence_block', '> {{quote}}')).toMatch(/quoted passage/i);
    expect(templateProblem('evidence_block', '{{ comment }}')).toBeNull();
    expect(templateProblem('source', '{{quote}}')).toBeNull();
  });

  it('falls back to the defaults for a corrupt or foreign setting', () => {
    for (const raw of [null, '', 'not json', '[]', '{"source":{"body":5}}']) {
      const stored = parseTemplates(raw);
      for (const { type } of EDITABLE_TEMPLATES) expect(templateBody(stored, type)).toBe(defaultTemplate(type));
    }
  });
});
