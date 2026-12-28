/**
 * Thumbnail rendering for the sidebar (FR-8.1): only wanted (near-view) pages,
 * one at a time so the reader keeps the main thread and the PDF.js worker, with
 * a bounded cache of bitmaps. Uses the reader's already-open document.
 */

import type * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  cancelCanvasRender,
  registerCanvasEviction,
  releaseCanvasPixels,
  renderPdfPageToCanvas,
  unregisterCanvasEviction,
} from './pdfViewer';

export type ThumbnailListener = (canvas: HTMLCanvasElement) => void;

export interface ThumbnailRendererOptions {
  doc: pdfjsLib.PDFDocumentProxy;
  /** Largest CSS-pixel box a page is fitted into. */
  width: number;
  height: number;
  /** Bitmaps kept; pages on screen are never dropped. */
  capacity?: number;
  createCanvas?: () => HTMLCanvasElement;
}

export class ThumbnailRenderer {
  private readonly options: Required<ThumbnailRendererOptions>;
  private readonly wanted = new Map<number, ThumbnailListener>();
  /** Least recently used first. */
  private readonly cache = new Map<number, HTMLCanvasElement>();
  private queue: number[] = [];
  private active: { page: number; canvas: HTMLCanvasElement } | null = null;
  private disposed = false;

  constructor(options: ThumbnailRendererOptions) {
    this.options = { capacity: 48, createCanvas: () => document.createElement('canvas'), ...options };
  }

  get cachedPages(): number[] {
    return [...this.cache.keys()];
  }

  want(page: number, listener: ThumbnailListener): void {
    if (this.disposed) return;
    this.wanted.set(page, listener);
    const canvas = this.cache.get(page);
    if (canvas) {
      this.cache.delete(page);
      this.cache.set(page, canvas);
      listener(canvas);
      return;
    }
    if (this.active?.page !== page && !this.queue.includes(page)) this.queue.push(page);
    void this.pump();
  }

  unwant(page: number): void {
    this.wanted.delete(page);
    this.queue = this.queue.filter((queued) => queued !== page);
    if (this.active?.page === page) cancelCanvasRender(this.active.canvas);
    this.trim();
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    this.wanted.clear();
    if (this.active) cancelCanvasRender(this.active.canvas);
    for (const canvas of this.cache.values()) this.release(canvas);
    this.cache.clear();
  }

  private async pump(): Promise<void> {
    if (this.active || this.disposed) return;
    const page = this.queue.shift();
    if (page === undefined) return;
    const canvas = this.options.createCanvas();
    this.active = { page, canvas };
    let rendered = false;
    let cancelled = false;
    try {
      // A macrotask between pages lets input and the reader's own renders in.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (this.wanted.has(page)) {
        const { doc, width, height } = this.options;
        const pdfPage = await doc.getPage(page);
        const rotation = (pdfPage.rotate ?? 0) as 0 | 90 | 180 | 270;
        const natural = pdfPage.getViewport({ scale: 1, rotation });
        if (this.wanted.has(page)) {
          const scale = Math.min(width / natural.width, height / natural.height);
          const result = await renderPdfPageToCanvas({ pdfDoc: doc, pageNumber: page, canvas, scale, rotation });
          rendered = result.bitmap === 'rendered';
          cancelled = result.bitmap === 'cancelled';
        } else cancelled = true;
      } else cancelled = true;
    } catch {
      // A page that cannot be read keeps its blank frame.
    }
    this.active = null;

    if (rendered && !this.disposed) {
      this.cache.set(page, canvas);
      registerCanvasEviction(canvas, () => this.handleEvicted(page, canvas));
      this.wanted.get(page)?.(canvas);
      this.trim();
    } else {
      this.release(canvas);
      // Scrolled away and back while the cancel was still landing.
      if (cancelled && this.wanted.has(page)) this.queue.push(page);
    }
    void this.pump();
  }

  /** The shared canvas budget blanked a bitmap; redraw it if it is on screen. */
  private handleEvicted(page: number, canvas: HTMLCanvasElement): void {
    if (this.cache.get(page) !== canvas) return;
    this.cache.delete(page);
    unregisterCanvasEviction(canvas);
    const listener = this.wanted.get(page);
    if (listener) this.want(page, listener);
  }

  private trim(): void {
    for (const [page, canvas] of this.cache) {
      if (this.cache.size <= this.options.capacity) return;
      if (this.wanted.has(page)) continue;
      this.cache.delete(page);
      this.release(canvas);
    }
  }

  private release(canvas: HTMLCanvasElement): void {
    unregisterCanvasEviction(canvas);
    releaseCanvasPixels(canvas);
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove?.();
  }
}
