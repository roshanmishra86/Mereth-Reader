export interface ExternalLinkDecision {
  allow: boolean;
  sanitizedUrl: string | null;
  reason: string;
}

/**
 * Intercepts external link navigation requests. Only permits http/https protocols;
 * blocks file://, javascript:, cmd:, shell execution, etc.
 */
export function interceptExternalLink(rawUrl: string): ExternalLinkDecision {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      allow: false,
      sanitizedUrl: null,
      reason: 'URL is empty',
    };
  }

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();

    if (protocol === 'http:' || protocol === 'https:') {
      return {
        allow: true,
        sanitizedUrl: parsed.toString(),
        reason: 'Safe web protocol permitted',
      };
    }

    return {
      allow: false,
      sanitizedUrl: null,
      reason: `Blocked unsafe protocol '${protocol}'`,
    };
  } catch {
    return {
      allow: false,
      sanitizedUrl: null,
      reason: 'Malformed URL structure',
    };
  }
}
