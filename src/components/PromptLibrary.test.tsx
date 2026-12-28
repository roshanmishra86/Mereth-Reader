// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { PromptLibrary } from './PromptLibrary';
import { createDefaultPromptRecord, type ReviewPromptRecord } from '../utils/promptTypes';
import { listReviewPrompts, updateReviewPrompt, adoptReviewPrompt } from '../utils/promptsIo';
import { getReviewSchedule, rescheduleReviewPrompt } from '../utils/reviewIo';

vi.mock('../utils/promptsIo', () => ({
  listReviewPrompts: vi.fn(),
  updateReviewPrompt: vi.fn(),
  adoptReviewPrompt: vi.fn(),
}));
vi.mock('../utils/reviewIo', () => ({
  getReviewSchedule: vi.fn(),
  rescheduleReviewPrompt: vi.fn(),
}));

const make = (over: Partial<ReviewPromptRecord>): ReviewPromptRecord => ({
  ...createDefaultPromptRecord({ note_id: 'n', question: 'Q?' }),
  ...over,
});

const prompts = [
  make({ id: 'd', question: 'Draft question?', answer: 'Draft answer', status: 'draft' }),
  make({ id: 'a', question: 'Active question?', answer: 'Active answer', status: 'adopted', adopted_at: 'x', priority: 1 }),
  make({ id: 'z', question: 'Paused question?', status: 'adopted', adopted_at: 'x', paused_at: '2026-01-01T00:00:00Z' }),
  make({ id: 'r', question: 'Retired question?', status: 'retired', adopted_at: 'x' }),
];

const row = async (question: string) => (await screen.findByText(question)).closest('li') as HTMLElement;
const click = (el: HTMLElement, name: string) => fireEvent.click(within(el).getByRole('button', { name }));

describe('PromptLibrary (FR-11.11)', () => {
  const onEdit = vi.fn();
  const onChanged = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listReviewPrompts).mockResolvedValue(prompts);
    vi.mocked(updateReviewPrompt).mockImplementation(async (p) => p);
    vi.mocked(adoptReviewPrompt).mockImplementation(async (id) => prompts.find((p) => p.id === id)!);
    vi.mocked(getReviewSchedule).mockResolvedValue(null);
    vi.mocked(rescheduleReviewPrompt).mockResolvedValue({} as never);
  });
  afterEach(cleanup);

  const mount = () => render(<PromptLibrary onEdit={onEdit} onChanged={onChanged} />);

  it('lists drafts, paused and retired prompts and filters by status', async () => {
    mount();
    for (const p of prompts) expect(await screen.findByText(p.question)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^Paused/ }));
    expect(screen.getByText('Paused question?')).toBeDefined();
    expect(screen.queryByText('Draft question?')).toBeNull();
  });

  it('shows answers only for drafts, so the list cannot give away a card', async () => {
    mount();
    expect(await screen.findByText('Draft answer')).toBeDefined();
    expect(screen.queryByText('Active answer')).toBeNull();
  });

  it('adopts a draft', async () => {
    mount();
    click(await row('Draft question?'), 'Adopt');
    await waitFor(() => expect(adoptReviewPrompt).toHaveBeenCalledWith('d'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(listReviewPrompts).toHaveBeenCalledTimes(2);
  });

  it('pauses, resumes, retires and un-retires', async () => {
    mount();
    const cases: [string, string, Partial<ReviewPromptRecord>][] = [
      ['Active question?', 'Pause', { id: 'a', paused_at: expect.any(String) }],
      ['Paused question?', 'Resume', { id: 'z', paused_at: null }],
      ['Active question?', 'Retire', { id: 'a', status: 'retired' }],
      ['Retired question?', 'Un-retire', { id: 'r', status: 'adopted' }],
    ];
    for (const [question, button, expected] of cases) {
      vi.mocked(updateReviewPrompt).mockClear();
      const el = await row(question);
      await waitFor(() => expect(within(el).getByRole<HTMLButtonElement>('button', { name: button }).disabled).toBe(false));
      click(el, button);
      await waitFor(() => expect(updateReviewPrompt).toHaveBeenCalledWith(expect.objectContaining(expected)));
    }
  });

  it('raises and lowers priority', async () => {
    mount();
    click(await row('Active question?'), 'Raise priority');
    await waitFor(() => expect(updateReviewPrompt).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a', priority: 2 })));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    click(await row('Draft question?'), 'Lower priority');
    await waitFor(() => expect(updateReviewPrompt).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'd', priority: -1 })));
  });

  it('reschedules every cloze variant to the chosen date', async () => {
    vi.mocked(listReviewPrompts).mockResolvedValue([
      make({ id: 'c', prompt_type: 'cloze', question: '{{c1::alpha}} and {{c2::beta}}', status: 'adopted' }),
    ]);
    mount();
    const el = (await screen.findByRole('listitem'));
    expect(el.textContent).not.toContain('alpha');
    fireEvent.change(within(el).getByLabelText('Next review date'), { target: { value: '2027-05-06' } });
    click(el, 'Reschedule');
    const due = new Date(2027, 4, 6).toISOString();
    await waitFor(() => expect(rescheduleReviewPrompt).toHaveBeenCalledTimes(2));
    expect(rescheduleReviewPrompt).toHaveBeenCalledWith('c', due, 1);
    expect(rescheduleReviewPrompt).toHaveBeenCalledWith('c', due, 2);
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith({ promptId: 'c', rescheduledTo: due }));
  });

  it('opens the editor for any prompt', async () => {
    mount();
    click(await row('Retired question?'), 'Edit');
    expect(onEdit).toHaveBeenCalledWith(prompts[3]);
  });

  it('survives a deleted source and a prompt that vanished underneath it', async () => {
    vi.mocked(listReviewPrompts).mockResolvedValueOnce([make({ id: 'o', question: 'Orphan?', annotation_id: null, note_id: null, status: 'adopted' })]).mockResolvedValue([]);
    vi.mocked(getReviewSchedule).mockRejectedValue('gone');
    vi.mocked(updateReviewPrompt).mockRejectedValue("Review prompt 'o' not found");
    mount();
    const el = await row('Orphan?');
    expect(within(el).getByText(/Source removed/)).toBeDefined();
    click(el, 'Pause');
    expect((await screen.findByRole('alert')).textContent).toContain('not found');
    await waitFor(() => expect(screen.queryByText('Orphan?')).toBeNull());
  });
});
