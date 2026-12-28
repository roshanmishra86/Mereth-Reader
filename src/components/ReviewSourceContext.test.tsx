// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { ReviewView } from '../main';
import { createDefaultPromptRecord } from '../utils/promptTypes';
import { clearActiveReviewSession } from '../utils/reviewSession';
import { loadPdfDocument, renderPdfPageToCanvas, evictPdfDocument, PdfPasswordError } from '../utils/pdfViewer';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn().mockReturnValue(false) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('../utils/pdfViewer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/pdfViewer')>()),
  loadPdfDocument: vi.fn(),
  renderPdfPageToCanvas: vi.fn(),
  evictPdfDocument: vi.fn(),
}));

const prompt = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../utils/promptsIo', () => ({
  getReviewPrompt: vi.fn(), listReviewPrompts: vi.fn(), createReviewPrompt: vi.fn(),
  updateReviewPrompt: vi.fn(), adoptReviewPrompt: vi.fn(),
}));
vi.mock('../utils/reviewIo', () => ({
  getDailyReviewUsage: vi.fn().mockResolvedValue({ completed_cards: 0, duration_ms: 0 }),
  getDueReviewPrompts: vi.fn(async () => [{ prompt: prompt.current, schedule: null }]),
  getReviewQueueStats: vi.fn().mockResolvedValue({ due_count: 1, adopted_count: 1, paused_count: 0 }),
  getReviewSchedule: vi.fn().mockResolvedValue(null),
  getReviewHistory: vi.fn().mockResolvedValue([]),
  getRecentReviewEvents: vi.fn().mockResolvedValue([]),
  rescheduleReviewPrompt: vi.fn(), recordReviewEvent: vi.fn(), undoReviewEventIpc: vi.fn(),
}));

const annotation = {
  id: 'ann', document_id: 'doc', document_version_id: 'v1', page_index: 4, page_label: 'v',
  quote: 'the quoted evidence', prefix_text: 'words before', suffix_text: 'words after', comment: '',
};
let versionStatus = 'unchanged';
let currentVersion = 'v1';

const doc = { getPage: vi.fn(async () => ({ getViewport: () => ({ width: 600, height: 800 }) })) };

const reveal = async () => fireEvent.click(await screen.findByRole('button', { name: /reveal answer and source/i }));

describe('review source context (FR-11.6 to 11.8)', () => {
  const onNavigate = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    clearActiveReviewSession();
    versionStatus = 'unchanged';
    currentVersion = 'v1';
    prompt.current = createDefaultPromptRecord({ id: 'p', annotation_id: 'ann', question: 'Which finding?', answer: 'The adopted answer', status: 'adopted' });
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'db_get_annotation') return annotation as never;
      if (command === 'db_check_document_version_state') return { status: versionStatus, current_version_id: currentVersion } as never;
      return undefined as never;
    });
    vi.mocked(loadPdfDocument).mockResolvedValue({ doc: doc as never, numPages: 10, outline: [] });
    vi.mocked(renderPdfPageToCanvas).mockResolvedValue({ bitmap: 'rendered', textLayer: 'not_requested', dimensions: { width: 200, height: 260 } });
  });
  afterEach(cleanup);

  it('shows and loads nothing source-derived before reveal', async () => {
    const { container } = render(<ReviewView />);
    await screen.findByRole('button', { name: /reveal answer and source/i });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('db_get_annotation', { id: 'ann' }));
    for (const hidden of ['the quoted evidence', 'words before', 'words after', 'The adopted answer', 'Page v']) {
      expect(container.innerHTML).not.toContain(hidden);
    }
    expect(container.querySelector('canvas')).toBeNull();
    expect(loadPdfDocument).not.toHaveBeenCalled();
    expect(vi.mocked(invoke).mock.calls.map((call) => call[0])).not.toContain('db_check_document_version_state');
  });

  it('shows the page thumbnail and nearby text beside the answer after reveal', async () => {
    const { container } = render(<ReviewView onNavigateToAnnotation={onNavigate} />);
    await reveal();
    expect(await screen.findByRole('img', { name: 'Source page v' })).toBeDefined();
    await waitFor(() => expect(renderPdfPageToCanvas).toHaveBeenCalledWith(expect.objectContaining({ pageNumber: 5, scale: 220 / 600 })));
    const context = container.querySelector('.review-source-context')!;
    expect(context.textContent).toBe('…words before the quoted evidence words after…');
    const comparison = container.querySelector('.review-compare')!;
    expect(comparison.textContent).toContain('The adopted answer');
    expect(comparison.contains(context)).toBe(true);
    // The document bytes are not left cached under the review's private key.
    const generation = vi.mocked(loadPdfDocument).mock.calls[0][1];
    await waitFor(() => expect(evictPdfDocument).toHaveBeenCalledWith(`doc:${generation}`));
    // Version state is checked without disturbing the reader's open generation.
    expect(invoke).toHaveBeenCalledWith('db_check_document_version_state', { documentId: 'doc', openGeneration: 0 });
    fireEvent.click(screen.getByRole('button', { name: /open page in pdf/i }));
    expect(onNavigate).toHaveBeenCalledWith(annotation);
  });

  it.each([
    ['missing', () => { versionStatus = 'missing'; }, /file is missing/i],
    ['changed', () => { versionStatus = 'changed'; }, /file has changed/i],
    ['from an earlier version', () => { currentVersion = 'v2'; }, /file has changed/i],
    ['password protected', () => { vi.mocked(loadPdfDocument).mockRejectedValue(new PdfPasswordError('need_password')); }, /password protected/i],
    ['unreadable', () => { vi.mocked(loadPdfDocument).mockResolvedValue(null); }, /could not be rendered/i],
  ])('keeps the text evidence when the file is %s', async (_label, arrange, message) => {
    arrange();
    render(<ReviewView />);
    await reveal();
    expect(await screen.findByText(message)).toBeDefined();
    expect(screen.queryByRole('img', { name: 'Source page v' })).toBeNull();
    expect(screen.getByText('the quoted evidence')).toBeDefined();
    expect(screen.getByRole('button', { name: /good \(3\)/i })).toBeDefined();
  });

  it('states that Hard is a successful recall', async () => {
    render(<ReviewView />);
    await reveal();
    const ratings = screen.getByRole('group', { name: /rate your recall/i });
    const note = document.getElementById(ratings.getAttribute('aria-describedby')!)!;
    expect(note.textContent).toMatch(/Hard.*successful recall/);
  });
});
