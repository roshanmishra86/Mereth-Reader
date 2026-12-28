import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { calculateVirtualWindow, computeLayoutOffsets } from '../utils/pdfUtils';
import {
  buildReaderRows,
  findRowIndexForPage,
  rotatePageSize,
  pageFrame,
  DEFAULT_PAGE_SIZE,
  ROW_GAP_PX,
  SPREAD_GAP_PX,
  LayoutMode,
  PageSize,
  ReaderRow,
  RotationAngle,
} from '../utils/viewModeUtils';
import { storedPageRects } from '../utils/annotationAnchor';
import { PdfPageCanvas } from './PdfPageCanvas';
import { AnnotationRecord, PaletteEntry } from '../utils/annotationTypes';
import { ParsedEmbeddedAnnotation } from '../utils/embeddedAnnotations';
import { AnnotationAssetVisual } from './PageAnnotationLayer';
import { focusScrollPosition, type SourceFocus } from '../utils/annotationFocus';

interface ReaderCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  totalPages: number;
  layoutMode: LayoutMode;
  /** Effective viewport scale (fit modes already resolved by the parent). */
  scale: number;
  rotation: RotationAngle;
  currentPage: number;
  /** Session-restored scroll offset, applied once on mount. */
  initialScrollTop: number;
  /** Page navigation command from toolbar/outline/search (nonce re-fires). */
  scrollToPageRequest: { page: number; nonce: number } | null;
  /** Scroll-driven page changes (no navigation-history side effects). */
  onPageVisible: (page: number) => void;
  /** Viewport size for fit-width / fit-page computation in the parent. */
  onViewportChange: (size: { width: number; height: number }) => void;
  /** Natural size (scale 1, user-rotation removed) of each rendered page. */
  onPageSizeMeasured: (pageNumber: number, baseSize: PageSize) => void;
  onScrollPositionChange: (scrollTop: number) => void;
  onFirstPagePaint?: () => void;
  onCopySelection?: () => void;
  // Task 3.4 durable annotation overlays (FR-9.4)
  annotationsByPage?: Map<number, AnnotationRecord[]>;
  annotationAssets?: Record<string, AnnotationAssetVisual>;
  selectedAnnotationId?: string | null;
  /** User's semantic palette (FR-9.3). */
  palette?: PaletteEntry[];
  onSelectAnnotation?: (id: string) => void;
  // Task 3.6 embedded (PDF-born) annotations (FR-9.9)
  embeddedByPage?: Map<number, ParsedEmbeddedAnnotation[]>;
  onOpenEmbeddedImport?: () => void;
  onNavigateLink?: (pageNumber: number) => void;
  onExternalLink?: (url: string) => void;
  /** Centre and briefly emphasize this annotation (FR-10.2). */
  focusRequest?: SourceFocus | null;
  onFocusHandled?: () => void;
}

/** How long a followed annotation stays emphasized. */
export const FOCUS_EMPHASIS_MS = 2400;

/** How long the layout must hold still before a jump counts as applied. */
export const FOCUS_SETTLE_MS = 500;

interface RowLayout {
  leftPage: number;
  rightPage?: number;
  top: number;
  height: number;
  width: number;
}

/**
 * Virtualized, scrollable PDF canvas.
 *
 * - single: the current page alone; the container pans when zoomed in.
 * - continuous: every page in one vertical scroll, rendered in a
 *   visible ± buffer window (calculateVirtualWindow) so a 400-page document
 *   never materializes 400 canvases.
 * - facing: cover page solo, then two-page spreads with the mockup's 2px
 *   divider gap, scrolled continuously (mockup: "Continuous scroll · spreads
 *   252–253, 254–255").
 *
 * Scroll position derives the current page; toolbar/outline/search navigation
 * issues explicit scroll commands. There is no CSS transform zoom anywhere —
 * layout, scroll offsets, and selection coordinates always agree.
 */
