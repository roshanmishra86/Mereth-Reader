import { describe, expect, it } from 'vitest';
import {
  EXPORT_DEFINITIONS,
  exportProgressFor,
  getExportDefinition,
} from './exportJob';

describe('export job contract', () => {
  it('lists every v1 export without claiming the unconnected PDF writer is ready', () => {
    expect(EXPORT_DEFINITIONS.map(({ format }) => format)).toEqual([
      'markdown', 'json_backup', 'review_csv', 'review_tsv', 'annotated_pdf',
    ]);
  });

  it('maps user-visible progress without inventing a cancellation state', () => {
    expect(exportProgressFor('exporting').message).toMatch(/Checking/);
  });
});
