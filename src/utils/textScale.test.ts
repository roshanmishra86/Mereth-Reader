import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd(), 'src');
const files = (dir: string, extension: string) => fs.readdirSync(path.join(root, dir))
  .filter((name) => name.endsWith(extension) && !name.includes('.test.'))
  .map((name) => path.join(dir, name));
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf-8');

describe('application text size (PRD 17.4)', () => {
  it('sets the scale on the root font size, which rem follows', () => {
    expect(read('styles/appearance.css')).toMatch(/:root \{[^}]*font-size: calc\(100% \* var\(--app-text-scale, 1\)\)/);
  });

  it('leaves no font size in px, which the setting could not reach', () => {
    const fixed = [
      ...files('styles', '.css').flatMap((file) => [...read(file).matchAll(/(?<![-\w])font(?:-size)?:[^;}]*\dpx[^;}]*/g)].map((m) => `${file}: ${m[0]}`)),
      ...['.', 'components'].flatMap((dir) => files(dir, '.tsx')).flatMap((file) => [...read(file).matchAll(/fontSize:\s*(?:['"][^'"]*px['"]|\d[\d.]*)|\bfont:\s*['"][^'"]*px/g)].map((m) => `${file}: ${m[0]}`)),
    ];
    expect(fixed).toEqual([]);
  });

  it('keeps PDF page text sized by the page zoom, not the app setting', () => {
    const layer = read('styles/reader.css').split('\n').filter((line) => line.startsWith('.textLayer')).join('\n');
    expect(layer).toContain('font-size: calc(var(--text-scale-factor) * var(--font-height))');
    expect(layer).not.toMatch(/rem\b|--app-text-scale/);
  });
});
