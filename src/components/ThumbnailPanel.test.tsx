// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { loadPdfDocument, renderPdfPageToCanvas, releaseCanvasPixels } from '../utils/pdfViewer';
import { ThumbnailPanel } from './ThumbnailPanel';

vi.mock('../utils/pdfViewer', () => ({
  loadPdfDocument: vi.fn(),
  renderPdfPageToCanvas: vi.fn(async () => ({ bitmap: 'rendered' })),
  cancelCanvasRender: vi.fn(),
  releaseCanvasPixels: vi.fn(),
  registerCanvasEviction: vi.fn(),
  unregisterCanvasEviction: vi.fn(),
}));

let observed: Element[] = [];
let emit: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void = () => {};

class FakeObserver {
  constructor(callback: (entries: unknown[]) => void) { emit = callback; }
  observe(el: Element) { observed.push(el); }
  unobserve() {}
  disconnect() { observed = []; }
}

const makeDoc = () => ({
  numPages: 1000,
  getPage: vi.fn(async () => ({ rotate: 0, getViewport: () => ({ width: 600, height: 800 }) })),
});

const card = (page: number) => screen.getAllByRole('option')[page - 1];
const scrollIn = async (...pages: number[]) => {
  act(() => emit(pages.map((page) => ({ target: card(page), isIntersecting: true }))));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
};

beforeEach(() => {
  observed = [];
  vi.stubGlobal('IntersectionObserver', FakeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('ThumbnailPanel (FR-8.1)', () => {
  it('renders only the pages in view of a 1000-page book, from the open document', async () => {
    const doc = makeDoc();
    render(<ThumbnailPanel doc={doc as never} totalPages={1000} currentPage={2} onSelectPage={vi.fn()} />);
    expect(screen.getAllByRole('option')).toHaveLength(1000);
    expect(observed).toHaveLength(1000);
    expect(renderPdfPageToCanvas).not.toHaveBeenCalled();

    await scrollIn(1, 2, 3);
    expect(vi.mocked(renderPdfPageToCanvas).mock.calls.map(([params]) => params.pageNumber)).toEqual([1, 2, 3]);
    expect(card(2).querySelector('canvas')).not.toBeNull();
    expect(card(4).querySelector('canvas')).toBeNull();
    expect(loadPdfDocument).not.toHaveBeenCalled();
  });

  it('keeps the current page marked and pages selectable by keyboard-focusable buttons', () => {
    const onSelectPage = vi.fn();
    render(<ThumbnailPanel doc={makeDoc() as never} totalPages={1000} currentPage={2} onSelectPage={onSelectPage} />);
    expect(card(2).getAttribute('aria-selected')).toBe('true');
    expect(card(1).getAttribute('aria-selected')).toBe('false');
    expect(card(3).tagName).toBe('BUTTON');
    fireEvent.click(card(3));
    expect(onSelectPage).toHaveBeenCalledWith(3);
  });

  it('releases the old pages and renders the new ones when the document changes', async () => {
    const first = makeDoc();
    const second = makeDoc();
    const view = render(<ThumbnailPanel doc={first as never} totalPages={1000} currentPage={1} onSelectPage={vi.fn()} />);
    await scrollIn(1);
    vi.mocked(releaseCanvasPixels).mockClear();
    view.rerender(<ThumbnailPanel doc={second as never} totalPages={1000} currentPage={1} onSelectPage={vi.fn()} />);
    expect(releaseCanvasPixels).toHaveBeenCalled();
    expect(card(1).querySelector('canvas')).toBeNull();
    await scrollIn(1);
    expect(second.getPage).toHaveBeenCalledTimes(1);
  });

  it('releases rendered pages when the panel closes', async () => {
    const view = render(<ThumbnailPanel doc={makeDoc() as never} totalPages={1000} currentPage={1} onSelectPage={vi.fn()} />);
    await scrollIn(1);
    vi.mocked(releaseCanvasPixels).mockClear();
    view.unmount();
    expect(releaseCanvasPixels).toHaveBeenCalledTimes(1);
  });
});
