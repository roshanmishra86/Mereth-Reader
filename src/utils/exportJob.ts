export type ExportFormat = 'markdown' | 'json_backup' | 'review_csv' | 'review_tsv' | 'annotated_pdf';

/** The books and notes to put in a Markdown package. */
export interface ExportSelection {
  documentIds: string[];
  noteIds: string[];
}

export type ExportDestinationKind = 'directory' | 'file';

export interface ExportDefinition {
  format: ExportFormat;
  label: string;
  description: string;
  destinationKind: ExportDestinationKind;
  defaultFileName?: string;
  extensions?: readonly string[];
}

export const EXPORT_DEFINITIONS: readonly ExportDefinition[] = [
  {
    format: 'markdown',
    label: 'Markdown package',
    description: 'Notes, sources, assets, reviews, and a manifest readable without Mereth.',
    destinationKind: 'directory',
  },
  {
    format: 'json_backup',
    label: 'JSON backup',
    description: 'Versioned documents, annotations, notes, links, prompts, review history, settings, and provenance.',
    destinationKind: 'file',
    defaultFileName: 'mereth-backup.json',
    extensions: ['json'],
  },
  {
    format: 'review_csv',
    label: 'Review CSV',
    description: 'Prompt text, source references, schedule, and the most recent typed response for spreadsheets.',
    destinationKind: 'file',
    defaultFileName: 'mereth-review-prompts.csv',
    extensions: ['csv'],
  },
  {
    format: 'review_tsv',
    label: 'Review TSV',
    description: 'The same review data in tab-separated form for tools that prefer TSV.',
    destinationKind: 'file',
    defaultFileName: 'mereth-review-prompts.tsv',
    extensions: ['tsv'],
  },
  {
    format: 'annotated_pdf',
    label: 'Annotated PDF copy',
    description: 'A new PDF with your highlights, underlines, areas and comments, plus a manifest file. The original is not changed.',
    destinationKind: 'file',
    defaultFileName: 'annotated-copy.pdf',
    extensions: ['pdf'],
  },
] as const;

export function getExportDefinition(format: ExportFormat): ExportDefinition {
  const definition = EXPORT_DEFINITIONS.find((item) => item.format === format);
  if (!definition) throw new Error(`Unknown export format: ${format}`);
  return definition;
}

export type ExportProgressStage = 'idle' | 'choosing_destination' | 'exporting' | 'completed' | 'failed';

export interface ExportProgress {
  stage: ExportProgressStage;
  message: string;
}

export function exportProgressFor(stage: ExportProgressStage): ExportProgress {
  const message: Record<ExportProgressStage, string> = {
    idle: '',
    choosing_destination: 'Choosing a native destination…',
    exporting: 'Checking the destination and writing the export…',
    completed: 'Export completed.',
    failed: 'Export failed.',
  };
  return { stage, message: message[stage] };
}
