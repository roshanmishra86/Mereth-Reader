/**
 * Annotated PDF copy (PRD FR-14.3): embeds Mereth annotations as standard PDF
 * annotations. Works on bytes only; the native writer owns every file.
 */
import { PDFDocument, PDFHexString, PDFString, type PDFContext, type PDFPage, type PDFRef } from 'pdf-lib';
import { paletteColorFor, type AnnotationRecord, type PaletteEntry } from './annotationTypes';
import type { NormalizedGeometry } from './annotationAnchor';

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

function rgbOf(hex: string): [number, number, number] {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((part) => part / 255) as [number, number, number];
}

// Some readers draw nothing without an appearance stream.
function appearance(context: PDFContext, subtype: string, bounds: Box, boxes: Box[], color: number[]): PDFRef {
  const rgb = color.map((part) => part.toFixed(3)).join(' ');
  const drawing = boxes.map(([left, bottom, right, top]) => {
    if (subtype === 'Underline') return `${rgb} RG 1 w ${left} ${bottom} m ${right} ${bottom} l S`;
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
  const boxes = annotation.rects.map((rect) => toBox(page, rect));
  const subtype = annotation.annotation_type === 'area' ? 'Square'
    : annotation.annotation_type === 'underline' ? 'Underline'
      : annotation.annotation_type === 'comment' && !annotation.quote ? 'Text'
        : 'Highlight';
  let bounds: Box = [
    Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
  ];
  // A note is an icon pinned at the top-left of what it comments on.
  if (subtype === 'Text') bounds = [boxes[0][0], boxes[0][3] - 20, boxes[0][0] + 20, boxes[0][3]];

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
      ? { QuadPoints: boxes.flatMap(([left, bottom, right, top]) => [left, top, right, top, left, bottom, right, bottom]) }
      : {}),
    ...(subtype === 'Text' ? {} : { AP: { N: appearance(context, subtype, bounds, boxes, color) } }),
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
