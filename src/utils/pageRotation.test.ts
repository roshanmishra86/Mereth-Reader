/**
 * Pages with their own /Rotate. Annotations are stored as fractions of the
 * page BEFORE any rotation, which is also what the reader stored while it
 * ignored /Rotate, so nothing saved earlier has to be rewritten.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib';
import { mergeSelectionRects, storedPageRects, type NormalizedGeometry } from './annotationAnchor';
import { denormalizeGeometry } from './annotationOverlay';
import { buildAnnotatedPdf } from './annotatedPdf';
import type { AnnotationRecord } from './annotationTypes';
import { classifyEmbeddedAnnotations, mapPdfJsAnnotationData, pdfRectToNormalized } from './embeddedAnnotations';
import { getPdfPageBaseSize, renderPdfPageToCanvas } from './pdfViewer';
import { effectiveRotation, pageFrame, type RotationAngle } from './viewModeUtils';

const W = 600;
const H = 800;
const ANGLES: RotationAngle[] = [0, 90, 180, 270];
// One mark in PDF user space (y up), and the same mark as the reader stores it.
const PDF_RECT = [60, 640, 210, 680];
const STORED: NormalizedGeometry = { x: 0.1, y: 0.15, width: 0.25, height: 0.05 };

// Importing pdfViewer points pdf.js at the bundled worker URL, which Node cannot load.
beforeAll(() => {
  pdfjsLib.GlobalWorkerOptions.workerSrc = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
});

async function rotatedPdf(rotate: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([W, H]).setRotation(degrees(rotate));
  return doc.save();
}

const load = async (bytes: Uint8Array) => pdfjsLib.getDocument({ data: bytes.slice() }).promise;

/** Where pdf.js itself draws PDF_RECT, as the reader should. */
async function drawnBox(rotate: number, userRotation: number, scale: number) {
  const page = await (await load(await rotatedPdf(rotate))).getPage(1);
  const viewport = page.getViewport({ scale, rotation: (rotate + userRotation) % 360 });
  const [x1, y1] = viewport.convertToViewportPoint(PDF_RECT[0], PDF_RECT[1]);
  const [x2, y2] = viewport.convertToViewportPoint(PDF_RECT[2], PDF_RECT[3]);
  return {
    left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1),
    pageWidth: viewport.width, pageHeight: viewport.height,
  };
}

const close = (actual: object, expected: object) => {
  for (const [key, value] of Object.entries(expected)) {
    expect((actual as Record<string, number>)[key], key).toBeCloseTo(value as number, 4);
  }
};

const record = (overrides: Partial<AnnotationRecord>) => ({
  id: 'a', document_id: 'd', document_version_id: 'v', annotation_type: 'highlight', page_index: 0,
  rects: [STORED], quote: 'q', comment: '', color: 'claim', deleted_at: null, provenance: 'user_authored',
  ...overrides,
}) as AnnotationRecord;

/** An import made from the same mark: stored in the page's displayed frame. */
const imported = (rotate: number) => record({
  provenance: 'deterministic_transform',
  rects: [pdfRectToNormalized({ x0: PDF_RECT[0], y0: PDF_RECT[1], x1: PDF_RECT[2], y1: PDF_RECT[3] }, { width: W, height: H }, rotate)],
});

const ascending = (...points: number[][]) => points.sort((a, b) => a[0] - b[0] || a[1] - b[1]).flat();

