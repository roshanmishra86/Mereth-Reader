/**
 * PDF viewer runtime for Mereth Reader.
 *
 * Design contract (C8 correction round):
 * - Render-first: `loadPdfDocument` resolves as soon as the document is
 *   parsed and the outline is read. It never extracts page text up front;
 *   text extraction is a separate, cancellable, prioritized background pass
 *   (`extractPdfPageTexts`) driven by the job framework.
 * - Secure load: every document is opened with `disableScripting: true` and
 *   `isEvalSupported: false` (R0.7 / FR-8.8), with locally served cMaps and
 *   standard font data so CJK and non-embedded fonts render offline.
 * - Binary IPC: bytes arrive as an ArrayBuffer via `tauri::ipc::Response`,
 *   not as a JSON array of numbers.
 * - HiDPI: canvases render at `devicePixelRatio` (capped) and are CSS-sized
 *   back down, so pages stay sharp at 100%–200% Windows display scaling.
 * - Single zoom model: the pdf.js viewport scale is the only zoom. No CSS
 *   transform scaling anywhere in the page path.
 *
 * Local-first, strict TypeScript (no `any`).
 */

import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { effectiveRotation } from './viewModeUtils';
import { invoke } from '@tauri-apps/api/core';
import { PageTextContent, OutlineItem, PDFTextItem } from './pdfUtils';
import { prioritizePageWindow } from './jobQueue';
import { mapPdfJsAnnotationData, ParsedEmbeddedAnnotation } from './embeddedAnnotations';
import type { PageLabelMapping } from './navigationUtils';

// Configure worker using legacy worker build for cross-environment compatibility
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.mjs',
  import.meta.url
).toString();

/** Rendered bitmap density cap; 2 covers 200% Windows scaling. */
export const MAX_OUTPUT_SCALE = 2;

export function calculateOutputScale(
  viewportWidth: number,
  viewportHeight: number,
  dpr: number = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
): number {
  const maxDim = 4096;
  let scale = Math.min(dpr, MAX_OUTPUT_SCALE);
  const maxMeasured = Math.max(viewportWidth, viewportHeight);
  if (maxMeasured * scale > maxDim && maxMeasured > 0) {
    scale = maxDim / maxMeasured;
  }
  return scale;
}

/** Aggregate active in-flight render pixels cap (64 megapixels, ~256MB uncompressed RGBA) */
export const MAX_CONCURRENT_PIXELS = 64 * 1024 * 1024;
let activeRenderPixels = 0;
// Canvas bitmaps remain allocated after a render completes (the visible page
// intentionally retains its last bitmap, and staging canvases overlap it
// during a swap). Keep those allocations in the same aggregate budget.
let retainedCanvasPixels = 0;
let reservedSwapPixels = 0;
interface CanvasAllocation { pixels: number; lastUsed: number; onEvicted?: () => void; }
const canvasAllocations = new Map<HTMLCanvasElement, CanvasAllocation>();
const canvasEvictionCallbacks = new WeakMap<HTMLCanvasElement, () => void>();
const activeCanvasSet = new WeakSet<HTMLCanvasElement>();

export function getActiveRenderPixels(): number {
  return activeRenderPixels;
}

export function resetActiveRenderPixels(): void {
  activeRenderPixels = 0;
  retainedCanvasPixels = 0;
  reservedSwapPixels = 0;
  canvasAllocations.clear();
}

export function setActiveRenderPixels(pixels: number): void {
  activeRenderPixels = Math.max(0, pixels);
}

export function getRetainedCanvasPixels(): number {
  return retainedCanvasPixels;
}

export function getReservedSwapPixels(): number {
  return reservedSwapPixels;
}

function getCanvasPixels(canvas: HTMLCanvasElement): number {
  return canvasAllocations.get(canvas)?.pixels ?? 0;
}

function setCanvasPixels(canvas: HTMLCanvasElement, pixels: number): void {
  const next = Math.max(0, pixels);
  retainedCanvasPixels += next - getCanvasPixels(canvas);
  if (next > 0) {
    const allocation = canvasAllocations.get(canvas);
    canvasAllocations.set(canvas, { pixels: next, lastUsed: Date.now(), onEvicted: allocation?.onEvicted ?? canvasEvictionCallbacks.get(canvas) });
  } else canvasAllocations.delete(canvas);
}