export function ReaderCanvas(props: ReaderCanvasProps) {
  const {
    doc,
    totalPages,
    layoutMode,
    scale,
    rotation,
    currentPage,
    initialScrollTop,
    scrollToPageRequest,
    onPageVisible,
    onViewportChange,
    onPageSizeMeasured,
    onScrollPositionChange,
    onFirstPagePaint,
    onCopySelection,
    annotationsByPage,
    annotationAssets,
    selectedAnnotationId,
    palette,
    onSelectAnnotation,
    embeddedByPage,
    onOpenEmbeddedImport,
    onNavigateLink,
    onExternalLink,
    focusRequest,
    onFocusHandled,
  } = props;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef(0);
  // Offset left by the last programmatic scroll. While the view is still there,
  // the current page is the one navigated to, not the one at the top.
  const pinnedTopRef = useRef<number | null>(null);
  const scrollToTop = useCallback((el: HTMLElement, top: number) => {
    el.scrollTop = top;
    pinnedTopRef.current = el.scrollTop; // as clamped by the browser
  }, []);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const firstPaintReportedRef = useRef(false);

  // Natural page sizes measured from actual renders; estimates fill the rest.
  const baseSizesRef = useRef<Map<number, PageSize>>(new Map());
  const [sizesVersion, setSizesVersion] = useState(0);
  const anchorRef = useRef<{ page: number; percentDown: number } | null>(null);

  const currentPageRef = useRef(currentPage);
  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  // Mount-time capture for one-shot session restore.
  const mountPageRef = useRef(currentPage);
  const didRestoreRef = useRef(false);
  // An explicit navigation command (toolbar/outline/search/deep link) always
  // wins over restoring the saved scroll position — even when it arrives (or
  // is already present) before the restore effect's gate opens, as happens
  // with an OS "Open with" / mereth:// deep link racing session restore.
  const explicitNavRequestRef = useRef(scrollToPageRequest !== null);

  const onPageSizeMeasuredRef = useRef(onPageSizeMeasured);
  useEffect(() => {
    onPageSizeMeasuredRef.current = onPageSizeMeasured;
  });

  const onFirstPagePaintRef = useRef(onFirstPagePaint);
  useEffect(() => {
    onFirstPagePaintRef.current = onFirstPagePaint;
  });

  const onPageVisibleRef = useRef(onPageVisible);
  useEffect(() => {
    onPageVisibleRef.current = onPageVisible;
  });

  const onFocusHandledRef = useRef(onFocusHandled);
  useEffect(() => {
    onFocusHandledRef.current = onFocusHandled;
  });

  const onScrollPositionChangeRef = useRef(onScrollPositionChange);
  useEffect(() => {
    onScrollPositionChangeRef.current = onScrollPositionChange;
  });

  // Viewport measurement (fit math + virtualization window).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const report = () => {
      const size = { width: el.clientWidth, height: el.clientHeight };
      setViewportSize(size);
      onViewportChange(size);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onViewportChange]);

  const rows = useMemo<ReaderRow[]>(() => {
    if (layoutMode === 'single') {
      return [{ rowIndex: 0, leftPage: currentPage }];
    }
    return buildReaderRows(layoutMode, totalPages);
  }, [layoutMode, totalPages, currentPage]);

  const representativeSize = useMemo(() => {
    const sizes = baseSizesRef.current;
    return sizes.get(1) ?? sizes.values().next().value ?? DEFAULT_PAGE_SIZE;
    // sizesVersion re-runs this memo as measurements arrive.
  }, [sizesVersion]);

  const rowLayouts = useMemo((): RowLayout[] => {
    let top = 0;
    return rows.map((row) => {
      const leftBase = baseSizesRef.current.get(row.leftPage) ?? representativeSize;
      const rightBase = row.rightPage
        ? baseSizesRef.current.get(row.rightPage) ?? representativeSize
        : undefined;
      const left = rotatePageSize(leftBase, rotation);
      const right = rightBase ? rotatePageSize(rightBase, rotation) : undefined;

      const height =
        scale * (right ? Math.max(left.height, right.height) : left.height);
      const width =
        scale * (right ? left.width + SPREAD_GAP_PX + right.width : left.width);

      const layout: RowLayout = {
        leftPage: row.leftPage,
        rightPage: row.rightPage,
        top,
        height,
        width,
      };
      top += height + ROW_GAP_PX;
      return layout;
    });
  }, [rows, representativeSize, rotation, scale, sizesVersion]);

  const totalHeight = useMemo(
    () => (rowLayouts.length > 0 ? rowLayouts[rowLayouts.length - 1].top + rowLayouts[rowLayouts.length - 1].height : 0),
    [rowLayouts]
  );
  const maxRowWidth = useMemo(
    () => rowLayouts.reduce((max, row) => Math.max(max, row.width), 0),
    [rowLayouts]
  );

  const rowHeights = useMemo(() => rowLayouts.map((row) => row.height), [rowLayouts]);
  const rowOffsets = useMemo(() => computeLayoutOffsets(rowHeights, ROW_GAP_PX), [rowHeights]);

  const window_ = useMemo(
    () =>
      calculateVirtualWindow(
        scrollTop,
        viewportSize.height,
        rowHeights,
        ROW_GAP_PX,
        layoutMode === 'single' ? 0 : 2,
        rowOffsets
      ),
    [scrollTop, viewportSize.height, rowHeights, layoutMode, rowOffsets]
  );

  // rAF-throttled scroll handling: window recompute + page sync + persist.
  const handleScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = scrollRef.current;
      if (!el) return;
      const top = el.scrollTop;
      setScrollTop(top);
      onScrollPositionChangeRef.current(top);

      const pinned = pinnedTopRef.current;
      if (pinned !== null) {
        // Shrinking content can pull the offset back to the new end.
        const end = el.scrollHeight - el.clientHeight;
        if (Math.abs(top - pinned) <= 1 || (pinned > top && Math.abs(top - end) <= 1)) return;
        pinnedTopRef.current = null;
        onFocusHandledRef.current?.();
      }

      if (rowLayouts.length > 0) {
        const win = calculateVirtualWindow(top, el.clientHeight, rowHeights, ROW_GAP_PX, 0, rowOffsets);
        const firstVisible = win.visibleIndices[0] ?? 0;
        const row = rowLayouts[firstVisible];
        if (row) {
          const percentDown = Math.max(0, Math.min(1, (top - row.top) / (row.height || 1)));
          anchorRef.current = { page: row.leftPage, percentDown };
        }
        if (layoutMode !== 'single') {
          const page = row?.leftPage ?? 1;
          if (page !== currentPageRef.current) {
            onPageVisibleRef.current(page);
          }
        }
      }
    });
  }, [layoutMode, rowLayouts, rowHeights]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  const lastHandledNavNonceRef = useRef<number | null>(null);

  // Rows are centred in the widest one, so with mixed page sizes a page that
  // fits can still sit partly outside the view.
  const centerIfFits = (el: HTMLElement, rowWidth: number) => {
    if (rowWidth <= el.clientWidth) el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
  };

  // Maintain reading position anchor across zoom and rotation changes
  useEffect(() => {
    const hasPendingNav =
      scrollToPageRequest !== null && scrollToPageRequest.nonce !== lastHandledNavNonceRef.current;
    if (!anchorRef.current || hasPendingNav) return;
    const el = scrollRef.current;
    if (!el || rowLayouts.length === 0) return;
    const targetRow =
      rowLayouts.find(
        (r) => r.leftPage === anchorRef.current!.page || r.rightPage === anchorRef.current!.page
      ) ?? rowLayouts[0];
    if (targetRow) {
      const nextTop = targetRow.top + anchorRef.current.percentDown * targetRow.height;
      scrollToTop(el, nextTop);
      centerIfFits(el, targetRow.width);
      setScrollTop(nextTop);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale, rotation]);

  // Explicit navigation (toolbar page input, outline, search match, deep link).
  useEffect(() => {
    if (!scrollToPageRequest) return;
    explicitNavRequestRef.current = true;
    const el = scrollRef.current;
    if (!el || rowLayouts.length === 0) return;
    lastHandledNavNonceRef.current = scrollToPageRequest.nonce;
    const rowIndex = findRowIndexForPage(
      rowLayouts.map((row, index) => ({ rowIndex: index, leftPage: row.leftPage, rightPage: row.rightPage })),
      scrollToPageRequest.page
    );
    const target = rowLayouts[rowIndex];
    if (target) {
      scrollToTop(el, Math.max(0, target.top - 8));
      centerIfFits(el, target.width);
      setScrollTop(el.scrollTop);
      anchorRef.current = { page: scrollToPageRequest.page, percentDown: 0 };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToPageRequest?.nonce]);

  // One-shot session restore: scroll offset wins; otherwise honor the
  // restored page (e.g. page 37 with a zero offset still lands on page 37).
  useEffect(() => {
    if (didRestoreRef.current) return;
    if (viewportSize.width <= 0 || sizesVersion === 0) return;
    const el = scrollRef.current;
    if (!el) return;
    didRestoreRef.current = true;

    // An explicit navigation request already claimed the scroll position —
    // restoring the saved session here would override it.
    if (explicitNavRequestRef.current) return;

    if (initialScrollTop > 0) {
      scrollToTop(el, initialScrollTop);
      setScrollTop(initialScrollTop);
    } else if (mountPageRef.current > 1 && layoutMode !== 'single') {
      const rowIndex = findRowIndexForPage(
        rowLayouts.map((row, index) => ({ rowIndex: index, leftPage: row.leftPage, rightPage: row.rightPage })),
        mountPageRef.current
      );
      const target = rowLayouts[rowIndex];
      if (target) {
        scrollToTop(el, Math.max(0, target.top - 8));
        setScrollTop(el.scrollTop);
      }
    }
  }, [viewportSize, sizesVersion, initialScrollTop, layoutMode, rowLayouts]);

  const [emphasizedId, setEmphasizedId] = useState<string | null>(null);
  useEffect(() => {
    if (!emphasizedId) return;
    const timer = window.setTimeout(() => setEmphasizedId(null), FOCUS_EMPHASIS_MS);
    return () => window.clearTimeout(timer);
  }, [emphasizedId, focusRequest?.nonce]);

  // Source link: centre the annotation. Declared after the page-navigation and
  // restore effects so it has the last word, and re-applied while pages are
  // still being measured and the fit scale follows the target page.
  useEffect(() => {
    const el = scrollRef.current;
    if (!focusRequest || !el || el.clientHeight <= 0) return;
    let found: AnnotationRecord | undefined;
    for (const list of annotationsByPage?.values() ?? []) {
      found = list.find((item) => item.id === focusRequest.annotationId);
      if (found) break;
    }
    if (!found) return;
    const page = found.page_index + 1;
    const row = rowLayouts.find((r) => r.leftPage === page || r.rightPage === page);
    if (!row) return;
    const baseOf = (n: number) => baseSizesRef.current.get(n) ?? representativeSize;
    const widthOf = (n: number) => rotatePageSize(baseOf(n), rotation).width * scale;
    const rows_ = el.querySelector<HTMLElement>('.reader-rows');
    const pageOffset = row.rightPage === page ? widthOf(row.leftPage) + SPREAD_GAP_PX : 0;
    const position = focusScrollPosition({
      rects: storedPageRects(found, baseOf(page).rotate ?? 0),
      pageBaseSize: pageFrame(baseOf(page), rotation).size,
      scale,
      rotation: pageFrame(baseOf(page), rotation).rotation,
      pageTop: (rows_?.offsetTop ?? 0) + row.top,
      pageLeft: (rows_?.offsetLeft ?? 0) + (maxRowWidth - row.width) / 2 + pageOffset,
      viewport: { width: el.clientWidth, height: el.clientHeight },
    });
    scrollToTop(el, position.top);
    el.scrollLeft = position.left;
    setScrollTop(position.top);
    anchorRef.current = { page: row.leftPage, percentDown: (position.top - row.top) / (row.height || 1) };
    explicitNavRequestRef.current = true;
    setEmphasizedId(found.id);
    if (!baseSizesRef.current.has(page)) return;
    // Consumed once the layout stops changing; any change restarts the wait.
    const settled = window.setTimeout(() => onFocusHandledRef.current?.(), FOCUS_SETTLE_MS);
    return () => window.clearTimeout(settled);
  }, [focusRequest?.nonce, rowLayouts, annotationsByPage, viewportSize]);

  // Measure each rendered page, converted back to its natural size at scale 1
  // (rotation swap is an involution, so re-applying it un-rotates).
  const handlePageRendered = useCallback(
    (pageNumber: number, rendered: PageSize) => {
      const base = {
        ...rotatePageSize({ width: rendered.width / scale, height: rendered.height / scale }, rotation),
        rotate: rendered.rotate,
      };
      const prev = baseSizesRef.current.get(pageNumber);
      if (
        !prev ||
        Math.abs(prev.width - base.width) > 0.5 ||
        Math.abs(prev.height - base.height) > 0.5 ||
        prev.rotate !== base.rotate
      ) {
        baseSizesRef.current.set(pageNumber, base);
        setSizesVersion((v) => v + 1);
      }
      onPageSizeMeasuredRef.current(pageNumber, base);
      if (!firstPaintReportedRef.current) {
        firstPaintReportedRef.current = true;
        onFirstPagePaintRef.current?.();
      }
    },
    [scale, rotation]
  );

  return (
    <div
      className={`reader-scroll layout-${layoutMode}`}
      ref={scrollRef}
      onScroll={handleScroll}
      onCopy={onCopySelection}
      // Once the user scrolls or clicks, stop repositioning.
      onWheel={focusRequest ? onFocusHandled : undefined}
      onPointerDown={focusRequest ? onFocusHandled : undefined}
    >
      <div
        className="reader-rows"
        style={{ height: `${totalHeight}px`, width: `${maxRowWidth}px` }}
      >
        {window_.renderIndices.map((rowIndex) => {
          const row = rowLayouts[rowIndex];
          if (!row) return null;
          return (
            <div
              key={`${row.leftPage}-${row.rightPage ?? 'solo'}`}
              className={row.rightPage ? 'reader-row spread-row' : 'reader-row'}
              style={{ top: `${row.top}px`, height: `${row.height}px`, gap: row.rightPage ? SPREAD_GAP_PX : 0 }}
            >
              <PdfPageCanvas
                doc={doc}
                pageNumber={row.leftPage}
                scale={scale}
                rotation={rotation}
                onRendered={handlePageRendered}
                annotations={annotationsByPage?.get(row.leftPage)}
                baseSize={baseSizesRef.current.get(row.leftPage) ?? representativeSize}
                annotationAssets={annotationAssets}
                selectedAnnotationId={selectedAnnotationId}
                emphasizedAnnotationId={emphasizedId}
                palette={palette}
                onSelectAnnotation={onSelectAnnotation}
                embeddedItems={embeddedByPage?.get(row.leftPage)}
                onOpenEmbeddedImport={onOpenEmbeddedImport}
                onNavigateLink={onNavigateLink}
                onExternalLink={onExternalLink}
              />
              {row.rightPage !== undefined && (
                <PdfPageCanvas
                  doc={doc}
                  pageNumber={row.rightPage}
                  scale={scale}
                  rotation={rotation}
                  onRendered={handlePageRendered}
                  annotations={annotationsByPage?.get(row.rightPage)}
                  baseSize={baseSizesRef.current.get(row.rightPage) ?? representativeSize}
                  annotationAssets={annotationAssets}
                  selectedAnnotationId={selectedAnnotationId}
                  emphasizedAnnotationId={emphasizedId}
                  palette={palette}
                  onSelectAnnotation={onSelectAnnotation}
                  embeddedItems={embeddedByPage?.get(row.rightPage)}
                  onOpenEmbeddedImport={onOpenEmbeddedImport}
                  onNavigateLink={onNavigateLink}
                  onExternalLink={onExternalLink}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
