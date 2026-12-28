import { describe, expect, it } from 'vitest';
import { formatQuickCopy, type QuickCopyItem } from './quickCopy';

const annotation: QuickCopyItem = { kind: 'annotation', record: {
  id: 'ann-1', document_id: 'doc-1', document_version_id: 'v1', checksum: '', annotation_type: 'highlight', page_index: 4, page_label: '5', rects: [], quote: 'Retrieval practice improves delayed retention.', prefix_text: '', suffix_text: '', text_layer_checksum: null, comment: 'Use this in the review note.', color: 'evidence', tags: [], deleted_at: null, created_at: '2026-08-21T00:00:00Z', updated_at: '2026-08-21T00:00:00Z', provenance: 'source_extracted',
}, source: { sourceTitle: 'Learning Study', sourceAuthor: 'Karpicke', sourceYear: 2008 } };

describe('Quick Copy (FR-14.1)', () => {
  it('keeps quotation, comment, page reference, and deep link visibly distinct in Markdown', () => {
    const output = formatQuickCopy(annotation);
    expect(output).toContain('> Retrieval practice improves delayed retention.');
    expect(output).toContain('**User comment:** Use this in the review note.');
    expect(output).toContain('Karpicke (2008), p. 5');
    expect(output).toContain('mereth://document/doc-1?page=5&annotation=ann-1');
  });

  it('uses explicit labels in plain text', () => {
    const output = formatQuickCopy(annotation, 'plain');
    expect(output).toContain('QUOTATION');
    expect(output).toContain('USER COMMENT');
    expect(output).toContain('SOURCE REFERENCE');
  });

  it('copies note bodies without pretending prose is quotation', () => {
    const note: QuickCopyItem = { kind: 'note', record: { id: 'note-1', note_type: 'concept', title: 'A claim', body_markdown: 'My own synthesis.', created_at: 'now', updated_at: 'now', provenance: 'user_authored' } };
    const output = formatQuickCopy(note);
    expect(output).toContain('# A claim');
    expect(output).toContain('My own synthesis.');
    expect(output).not.toContain('> My own synthesis.');
  });
});

const evidence: QuickCopyItem = { kind: 'evidence', record: {
  id: 'eb-1', note_id: 'note-1', source_kind: 'quote', annotation_id: 'ann-1', document_id: 'doc-1', page_index: 4, page_label: 'iv',
  quote: 'Line one.\nLine two.', color: 'claim', tags: [], user_comment: 'My reading.', sort_order: 1, created_at: 'now', provenance: 'source_extracted',
}, source: { sourceTitle: 'Learning Study' } };

const prompt: QuickCopyItem = { kind: 'prompt', record: {
  id: 'p-1', annotation_id: 'ann-1', note_id: null, prompt_type: 'focused_qa', question: 'Why retrieve?', answer: 'It lasts.',
  status: 'adopted', cue: '', priority: 0, created_at: 'now', updated_at: 'now', provenance: 'user_authored',
}, source: { sourceTitle: 'Learning Study', documentId: 'doc-1', pageIndex: 4, pageLabel: 'iv' } };

describe('Quick Copy for every item (FR-14.1)', () => {
  it('gives evidence blocks a page label, source and annotation link, quotation apart from comment', () => {
    const output = formatQuickCopy(evidence);
    expect(output).toContain('> Line one.\n> Line two.\n\n**User comment:** My reading.');
    expect(output).toContain('Learning Study, p. iv');
    expect(output).toContain('mereth://document/doc-1?page=5&annotation=ann-1');
  });

  it('links a prompt to the prompt itself and states its source and page', () => {
    for (const format of ['markdown', 'plain'] as const) {
      const output = formatQuickCopy(prompt, format);
      expect(output).toContain('Why retrieve?');
      expect(output).toContain('It lasts.');
      expect(output).toContain('Learning Study, p. iv');
      expect(output).toContain('mereth://review/p-1');
    }
  });

  it('marks a draft prompt as a draft and renders cloze markup readably', () => {
    const output = formatQuickCopy({ kind: 'prompt', record: { ...prompt.record, prompt_type: 'cloze', status: 'draft', question: 'Recall is {{c1::effortful}}.', answer: 'effortful' } } as QuickCopyItem, 'plain');
    expect(output).toContain('(draft)');
    expect(output).not.toContain('{{c1');
    expect(output).toContain('effortful');
  });

  it('never presents a placeholder or a comment as a quotation', () => {
    const output = formatQuickCopy({ ...annotation, record: { ...annotation.record, annotation_type: 'area', quote: '' } } as QuickCopyItem);
    expect(output).not.toMatch(/^>/m);
    expect(output).toContain('Area capture');
    expect(output).toContain('**User comment:** Use this in the review note.');
  });

  it('links a note to the note, and invents no source reference for a note without one', () => {
    const output = formatQuickCopy({ kind: 'note', record: { id: 'note-1', note_type: 'concept', title: 'A claim', body_markdown: 'Mine.', document_id: null, created_at: 'now', updated_at: 'now', provenance: 'user_authored' } });
    expect(output).toContain('mereth://note/note-1');
    expect(output).not.toContain('Source reference');
  });

  it('keeps a note\'s evidence apart from its prose, each with its own reference', () => {
    const output = formatQuickCopy({ kind: 'note', record: { id: 'note-1', note_type: 'source', title: 'Notes', body_markdown: 'My prose.', document_id: 'doc-1', created_at: 'now', updated_at: 'now', provenance: 'user_authored' },
      evidence: [{ ...evidence.record, source_title: 'Learning Study' } as never] });
    expect(output.indexOf('My prose.')).toBeLessThan(output.indexOf('> Line one.'));
    expect(output).toContain('**User comment:** My reading.');
    expect(output).toContain('Learning Study, p. iv');
  });
});
