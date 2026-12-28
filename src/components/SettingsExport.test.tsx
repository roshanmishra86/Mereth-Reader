// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsView } from '../main';
import { DEFAULT_APPEARANCE_PREFERENCES } from '../utils/appearanceUtils';

const invoke = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => false }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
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
});
