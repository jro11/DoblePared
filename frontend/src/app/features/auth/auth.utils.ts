import { TranslocoService } from '@jsverse/transloco';
import { ApiErrorCode, isApiError } from '../../core/http/api-error';
import { ParsedInternalLink, parseInternalLink } from '../../shared/ui/back-link/back-link.component';

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_BYTES = 72;
export const MAX_EMAIL_LENGTH = 254;
export const MIN_FULL_NAME_LENGTH = 2;
export const MAX_FULL_NAME_LENGTH = 120;
export const MAX_PHONE_LENGTH = 40;

const SAFE_ORIGIN = 'https://courtbooking.invalid';

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Accepts only a relative path on this site (preserving path, query, and fragment).
 * Rejects protocol-relative URLs (`//evil.com`), backslash tricks (`/\evil.com`),
 * external schemes (`https://...`, `javascript:...`), and control characters.
 */
export function sanitizeReturnUrl(raw: string | null | undefined): string {
  if (!raw) {
    return '/';
  }

  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) {
    return '/';
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  if (trimmed.includes('\\') || hasControlChar(trimmed)) {
    return '/';
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return '/';
  }
  if (
    decoded.startsWith('//') ||
    decoded.startsWith('/\\') ||
    decoded.includes('\\') ||
    hasControlChar(decoded)
  ) {
    return '/';
  }

  try {
    const parsed = new URL(trimmed, SAFE_ORIGIN);
    if (parsed.origin !== SAFE_ORIGIN) {
      return '/';
    }
    const normalizedPath = parsed.pathname;
    const normalized = `${normalizedPath}${parsed.search}${parsed.hash}`;
    if (
      !normalizedPath.startsWith('/') ||
      normalizedPath.startsWith('//') ||
      normalizedPath.startsWith('/\\') ||
      normalizedPath.includes('\\') ||
      hasControlChar(normalized)
    ) {
      return '/';
    }
    const decodedPath = decodeURIComponent(normalizedPath);
    if (
      decodedPath.startsWith('//') ||
      decodedPath.startsWith('/\\') ||
      decodedPath.includes('\\') ||
      hasControlChar(decodedPath)
    ) {
      return '/';
    }
    return normalized;
  } catch {
    return '/';
  }
}

/**
 * Returns `returnUrl` query params to pass between `/ingresar` and `/crear-cuenta`
 * only when the caller came with a non-root safe return URL.
 */
export function returnUrlQueryParams(raw: string | null | undefined): Record<string, string> | null {
  const safe = sanitizeReturnUrl(raw);
  return safe === '/' ? null : { returnUrl: safe };
}

export interface AuthBackLink {
  readonly labelKey: string;
  readonly link: ParsedInternalLink;
}

/**
 * Resolves the "Going back" destination and label for auth pages (spec 07):
 * the sanitized `returnUrl` if it is one of our pages, otherwise Home (`/`).
 */
export function resolveAuthBackLink(raw: string | null | undefined): AuthBackLink {
  const safe = sanitizeReturnUrl(raw);
  const link = parseInternalLink(safe);
  let labelKey = 'nav.back';
  if (link.path === '/') {
    labelKey = 'nav.home';
  } else if (link.path === '/clubes') {
    labelKey = 'nav.clubs';
  } else if (link.path.startsWith('/c/')) {
    labelKey = 'nav.schedule';
  } else if (link.path === '/mi-cuenta' || link.path.startsWith('/mi-cuenta/')) {
    labelKey = 'nav.account';
  } else if (link.path === '/admin' || link.path.startsWith('/admin/')) {
    labelKey = 'nav.admin';
  }
  return { labelKey, link };
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function isPasswordWithinBcryptLimit(value: string): boolean {
  return utf8ByteLength(value) <= MAX_PASSWORD_BYTES;
}

export interface ServerErrorState {
  readonly code: ApiErrorCode;
  readonly fallbackMessage: string;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function toServerErrorState(error: unknown): ServerErrorState {
  if (isApiError(error)) {
    const fieldErrors: Record<string, string> = {};
    for (const fe of error.fieldErrors) {
      if (fe.field && fe.code && !fieldErrors[fe.field]) {
        fieldErrors[fe.field] = fe.code;
      }
    }
    return {
      code: error.code,
      fallbackMessage: error.message,
      fieldErrors,
    };
  }

  return {
    code: 'INTERNAL_ERROR',
    fallbackMessage: 'errors.INTERNAL_ERROR',
    fieldErrors: {},
  };
}

export function resolveFieldErrorCode(
  code: string | undefined,
  field: 'email' | 'password' | 'fullName' | 'phone' | 'reference',
  transloco: TranslocoService,
  lang: string,
): string {
  if (!code) {
    return '';
  }
  const normalized = code.toLowerCase();
  if (field === 'email') {
    if (normalized.includes('blank') || normalized.includes('null') || normalized.includes('empty')) {
      return transloco.translate('auth.common.validation.emailRequired', {}, lang);
    }
    return transloco.translate('auth.common.validation.emailInvalid', {}, lang);
  }
  if (field === 'password') {
    if (normalized.includes('blank') || normalized.includes('null') || normalized.includes('empty')) {
      return transloco.translate('auth.common.validation.passwordRequired', {}, lang);
    }
    if (normalized.includes('byte') || normalized.includes('max')) {
      return transloco.translate('auth.common.validation.passwordMaxBytes', {}, lang);
    }
    return transloco.translate('auth.common.validation.passwordMinLength', {}, lang);
  }
  if (field === 'fullName') {
    if (normalized.includes('blank') || normalized.includes('null') || normalized.includes('empty')) {
      return transloco.translate('auth.common.validation.fullNameRequired', {}, lang);
    }
    return transloco.translate('auth.common.validation.fullNameMinLength', {}, lang);
  }
  if (field === 'phone') {
    return transloco.translate('auth.common.validation.phoneMaxLength', {}, lang);
  }
  if (field === 'reference') {
    return transloco.translate('home.regret.validation.referenceRequired', {}, lang);
  }
  return '';
}

export function resolveServerErrorMessage(
  state: ServerErrorState | null,
  transloco: TranslocoService,
  lang: string,
): string {
  if (!state) {
    return '';
  }
  if (state.code === 'NETWORK_ERROR') {
    const translated = transloco.translate('errors.network', {}, lang);
    return translated && translated !== 'errors.network' ? translated : state.fallbackMessage;
  }
  const translated = transloco.translate(state.code, {}, 'errors');
  return translated && translated !== state.code ? translated : state.fallbackMessage;
}

export function firstFieldErrorKind(
  errors: readonly { readonly kind: string }[],
): string | null {
  return errors.length > 0 ? errors[0].kind : null;
}
