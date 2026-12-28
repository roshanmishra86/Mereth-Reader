// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickCopyButtons } from './QuickCopyButtons';
import { AnnotationEditor } from './AnnotationEditor';
import { EvidenceBlockCard } from './EvidenceBlockCard';
import { PromptLibrary } from './PromptLibrary';
import { listReviewPrompts } from '../utils/promptsIo';
import { createDefaultPromptRecord } from '../utils/promptTypes';
import { buildBookmarkAnnotation } from '../utils/annotationTypes';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../utils/promptsIo', () => ({ listReviewPrompts: vi.fn(), updateReviewPrompt: vi.fn(), adoptReviewPrompt: vi.fn() }));
vi.mock('../utils/reviewIo', () => ({ getReviewSchedule: vi.fn(), rescheduleReviewPrompt: vi.fn() }));

const writeText = vi.fn();
const copied = () => writeText.mock.calls.at(-1)![0] as string;
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(cleanup);

const annotation = { ...buildBookmarkAnnotation({ documentId: 'doc-1', documentVersionId: 'v', pageIndex: 2, pageLabel: 'iii' }), comment: 'Come back.' };

describe('Quick Copy buttons (FR-14.1)', () => {
  it('copies an annotation from its editor with page label and book', async () => {
    render(<AnnotationEditor annotation={annotation} palette={[]} source={{ sourceTitle: 'Study' }} onSave={vi.fn()} onTrash={vi.fn()} />);
    click(/copy markdown/i);
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(copied()).toContain('Study, p. iii');
    click(/copy text/i);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(copied()).toContain('SOURCE REFERENCE');
  });

  it('copies an evidence block from its card', async () => {
    render(<EvidenceBlockCard documentTitle="Study" block={{ id: 'e1', note_id: 'n1', source_kind: 'quote', document_id: 'doc-1', page_index: 0, page_label: '1', quote: 'kept', color: '', tags: [], user_comment: '', sort_order: 1, created_at: 'now', provenance: 'source_extracted' }}
      canMoveUp={false} canMoveDown={false} onMoveUp={vi.fn()} onMoveDown={vi.fn()} onDelete={vi.fn()} onUpdateComment={vi.fn()} onNavigateToSource={vi.fn()} />);
    click(/copy markdown/i);
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(copied()).toContain('> kept');
    expect(copied()).toContain('Study, p. 1');
  });

  it('copies a review prompt with the page and book of its annotation', async () => {
    vi.mocked(listReviewPrompts).mockResolvedValue([{ ...createDefaultPromptRecord({ annotation_id: annotation.id, question: 'Why?', answer: 'Because.' }), id: 'p1' }]);
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === 'db_get_annotation') return annotation;
      if (command === 'db_get_documents') return [{ id: 'doc-1', title: 'Study', author: 'Karpicke' }];
      return null;
    });
    render(<PromptLibrary onEdit={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText('Why?');
    click(/copy markdown/i);
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(copied()).toContain('Karpicke, p. iii');
    expect(copied()).toContain('mereth://review/p1');
  });

  it('says when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(<QuickCopyButtons item={() => ({ kind: 'annotation', record: annotation })} />);
    click(/copy text/i);
    expect((await screen.findByRole('status')).textContent).toContain('denied');
  });
});
