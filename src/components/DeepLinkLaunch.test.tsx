// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { App } from '../main';

const invoke = vi.hoisted(() => vi.fn());
const launch = vi.hoisted(() => new Set<(event: { payload: unknown }) => void>());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === 'launch-route') launch.add(handler);
    return () => launch.delete(handler);
  }),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onDragDropEvent: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

const link = (kind: string, id: string) => ({ deep_link: { url: `mereth://${kind}/${id}`, kind, id, page: null, annotation_id: null } });
const WRITE = /^(db_(add|save|update|create|toggle|trash|restore|purge|remove|upsert|clear|register|delete|record)|import_managed)/;
let initialRoute: unknown;

beforeEach(() => {
  launch.clear();
  initialRoute = {};
  invoke.mockReset().mockImplementation(async (command: string) => {
    switch (command) {
      case 'cmd_get_initial_launch_route': return initialRoute;
      case 'db_get_documents':
      case 'db_get_removed_documents':
      case 'db_get_collections':
      case 'db_get_jobs':
      case 'db_list_notes': return [];
      case 'db_get_note': return null;
      case 'db_get_review_prompt': return null;
      default: return undefined;
    }
  });
});
afterEach(cleanup);

describe('mereth:// links from outside the app', () => {
  it('explains a missing target on a cold start and writes nothing', async () => {
    initialRoute = link('document', 'gone');
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('not in your library');
    expect(invoke.mock.calls.map(([command]) => command as string).filter((c) => WRITE.test(c))).toEqual([]);
  });

  it.each([
    ['note', /note .*does not exist/],
    ['review', /review prompt .*does not exist/],
  ])('explains a missing %s while the app is running', async (kind, message) => {
    render(<App />);
    await waitFor(() => expect(launch.size).toBe(1));
    await act(async () => launch.forEach((handler) => handler({ payload: link(kind, 'gone') })));
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
  });
});
