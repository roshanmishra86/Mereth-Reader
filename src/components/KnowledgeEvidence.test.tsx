// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NotesView } from './NotesView';
import type { DocumentRecord } from '../utils/pdfImport';
import type { EvidenceBlockRecord } from '../utils/evidenceTypes';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));

const NOTE = {
  id: 'note-1', note_type: 'concept', title: 'Focus is scarce', body_markdown: 'My own words', document_id: null,
  created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z', deleted_at: null,
};
const DOCUMENT = { id: 'doc-1', title: 'Deep Work', author: 'Cal Newport' } as DocumentRecord;
const quote: EvidenceBlockRecord = {
  id: 'ev-1', note_id: 'note-1', source_kind: 'quote', annotation_id: 'ann-1', document_id: 'doc-1',
  page_index: 6, page_label: 'vii', quote: 'attention is finite', color: 'claim', tags: ['focus'],
  user_comment: 'compare with chapter two', sort_order: 0, created_at: '2026-01-03T00:00:00Z',
  provenance: 'source_extracted',
};
const area: EvidenceBlockRecord = {
  ...quote, id: 'ev-2', source_kind: 'area_image', quote: '', color: 'question', tags: [],
  user_comment: '', page_label: '12', sort_order: 1,
};

let blocks: EvidenceBlockRecord[];
beforeEach(() => {
  blocks = [quote, area];
  invoke.mockReset().mockImplementation(async (command: string, args?: { blockIds?: string[]; id?: string; userComment?: string }) => {
    switch (command) {
      case 'db_list_notes': return [NOTE];
      case 'db_get_note': return NOTE;
      case 'db_get_note_evidence_blocks': return blocks;
      case 'db_read_evidence_image': return new Uint8Array([137, 80, 78, 71]).buffer;
      case 'db_update_evidence_block_order':
        blocks = args!.blockIds!.map((id) => blocks.find((b) => b.id === id)!);
        return undefined;
      case 'db_get_forward_links':
      case 'db_get_note_backlinks':
      case 'db_get_note_revisions':
      case 'db_get_all_annotations':
      case 'db_list_review_prompts': return [];
      default: return undefined;
    }
  });
});
afterEach(cleanup);

async function open(onNavigateToSource = vi.fn()) {
  await act(async () => {
    render(<NotesView initialSelectedNoteId="note-1" documents={[DOCUMENT]} onNavigateToSource={onNavigateToSource} />);
  });
  return screen.findByTestId('evidence-block-ev-1');
}

const cardIds = () => screen.getAllByTestId(/^evidence-block-/).map((el) => el.dataset.testid);

describe('evidence in the Knowledge editor (FR-10.1, FR-10.3)', () => {
  it('shows the full card for a quote, once, apart from the prose', async () => {
    const card = await open();
    const text = card.textContent!;
    for (const part of ['attention is finite', 'Deep Work', 'Cal Newport', 'p. vii', 'Claim', '#focus', 'compare with chapter two']) {
      expect(text).toContain(part);
    }
    expect(within(card).getByRole('button', { name: /Open in Document/ })).toBeTruthy();
    expect(card.getAttribute('aria-label')).toMatch(/Source evidence/);
    expect(screen.getAllByText('attention is finite')).toHaveLength(1);
    expect(card.querySelector('textarea')).toBeNull();
  });

  it('shows the area image', async () => {
    await open();
    const card = screen.getByTestId('evidence-block-ev-2');
    await waitFor(() => expect(card.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png/));
  });

  it('links back to the source', async () => {
    const go = vi.fn();
    const card = await open(go);
    fireEvent.click(within(card).getByRole('button', { name: /Open in Document/ }));
    expect(go).toHaveBeenCalledWith(quote);
  });

  it('reorders and, after confirming, removes a block', async () => {
    const card = await open();
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Move evidence block down' })); });
    await waitFor(() => expect(cardIds()).toEqual(['evidence-block-ev-2', 'evidence-block-ev-1']));
    fireEvent.click(within(screen.getByTestId('evidence-block-ev-2')).getByRole('button', { name: 'Remove evidence block' }));
    expect(invoke.mock.calls.some(([c]) => c === 'db_delete_evidence_block')).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove from note' })); });
    await waitFor(() => expect(cardIds()).toEqual(['evidence-block-ev-1']));
  });

  it('saves an edited comment', async () => {
    const card = await open();
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    fireEvent.change(card.querySelector('textarea')!, { target: { value: 'revised' } });
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Save' })); });
    expect(invoke).toHaveBeenCalledWith('db_update_evidence_block_comment', { id: 'ev-1', userComment: 'revised' });
  });
});
