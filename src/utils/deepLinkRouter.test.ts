import { describe, expect, it } from 'vitest';
import { parseDeepLinkTS } from './launchRouting';
import { checkDeepLinkTarget, resolveDeepLinkUiAction, type DeepLinkLookups } from './deepLinkRouter';

describe('deepLinkRouter', () => {
  it('routes document links to reader page and annotation state', () => {
    const parsed = parseDeepLinkTS('mereth://document/doc-1?page=4&annotation=ann-1');
    expect(parsed.route && resolveDeepLinkUiAction(parsed.route)).toEqual({
      destination: 'reader',
      documentId: 'doc-1',
      page: 4,
      annotationId: 'ann-1',
    });
  });

  it('routes note and review links to concrete selected targets', () => {
    const note = parseDeepLinkTS('mereth://note/note-1').route;
    const review = parseDeepLinkTS('mereth://review/prompt-1').route;
    expect(note && resolveDeepLinkUiAction(note)).toEqual({ destination: 'notes', noteId: 'note-1' });
    expect(review && resolveDeepLinkUiAction(review)).toEqual({ destination: 'review', reviewPromptId: 'prompt-1' });
  });
});


describe('checkDeepLinkTarget', () => {
  const lookups = (overrides: Partial<DeepLinkLookups> = {}): DeepLinkLookups => ({
    documents: [{ id: 'doc-1', page_count: 10 }],
    removedDocuments: [{ id: 'doc-removed' }],
    getAnnotation: async (id) => (id === 'ann-1' ? { document_id: 'doc-1', deleted_at: null } : id === 'ann-trashed' ? { document_id: 'doc-1', deleted_at: '2026-01-01' } : null),
    getNote: async (id) => (id === 'note-1' ? { deleted_at: null } : id === 'note-trashed' ? { deleted_at: '2026-01-01' } : null),
    getReviewPrompt: async (id) => (id === 'prompt-1' ? {} : null),
    ...overrides,
  });
  const check = (url: string, overrides?: Partial<DeepLinkLookups>) =>
    checkDeepLinkTarget(resolveDeepLinkUiAction(parseDeepLinkTS(url).route!), lookups(overrides));

  it('follows links to targets that exist', async () => {
    for (const url of ['mereth://document/doc-1', 'mereth://document/doc-1?page=4&annotation=ann-1', 'mereth://note/note-1', 'mereth://review/prompt-1']) {
      const result = await check(url);
      expect(result.message).toBeNull();
      expect(result.action).toEqual(resolveDeepLinkUiAction(parseDeepLinkTS(url).route!));
    }
  });

  it.each([
    ['mereth://document/nope', /not in your library/],
    ['mereth://document/doc-removed', /removed from your library/],
    ['mereth://note/nope', /note .*does not exist/],
    ['mereth://note/note-trashed', /in the Trash/],
    ['mereth://review/nope', /review prompt .*does not exist/],
  ])('stays put and explains why for %s', async (url, message) => {
    const result = await check(url);
    expect(result.action).toBeNull();
    expect(result.message).toMatch(message);
  });

  it.each(['nope', 'ann-trashed'])('opens the document and says so when annotation %s is gone', async (annotation) => {
    const result = await check(`mereth://document/doc-1?page=4&annotation=${annotation}`);
    expect(result.action).toMatchObject({ documentId: 'doc-1', page: 4, annotationId: null });
    expect(result.message).toMatch(/highlight .*no longer exists/);
  });

  it('ignores a page the document does not have', async () => {
    const result = await check('mereth://document/doc-1?page=99');
    expect(result.action).toMatchObject({ documentId: 'doc-1', page: null });
    expect(result.message).toMatch(/no page 99/);
  });

  it('reports a lookup that fails instead of throwing', async () => {
    const result = await check('mereth://note/note-1', { getNote: async () => { throw new Error('disk error'); } });
    expect(result.action).toBeNull();
    expect(result.message).toContain('disk error');
  });
});
