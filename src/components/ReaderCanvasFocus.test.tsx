// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { FOCUS_EMPHASIS_MS, ReaderCanvas } from './ReaderCanvas';
import type { AnnotationRecord } from '../utils/annotationTypes';

const emphasized = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('./PdfPageCanvas', () => ({
  PdfPageCanvas: (props: { emphasizedAnnotationId?: string | null }) => {
    emphasized.id = props.emphasizedAnnotationId ?? null;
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
