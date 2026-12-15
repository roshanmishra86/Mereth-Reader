import { describe, expect, it } from 'vitest';
import { bytesToDataUrl } from './annotationIo';

describe('bytesToDataUrl', () => {
  it('encodes raw bytes into a CSP-safe base64 data URL', () => {
    const sample = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const url = bytesToDataUrl(sample);
    expect(url).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('respects custom MIME types and handles large buffers cleanly', () => {
    const large = new Uint8Array(40_000);
    large.fill(65); // 'A'
    const url = bytesToDataUrl(large, 'application/octet-stream');
    expect(url.startsWith('data:application/octet-stream;base64,')).toBe(true);
    const decoded = atob(url.slice('data:application/octet-stream;base64,'.length));
    expect(decoded.length).toBe(40_000);
    expect(decoded[0]).toBe('A');
  });
});