describe('page /Rotate', () => {
  it('adds the reader rotation to the page rotation', () => {
    expect(effectiveRotation(90, 0)).toBe(90);
    expect(effectiveRotation(270, 180)).toBe(90);
    expect(effectiveRotation(-90, 0)).toBe(270);
    expect(effectiveRotation(undefined, 90)).toBe(90);
  });

  it.each(ANGLES)('renders a /Rotate %i page with that rotation plus the reader\'s', async (rotate) => {
    for (const userRotation of ANGLES) {
      const asked: number[] = [];
      const page = {
        rotate,
        getViewport: ({ rotation = rotate }: { rotation?: number }) => { asked.push(rotation); return { width: 10, height: 10, rotation }; },
        render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
      };
      const canvas = { width: 0, height: 0, style: {}, getContext: () => ({}) } as unknown as HTMLCanvasElement;
      const result = await renderPdfPageToCanvas({
        pdfDoc: { numPages: 1, getPage: async () => page } as never, pageNumber: 1, canvas, scale: 1, rotation: userRotation,
      });
      expect(asked.at(-1)).toBe((rotate + userRotation) % 360);
      expect(result.dimensions).toMatchObject({ rotate });
    }
  });

  it('reports the page rotation with the displayed page size', async () => {
    const size = await getPdfPageBaseSize(await load(await rotatedPdf(90)), 1);
    expect(size).toEqual({ width: H, height: W, rotate: 90 });
  });

  it.each(ANGLES)('keeps earlier annotations over the same content on a /Rotate %i page', async (rotate) => {
    const displayed = rotate % 180 ? { width: H, height: W, rotate } : { width: W, height: H, rotate };
    for (const userRotation of ANGLES) {
      const expected = await drawnBox(rotate, userRotation, 1.5);
      const frame = pageFrame(displayed, userRotation);
      expect(frame.size).toEqual({ width: W, height: H });
      const transform = { pageWidthPx: frame.size.width, pageHeightPx: frame.size.height, scale: 1.5, rotationDegrees: frame.rotation };
      for (const annotation of [record({}), imported(rotate)]) {
        const [rect] = storedPageRects(annotation, rotate);
        close(denormalizeGeometry(rect, transform), { left: expected.left, top: expected.top, width: expected.width, height: expected.height });
      }

      // A new selection over the drawn mark is stored as the same rectangle.
      const pageBox = { left: 0, top: 0, right: expected.pageWidth, bottom: expected.pageHeight, width: expected.pageWidth, height: expected.pageHeight };
      const [stored] = mergeSelectionRects(
        [{ left: expected.left, top: expected.top, right: expected.left + expected.width, bottom: expected.top + expected.height }],
        pageBox, frame.rotation);
      close(stored, STORED);
    }
  });

  it.each(ANGLES)('does not call a different mark a duplicate on a /Rotate %i page', (rotate) => {
    const item = mapPdfJsAnnotationData(
      { id: '1R', subtype: 'Highlight', rect: PDF_RECT },
      { mediaWidth: W, mediaHeight: H, rotate, pageIndex: 0 })!;
    expect(item.pageRotate).toBe(rotate);
    for (const existing of [record({}), imported(rotate)]) {
      expect(classifyEmbeddedAnnotations([item], [existing])[0].status).toBe('duplicate');
    }
    const elsewhere = record({ rects: [{ x: 0.6, y: 0.7, width: 0.25, height: 0.05 }] });
    expect(classifyEmbeddedAnnotations([item], [elsewhere])[0].status).toBe('new');
  });

  it.each([
    [0, [60, 640, 210, 640]],
    [90, [210, 640, 210, 680]],
    [180, [60, 680, 210, 680]],
    [270, [60, 640, 60, 680]],
  ])('exports over the same content on a /Rotate %i page, underlined below the text as displayed', async (rotate, line) => {
    const out = await buildAnnotatedPdf(await rotatedPdf(rotate), [
      record({ id: 'mine' }),
      { ...imported(rotate), id: 'theirs' },
      record({ id: 'under', annotation_type: 'underline' }),
    ], { versionId: 'v' });
    const document = await PDFDocument.load(out.bytes);
    const annots = document.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    const dicts = [0, 1, 2].map((i) => annots.lookup(i, PDFDict));
    const numbers = (array: PDFArray) => array.asArray().map((value) => Math.round((value as PDFNumber).asNumber() * 1000) / 1000);
    for (const dict of dicts) expect(numbers(dict.lookup(PDFName.of('Rect'), PDFArray))).toEqual(PDF_RECT);

    // QuadPoints run top-left, top-right, bottom-left, bottom-right as read.
    const [x1, y1, x2, y2] = line;
    const quad = numbers(dicts[2].lookup(PDFName.of('QuadPoints'), PDFArray));
    expect(ascending(quad.slice(4, 6), quad.slice(6, 8))).toEqual([x1, y1, x2, y2]);
    const appearance = dicts[2].lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N')) as unknown as { getContentsString(): string };
    const drawn = /RG 1 w ([\d.]+) ([\d.]+) m ([\d.]+) ([\d.]+) l S/.exec(appearance.getContentsString())!.slice(1).map((v) => Math.round(Number(v)));
    expect(ascending(drawn.slice(0, 2), drawn.slice(2))).toEqual([x1, y1, x2, y2]);
  });
});
