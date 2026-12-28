/**
 * Return to source (FR-10.2): where the reader must scroll so an annotation
 * sits in the middle of the viewport.
 */
import type { NormalizedGeometry } from './annotationAnchor';
import { denormalizeGeometry } from './annotationOverlay';
import type { PageSize, RotationAngle } from './viewModeUtils';

/** A jump that has not yet been applied by the reader. */
export interface SourceFocus {
  documentId: string;
  annotationId: string;
  /** 1-based fallback page, used until the annotation record has loaded. */
  page?: number;
  nonce: number;
}

export interface FocusScrollInput {
  rects: NormalizedGeometry[];
  pageBaseSize: PageSize;
  scale: number;
  rotation: RotationAngle;
  /** Top of the page's row and the left edge of the page, inside the scroll content. */
  pageTop: number;
  pageLeft: number;
  viewport: { width: number; height: number };
}

export function focusScrollPosition(input: FocusScrollInput): { top: number; left: number } {
  const boxes = input.rects.map((rect) =>
    denormalizeGeometry(rect, {
      pageWidthPx: input.pageBaseSize.width,
      pageHeightPx: input.pageBaseSize.height,
      scale: input.scale,
      rotationDegrees: input.rotation,
    })
  );
  // A bookmark has no geometry: show the top of its page.
  if (boxes.length === 0) return { top: Math.max(0, input.pageTop), left: 0 };
  const minX = Math.min(...boxes.map((b) => b.left));
  const maxX = Math.max(...boxes.map((b) => b.left + b.width));
  const minY = Math.min(...boxes.map((b) => b.top));
  const maxY = Math.max(...boxes.map((b) => b.top + b.height));
  return {
    top: Math.max(0, input.pageTop + (minY + maxY) / 2 - input.viewport.height / 2),
    left: Math.max(0, input.pageLeft + (minX + maxX) / 2 - input.viewport.width / 2),
  };
}