/** Lets a component request a rerender if its retained bitmap is evicted. */
export function registerCanvasEviction(canvas: HTMLCanvasElement, onEvicted: () => void): void {
  canvasEvictionCallbacks.set(canvas, onEvicted);
  const allocation = canvasAllocations.get(canvas);
  if (allocation) allocation.onEvicted = onEvicted;
}

export function unregisterCanvasEviction(canvas: HTMLCanvasElement): void {
  canvasEvictionCallbacks.delete(canvas);
}

function evictOldestCanvas(exclude: HTMLCanvasElement, secondExclude?: HTMLCanvasElement): boolean {
  let candidate: HTMLCanvasElement | null = null;
  let oldest = Infinity;
  for (const [canvas, allocation] of canvasAllocations) {
    if (canvas === exclude || canvas === secondExclude || activeCanvasSet.has(canvas)) continue;
    if (allocation.lastUsed < oldest) {
      oldest = allocation.lastUsed;
      candidate = canvas;
    }
  }
  if (!candidate) return false;
  const callback = canvasAllocations.get(candidate)?.onEvicted;
  setCanvasPixels(candidate, 0);
  candidate.width = 0;
  candidate.height = 0;
  callback?.();
  return true;
}

/** Releases accounting for a canvas whose backing bitmap is being discarded. */
export function releaseCanvasPixels(canvas: HTMLCanvasElement): void {
  setCanvasPixels(canvas, 0);
}

/** Transfers a completed staging bitmap to the retained visible canvas. */
export function adoptCanvasPixels(source: HTMLCanvasElement, target: HTMLCanvasElement): void {
  const pixels = getCanvasPixels(source);
  setCanvasPixels(target, pixels);
  setCanvasPixels(source, 0);
}

/** Bound the number of parsed documents held in memory at once. */
const MAX_CACHED_DOCUMENTS = 3;

export interface LoadedPdfInfo {
  doc: pdfjsLib.PDFDocumentProxy;
  numPages: number;
  outline: OutlineItem[];
  /** Printed page labels that differ from the physical number (FR-8.1). */
  pageLabels?: Record<number, PageLabelMapping>;
}

export interface PdfPageBaseSize {
  width: number;
  height: number;
  rotate?: number;
}

interface CachedPdfEntry {
  doc: pdfjsLib.PDFDocumentProxy;
  loadingTask: pdfjsLib.PDFDocumentLoadingTask;
  outline: OutlineItem[];
  pageLabels?: Record<number, PageLabelMapping>;
  pageTextCache: Map<number, string>;
  pageItemsCache: Map<number, PDFTextItem[]>;
  pageSizeCache: Map<number, PdfPageBaseSize>;
  lastUsed: number;
}

const pdfDocCache = new Map<string, CachedPdfEntry>();

function evictDocumentCacheIfNeeded(): void {
  if (pdfDocCache.size <= MAX_CACHED_DOCUMENTS) return;
  let oldestKey: string | null = null;
  let oldestUse = Infinity;
  for (const [key, entry] of pdfDocCache) {
    if (entry.lastUsed < oldestUse) {
      oldestUse = entry.lastUsed;
      oldestKey = key;
    }
  }
  if (oldestKey !== null) {
    const entry = pdfDocCache.get(oldestKey);
    pdfDocCache.delete(oldestKey);
    // destroy() lives on the loading task in pdf.js v6; it tears down the
    // worker transport and the document.
    entry?.loadingTask.destroy().catch(() => {});
  }
}

export class PdfPasswordError extends Error {
  readonly code: 'need_password' | 'incorrect_password';

  constructor(code: 'need_password' | 'incorrect_password', message?: string) {
    super(message ?? (code === 'incorrect_password' ? 'Incorrect PDF password' : 'PDF requires a password'));
    this.name = 'PdfPasswordError';
    this.code = code;
  }
}

/**
 * Builds the enforced pdf.js load parameters. Kept pure and exported so the
 * security posture (R0.7 / FR-8.8) is unit-testable without a DOM.
 */
export interface PdfJsLoadConfig {
  data: Uint8Array;
  disableScripting: true;
  isEvalSupported: false;
  cMapUrl: string;
  cMapPacked: boolean;
  standardFontDataUrl: string;
  password?: string;
}

