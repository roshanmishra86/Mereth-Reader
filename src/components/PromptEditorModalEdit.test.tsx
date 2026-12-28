// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { PromptEditorModal } from './PromptEditorModal';
import { createDefaultPromptRecord, type ReviewPromptRecord } from '../utils/promptTypes';
import { updateReviewPrompt } from '../utils/promptsIo';

vi.mock('../utils/promptsIo', () => ({
  createReviewPrompt: vi.fn(),
  updateReviewPrompt: vi.fn(async (p) => p),
}));

const stored: ReviewPromptRecord = {
  ...createDefaultPromptRecord({ id: 'p', note_id: 'n', question: 'Stored question?', answer: 'A', status: 'adopted' }),
  priority: 3,
  paused_at: '2026-02-01T00:00:00Z',
  adopted_at: '2026-01-01T00:00:00Z',
  created_at: '2025-12-01T00:00:00Z',
};

describe('editing a stored prompt', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('keeps pause, priority and adoption history', async () => {
    render(<PromptEditorModal isOpen initialPrompt={stored} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adopt Prompt' }));
    await waitFor(() => expect(updateReviewPrompt).toHaveBeenCalledWith(expect.objectContaining({
      priority: 3,
      paused_at: stored.paused_at,
      adopted_at: stored.adopted_at,
      created_at: stored.created_at,
      status: 'adopted',
    })));
  });

  it('does not silently un-retire a retired prompt', async () => {
    render(<PromptEditorModal isOpen initialPrompt={{ ...stored, status: 'retired' }} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Adopt Prompt' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateReviewPrompt).toHaveBeenCalledWith(expect.objectContaining({ status: 'retired', priority: 3 })));
  });
});
