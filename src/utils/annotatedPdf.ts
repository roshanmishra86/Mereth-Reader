/**
 * Annotated PDF copy (PRD FR-14.3): embeds Mereth annotations as standard PDF
 * annotations. Works on bytes only; the native writer owns every file.
 */
import { PDFDocument, PDFHexString, PDFString, type PDFContext, type PDFPage, type PDFRef } from 'pdf-lib';
import { paletteColorFor, type AnnotationRecord, type PaletteEntry } from './annotationTypes';
import { storedPageRects, type NormalizedGeometry } from './annotationAnchor';

export interface AnnotatedPdf {
  bytes: Uint8Array;
  embedded: string[];
  skipped: Array<{ id: string; reason: string }>;
}

type Box = [left: number, bottom: number, right: number, top: number];

// Stored geometry is a fraction of the unrotated crop box, measured from its top.
function toBox(page: PDFPage, rect: NormalizedGeometry): Box {
  const crop = page.getCropBox();
  const top = crop.y + crop.height * (1 - rect.y);
  const left = crop.x + crop.width * rect.x;
  return [left, top - crop.height * rect.height, left + crop.width * rect.width, top];
}

const pageRotation = (page: PDFPage) => ((page.getRotation().angle % 360) + 360) % 360;

/**
 * A box's corners as the displayed page reads them: top-left, top-right,
 * bottom-left, bottom-right.
 */
function corners([left, bottom, right, top]: Box, rotate: number): number[] {
  const [tl, tr, br, bl] = [[left, top], [right, top], [right, bottom], [left, bottom]];
  const turned = [tl, tr, br, bl];
  const first = (4 - rotate / 90) % 4;
  const at = (i: number) => turned[(first + i) % 4];
  return [at(0), at(1), at(3), at(2)].flat();
}

function rgbOf(hex: string): [number, number, number] {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((part) => part / 255) as [number, number, number];
}

// Some readers draw nothing without an appearance stream.
function appearance(context: PDFContext, subtype: string, bounds: Box, boxes: Box[], color: number[], rotate: number): PDFRef {
  const rgb = color.map((part) => part.toFixed(3)).join(' ');
  const drawing = boxes.map((box) => {
    const [left, bottom, right, top] = box;
    if (subtype === 'Underline') {
      const [, , , , x1, y1, x2, y2] = corners(box, rotate);
      return `${rgb} RG 1 w ${x1} ${y1} m ${x2} ${y2} l S`;
    }
    if (subtype === 'Square') return `${rgb} RG 2 w ${left + 1} ${bottom + 1} ${right - left - 2} ${top - bottom - 2} re S`;
    return `${rgb} rg ${left} ${bottom} ${right - left} ${top - bottom} re f`;
  });
  return context.register(context.stream(['/GS gs', ...drawing].join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: bounds,
    Resources: { ExtGState: { GS: { Type: 'ExtGState', BM: 'Multiply' } } },
  }));
}

function embed(document: PDFDocument, page: PDFPage, annotation: AnnotationRecord, color: number[]): void {
  const rotate = pageRotation(page);
  const boxes = storedPageRects(annotation, rotate).map((rect) => toBox(page, rect));
  const subtype = annotation.annotation_type === 'area' ? 'Square'
    : annotation.annotation_type === 'underline' ? 'Underline'
      : annotation.annotation_type === 'comment' && !annotation.quote ? 'Text'
        : 'Highlight';
  let bounds: Box = [
    Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
  ];
  // A note is an icon pinned at the top-left of what it comments on.
  if (subtype === 'Text') {
    const [x, y] = corners(boxes[0], rotate);
    // 20pt square inward from the corner that is top-left on screen.
    const left = rotate === 180 || rotate === 270 ? x - 20 : x;
    const bottom = rotate === 90 || rotate === 180 ? y : y - 20;
    bounds = [left, bottom, left + 20, bottom + 20];
  }

  const { context } = document;
  const dictionary = context.obj({
    Type: 'Annot',
    Subtype: subtype,
    Rect: bounds,
    NM: PDFString.of(annotation.id),
    T: PDFHexString.fromText('Mereth Reader'),
    Contents: PDFHexString.fromText(annotation.comment),
    C: color,
    F: 4, // print with the page
    ...(subtype === 'Highlight' || subtype === 'Underline'
      ? { QuadPoints: boxes.flatMap((box) => corners(box, rotate)) }
      : {}),
    ...(subtype === 'Text' ? {} : { AP: { N: appearance(context, subtype, bounds, boxes, color, rotate) } }),
  });
  page.node.addAnnot(context.register(dictionary));
}

export async function buildAnnotatedPdf(
  source: Uint8Array,
  annotations: readonly AnnotationRecord[],
  { versionId, palette }: { versionId: string | null; palette?: PaletteEntry[] }
): Promise<AnnotatedPdf> {
  let document: PDFDocument;
  try {
    document = await PDFDocument.load(source, { updateMetadata: false });
  } catch (error) {
    if (error instanceof Error && /encrypted/i.test(error.message)) {
      throw new Error('Password-protected PDFs cannot be exported with annotations yet.');
    }
    throw error;
  }
  const pages = document.getPages();
  const result: Omit<AnnotatedPdf, 'bytes'> = { embedded: [], skipped: [] };

  for (const annotation of annotations) {
    if (annotation.deleted_at) continue;
    const reason = annotation.annotation_type === 'bookmark' ? 'Bookmarks have no PDF annotation equivalent'
      : annotation.document_version_id !== versionId ? 'Made on a different version of the file'
        : !pages[annotation.page_index] ? 'The page is not in this file'
          : annotation.rects.length === 0 ? 'No position was recorded'
            : null;
    if (reason) {
      result.skipped.push({ id: annotation.id, reason });
      continue;
    }
    embed(document, pages[annotation.page_index], annotation, rgbOf(paletteColorFor(annotation.color, palette)));
    result.embedded.push(annotation.id);
  }
  return { ...result, bytes: await document.save() };
}
