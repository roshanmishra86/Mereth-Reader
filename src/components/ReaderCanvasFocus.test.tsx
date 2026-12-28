// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { FOCUS_EMPHASIS_MS, FOCUS_SETTLE_MS, ReaderCanvas } from './ReaderCanvas';
import type { AnnotationRecord } from '../utils/annotationTypes';

const emphasized = vi.hoisted(() => ({ id: null as string | null }));
const pages = vi.hoisted(() => new Map<number, (page: number, size: { width: number; height: number }) => void>());
vi.mock('./PdfPageCanvas', () => ({
  PdfPageCanvas: (props: { pageNumber: number; emphasizedAnnotationId?: string | null; onRendered: (page: number, size: { width: number; height: number }) => void }) => {
    emphasized.id = props.emphasizedAnnotationId ?? null;
    pages.set(props.pageNumber, props.onRendered);
    return null;
  },
}));

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const annotation = {
  id: 'ann-7', page_index: 6, rects: [{ x: 0.1, y: 0.5, width: 0.4, height: 0.02 }],
} as AnnotationRecord;

const props: ComponentProps<typeof ReaderCanvas> = {
  doc: {} as never, totalPages: 30, layoutMode: 'continuous', scale: 1, rotation: 0, currentPage: 7,
  initialScrollTop: 0, scrollToPageRequest: { page: 7, nonce: 1 }, onPageVisible: () => {},
  onViewportChange: () => {}, onPageSizeMeasured: () => {}, onScrollPositionChange: () => {},
  annotationsByPage: new Map([[7, [annotation]]]),
};

function scrollTopAfter(extra: Partial<ComponentProps<typeof ReaderCanvas>>) {
  const view = render(<ReaderCanvas {...props} {...extra} />);
  const top = view.container.querySelector<HTMLElement>('.reader-scroll')!.scrollTop;
  view.unmount();
  return top;
}

describe('ReaderCanvas source focus (FR-10.2)', () => {
  it('scrolls to the annotation inside the page, not just to the page', () => {
    const pageTop = scrollTopAfter({});
    const centred = scrollTopAfter({ focusRequest: { documentId: 'd', annotationId: 'ann-7', nonce: 1 } });
    // The annotation sits halfway down its page; centring moves past the page top.
    expect(centred).toBeGreaterThan(pageTop + 100);
  });

  it('emphasizes the annotation briefly', () => {
    vi.useFakeTimers();
    render(<ReaderCanvas {...props} focusRequest={{ documentId: 'd', annotationId: 'ann-7', nonce: 1 }} />);
    expect(emphasized.id).toBe('ann-7');
    act(() => { vi.advanceTimersByTime(FOCUS_EMPHASIS_MS); });
    expect(emphasized.id).toBeNull();
  });
});

const focusRequest = { documentId: 'd', annotationId: 'ann-7', nonce: 1 };

async function scrollTo(el: HTMLElement, top: number) {
  el.scrollTop = top;
  fireEvent.scroll(el);
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

describe('programmatic scroll and the current page', () => {
  it('keeps the jumped-to page until the user scrolls', async () => {
    const onPageVisible = vi.fn();
    const nearTop = { ...annotation, rects: [{ x: 0.1, y: 0.05, width: 0.4, height: 0.02 }] };
    const view = render(<ReaderCanvas {...props} annotationsByPage={new Map([[7, [nearTop]]])} focusRequest={focusRequest} onPageVisible={onPageVisible} />);
    const el = view.container.querySelector<HTMLElement>('.reader-scroll')!;
    // Centring the annotation leaves the previous page at the top of the view.
    await scrollTo(el, el.scrollTop);
    expect(onPageVisible).not.toHaveBeenCalled();
    await scrollTo(el, 0);
    expect(onPageVisible).toHaveBeenCalledWith(1);
  });
});

describe('centring while the fit scale settles', () => {
  it('re-centres at the new scale before the jump is consumed', () => {
    vi.useFakeTimers();
    const onFocusHandled = vi.fn();
    const wide = { ...annotation, rects: [{ x: 0.8, y: 0.5, width: 0.1, height: 0.02 }] };
    const focusProps = { ...props, focusRequest, onFocusHandled, annotationsByPage: new Map([[7, [wide]]]) };
    const view = render(<ReaderCanvas {...focusProps} />);
    const el = view.container.querySelector<HTMLElement>('.reader-scroll')!;
    act(() => { pages.get(7)!(7, { width: 1000, height: 600 }); });
    const before = { top: el.scrollTop, left: el.scrollLeft };
    expect(onFocusHandled).not.toHaveBeenCalled();
    view.rerender(<ReaderCanvas {...focusProps} scale={2} />);
    expect(el.scrollTop).toBeGreaterThan(before.top);
    expect(el.scrollLeft).toBeGreaterThan(before.left);
    act(() => { vi.advanceTimersByTime(FOCUS_SETTLE_MS); });
    expect(onFocusHandled).toHaveBeenCalledTimes(1);
  });
});
