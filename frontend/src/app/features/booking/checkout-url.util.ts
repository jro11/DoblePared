export type ResolvedCheckoutUrl =
  | {
      readonly kind: 'internal';
      readonly url: string;
      readonly pathname: string;
      readonly queryParams: Record<string, string>;
    }
  | { readonly kind: 'external'; readonly href: string };

const PLACEHOLDER_ORIGIN = 'https://doblepared.invalid';

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates `checkoutUrl` from the backend.
 * Accepts ONLY:
 * 1. A same-origin relative path starting with `/` (not `//`, no backslashes), for the fake provider.
 * 2. An `https:` URL with a hostname and no embedded credentials, for the external payment provider.
 * Rejects everything else (`http:`, `javascript:`, `data:`, protocol-relative `//`, etc.).
 */
export function resolveCheckoutUrl(
  rawUrl: string | null | undefined,
  bookingReference?: string,
): ResolvedCheckoutUrl | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null;
  }
  if (rawUrl !== rawUrl.trim() || hasControlChar(rawUrl)) {
    return null;
  }

  if (rawUrl.startsWith('/')) {
    if (rawUrl.startsWith('//') || rawUrl.includes('\\')) {
      return null;
    }
    try {
      const parsed = new URL(rawUrl, PLACEHOLDER_ORIGIN);
      if (parsed.origin !== PLACEHOLDER_ORIGIN || !parsed.pathname.startsWith('/')) {
        return null;
      }
      if (
        bookingReference &&
        parsed.pathname.startsWith('/dev/checkout/') &&
        !parsed.searchParams.has('reference')
      ) {
        parsed.searchParams.set('reference', bookingReference);
      }
      const queryParams: Record<string, string> = {};
      parsed.searchParams.forEach((value, key) => {
        queryParams[key] = value;
      });
      return {
        kind: 'internal',
        url: `${parsed.pathname}${parsed.search}${parsed.hash}`,
        pathname: parsed.pathname,
        queryParams,
      };
    } catch {
      return null;
    }
  }

  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.length === 0 ||
      parsed.username.length > 0 ||
      parsed.password.length > 0
    ) {
      return null;
    }
    return { kind: 'external', href: parsed.toString() };
  } catch {
    return null;
  }
}
