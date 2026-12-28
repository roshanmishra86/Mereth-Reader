import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, degrees } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { AnnotationRecord } from './annotationTypes';
import { buildAnnotatedPdf } from './annotatedPdf';

const corpus = (name: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, '../../corpus', name)));

const annotation = (over: Partial<AnnotationRecord>): AnnotationRecord => ({
  id: 'a1', document_id: 'd1', document_version_id: 'v1', checksum: '', annotation_type: 'highlight',
  page_index: 0, page_label: '1', rects: [{ x: 0.1, y: 0.2, width: 0.5, height: 0.05 }], quote: 'quoted',
  prefix_text: '', suffix_text: '', text_layer_checksum: null, comment: '', color: 'claim', tags: [],
  deleted_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  provenance: 'user_authored', ...over,
});

/** A rotated page whose crop box does not start at the origin. */
async function sourcePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([700, 900]);
  page.setCropBox(50, 50, 600, 800);
  page.setRotation(degrees(90));
  return doc.save();
}

async function written(bytes: Uint8Array): Promise<PDFDict[]> {
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.Annots();
  return annots ? annots.asArray().map((ref) => doc.context.lookup(ref, PDFDict)) : [];
}

const numbers = (dict: PDFDict, key: string) =>
  dict.lookup(PDFName.of(key), PDFArray).asArray().map((value) => Math.round(Number(value.toString()) * 100) / 100);
const subtype = (dict: PDFDict) => dict.get(PDFName.of('Subtype'))!.toString();
const options = { versionId: 'v1' };

describe('buildAnnotatedPdf', () => {
  it('places each supported type on the unrotated crop box', async () => {
    const source = await sourcePdf();
    const result = await buildAnnotatedPdf(source, [
      annotation({ comment: 'why – naïve' }),
      annotation({ id: 'a2', annotation_type: 'underline' }),
      annotation({ id: 'a3', annotation_type: 'area', quote: '' }),
      annotation({ id: 'a4', annotation_type: 'comment', quote: '', comment: 'note' }),
    ], options);

    const [highlight, underline, area, note] = await written(result.bytes);
    expect([highlight, underline, area, note].map(subtype)).toEqual(['/Highlight', '/Underline', '/Square', '/Text']);
    // x: 50 + 0.1*600; y is measured down from the top of the crop box (850).
    expect(numbers(highlight, 'Rect')).toEqual([110, 650, 410, 690]);
    // Corners in reading order for a page displayed with /Rotate 90.
    expect(numbers(highlight, 'QuadPoints')).toEqual([110, 650, 110, 690, 410, 650, 410, 690]);
    expect(highlight.lookup(PDFName.of('Contents'), PDFHexString).decodeText()).toBe('why – naïve');
    expect(highlight.get(PDFName.of('AP'))).toBeTruthy();
    expect(result.embedded).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(result.skipped).toEqual([]);
  });

  it('writes annotations another reader understands', async () => {
    const result = await buildAnnotatedPdf(corpus('simple_text.pdf'), [annotation({ comment: 'seen' })], options);
    const doc = await pdfjs.getDocument({ data: result.bytes.slice(), useSystemFonts: true }).promise;
    const found = await (await doc.getPage(1)).getAnnotations();
    expect(found.map((a) => [a.subtype, a.contentsObj.str])).toContainEqual(['Highlight', 'seen']);
  });

  it('lists what it could not embed, and ignores trashed annotations', async () => {
    const result = await buildAnnotatedPdf(await sourcePdf(), [
      annotation({ id: 'bookmark', annotation_type: 'bookmark' }),
      annotation({ id: 'old', document_version_id: 'v0' }),
      annotation({ id: 'nowhere', page_index: 9 }),
      annotation({ id: 'empty', rects: [] }),
      annotation({ id: 'trashed', deleted_at: '2026-01-02T00:00:00Z' }),
    ], options);
    expect(await written(result.bytes)).toHaveLength(0);
    expect(result.skipped.map((s) => s.id)).toEqual(['bookmark', 'old', 'nowhere', 'empty']);
    expect(result.embedded).toEqual([]);
  });

  it('leaves the source bytes and existing annotations alone', async () => {
    const source = corpus('embedded_annotations.pdf');
    const before = source.slice();
    const existing = (await written(source)).length;
    const result = await buildAnnotatedPdf(source, [annotation({})], options);
    expect(source).toEqual(before);
    expect(await written(result.bytes)).toHaveLength(existing + 1);
  });

  it('refuses a password-protected PDF', async () => {
    await expect(buildAnnotatedPdf(corpus('password_encrypted.pdf'), [annotation({})], options))
      .rejects.toThrow('Password-protected');
  });

  it('handles a 400-page book', async () => {
    const result = await buildAnnotatedPdf(corpus('large_book_400p.pdf'), [annotation({ page_index: 399 })], options);
    expect(result.embedded).toEqual(['a1']);
  }, 30_000);
});