export function buildPdfJsLoadConfig(
  data: Uint8Array,
  assetBaseUrl: string = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/',
  password?: string
): PdfJsLoadConfig {
  const base = assetBaseUrl.endsWith('/') ? assetBaseUrl : `${assetBaseUrl}/`;
  return {
    data,
    disableScripting: true,
    isEvalSupported: false,
    cMapUrl: `${base}pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
    ...(password !== undefined && password !== '' ? { password } : {}),
  };
}

async function fetchPdfBytes(documentId: string, openGeneration: number): Promise<Uint8Array> {
  // The Rust command returns tauri::ipc::Response (raw bytes), which the
  // webview receives as an ArrayBuffer. The number[] branch is a defensive
  // fallback for IPC paths that JSON-serialize (and for tests).
  const raw = await invoke<ArrayBuffer | number[]>('db_get_pdf_bytes', { documentId, openGeneration });
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return new Uint8Array(raw as number[]);
}

/**
 * Loads and parses a PDF document. Resolves as soon as the document is ready
 * to render its first page — page text extraction is deliberately NOT part of
 * this path (see extractPdfPageTexts).
 */
export async function loadPdfDocument(
  documentId: string,
  openGeneration = 0,
  password?: string
): Promise<LoadedPdfInfo | null> {
  const cacheKey = `${documentId}:${openGeneration}`;
  const cached = pdfDocCache.get(cacheKey);
  if (cached) {
    cached.lastUsed = Date.now();
    return { doc: cached.doc, numPages: cached.doc.numPages, outline: cached.outline, pageLabels: cached.pageLabels };
  }

  try {
    let uint8: Uint8Array;
    try {
      uint8 = await fetchPdfBytes(documentId, openGeneration);
    } catch {
      // Backend IPC unavailable (tests, browser dev preview) or file rejected.
      return null;
    }

    const loadingTask = pdfjsLib.getDocument(buildPdfJsLoadConfig(uint8, undefined, password));
    const doc = await loadingTask.promise;
    const outline = await extractOutline(doc);
    const pageLabels = await readPageLabels(doc);

    pdfDocCache.set(cacheKey, {
      doc,
      loadingTask,
      outline,
      pageLabels,
      pageTextCache: new Map(),
      pageItemsCache: new Map(),
      pageSizeCache: new Map(),
      lastUsed: Date.now(),
    });
    evictDocumentCacheIfNeeded();

    return { doc, numPages: doc.numPages, outline, pageLabels };
  } catch (err) {
    if (err instanceof Error && err.name === 'PasswordException') {
      const errCode = (err as { code?: number }).code;
      const reason = errCode === 2 ? 'incorrect_password' : 'need_password';
      throw new PdfPasswordError(reason, err.message);
    }
    console.error('Failed to load PDF with pdfjs-dist:', err);
    return null;
  }
}

/** Drops a cached document and its derived caches (e.g. after re-import). */
export function evictPdfDocument(filepath: string): void {
  for (const [key, entry] of pdfDocCache) {
    if (key === filepath || key.startsWith(`${filepath}:`)) {
      pdfDocCache.delete(key);
      entry.loadingTask.destroy().catch(() => {});
    }
  }
}

function findCacheEntry(
  doc: pdfjsLib.PDFDocumentProxy
): CachedPdfEntry | undefined {
  for (const entry of pdfDocCache.values()) {
    if (entry.doc === doc) return entry;
  }
  return undefined;
}

/**
 * Natural (unrotated-by-user) page size at scale 1, including the page's own
 * /Rotate. Cached per page; used for fit math and virtualization estimates.
 */
export async function getPdfPageBaseSize(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number
): Promise<PdfPageBaseSize | null> {
  if (pageNumber < 1 || pageNumber > doc.numPages) return null;
  const entry = findCacheEntry(doc);
  const cached = entry?.pageSizeCache.get(pageNumber);
  if (cached) return cached;
  try {
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const size = { width: viewport.width, height: viewport.height, rotate: page.rotate };
    entry?.pageSizeCache.set(pageNumber, size);
    return size;
  } catch {
    return null;
  }
}

/**
 * Task 3.6 (FR-9.9): page provider interface for embedded-annotation mapping,
 * kept narrow so the mapper is unit-testable with a fake page in Node while
 * the real pdf.js page satisfies it structurally.
 */
export interface EmbeddedAnnotationPageLike {
  getAnnotations(): Promise<Array<Record<string, unknown>>>;
  /** Media box in PDF space: [minX, minY, maxX, maxY]. */
  view: number[];
  /** The page's own /Rotate value. */
  rotate: number;
}

/** Maps one pdf.js page object's annotations into ParsedEmbeddedAnnotation[]. */
export async function mapPdfPageEmbeddedAnnotations(
  page: EmbeddedAnnotationPageLike,
  pageIndex: number
): Promise<ParsedEmbeddedAnnotation[]> {
  const raw = await page.getAnnotations();
  const view = page.view ?? [0, 0, 0, 0];
  const mediaWidth = Math.max(1, view[2] - view[0]);
  const mediaHeight = Math.max(1, view[3] - view[1]);
  const rotate = page.rotate ?? 0;
  const out: ParsedEmbeddedAnnotation[] = [];
  for (const item of raw) {
    const mapped = mapPdfJsAnnotationData(
      item,
      { mediaWidth, mediaHeight, rotate, mediaX: view[0], mediaY: view[1], pageIndex }
    );
    if (mapped) out.push(mapped);
  }
  return out;
}

/**
 * Embedded (PDF-born) annotations for one page (task 3.6, FR-9.9). Never
 * throws — malformed annotation dictionaries degrade to an empty list.
 */
export async function getPdfPageEmbeddedAnnotations(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number
): Promise<ParsedEmbeddedAnnotation[]> {
  if (pageNumber < 1 || pageNumber > doc.numPages) return [];
  try {
    const page = await doc.getPage(pageNumber);
    return await mapPdfPageEmbeddedAnnotations(page as unknown as EmbeddedAnnotationPageLike, pageNumber - 1);
  } catch {
    return [];
  }
}

/**
 * Raw text items for a page (cached). Feeds the FR-8.4 copy-confidence
 * analysis so the warning reflects the real page, not placeholder data.
 */
export async function getPdfPageTextItems(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  throwOnError = false,
  cacheResult = true,
): Promise<PDFTextItem[]> {
  if (pageNumber < 1 || pageNumber > doc.numPages) return [];
  const entry = findCacheEntry(doc);
  const cached = cacheResult ? entry?.pageItemsCache.get(pageNumber) : undefined;
  if (cached) return cached;
  try {
    const page = await doc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const items: PDFTextItem[] = [];
    for (const item of textContent.items) {
      // TextContent items are a union of TextItem and TextMarkedContent; only
      // TextItem carries a string. (The TextItem type is not re-exported from
      // the pdfjs-dist package entry, so the guard is structural.)
      if ('str' in item) {
        items.push({
          str: item.str,
          transform: item.transform,
          width: item.width,
          height: item.height,
          dir: item.dir,
          fontName: item.fontName,
        });
      }
    }
    if (cacheResult) {
      entry?.pageItemsCache.set(pageNumber, items);
      entry?.pageTextCache.set(pageNumber, items.map((it) => it.str).join(' '));
    }
    return items;
  } catch (error) {
    if (throwOnError) throw error;
    return [];
  }
}

/** Joined text for a single page (cached). */
export async function getPdfPageText(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  throwOnError = false,
  cacheResult = true,
): Promise<string> {
  const entry = findCacheEntry(doc);
  const cached = cacheResult ? entry?.pageTextCache.get(pageNumber) : undefined;
  if (cached !== undefined) return cached;
  const items = await getPdfPageTextItems(doc, pageNumber, throwOnError, cacheResult);
  return items.map((it) => it.str).join(' ');
}

export interface ExtractPagesOptions {
  /** AbortSignal for clean cancellation (job framework cancel path). */
  signal?: AbortSignal;
  /** Called with the count of pages processed so far (throttled by page). */
  onProgress?: (processedPages: number, totalPages: number) => void;
  /** Reading position to prioritize (visible page ± window first). */
  prioritizeFromPage?: number;
  /** Yield to the event loop every N pages so rendering stays responsive. */
  yieldEveryPages?: number;
  /** Pages already hydrated from the versioned persistent cache. */
  skipPageNumbers?: ReadonlySet<number>;
  /** Publishes one completed page immediately; may await durable storage. */
  onPage?: (page: PageTextContent) => void | Promise<void>;
  /**
   * Retain extracted page text in the returned result. Disable this for
   * streaming consumers that persist `onPage` values as they arrive, so a
   * large document does not also keep a second full-document text array.
   * Defaults to true for callers that consume `result.pages`.
   */
  retainPages?: boolean;
  /**
   * Populate the viewer's per-page text caches during extraction. Disable for
   * full-document durable indexing; visible-page viewer calls still cache by
   * default. This avoids retaining both text items and joined text for every
   * page of a large PDF after the batch has been persisted.
   */
  cacheExtractedPages?: boolean;
  /** Reports page-local extraction failures without aborting the document job. */
  onPageError?: (pageNumber: number, error: unknown) => void;
  /** Optional callback to check if extraction should pause temporarily (e.g. during active user scroll). */
  shouldPause?: () => boolean;
  /** Optional dynamic page provider allowing run-time reprioritization during reading/navigation. */
  getNextPageNumber?: () => number | null;
}

export interface ExtractPagesResult {
  pages: PageTextContent[];
  completed: boolean;
  failedPageNumbers: number[];
}

/**
 * Cancellable, prioritized full-text extraction for the background job
 * framework (FR-7.6). Pages around the reading position are extracted first;
 * the loop yields regularly so page rendering and scrolling stay responsive.
 * Partial results are returned on cancellation.
 */
export async function extractPdfPageTexts(
  doc: pdfjsLib.PDFDocumentProxy,
  options: ExtractPagesOptions = {}
): Promise<ExtractPagesResult> {
  const totalPages = doc.numPages;
  const yieldEvery = Math.max(1, options.yieldEveryPages ?? 4);
  const retainPages = options.retainPages ?? true;
  const pages: PageTextContent[] = [];
  const failedPageNumbers: number[] = [];
  let processed = options.skipPageNumbers?.size ?? 0;

  const defaultOrder = prioritizePageWindow(totalPages, options.prioritizeFromPage ?? 1, 3);
  let defaultIndex = 0;

  const fetchNextPage = (): number | null => {
    if (options.getNextPageNumber) {
      return options.getNextPageNumber();
    }
    while (defaultIndex < defaultOrder.length) {
      const p = defaultOrder[defaultIndex++];
      if (!options.skipPageNumbers?.has(p)) {
        return p;
      }
    }
    return null;
  };

  while (true) {
    if (options.signal?.aborted) {
      return { pages: sortByPage(pages), completed: false, failedPageNumbers };
    }
    if (options.shouldPause?.()) {
      while (options.shouldPause?.() && !options.signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    if (options.signal?.aborted) {
      return { pages: sortByPage(pages), completed: false, failedPageNumbers };
    }

    const pageNumber = fetchNextPage();
    if (pageNumber === null) break;

    if (options.skipPageNumbers?.has(pageNumber)) continue;

    let text = '';
    try {
      text = await getPdfPageText(doc, pageNumber, true, options.cacheExtractedPages ?? true);
    } catch (error) {
      failedPageNumbers.push(pageNumber);
      options.onPageError?.(pageNumber, error);
      processed++;
      options.onProgress?.(processed, totalPages);
      if (processed % yieldEvery === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      continue;
    }
    const page = { pageNumber, text };
    if (retainPages) pages.push(page);
    await options.onPage?.(page);
    processed++;
    options.onProgress?.(processed, totalPages);
    if (processed % yieldEvery === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return { pages: sortByPage(pages), completed: true, failedPageNumbers };
}

function sortByPage(pages: PageTextContent[]): PageTextContent[] {
  return pages.sort((a, b) => a.pageNumber - b.pageNumber);
}

interface ActivePageWork {
  renderTask: pdfjsLib.RenderTask | null;
  textLayer: pdfjsLib.TextLayer | null;
  completion: Promise<void>;
  cancelled?: boolean;
}

// pdf.js throws if a canvas is rendered to while a previous render on the
// same canvas is still in flight; track and cancel per-canvas work so zoom /
// page changes never trip "Cannot use same canvas during multiple render()".
const activeCanvasWork = new WeakMap<HTMLCanvasElement, ActivePageWork>();

/** Cancels any in-flight render/text-layer work bound to a canvas. */
export function cancelCanvasRender(canvas: HTMLCanvasElement): void {
  const work = activeCanvasWork.get(canvas);
  if (work) {
    work.cancelled = true;
    work.renderTask?.cancel();
    work.textLayer?.cancel();
  }
}

async function cancelAndAwaitCanvasRender(canvas: HTMLCanvasElement): Promise<void> {
  const previous = activeCanvasWork.get(canvas);
  if (!previous) return;
  previous.cancelled = true;
  previous.renderTask?.cancel();
  previous.textLayer?.cancel();
  await previous.completion.catch(() => undefined);
}

export type RenderPageResult =
  | { bitmap: 'rendered'; textLayer: 'rendered' | 'failed' | 'cancelled' | 'not_requested'; dimensions: { width: number; height: number; rotate?: number }; errorCategory?: 'text_layer' }
  | { bitmap: 'failed'; textLayer: 'not_started'; dimensions: null; errorCategory: 'bitmap'; message: string }
  | { bitmap: 'cancelled'; textLayer: 'not_started' | 'cancelled'; dimensions: null; errorCategory: 'cancelled' };

export interface RenderPageParams {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  canvas: HTMLCanvasElement;
  /** pdf.js viewport scale — the single source of zoom truth. */
  scale: number;
  /** User rotation applied on top of the page's own /Rotate. */
  rotation?: 0 | 90 | 180 | 270;
  /** When provided, a selectable transparent text layer is rendered into it. */
  textLayerContainer?: HTMLElement;
  /** Invoked as soon as the canvas bitmap render finishes, unblocking first-pixel paint before text layer mounts. */
  onBitmapRendered?: (dimensions: { width: number; height: number; rotate: number }) => void;
  /** Visible target that will retain a second copy during the staging swap. */
  swapTarget?: HTMLCanvasElement;
  /** Multiplier applied after normal density calculation under pressure. */
  densityMultiplier?: number;
}

/**
 * Renders a page onto a canvas at the given viewport scale, at device pixel
 * ratio for sharpness, with an optional selectable text layer.
 * Returns the CSS-pixel dimensions of the rendered page.
 */
export async function renderPdfPageToCanvas(
  params: RenderPageParams
): Promise<RenderPageResult> {
  const { pdfDoc, pageNumber, canvas, scale, rotation = 0, textLayerContainer, onBitmapRendered, swapTarget, densityMultiplier = 1 } = params;

  if (pageNumber < 1 || pageNumber > pdfDoc.numPages) {
    return { bitmap: 'failed', textLayer: 'not_started', dimensions: null, errorCategory: 'bitmap', message: 'Page is outside the document.' };
  }

  await cancelAndAwaitCanvasRender(canvas);
  let resolveCompletion!: () => void;
  const completion = new Promise<void>((resolve) => { resolveCompletion = resolve; });
  const work: ActivePageWork = { renderTask: null, textLayer: null, completion };
  activeCanvasWork.set(canvas, work);
  activeCanvasSet.add(canvas);
  let reservedSwap = 0;

  try {
    const page = await pdfDoc.getPage(pageNumber);
    // pdf.js takes `rotation` as the total, so the page's own must be included.
    const viewport = page.getViewport({ scale, rotation: effectiveRotation(page.rotate, rotation) });

    const outputScale = calculateOutputScale(viewport.width, viewport.height) * densityMultiplier;

    const context = canvas.getContext('2d');
    if (!context) return { bitmap: 'failed', textLayer: 'not_started', dimensions: null, errorCategory: 'bitmap', message: 'Canvas is unavailable.' };

    const scaledWidth = Math.max(1, Math.floor(viewport.width * outputScale));
    const scaledHeight = Math.max(1, Math.floor(viewport.height * outputScale));
    const pixelCost = scaledWidth * scaledHeight;
    const previousCanvasPixels = getCanvasPixels(canvas);
    const swapHeadroom = swapTarget && swapTarget !== canvas ? pixelCost : 0;
    // Wait before assigning width/height: assigning either dimension allocates
    // the backing store immediately, so doing it first defeats the budget.
    while (activeRenderPixels + retainedCanvasPixels + reservedSwapPixels - previousCanvasPixels + pixelCost + swapHeadroom > MAX_CONCURRENT_PIXELS) {
      if (work.cancelled) {
        return { bitmap: 'cancelled', textLayer: 'cancelled', dimensions: null, errorCategory: 'cancelled' };
      }
      if (activeRenderPixels === 0 && evictOldestCanvas(canvas, swapTarget)) continue;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (work.cancelled) {
      return { bitmap: 'cancelled', textLayer: 'cancelled', dimensions: null, errorCategory: 'cancelled' };
    }
    if (swapHeadroom > 0) reservedSwapPixels += swapHeadroom;
    reservedSwap = swapHeadroom;
    canvas.width = 0;
    canvas.height = 0;
    canvas.width = scaledWidth;
    canvas.height = scaledHeight;
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    setCanvasPixels(canvas, pixelCost);
    // The canvas backing store is already accounted for by canvasPixels; do
    // not also charge it to activeRenderPixels.

    const renderTask = page.render({
      canvasContext: context,
      viewport,
      canvas,
      ...(outputScale !== 1
        ? { transform: [outputScale, 0, 0, outputScale, 0, 0] }
        : {}),
    });
    work.renderTask = renderTask;
    await renderTask.promise;

    if (work.cancelled) {
      return { bitmap: 'cancelled', textLayer: 'cancelled', dimensions: null, errorCategory: 'cancelled' };
    }

    if (onBitmapRendered) {
      onBitmapRendered({ width: viewport.width, height: viewport.height, rotate: page.rotate });
    }

    let textLayerStatus: 'rendered' | 'failed' | 'cancelled' | 'not_requested' = 'not_requested';
    if (textLayerContainer) {
      if (work.cancelled) {
        return { bitmap: 'cancelled', textLayer: 'cancelled', dimensions: null, errorCategory: 'cancelled' };
      }
      try {
        textLayerContainer.replaceChildren();
        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: page.streamTextContent(),
          container: textLayerContainer,
          viewport,
        });
        work.textLayer = textLayer;
        await textLayer.render();
        textLayerStatus = 'rendered';
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        textLayerStatus = name === 'AbortException' || name === 'RenderingCancelledException' ? 'cancelled' : 'failed';
        if (textLayerStatus === 'failed') console.error(`Failed to render text layer for page ${pageNumber}:`, err);
      }
    }

    return {
      bitmap: 'rendered',
      textLayer: textLayerStatus,
      dimensions: { width: viewport.width, height: viewport.height, rotate: page.rotate },
      ...(textLayerStatus === 'failed' ? { errorCategory: 'text_layer' as const } : {}),
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'RenderingCancelledException') {
      return { bitmap: 'cancelled', textLayer: 'not_started', dimensions: null, errorCategory: 'cancelled' };
    }
    console.error(`Failed to render page ${pageNumber}:`, err);
    return { bitmap: 'failed', textLayer: 'not_started', dimensions: null, errorCategory: 'bitmap', message: err instanceof Error ? err.message : String(err) };
  } finally {
    if (reservedSwap > 0) {
      reservedSwapPixels = Math.max(0, reservedSwapPixels - reservedSwap);
      reservedSwap = 0;
    }
    resolveCompletion();
    if (activeCanvasWork.get(canvas) === work) {
      activeCanvasWork.delete(canvas);
      activeCanvasSet.delete(canvas);
    }
  }
}

/** The document's /PageLabels, or nothing when they only repeat the page numbers. */
export async function readPageLabels(
  doc: pdfjsLib.PDFDocumentProxy
): Promise<Record<number, PageLabelMapping> | undefined> {
  try {
    const labels = await doc.getPageLabels();
    const mapped: Record<number, PageLabelMapping> = {};
    labels?.forEach((label, index) => {
      const text = label.trim();
      if (text && text !== String(index + 1)) mapped[index + 1] = { customLabel: text };
    });
    return Object.keys(mapped).length > 0 ? mapped : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Recursively parses PDF outline nodes into OutlineItem structure.
 */
async function extractOutline(doc: pdfjsLib.PDFDocumentProxy): Promise<OutlineItem[]> {
  try {
    const rawOutline = await doc.getOutline();
    if (!rawOutline) return [];
    return parsePdfJsOutlineNodes(rawOutline);
  } catch {
    return [];
  }
}

function parsePdfJsOutlineNodes(nodes: Array<Record<string, unknown>>): OutlineItem[] {
  return nodes.map((node) => {
    const title = typeof node.title === 'string' ? node.title : 'Untitled';
    const dest = typeof node.dest === 'string' || Array.isArray(node.dest) ? node.dest : null;
    const rawItems = Array.isArray(node.items) ? (node.items as Array<Record<string, unknown>>) : [];
    const children = parsePdfJsOutlineNodes(rawItems);

    return {
      title,
      dest,
      items: children.length > 0 ? children : undefined,
    };
  });
}
