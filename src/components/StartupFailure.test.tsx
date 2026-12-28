// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../main';

const invoke = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const appDataDir = vi.hoisted(() => vi.fn());
const native = vi.hoisted(() => ({
  drop: new Set<(event: { payload: unknown }) => void>(),
  menu: new Set<(event: { payload: unknown }) => void>(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));
vi.mock('@tauri-apps/api/path', () => ({ appDataDir }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === 'app-menu-command') native.menu.add(handler);
    return () => native.menu.delete(handler);
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn(async (handler) => {
      native.drop.add(handler);
      return () => native.drop.delete(handler);
    }),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open, save: vi.fn() }));

const BOOK = {
  id: 'doc-1', title: 'Deep Work', filepath: '/books/deep-work.pdf', sha256_hash: 'a'.repeat(64),
  page_count: 3, ownership_mode: 'open_in_place',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
const WRITE = /^(db_(add|save|update|create|toggle|trash|restore|purge|remove|upsert|clear|register)|import_managed)/;

let failing: Set<string>;
const commands = () => invoke.mock.calls.map(([command]) => command as string);

beforeEach(() => {
  failing = new Set();
  native.drop.clear();
  native.menu.clear();
  isTauri.mockReset().mockReturnValue(true);
  open.mockReset().mockResolvedValue('/downloads/new.pdf');
  appDataDir.mockReset().mockResolvedValue('C:\\Users\\me\\AppData\\Roaming\\mereth');
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (failing.has(command)) throw 'database disk image is malformed';
    switch (command) {
      case 'db_get_documents': return [BOOK];
      case 'db_get_removed_documents':
      case 'db_get_collections':
      case 'db_get_jobs':
      case 'db_list_notes': return [];
      default: return undefined;
    }
  });
});
afterEach(cleanup);

const failedStart = async (command: string) => {
  failing.add(command);
  render(<App />);
  return screen.findByRole('alert');
};

describe('database failing to open or load', () => {
  it.each(['db_init', 'db_get_settings', 'db_get_documents', 'db_list_notes', 'db_get_jobs'])(
    'blocks the app and says why when %s fails',
    async (command) => {
      const alert = await failedStart(command);
      expect(alert.textContent).toContain('database disk image is malformed');
      await waitFor(() => expect(alert.textContent).toContain('C:\\Users\\me\\AppData\\Roaming\\mereth'));
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.queryByLabelText('Primary navigation')).toBeNull();
    },
  );

  it('still shows the reason when the data folder cannot be found', async () => {
    appDataDir.mockRejectedValue('no path');
    const alert = await failedStart('db_init');
    expect(alert.textContent).toContain('database disk image is malformed');
  });

  it('opens the library once Retry succeeds', async () => {
    await failedStart('db_init');
    failing.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Deep Work' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the screen, with the new reason, when Retry fails again', async () => {
    await failedStart('db_init');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(commands().filter((c) => c === 'db_init')).toHaveLength(2));
    expect((await screen.findByRole('alert')).textContent).toContain('database disk image is malformed');
  });

  it('writes nothing from shortcuts, menu or drops while blocked', async () => {
    await failedStart('db_get_documents');
    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    await act(async () => {
      for (const handler of [...native.menu]) handler({ payload: { command: 'open_pdf' } });
      for (const handler of [...native.drop]) handler({ payload: { type: 'drop', paths: ['/downloads/new.pdf'] } });
    });
    expect(open).not.toHaveBeenCalled();
    expect(commands().filter((c) => WRITE.test(c))).toEqual([]);
  });

  it('stays silent in the browser preview without Tauri', async () => {
    isTauri.mockReturnValue(false);
    failing.add('db_init');
    render(<App />);
    await act(async () => {});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Primary navigation')).toBeTruthy();
  });
});
