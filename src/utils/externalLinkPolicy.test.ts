import { describe, expect, it } from 'vitest';
import { interceptExternalLink } from './externalLinkPolicy';

describe('interceptExternalLink', () => {
  it('permits http and https URLs and returns normalized output', () => {
    const httpsDecision = interceptExternalLink('  https://example.org/paper?page=4  ');
    expect(httpsDecision.allow).toBe(true);
    expect(httpsDecision.sanitizedUrl).toBe('https://example.org/paper?page=4');

    const httpDecision = interceptExternalLink('http://example.org');
    expect(httpDecision.allow).toBe(true);
    expect(httpDecision.sanitizedUrl).toBe('http://example.org/');
  });

  it('blocks non-web protocols such as file, javascript, and data', () => {
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'mailto:test@example.com']) {
      const decision = interceptExternalLink(url);
      expect(decision.allow).toBe(false);
      expect(decision.sanitizedUrl).toBeNull();
      expect(decision.reason).toContain('Blocked unsafe protocol');
    }
  });

  it('rejects empty and malformed URLs', () => {
    expect(interceptExternalLink('   ')).toEqual({
      allow: false,
      sanitizedUrl: null,
      reason: 'URL is empty',
    });

    const malformed = interceptExternalLink('not a url');
    expect(malformed.allow).toBe(false);
    expect(malformed.sanitizedUrl).toBeNull();
    expect(malformed.reason).toBe('Malformed URL structure');
  });
});
