// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { ReviewView } from '../main';
import { createDefaultPromptRecord, type ReviewPromptRecord } from '../utils/promptTypes';
import { clearActiveReviewSession } from '../utils/reviewSession';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn().mockReturnValue(false) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

const store = vi.hoisted(() => ({ prompts: [] as ReviewPromptRecord[] }));
const due = () => store.prompts.filter((p) => p.status === 'adopted' && !p.paused_at);

vi.mock('../utils/promptsIo', () => ({
  createReviewPrompt: vi.fn(),
  adoptReviewPrompt: vi.fn(),
  listReviewPrompts: vi.fn(async () => store.prompts),
  getReviewPrompt: vi.fn(async (id: string) => store.prompts.find((p) => p.id === id) ?? null),
  updateReviewPrompt: vi.fn(async (next: ReviewPromptRecord) => {
    store.prompts = store.prompts.map((p) => (p.id === next.id ? next : p));
    return next;
  }),
}));
vi.mock('../utils/reviewIo', () => ({
  getDailyReviewUsage: vi.fn().mockResolvedValue({ completed_cards: 0, duration_ms: 0 }),
  getDueReviewPrompts: vi.fn(async () => due().map((prompt) => ({ prompt, schedule: null }))),
  getReviewQueueStats: vi.fn().mockResolvedValue({ due_count: 0, adopted_count: 0, paused_count: 0 }),
  getReviewSchedule: vi.fn().mockResolvedValue(null),
  rescheduleReviewPrompt: vi.fn(),
  getReviewHistory: vi.fn().mockResolvedValue([]),
  getRecentReviewEvents: vi.fn().mockResolvedValue([]),
  recordReviewEvent: vi.fn(),
  undoReviewEventIpc: vi.fn(),
}));

describe('Review prompt list wiring', () => {
  beforeEach(() => {
    clearActiveReviewSession();
    store.prompts = [createDefaultPromptRecord({ id: 'only', note_id: 'n', question: 'The only card?', status: 'adopted' })];
  });
  afterEach(cleanup);

  it('pausing and resuming the only card updates the session without claiming the budget is spent', async () => {
    render(<ReviewView />);
    await screen.findByRole('button', { name: /reveal answer and source/i });
    fireEvent.click(screen.getByRole('button', { name: 'All prompts' }));
    const list = await screen.findByRole('region', { name: 'All prompts' });
    fireEvent.click(await within(list).findByRole('button', { name: 'Pause' }));
    expect(await screen.findByText('Nothing due')).toBeDefined();
    expect(screen.queryByText(/Daily review budget reached/)).toBeNull();
    fireEvent.click(await within(screen.getByRole('region', { name: 'All prompts' })).findByRole('button', { name: 'Resume' }));
    expect(await screen.findByRole('button', { name: /reveal answer and source/i })).toBeDefined();
  });
});
