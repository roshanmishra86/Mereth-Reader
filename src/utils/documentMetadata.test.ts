import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFName, PDFString, PDFHexString } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  cleanTitle,
  fillEmbeddedMetadata,
  mergeEmbeddedMetadata,
  readPdfMetadata,
} from './documentMetadata';
import { readPageLabels } from './pdfViewer';
import type { DocumentRecord } from './pdfImport';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const open = (bytes: Uint8Array) => {
  // pdfViewer points the worker at a bundler URL that Node cannot load.
  pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
  return pdfjsLib.getDocument({ data: bytes }).promise;
};

const book = (over: Partial<DocumentRecord> = {}) => ({
  id: 'doc-1', title: 'scan_0042', filepath: '/books/scan_0042.pdf', sha256_hash: 'h', page_count: 4,
  created_at: '', updated_at: '', provenance: 'source_extracted', ownership_mode: 'open_in_place', ...over,
}) as DocumentRecord;

const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:prism="http://prismstandard.org/namespaces/basic/2.0/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Make It Stick</rdf:li></rdf:Alt></dc:title>
<dc:creator><rdf:Seq><rdf:li>Peter Brown</rdf:li><rdf:li>Henry Roediger</rdf:li></rdf:Seq></dc:creator>
<dc:subject><rdf:Bag><rdf:li>memory</rdf:li><rdf:li>learning</rdf:li></rdf:Bag></dc:subject>
<prism:doi>10.4159/9780674419377</prism:doi>
<prism:isbn>978-0-674-72901-8</prism:isbn>
</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

async function samplePdf({ withXmp = false, title = 'The Info Title' } = {}) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 4; i++) pdf.addPage([200, 300]);
  pdf.setTitle(title);
  pdf.setAuthor('Info Author');
  pdf.setSubject('On remembering. ISBN 978-1-4028-9462-6, doi:10.1000/xyz123');
  pdf.setKeywords(['spacing', 'retrieval']);
  pdf.setCreationDate(new Date('2019-03-07T12:00:00Z'));
  const { context, catalog } = pdf;
  catalog.set(PDFName.of('PageLabels'), context.obj({
    Nums: [0, { S: 'r' }, 2, { S: 'D' }, 3, { P: PDFString.of('A-'), S: 'D' }],
  }));
  if (withXmp) {
    catalog.set(PDFName.of('Metadata'), context.register(
      context.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' })));
  }
  return pdf.save({ useObjectStreams: false });
}

describe('reading a real PDF with PDF.js', () => {
  it('reads the page labels that differ from the physical number', async () => {
    const doc = await open(await samplePdf());
    expect(await readPageLabels(doc)).toEqual({
      1: { customLabel: 'i' }, 2: { customLabel: 'ii' }, 3: { customLabel: '1' }, 4: { customLabel: 'A-1' },
    });
  });

  it('reads the document information fields', async () => {
    const found = await readPdfMetadata(await open(await samplePdf()));
    expect(found).toEqual({
      title: 'The Info Title',
      author: 'Info Author',
      subject: 'On remembering. ISBN 978-1-4028-9462-6, doi:10.1000/xyz123',
      keywords: 'spacing retrieval',
      creation_date: '2019-03-07',
      doi: '10.1000/xyz123',
      isbn: '978-1-4028-9462-6',
    });
  });

  it('prefers XMP, including its author and keyword lists', async () => {
    const found = await readPdfMetadata(await open(await samplePdf({ withXmp: true })));
    expect(found).toMatchObject({
      title: 'Make It Stick',
      author: 'Peter Brown, Henry Roediger',
      keywords: 'memory, learning',
      doi: '10.4159/9780674419377',
      isbn: '978-0-674-72901-8',
    });
  });
});

describe('junk titles', () => {
  it.each([
    '', '  ', 'a', 'untitled', 'Untitled-1', 'Document1', 'Title', '1234567', 'Microsoft Word - thesis.doc',
    'layout.indd', 'C:\\Users\\me\\draft', '/tmp/out.pdf', 'paper.dvi', 'bad \uFFFD bytes', 'scan_0042',
  ])('rejects %j', (title) => {
    expect(cleanTitle(title, ['scan_0042'])).toBeUndefined();
  });

  it('keeps a real title and drops the word-processor prefix', () => {
    expect(cleanTitle('  Deep   Work ', [])).toBe('Deep Work');
    expect(cleanTitle('Microsoft Word - A Theory of Reading', [])).toBe('A Theory of Reading');
    expect(cleanTitle('1984', [])).toBe('1984');
  });
});

describe('merging into a record', () => {
  const found = { title: 'Real Title', author: 'A. Writer', doi: '10.1/x' };

  it('replaces a filename title and fills empty fields only', () => {
    expect(mergeEmbeddedMetadata(book({ author: 'Typed By Me' }), found)).toEqual({ title: 'Real Title', doi: '10.1/x' });
  });

  it('never replaces a title the user typed', () => {
    expect(mergeEmbeddedMetadata(book({ title: 'My own name for it' }), found)).not.toHaveProperty('title');
  });

  it('recognises the original filename of a managed copy', () => {
    const managed = book({ title: 'Paper', filepath: '/app/documents/Paper-1.pdf', original_filepath: 'C:\\in\\Paper.PDF' });
    expect(mergeEmbeddedMetadata(managed, found)).toHaveProperty('title', 'Real Title');
  });

  it('changes nothing when the PDF says nothing', () => {
    expect(mergeEmbeddedMetadata(book(), {})).toEqual({});
  });
});

describe('filling a record on first open', () => {
  const settings: Array<{ key: string; value: string }> = [];
  const fakeDoc = {
    getMetadata: vi.fn(async () => ({ info: { Title: 'Real Title', Author: 'A. Writer' }, metadata: null })),
  } as never;

  beforeEach(() => {
    settings.length = 0;
    invoke.mockReset().mockImplementation(async (command: string, args?: { key: string; value: string }) => {
      if (command === 'db_get_settings') return settings;
      if (command === 'db_save_settings') settings.push({ key: args!.key, value: args!.value });
      return undefined;
    });
  });

  const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name);

  it('saves the fields onto the latest record, once per book', async () => {
    let record = book();
    const patch = await fillEmbeddedMetadata(fakeDoc, () => record);
    expect(patch).toEqual({ title: 'Real Title', author: 'A. Writer' });
    expect(calls('db_update_document_metadata')).toEqual([['db_update_document_metadata', { doc: { ...record, ...patch } }]]);

    // The user clears the author afterwards; a later open leaves it cleared.
    record = { ...record, ...patch, author: undefined };
    expect(await fillEmbeddedMetadata(fakeDoc, () => record)).toBeNull();
    expect(calls('db_update_document_metadata')).toHaveLength(1);
  });

  it('retries on the next open when saving failed', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'db_get_settings') return [];
      if (command === 'db_update_document_metadata') throw new Error('locked');
      return undefined;
    });
    await expect(fillEmbeddedMetadata(fakeDoc, () => book())).rejects.toThrow('locked');
    expect(calls('db_save_settings')).toHaveLength(0);
  });
});
