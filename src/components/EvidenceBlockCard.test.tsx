// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceBlockRecord } from '../utils/evidenceTypes';
import { EvidenceBlockCard } from './EvidenceBlockCard';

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
