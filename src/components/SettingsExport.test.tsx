// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsView } from '../main';
import { DEFAULT_APPEARANCE_PREFERENCES } from '../utils/appearanceUtils';

const invoke = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => false }));
const events = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    events.set(name, handler);
    return () => events.delete(name);
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save }));

const WRITER = 'db_export_review_csv';
const writes = () => invoke.mock.calls.filter(([command]) => command === WRITER).map(([, args]) => args);

type Files = Record<string, { fingerprint: string; preview: string }>;

function mockNative(files: Files, writer: () => Promise<unknown> = async () => 1) {
  invoke.mockImplementation(async (command: string, args: { path: string }) => {
    if (command === WRITER) return writer();
    if (command !== 'db_check_destination') return undefined;
    const file = files[args.path];
    return {
      path: args.path,
      exists: Boolean(file),
      fingerprint: file?.fingerprint ?? null,
      current_preview: file?.preview ?? null,
    };
  });
}

async function exportCsv() {
  const props = {
    appearance: DEFAULT_APPEARANCE_PREFERENCES,
    palette: [],
    updates: { version: '0.0.0' },
  } as unknown as React.ComponentProps<typeof SettingsView>;
  render(<SettingsView {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Export' }));
  fireEvent.click(screen.getByRole('button', { name: 'Export...' }));
  fireEvent.click(screen.getByRole('radio', { name: /Review CSV/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Choose file…' }));
  await screen.findByText('/out/r.csv');
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
}

describe('Settings export flow (FR-14.6)', () => {
  beforeEach(() => {
    invoke.mockReset();
    save.mockReset().mockResolvedValue('/out/r.csv');
  });
  afterEach(cleanup);

  it('writes a new destination without an approval token', async () => {
    mockNative({});
    await exportCsv();
    await screen.findByText('Export completed: /out/r.csv');
    expect(writes()).toEqual([{ destinationFile: '/out/r.csv', delimiter: ',', approvedFingerprint: null }]);
  });

  it('writes nothing and shows the reason when inspection fails', async () => {
    invoke.mockRejectedValue('Could not inspect export destination: denied');
    await exportCsv();
    expect((await screen.findByRole('alert')).textContent).toContain('denied');
    expect(writes()).toEqual([]);
  });

  it('previews existing content and overwrites only with its fingerprint', async () => {
    mockNative({ '/out/r.csv': { fingerprint: 'abc', preview: 'old contents' } });
    await exportCsv();
    await screen.findByText('old contents');
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].approvedFingerprint).toBe('abc');
  });

  it('shows progress and blocks a second export while a confirmed write runs', async () => {
    let finish: () => void = () => {};
    mockNative(
      { '/out/r.csv': { fingerprint: 'abc', preview: 'old contents' } },
      () => new Promise<void>((resolve) => { finish = resolve; })
    );
    await exportCsv();
    await screen.findByText('old contents');
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
    const exportButton = screen.getByRole('button', { name: 'Export...' }) as HTMLButtonElement;
    expect(screen.getByRole('status').textContent).toBe('Exporting…');
    expect(exportButton.disabled).toBe(true);
    await waitFor(() => expect(writes()).toHaveLength(1));
    finish();
    await screen.findByText('Export completed: /out/r.csv');
    expect(screen.queryByText('Exporting…')).toBeNull();
    expect(exportButton.disabled).toBe(false);
  });

  it('keeps the chosen books through an overwrite confirmation', async () => {
    mockNative({ '/out/pkg': { fingerprint: 'abc', preview: 'old package' } });
    const native = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: { path: string }) => {
      if (command === 'db_get_documents') return [{ id: 'd1', title: 'First book' }, { id: 'd2', title: 'Second book' }];
      if (command === 'db_list_notes') return [];
      return native(command, args);
    });
    const { open } = await import('@tauri-apps/plugin-dialog');
    vi.mocked(open).mockResolvedValue('/out/pkg');
    const props = { appearance: DEFAULT_APPEARANCE_PREFERENCES, palette: [], updates: { version: '0.0.0' } } as unknown as React.ComponentProps<typeof SettingsView>;
    render(<SettingsView {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Export' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export...' }));
    fireEvent.click(screen.getByRole('radio', { name: /Choose books and notes/ }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Second book' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }));
    await screen.findByText('/out/pkg');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await screen.findByText('old package');
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
    await screen.findByText('Export completed: /out/pkg');
    expect(invoke.mock.calls.find(([command]) => command === 'db_export_markdown_package')![1]).toEqual({
      destinationDir: '/out/pkg', approvedFingerprint: 'abc', selection: { documentIds: ['d1'], noteIds: [] },
    });
  });

  it('asks again when the renamed copy exists too, and shows late failures', async () => {
    mockNative(
      {
        '/out/r.csv': { fingerprint: 'abc', preview: 'first' },
        '/out/r copy.csv': { fingerprint: 'def', preview: 'second' },
      },
      () => Promise.reject('disk full')
    );
    await exportCsv();
    await screen.findByText('first');
    fireEvent.click(screen.getByRole('button', { name: 'Rename copy' }));
    await screen.findByText('second');
    expect(writes()).toEqual([]);
    const exportButton = screen.getByRole('button', { name: 'Export...' }) as HTMLButtonElement;
    await waitFor(() => expect(exportButton.disabled).toBe(false));
    expect(screen.queryByText('Exporting…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
    await screen.findByText('Export failed: disk full');
    await waitFor(() => expect(exportButton.disabled).toBe(false));
    expect(screen.queryByText('Exporting…')).toBeNull();
    expect(writes()[0]).toMatchObject({ destinationFile: '/out/r copy.csv', approvedFingerprint: 'def' });
  });

  it('reports progress and cancels from the dialog', async () => {
    let fail: (reason: string) => void = () => {};
    mockNative({}, () => new Promise((_, reject) => { fail = reject; }));
    await exportCsv();
    await waitFor(() => expect(writes()).toHaveLength(1));
    await act(async () => events.get('export-progress')!({ payload: { done: 3, total: 12 } }));
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }));
    expect(invoke.mock.calls.some(([command]) => command === 'cmd_cancel_export')).toBe(true);
    await act(async () => fail('Export cancelled. Nothing was changed.'));
    expect((await screen.findByRole('alert')).textContent).toBe('Export cancelled. Nothing was changed.');
  });

  it('can cancel a write confirmed from the conflict dialog', async () => {
    let fail: (reason: string) => void = () => {};
    mockNative(
      { '/out/r.csv': { fingerprint: 'abc', preview: 'old contents' } },
      () => new Promise((_, reject) => { fail = reject; })
    );
    await exportCsv();
    await screen.findByText('old contents');
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }));
    await act(async () => fail('Export cancelled. Nothing was changed.'));
    await screen.findByText('Export cancelled. Nothing was changed.');
    expect(screen.queryByRole('button', { name: 'Cancel export' })).toBeNull();
  });
});
