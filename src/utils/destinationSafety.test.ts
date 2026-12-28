import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDestination, resolveDestinationSafety, suggestCopyPath } from './destinationSafety';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

describe('destination safety (FR-14.6)', () => {
  beforeEach(() => { invoke.mockReset(); });

  it('writes directly only when there is nothing to replace', () => {
    const absent = { path: 'out.csv', exists: false, fingerprint: null, current_preview: null };
    expect(resolveDestinationSafety(absent).action).toBe('write');
    const emptyFolder = { path: 'out', exists: true, fingerprint: null, current_preview: '(empty directory)' };
    expect(resolveDestinationSafety(emptyFolder).action).toBe('write');
  });

  it('asks before replacing and carries the approval token and preview', () => {
    expect(resolveDestinationSafety({ path: 'out.csv', exists: true, fingerprint: 'a', current_preview: 'old' }))
      .toEqual({ action: 'confirm_overwrite', fingerprint: 'a', preview: 'old' });
  });

  it('fails closed when the destination cannot be inspected', async () => {
    invoke.mockResolvedValueOnce(undefined);
    await expect(checkDestination('out.csv')).rejects.toThrow(/nothing was written/);
    invoke.mockRejectedValueOnce('permission denied');
    await expect(checkDestination('out.csv')).rejects.toBe('permission denied');
  });

  it('suggests copy names without mistaking folder dots for extensions', () => {
    expect(suggestCopyPath('reviews.csv')).toBe('reviews copy.csv');
    expect(suggestCopyPath('/v1.2/reviews')).toBe('/v1.2/reviews copy');
    expect(suggestCopyPath('C:\\v1.2\\.notes')).toBe('C:\\v1.2\\.notes copy');
    expect(suggestCopyPath('reviews')).toBe('reviews copy');
    expect(suggestCopyPath('/home/a.b/reviews')).toBe('/home/a.b/reviews copy');
    expect(suggestCopyPath('C:\\v1.2\\export')).toBe('C:\\v1.2\\export copy');
    expect(suggestCopyPath('/home/.hidden')).toBe('/home/.hidden copy');
  });
});
