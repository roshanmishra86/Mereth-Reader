import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerPdf } from './pdfRegistration';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const file = { filepath: '/books/Paper.PDF', filename: 'Paper.PDF', sha256_hash: 'abc', page_count: 0 };

describe('registerPdf', () => {
  beforeEach(() => { invoke.mockReset(); });

  it('registers an in-place PDF at its own path', async () => {
    const record = await registerPdf(file, 'open_in_place');
    expect(invoke.mock.calls).toEqual([['db_add_document', { doc: record }]]);
    expect(record).toMatchObject({ title: 'Paper', filepath: '/books/Paper.PDF', page_count: 1 });
  });

  it('copies and registers a managed PDF in one native call and adopts its path', async () => {
    invoke.mockResolvedValue({ filepath: '/app/documents/Paper.PDF', original_filepath: '/books/Paper.PDF' });
    const record = await registerPdf(file, 'managed_library');
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['import_managed_document']);
    expect(record).toMatchObject({ filepath: '/app/documents/Paper.PDF', original_filepath: '/books/Paper.PDF' });
  });

  it('surfaces a failed registration', async () => {
    invoke.mockRejectedValue('disk full');
    await expect(registerPdf(file, 'managed_library')).rejects.toBe('disk full');
  });
});
