import { describe, expect, it } from 'vitest';
import { focusScrollPosition } from './annotationFocus';

const base = {
  pageBaseSize: { width: 600, height: 800 }, scale: 2, rotation: 0 as const,
  pageTop: 5000, pageLeft: 24, viewport: { width: 800, height: 600 },
};

describe('focusScrollPosition (FR-10.2)', () => {
  it('centres the annotation, not the top of its page', () => {
    const { top, left } = focusScrollPosition({ ...base, rects: [{ x: 0.5, y: 0.5, width: 0.25, height: 0.05 }] });
    expect(top).toBeCloseTo(5000 + 800 * 2 * 0.525 - 300);
    expect(left).toBeCloseTo(24 + 600 * 2 * 0.625 - 400);
  });

  it('centres the union of a multi-line highlight and never scrolls negative', () => {
    const rects = [{ x: 0, y: 0, width: 0.2, height: 0.01 }, { x: 0, y: 0.02, width: 0.2, height: 0.01 }];
    expect(focusScrollPosition({ ...base, pageTop: 0, rects })).toEqual({ top: 0, left: 0 });
  });

  it('falls back to the page top when there is no geometry', () => {
    expect(focusScrollPosition({ ...base, rects: [] }).top).toBe(5000);
  });
});
