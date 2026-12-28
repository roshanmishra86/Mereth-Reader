import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { exportAnnotatedCopy } from './annotatedExport';
import type { DocumentRecord } from './pdfImport';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const pdf = fs.readFileSync(path.join(__dirname, '../../corpus/simple_text.pdf'));
const hash = async (bytes: Uint8Array) => Buffer.from(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))).toString('hex');

describe('exportAnnotatedCopy', () => {
  it('sends the annotated PDF with a manifest of what was and was not embedded', async () => {
    const annotation = {
      id: 'a1', document_version_id: 'v2', annotation_type: 'highlight', page_index: 0, quote: 'q',
      comment: 'c', color: 'claim', tags: ['t'], deleted_at: null, rects: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.02 }],
    };
    const sha = await hash(pdf);
    invoke.mockImplementation(async (command: string) => {
      switch (command) {
        case 'db_read_pdf_for_export': return new Uint8Array(pdf).buffer;
        case 'db_get_document_versions': return [{ id: 'v1', sha256_hash: 'other' }, { id: 'v2', sha256_hash: sha }];
        case 'db_get_annotations_for_document': return [annotation, { ...annotation, id: 'a2', annotation_type: 'bookmark' }];
        case 'db_list_review_prompts': return [{ id: 'p1', annotation_id: 'a1' }, { id: 'p2', annotation_id: 'zz' }];
        default: return '/out/copy.pdf.mereth.json';
      }
    });

    const result = await exportAnnotatedCopy({
      source: { id: 'd1', title: 'Book' } as DocumentRecord, destination: '/out/copy.pdf', approvedFingerprint: null,
    });

    expect(result).toEqual({ embedded: 1, skipped: 1 });
    const body = invoke.mock.calls.find(([command]) => command === 'db_write_annotated_pdf')![1] as Uint8Array;
    const length = new DataView(body.buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + length)));
    expect(new TextDecoder().decode(body.subarray(4 + length, 9 + length))).toBe('%PDF-');
    expect(header.destination).toBe('/out/copy.pdf');
    expect(header.sidecar.source.sha256).toBe(sha);
    expect(header.sidecar.annotations.map((a: { id: string; embedded: boolean }) => [a.id, a.embedded]))
      .toEqual([['a1', true], ['a2', false]]);
    expect(header.sidecar.review_prompts.map((p: { id: string }) => p.id)).toEqual(['p1']);
  });
});
