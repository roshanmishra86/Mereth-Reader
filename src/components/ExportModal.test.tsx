// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportModal } from './ExportModal';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const onExport = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(async (command: string) => {
    if (command === 'db_get_documents') return [{ id: 'd1', title: 'First book' }, { id: 'd2', title: 'Second book' }];
    if (command === 'db_list_notes') return [{ id: 'n1', title: 'Kept note', note_type: 'concept' }, { id: 's1', title: 'Scratchpad', note_type: 'scratch' }];
    return undefined;
  });
});
afterEach(cleanup);

const open = () => render(<ExportModal isOpen onClose={vi.fn()} onExport={onExport} onChooseDestination={async () => '/out'} />);
const exportNow = async () => {
  fireEvent.click(screen.getByRole('button', { name: /Choose (folder|file)…/ }));
  await screen.findByText('/out');
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
};

describe('choosing what to export (FR-14.2)', () => {
  it('exports everything unless told otherwise', async () => {
    open();
    await exportNow();
    await waitFor(() => expect(onExport).toHaveBeenCalledWith('markdown', '/out', null));
  });

  it('exports only the ticked books and notes, never offering scratch notes', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: /Choose books and notes/ }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Second book' }));
    expect(screen.queryByRole('checkbox', { name: 'Scratchpad' })).toBeNull();
    await exportNow();
    await waitFor(() => expect(onExport).toHaveBeenCalledWith('markdown', '/out', { documentIds: ['d1'], noteIds: ['n1'] }));
  });

  it('refuses an empty selection', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: /Choose books and notes/ }));
    await screen.findByRole('checkbox', { name: 'First book' });
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    expect((screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers no selection for a backup, which is always complete', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: /JSON backup/ }));
    expect(screen.queryByRole('radio', { name: /Choose books and notes/ })).toBeNull();
  });
});
