// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EmbeddedAnnotationLayer } from './EmbeddedAnnotationLayer';
import { pdfRectToNormalized, type ParsedEmbeddedAnnotation } from '../utils/embeddedAnnotations';
import { pageFrame } from '../utils/viewModeUtils';

const W = 600;
const H = 800;
// A mark whose position on a /Rotate 90 page, as displayed, is (y, x).
const item: ParsedEmbeddedAnnotation = {
  sourceId: '1R', subtype: 'Highlight', pageIndex: 0, pageRotate: 90,
  rects: [pdfRectToNormalized({ x0: 60, y0: 640, x1: 210, y1: 680 }, { width: W, height: H }, 90)],
  colorRgb: null, contents: '', author: '', noRotate: false,
};

describe('overlays on a page with its own /Rotate', () => {
  afterEach(cleanup);

  it('draws embedded markup where the displayed page has it', () => {
    const frame = pageFrame({ width: H, height: W, rotate: 90 }, 0);
    const { container } = render(
      <EmbeddedAnnotationLayer pageNumber={1} items={[item]} pageBaseSize={frame.size} scale={1} rotation={frame.rotation} onOpenEmbeddedImport={() => {}} />
    );
    const { left, top, width, height } = (container.querySelector('.embedded-rect') as HTMLElement).style;
    expect([left, top, width, height].map((v) => Math.round(parseFloat(v)))).toEqual([640, 60, 40, 150]);
  });
});
