import { describe, expect, it, vi, beforeEach } from 'vitest';
import { cancelCanvasRender, releaseCanvasPixels, renderPdfPageToCanvas } from './pdfViewer';
import { ThumbnailRenderer } from './thumbnailRenderer';

vi.mock('./pdfViewer', () => ({
  renderPdfPageToCanvas: vi.fn(),
  cancelCanvasRender: vi.fn(),
  releaseCanvasPixels: vi.fn(),
  registerCanvasEviction: vi.fn(),
  unregisterCanvasEviction: vi.fn(),
}));

type Pending = { page: number; canvas: HTMLCanvasElement; scale: number; rotation: number; finish: (bitmap?: string) => void };
let pending: Pending[] = [];

const doc = {
  numPages: 1000,
  getPage: vi.fn(async () => ({
    rotate: 90,
    getViewport: () => ({ width: 600, height: 800 }),
  })),
};

const makeCanvas = () => ({ width: 10, height: 10 }) as HTMLCanvasElement;
// Equal-delay timers run in the order they were set, so a few zero-delay turns
// always outlast the renderer's own, however slow the machine is. A fixed wait
// in milliseconds did not.
const tick = async () => {
  for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const make = (capacity = 4) => new ThumbnailRenderer({ doc: doc as never, width: 60, height: 90, capacity, createCanvas: makeCanvas });
const finishNext = async () => { pending.shift()!.finish(); await tick(); };

beforeEach(() => {
  pending = [];
  vi.clearAllMocks();
  vi.mocked(renderPdfPageToCanvas).mockImplementation(({ pageNumber, canvas, scale, rotation }) =>
    new Promise((resolve) => {
      pending.push({ page: pageNumber, canvas, scale, rotation: rotation ?? 0, finish: (bitmap = 'rendered') => resolve({ bitmap } as never) });
    }));
});

describe('ThumbnailRenderer', () => {
  it('renders only wanted pages, one at a time, fitted and in the page rotation', async () => {
    const renderer = make();
    const shown = vi.fn();
    renderer.want(7, shown);
    renderer.want(8, vi.fn());
    await tick();
    expect(pending.map((p) => p.page)).toEqual([7]);
    expect(pending[0].scale).toBeCloseTo(0.1);
    // The reader's own rotation: renderPdfPageToCanvas adds the page's /Rotate.
    expect(pending[0].rotation).toBe(0);
    await finishNext();
    expect(shown).toHaveBeenCalledTimes(1);
    expect(pending.map((p) => p.page)).toEqual([8]);
    await finishNext();
    expect(renderPdfPageToCanvas).toHaveBeenCalledTimes(2);
  });

  it('never renders a page scrolled away before its turn, and cancels the one in flight', async () => {
    const renderer = make();
    renderer.want(1, vi.fn());
    renderer.want(2, vi.fn());
    renderer.want(3, vi.fn());
    await tick();
    renderer.unwant(2);
    renderer.unwant(1);
    expect(cancelCanvasRender).toHaveBeenCalledWith(pending[0].canvas);
    pending.shift()!.finish('cancelled');
    await tick();
    expect(pending.map((p) => p.page)).toEqual([3]);
  });

  it('reuses a cached page without rendering it again', async () => {
    const renderer = make();
    renderer.want(1, vi.fn());
    await tick();
    await finishNext();
    renderer.unwant(1);
    const again = vi.fn();
    renderer.want(1, again);
    expect(again).toHaveBeenCalledTimes(1);
    expect(renderPdfPageToCanvas).toHaveBeenCalledTimes(1);
  });

  it('keeps a bounded cache, releasing the least recently used off-screen page', async () => {
    const renderer = make(2);
    const canvases: HTMLCanvasElement[] = [];
    for (const page of [1, 2, 3]) {
      renderer.want(page, (canvas) => canvases.push(canvas));
      await tick();
      await finishNext();
      renderer.unwant(page);
    }
    expect(renderer.cachedPages).toEqual([2, 3]);
    expect(releaseCanvasPixels).toHaveBeenCalledWith(canvases[0]);
    expect(canvases[0].width).toBe(0);
  });

  it('never drops a page that is on screen, even over capacity', async () => {
    const renderer = make(1);
    renderer.want(1, vi.fn());
    renderer.want(2, vi.fn());
    await tick();
    await finishNext();
    await finishNext();
    expect(renderer.cachedPages).toEqual([1, 2]);
  });

  it('releases everything on dispose and ignores a render that finishes late', async () => {
    const renderer = make();
    const first = vi.fn();
    const late = vi.fn();
    renderer.want(1, first);
    renderer.want(2, late);
    await tick();
    await finishNext();
    const inFlight = pending[0].canvas;
    renderer.dispose();
    expect(cancelCanvasRender).toHaveBeenCalledWith(inFlight);
    await finishNext();
    expect(late).not.toHaveBeenCalled();
    expect(renderer.cachedPages).toEqual([]);
    expect(inFlight.width).toBe(0);
    expect(first.mock.calls[0][0].width).toBe(0);
    renderer.want(3, vi.fn());
    await tick();
    expect(renderPdfPageToCanvas).toHaveBeenCalledTimes(2);
  });

  it('carries on after a page that fails to render', async () => {
    const renderer = make();
    const failed = vi.fn();
    renderer.want(1, failed);
    renderer.want(2, vi.fn());
    await tick();
    pending.shift()!.finish('failed');
    await tick();
    expect(failed).not.toHaveBeenCalled();
    expect(pending.map((p) => p.page)).toEqual([2]);
  });
});
