import { afterNextRender, InjectionToken, Injector } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { combineLatest, map, Observable } from 'rxjs';
import { BookingPolicy } from '../../../api/models/booking-policy';
import { ApiErrorCode, isApiError } from '../../../core/http/api-error';

export const ADMIN_SETTINGS_CLOCK = new InjectionToken<() => Date>('ADMIN_SETTINGS_CLOCK', {
  providedIn: 'root',
  factory: () => () => new Date(),
});

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

/** Returns ISO weekday (1 = Monday .. 7 = Sunday) in the club's time zone, never the browser's. */
export function isoWeekdayInTimeZone(date: Date, timeZone: string): number {
  const shortName = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  }).format(date);
  return WEEKDAY_MAP[shortName] ?? 1;
}

/** Returns YYYY-MM-DD in the club's time zone, never the browser's. */
export function isoDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2027';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/** Runs a focus callback right after Angular flushes the next DOM render. */
export function focusAfterRender(injector: Injector, fn: () => void): void {
  afterNextRender(fn, { injector });
}

/** Moves focus to the first invalid control inside a form container after validation renders. */
export function focusFirstInvalidControl(
  root: HTMLElement | null | undefined,
  fallbackSelector?: string,
): void {
  if (!root) {
    return;
  }
  const tryFocus = (useFallback: boolean): boolean => {
    const target =
      root.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid-control="true"]') ??
      (useFallback && fallbackSelector ? root.querySelector<HTMLElement>(fallbackSelector) : null);
    if (target) {
      target.focus();
      target.scrollIntoView?.({ block: 'center' });
      return true;
    }
    return false;
  };
  queueMicrotask(() => {
    if (!tryFocus(true)) {
      setTimeout(() => {
        tryFocus(true);
      }, 0);
    }
  });
}

export interface SettingsServerError {
  readonly code: ApiErrorCode;
  readonly fallbackMessage: string;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function observeClubId(route: ActivatedRoute): Observable<string> {
  const paramMaps$ = route.pathFromRoot.map((segment) => segment.paramMap);
  return combineLatest(paramMaps$).pipe(
    map((maps) => {
      for (let i = maps.length - 1; i >= 0; i -= 1) {
        const candidate = maps[i].get('clubId');
        if (candidate) {
          return candidate;
        }
      }
      return '';
    }),
  );
}

export function toSettingsServerError(error: unknown): SettingsServerError {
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

export function resolveSettingsErrorMessage(
  state: SettingsServerError | null,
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
  const scopedKey = `errors.${state.code}`;
  const translated = transloco.translate(state.code, {}, 'errors');
  if (translated && translated !== state.code && translated !== scopedKey) {
    return translated;
  }
  const direct = transloco.translate(scopedKey, {}, lang);
  if (direct && direct !== scopedKey) {
    return direct;
  }
  return state.fallbackMessage;
}

export type PolicyFieldKey =
  | 'depositPercent'
  | 'holdMinutes'
  | 'cancellationDeadlineHours'
  | 'guestBookingWindowDays'
  | 'memberBookingWindowDays'
  | 'loyaltyMinCompleted'
  | 'loyaltyDepositPercent';

export interface PolicyFieldError {
  readonly key: string;
  readonly params?: Readonly<Record<string, number>>;
}

export type PolicyValidationErrors = Partial<Record<PolicyFieldKey, PolicyFieldError>>;

export function parseStrictInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Validates all range and cross-field constraints on BookingPolicy (spec 02, rule 9 + schema.sql).
 */
export function validateBookingPolicy(policy: {
  readonly depositPercent: number | null;
  readonly holdMinutes: number | null;
  readonly cancellationDeadlineHours: number | null;
  readonly guestBookingWindowDays: number | null;
  readonly memberBookingWindowDays: number | null;
  readonly loyaltyEnabled: boolean;
  readonly loyaltyMinCompleted: number | null;
  readonly loyaltyDepositPercent: number | null;
}): PolicyValidationErrors {
  const errors: PolicyValidationErrors = {};

  if (policy.depositPercent === null || policy.depositPercent < 1 || policy.depositPercent > 100) {
    errors.depositPercent = {
      key: 'admin-settings.club.validation.range',
      params: { min: 1, max: 100 },
    };
  }
  if (policy.holdMinutes === null || policy.holdMinutes < 5 || policy.holdMinutes > 30) {
    errors.holdMinutes = {
      key: 'admin-settings.club.validation.range',
      params: { min: 5, max: 30 },
    };
  }
  if (
    policy.cancellationDeadlineHours === null ||
    policy.cancellationDeadlineHours < 0 ||
    policy.cancellationDeadlineHours > 168
  ) {
    errors.cancellationDeadlineHours = {
      key: 'admin-settings.club.validation.range',
      params: { min: 0, max: 168 },
    };
  }
  if (
    policy.guestBookingWindowDays === null ||
    policy.guestBookingWindowDays < 1 ||
    policy.guestBookingWindowDays > 60
  ) {
    errors.guestBookingWindowDays = {
      key: 'admin-settings.club.validation.range',
      params: { min: 1, max: 60 },
    };
  }
  if (
    policy.memberBookingWindowDays === null ||
    policy.memberBookingWindowDays < 1 ||
    policy.memberBookingWindowDays > 90
  ) {
    errors.memberBookingWindowDays = {
      key: 'admin-settings.club.validation.range',
      params: { min: 1, max: 90 },
    };
  } else if (
    policy.guestBookingWindowDays !== null &&
    policy.memberBookingWindowDays < policy.guestBookingWindowDays
  ) {
    errors.memberBookingWindowDays = {
      key: 'admin-settings.club.validation.memberWindowAtLeastGuest',
      params: { min: policy.guestBookingWindowDays },
    };
  }

  if (
    policy.loyaltyMinCompleted === null ||
    policy.loyaltyMinCompleted < 1 ||
    policy.loyaltyMinCompleted > 100
  ) {
    errors.loyaltyMinCompleted = {
      key: 'admin-settings.club.validation.range',
      params: { min: 1, max: 100 },
    };
  }

  if (
    policy.loyaltyDepositPercent === null ||
    policy.loyaltyDepositPercent < 1 ||
    policy.loyaltyDepositPercent > 100
  ) {
    errors.loyaltyDepositPercent = {
      key: 'admin-settings.club.validation.range',
      params: { min: 1, max: 100 },
    };
  } else if (
    policy.depositPercent !== null &&
    policy.loyaltyDepositPercent > policy.depositPercent
  ) {
    errors.loyaltyDepositPercent = {
      key: 'admin-settings.club.validation.loyaltyDepositAtMostNormal',
      params: { max: policy.depositPercent },
    };
  }

  return errors;
}

export function isPolicyEqual(a: BookingPolicy, b: BookingPolicy): boolean {
  return (
    a.depositPercent === b.depositPercent &&
    a.holdMinutes === b.holdMinutes &&
    a.cancellationDeadlineHours === b.cancellationDeadlineHours &&
    a.guestBookingWindowDays === b.guestBookingWindowDays &&
    a.memberBookingWindowDays === b.memberBookingWindowDays &&
    a.loyaltyEnabled === b.loyaltyEnabled &&
    a.loyaltyMinCompleted === b.loyaltyMinCompleted &&
    a.loyaltyDepositPercent === b.loyaltyDepositPercent
  );
}
