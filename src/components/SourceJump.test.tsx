// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../main';

const invoke = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('../utils/pdfViewer', async (original) => ({
  ...(await original<typeof import('../utils/pdfViewer')>()),
  loadPdfDocument: () => new Promise(() => {}),
  evictPdfDocument: () => {},
}));

const DOC = {
  id: 'doc-1', title: 'Deep Work', filepath: '/books/deep-work.pdf', sha256_hash: 'a'.repeat(64),
  page_count: 30, ownership_mode: 'open_in_place',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
const ANNOTATION = {
  id: 'ann-7', document_id: 'doc-1', document_version_id: 'v-1', checksum: 'c', annotation_type: 'highlight',
  page_index: 6, page_label: '7', rects: [{ x: 0.1, y: 0.5, width: 0.4, height: 0.02 }],
  quote: 'attention is finite', prefix_text: '', suffix_text: '', text_layer_checksum: null,
  comment: '', color: 'claim', tags: [], deleted_at: null,
  created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', provenance: 'user',
};
const NOTE = {
  id: 'note-1', note_type: 'concept', title: 'Focus is scarce', body_markdown: 'Prose', document_id: null,
  created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z', deleted_at: null,
};
const BLOCK = {
  id: 'ev-1', note_id: 'note-1', annotation_id: 'ann-7', document_id: 'doc-1', page_index: 6, page_label: '7',
  source_kind: 'quote', quote: 'attention is finite', asset_id: null, color: 'claim', tags: [],
  user_comment: '', sort_order: 0, source_title: 'Deep Work',
  created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z',
};

beforeEach(() => {
  isTauri.mockReset().mockReturnValue(true);
  invoke.mockReset().mockImplementation(async (command: string) => {
    switch (command) {
      case 'db_get_documents': return [DOC];
      case 'db_list_notes': return [NOTE];
      case 'db_get_note': return NOTE;
      case 'db_get_note_evidence_blocks': return [BLOCK];
      case 'db_get_document_versions': return [{ id: 'v-1' }];
      case 'db_get_annotations_for_document': return [ANNOTATION];
      case 'db_get_all_annotations': return [ANNOTATION];
      case 'verify_document_file_exists': return true;
      case 'db_check_document_version_state': return { status: 'unchanged', document_sha256_hash: DOC.sha256_hash };
      case 'db_get_settings':
      case 'db_get_removed_documents':
      case 'db_get_collections':
      case 'db_get_jobs':
      case 'db_get_forward_links':
      case 'db_get_note_backlinks':
      case 'db_get_linked_annotation_ids':
      case 'db_list_review_prompts':
      case 'db_list_note_source_anchors': return [];
      default: return undefined;
    }
  });
});
afterEach(cleanup);

async function followSourceFromNote() {
  render(<App />);
  await waitFor(() => expect(invoke.mock.calls.some(([c]) => c === 'db_get_jobs')).toBe(true));
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Knowledge' }));
  const link = await screen.findByRole('button', { name: /Open in Document/ });
  await act(async () => { fireEvent.click(link); });
}

describe('following a source link (FR-10.2)', () => {
  it('keeps the linked annotation selected after opening its document', async () => {
    await followSourceFromNote();
    await waitFor(() => expect(document.querySelector('.annotation-item')).toBeTruthy());
    await act(async () => {});
    expect(document.querySelector('.annotation-item.active')?.textContent).toContain('attention is finite');
  });

  it('leaves the page uncovered until the user opens the annotation', async () => {
    await followSourceFromNote();
    await waitFor(() => expect(document.querySelector('.annotation-item.active')).toBeTruthy());
    expect(document.querySelector('.annotation-detail-nav')).toBeNull();
    fireEvent.click(document.querySelector('.annotation-item-main')!);
    expect(document.querySelector('.annotation-detail-nav')).toBeTruthy();
    expect(document.querySelector('.annotation-item.active')).toBeTruthy();
  });

  it('offers a way back to the note it came from', async () => {
    await followSourceFromNote();
    fireEvent.click(await screen.findByRole('button', { name: 'Back to note' }));
    expect(await screen.findByDisplayValue('Focus is scarce').catch(() => screen.findByRole('heading', { name: 'Focus is scarce' }))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back to note' })).toBeNull();
  });

  it('forgets the way back once the user navigates elsewhere', async () => {
    await followSourceFromNote();
    await screen.findByRole('button', { name: 'Back to note' });
    fireEvent.click(screen.getByRole('button', { name: 'Library' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reader' }));
    expect(screen.queryByRole('button', { name: 'Back to note' })).toBeNull();
  });
});

describe('leaving the reader', () => {
  it('ends Reading Only mode', async () => {
    await followSourceFromNote();
    const toggle = await screen.findByRole('button', { name: /reading only/i });
    await act(async () => { fireEvent.click(toggle); });
    expect(screen.queryByRole('navigation', { name: 'Primary navigation' }) ?? document.querySelector('.rail')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back to note' })); });
    expect(document.querySelector('.rail')).toBeTruthy();
    expect(document.querySelector('main')?.classList.contains('reading-only')).toBe(false);
  });
});

describe('title bar', () => {
  it('shows the document title as it is', async () => {
    await followSourceFromNote();
    expect(document.querySelector('.titlebar-document')?.textContent).toBe('Deep Work');
  });
});
