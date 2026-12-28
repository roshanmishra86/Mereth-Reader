import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

const read = (file: string) => JSON.parse(fs.readFileSync(`src-tauri/${file}`, 'utf8'));
const schemes = (config: { plugins?: { 'deep-link'?: { desktop?: { schemes?: string[] } } } }) =>
  config.plugins?.['deep-link']?.desktop?.schemes;

describe('OS registration of the deep-link scheme (PRD §14.2)', () => {
  it('has the installer register mereth://', () => {
    expect(schemes(read('tauri.conf.json'))).toEqual(['mereth']);
  });

  // The test config is merged over the release one; arrays are replaced.
  it('gives the test build its own scheme so it never claims the released one', () => {
    expect(schemes(read('tauri.test.conf.json'))).toEqual(['mereth-test']);
  });

  it('grants the webview no deep-link permission', () => {
    const { permissions } = read('capabilities/default.json') as { permissions: string[] };
    expect(permissions.filter((permission) => permission.startsWith('deep-link:'))).toEqual([]);
  });
});
