import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { formatExtendedPageLabel, PageLabelMapping } from '../utils/navigationUtils';
import { ThumbnailRenderer } from '../utils/thumbnailRenderer';

/** Matches .thumbnail-preview-frame. */
const FRAME = { width: 68, height: 90 };

interface ThumbnailPanelProps {
  /** The reader's open document; frames stay blank until it has loaded. */
  doc?: pdfjsLib.PDFDocumentProxy;
  totalPages: number;
  currentPage: number;
  onSelectPage: (page: number) => void;
  customPageLabels?: Record<number, PageLabelMapping>;
}

interface ThumbnailCardProps {
  page: number;
  displayLabel: string;
  physicalInfo: string;
  isActive: boolean;
  renderer: ThumbnailRenderer | null;
  near: boolean;
  register: (page: number, element: HTMLButtonElement | null) => void;
  onSelect: (page: number) => void;
}

const ThumbnailCard = memo(function ThumbnailCard({
  page, displayLabel, physicalInfo, isActive, renderer, near, register, onSelect,
}: ThumbnailCardProps) {
  const slotRef = useRef<HTMLDivElement>(null);
  const buttonRef = useCallback((element: HTMLButtonElement | null) => register(page, element), [page, register]);

  useEffect(() => {
    const slot = slotRef.current;
    if (!renderer || !near || !slot) return;
    renderer.want(page, (canvas) => slot.replaceChildren(canvas));
    return () => {
      renderer.unwant(page);
      slot.replaceChildren();
    };
  }, [renderer, near, page]);

  return (
    <button
      ref={buttonRef}
      data-page={page}
      className={`thumbnail-card ${isActive ? 'active' : ''}`}
      onClick={() => onSelect(page)}
      role="option"
      aria-selected={isActive}
      title={`Jump to page ${displayLabel} (${physicalInfo})`}
    >
      <div className="thumbnail-preview-frame">
        <div className="thumbnail-canvas-slot" ref={slotRef} aria-hidden="true" />
        <div className="thumbnail-page-number">{displayLabel}</div>
      </div>
      <span className="thumbnail-label">{physicalInfo}</span>
    </button>
  );
});

export function ThumbnailPanel({
  doc,
  totalPages,
  currentPage,
  onSelectPage,
  customPageLabels,
}: ThumbnailPanelProps) {
  const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef(new Map<number, HTMLButtonElement>());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const [nearPages, setNearPages] = useState<ReadonlySet<number>>(() => new Set<number>());
  const [renderer, setRenderer] = useState<ThumbnailRenderer | null>(null);

  // One renderer per open document; closing the panel or switching books drops it.
  useEffect(() => {
    if (!doc) return;
    const next = new ThumbnailRenderer({ doc, ...FRAME });
    setRenderer(next);
    return () => {
      next.dispose();
      setRenderer(null);
    };
  }, [doc]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => setNearPages((previous) => {
        const next = new Set(previous);
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) next.add(page);
          else next.delete(page);
        }
        return next;
      }),
      { root: scrollRef.current, rootMargin: '200px 0px' },
    );
    observerRef.current = observer;
    for (const element of cardsRef.current.values()) observer.observe(element);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  useEffect(() => {
    cardsRef.current.get(currentPage)?.scrollIntoView?.({ block: 'nearest' });
  }, [currentPage]);

  const register = useCallback((page: number, element: HTMLButtonElement | null) => {
    const previous = cardsRef.current.get(page);
    if (previous && previous !== element) observerRef.current?.unobserve(previous);
    if (!element) {
      cardsRef.current.delete(page);
      return;
    }
    cardsRef.current.set(page, element);
    observerRef.current?.observe(element);
  }, []);

  // Stable, so a new callback identity does not re-render a thousand cards.
  const selectRef = useRef(onSelectPage);
  selectRef.current = onSelectPage;
  const select = useCallback((page: number) => selectRef.current(page), []);

  return (
    <div className="thumbnail-panel-container" ref={scrollRef}>
      <div className="thumbnail-grid" role="listbox" aria-label="Page thumbnails">
        {pageNumbers.map((page) => {
          const { displayLabel, physicalInfo } = formatExtendedPageLabel(
            page,
            totalPages,
            customPageLabels
          );

          return (
            <ThumbnailCard
              key={page}
              page={page}
              displayLabel={displayLabel}
              physicalInfo={physicalInfo}
              isActive={page === currentPage}
              renderer={renderer}
              near={nearPages.has(page)}
              register={register}
              onSelect={select}
            />
          );
        })}
      </div>
    </div>
  );
}
