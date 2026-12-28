// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceBlockRecord } from '../utils/evidenceTypes';
import { EvidenceBlockCard } from './EvidenceBlockCard';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

afterEach(cleanup);

const block: EvidenceBlockRecord = {
  id: 'e1', note_id: 'n1', source_kind: 'quote', annotation_id: null, image_asset_id: null,
  document_id: null, source_title: 'Deleted Book', page_index: 0, page_label: '1',
  quote: 'kept quote', color: '', tags: [], user_comment: 'kept comment', sort_order: 1,
  created_at: '2026-08-23T00:00:00Z', provenance: 'source_extracted',
};

const renderCard = (record: EvidenceBlockRecord) => render(
  <EvidenceBlockCard block={record} canMoveUp={false} canMoveDown={false} onMoveUp={vi.fn()}
    onMoveDown={vi.fn()} onDelete={vi.fn()} onUpdateComment={vi.fn()} onNavigateToSource={vi.fn()} />,
);

describe('EvidenceBlockCard source', () => {
  it('keeps the text and offers no navigation once the source book is deleted', () => {
    renderCard(block);
    expect(screen.getByText('kept quote')).toBeTruthy();
    expect(screen.getByText('kept comment')).toBeTruthy();
    expect(screen.getByText('Deleted Book')).toBeTruthy();
    expect(screen.getAllByText('Source book deleted').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Open in Document/)).toBeNull();
  });

  it('offers navigation while the source book exists', () => {
    renderCard({ ...block, document_id: 'd1', source_title: '' });
    expect(screen.getByText(/Open in Document/)).toBeTruthy();
    expect(screen.queryByText('Source book deleted')).toBeNull();
  });
});

describe('EvidenceBlockCard image excerpt', () => {
  const image: EvidenceBlockRecord = { ...block, source_kind: 'area_image', quote: '' };

  it('shows the picture, even after the source book is deleted', async () => {
    vi.mocked(invoke).mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    renderCard(image);
    const picture = await screen.findByRole('img', { name: 'Area excerpt from Deleted Book, page 1' });
    expect(picture.getAttribute('src')).toBe('data:image/png;base64,AQID');
    expect(invoke).toHaveBeenCalledWith('db_read_evidence_image', { blockId: 'e1' });
    expect(screen.queryByText('(No quote text recorded)')).toBeNull();
  });

  it('says so when the picture cannot be read', async () => {
    vi.mocked(invoke).mockRejectedValue('Image not found');
    renderCard(image);
    expect(await screen.findByText('Image unavailable')).toBeTruthy();
  });
});
