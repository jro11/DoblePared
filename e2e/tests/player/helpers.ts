import { randomUUID } from 'node:crypto';
import { APIRequestContext, expect, Locator, Page } from '@playwright/test';
import { resolveRuntimeEnv } from '../../scripts/env.mjs';
import { queryPg, sqlLiteral } from './pg-client';

const runtime = resolveRuntimeEnv();
export const BACKEND_API_URL = `http://localhost:${runtime.backendPort}/api/v1`;
export const CORDOBA_TIMEZONE = 'America/Argentina/Cordoba';
const MANAGE_TOKEN_STORAGE_KEY = 'doblepared.booking.manageTokens';

export interface AvailabilitySlot {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: 'PAST' | 'TAKEN' | 'HELD' | 'AVAILABLE';
  readonly priceCents: number;
  readonly depositCents: number;
}

export interface AvailabilityCourt {
  readonly court: {
    readonly id: string;
    readonly name: string;
    readonly sport: 'PADEL' | 'FOOTBALL_5' | 'TENNIS';
    readonly indoor: boolean;
    readonly slotMinutes: number;
  };
  readonly slots: AvailabilitySlot[];
}

export interface DayAvailabilityResponse {
  readonly date: string;
  readonly open: boolean;
  readonly lastBookableDate: string;
  readonly courts: AvailabilityCourt[];
}

export interface BookingResponse {
  readonly reference: string;
  readonly status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED' | 'EXPIRED';
  readonly startsAt: string;
  readonly endsAt: string;
  readonly priceCents: number;
  readonly depositCents: number;
  readonly canCancel: boolean;
  readonly cancelledBy?: 'CUSTOMER' | 'CLUB' | null;
  readonly holdExpiresAt?: string | null;
  readonly refund?: {
    readonly amountCents: number;
    readonly status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
    readonly completedAt?: string | null;
  } | null;
}

export interface PickedSlot {
  readonly slug: string;
  readonly date: string;
  readonly courtId: string;
  readonly courtName: string;
  readonly sport: 'PADEL' | 'FOOTBALL_5' | 'TENNIS';
  readonly startsAt: string;
  readonly endsAt: string;
  readonly hourLabel: string;
  readonly priceCents: number;
  readonly depositCents: number;
  readonly otherAvailableCount: number;
}

export interface DbBookingPaymentState {
  readonly bookingStatus: string;
  readonly paymentStatus: string;
  readonly refundStatus: string | null;
  readonly refundReason: string | null;
  readonly refundAmountCents: number | null;
  readonly refundCompletedAt: string | null;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Local calendar date YYYY-MM-DD in Córdoba time zone plus the given number of days. */
export function cordobaDatePlus(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CORDOBA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** Formats an ISO instant as 24-hour HH:mm in Córdoba time zone. */
export function formatCordobaHour(isoInstant: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: CORDOBA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(isoInstant));
}

export function uniqueGuestEmail(scenario: string, projectName: string): string {
  const safeScenario = scenario.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const safeProject = projectName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return `e2e-${safeScenario}-${safeProject}-${randomUUID().slice(0, 8)}@example.com`;
}

/**
 * Picks an available slot on a scenario-owned (courtName, dayOffset) partition so parallel
 * projects and repeated runs against the same database never collide on the same slot.
 */
export async function pickAvailableSlot(
  request: APIRequestContext,
  options: {
    readonly slug: string;
    readonly courtName: string;
    readonly dayOffsets: readonly number[];
  },
): Promise<PickedSlot> {
  for (const offset of options.dayOffsets) {
    const date = cordobaDatePlus(offset);
    const response = await request.get(`${BACKEND_API_URL}/clubs/${options.slug}/availability?date=${date}`);
    expect(response.status(), `GET availability for ${options.slug} on ${date}`).toBe(200);
    const availability = (await response.json()) as DayAvailabilityResponse;
    if (!availability.open) {
      continue;
    }

    const courtEntry = availability.courts.find((entry) => entry.court.name === options.courtName);
    if (!courtEntry) {
      throw new Error(`Court "${options.courtName}" not found in ${options.slug}`);
    }

    const slot = courtEntry.slots.find((item) => item.status === 'AVAILABLE');
    if (!slot) {
      continue;
    }

    const sameSportAvailable = availability.courts
      .filter((entry) => entry.court.sport === courtEntry.court.sport)
      .flatMap((entry) => entry.slots)
      .filter((item) => item.status === 'AVAILABLE').length;

    return {
      slug: options.slug,
      date,
      courtId: courtEntry.court.id,
      courtName: courtEntry.court.name,
      sport: courtEntry.court.sport,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      hourLabel: formatCordobaHour(slot.startsAt),
      priceCents: slot.priceCents,
      depositCents: slot.depositCents,
      otherAvailableCount: Math.max(0, sameSportAvailable - 1),
    };
  }

  throw new Error(
    `No AVAILABLE slot found for ${options.slug} / ${options.courtName} across day offsets [${options.dayOffsets.join(', ')}]`,
  );
}

export function dateOptionLocator(page: Page, dateIso: string): Locator {
  return page.locator(`app-date-strip [role="option"][data-date="${dateIso}"]`);
}

export function slotButtonLocator(page: Page, hourLabel: string, courtName: string): Locator {
  return page.getByRole('button', {
    name: new RegExp(`^${escapeRegex(hourLabel)},\\s*${escapeRegex(courtName)}\\b`),
  });
}

export function unavailableSlotLocator(
  page: Page,
  startsAt: string,
  courtName: string,
  statusLabel: string,
): Locator {
  return page
    .locator(`time[datetime="${startsAt}"]`)
    .locator('..')
    .locator('app-slot-button', { hasText: courtName })
    .getByText(statusLabel, { exact: true });
}

export async function readManageTokenFromStorage(page: Page, reference: string): Promise<string> {
  const token = await page.evaluate(
    ({ key, ref }) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as Record<string, { token?: string }>;
      return parsed[ref]?.token ?? null;
    },
    { key: MANAGE_TOKEN_STORAGE_KEY, ref: reference },
  );
  expect(token, `manageToken stored in localStorage for booking ${reference}`).toBeTruthy();
  return token as string;
}

export function extractReferenceFromCheckoutUrl(url: string): string {
  const parsed = new URL(url);
  const reference = parsed.searchParams.get('reference');
  expect(reference, `reference query param in checkout URL ${url}`).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  return reference as string;
}

export function extractOrderIdFromCheckoutUrl(url: string): string {
  const parsed = new URL(url);
  const match = /^\/dev\/checkout\/([^/]+)$/.exec(parsed.pathname);
  expect(match, `orderId in checkout URL ${url}`).toBeTruthy();
  return decodeURIComponent(match![1]);
}

export function sportToQueryParam(sport: 'PADEL' | 'FOOTBALL_5' | 'TENNIS'): string {
  switch (sport) {
    case 'PADEL':
      return 'padel';
    case 'FOOTBALL_5':
      return 'futbol5';
    case 'TENNIS':
      return 'tenis';
  }
}

export async function approveFakePaymentOnServer(
  request: APIRequestContext,
  orderId: string,
): Promise<void> {
  const sessionRes = await request.get(`${BACKEND_API_URL}/auth/session`);
  expect(sessionRes.status(), 'GET /auth/session to obtain CSRF cookie').toBe(200);

  const storage = await request.storageState();
  const fromJar = storage.cookies.find((cookie) => cookie.name === 'XSRF-TOKEN')?.value;
  const setCookie = sessionRes
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value)
    .find((cookie) => cookie.startsWith('XSRF-TOKEN='));
  const fromHeader = setCookie
    ? setCookie.slice('XSRF-TOKEN='.length, setCookie.indexOf(';'))
    : undefined;
  const xsrfToken = fromJar || fromHeader;
  expect(xsrfToken, 'XSRF-TOKEN cookie from /auth/session').toBeTruthy();

  const approveRes = await request.post(
    `${BACKEND_API_URL}/dev/fake-payments/${encodeURIComponent(orderId)}/approve`,
    {
      headers: {
        Cookie: `XSRF-TOKEN=${xsrfToken}`,
        'X-XSRF-TOKEN': xsrfToken!,
      },
    },
  );
  expect(approveRes.status(), `POST /dev/fake-payments/${orderId}/approve`).toBe(204);
}

export async function getBookingOnServer(
  request: APIRequestContext,
  reference: string,
  manageToken: string,
): Promise<BookingResponse> {
  const response = await request.get(`${BACKEND_API_URL}/bookings/${reference}`, {
    headers: { 'X-Manage-Token': manageToken },
  });
  expect(response.status(), `GET /bookings/${reference}`).toBe(200);
  return (await response.json()) as BookingResponse;
}

export async function getSlotStatusOnServer(
  request: APIRequestContext,
  slug: string,
  date: string,
  courtId: string,
  startsAt: string,
): Promise<AvailabilitySlot['status']> {
  const response = await request.get(`${BACKEND_API_URL}/clubs/${slug}/availability?date=${date}`);
  expect(response.status(), `GET availability for ${slug} on ${date}`).toBe(200);
  const availability = (await response.json()) as DayAvailabilityResponse;
  const court = availability.courts.find((entry) => entry.court.id === courtId);
  expect(court, `court ${courtId} in availability response`).toBeTruthy();
  const targetMs = Date.parse(startsAt);
  const slot = court?.slots.find((item) => Date.parse(item.startsAt) === targetMs);
  expect(slot, `slot ${startsAt} on court ${courtId}`).toBeTruthy();
  return slot!.status;
}

export async function getBookingPaymentStateInDb(reference: string): Promise<DbBookingPaymentState> {
  const rows = await queryPg(`
    SELECT
      b.status AS booking_status,
      p.status AS payment_status,
      r.status AS refund_status,
      r.reason AS refund_reason,
      r.amount_cents AS refund_amount_cents,
      r.completed_at AS refund_completed_at
    FROM booking b
    JOIN payment p ON p.booking_id = b.id
    LEFT JOIN refund r ON r.payment_id = p.id
    WHERE b.reference = ${sqlLiteral(reference)}
  `);
  expect(rows, `database row for booking ${reference}`).toHaveLength(1);
  const row = rows[0];
  return {
    bookingStatus: row.booking_status ?? '',
    paymentStatus: row.payment_status ?? '',
    refundStatus: row.refund_status,
    refundReason: row.refund_reason,
    refundAmountCents: row.refund_amount_cents === null ? null : Number(row.refund_amount_cents),
    refundCompletedAt: row.refund_completed_at,
  };
}

/**
 * The shortest hold a club can configure is 5 minutes (schema CHECK hold_minutes BETWEEN 5 AND 30).
 * To test real hold expiry without a fixed wait, we backdate hold_expires_at in PostgreSQL and let
 * the real backend availability check / booking request / expiry job handle the transition.
 */
export async function backdateHoldExpiryInDb(reference: string): Promise<void> {
  const rows = await queryPg(`
    UPDATE booking
    SET hold_expires_at = now() - interval '1 minute'
    WHERE reference = ${sqlLiteral(reference)}
      AND status = 'PENDING_PAYMENT'
    RETURNING reference
  `);
  expect(rows, `backdated hold_expires_at for PENDING_PAYMENT booking ${reference}`).toHaveLength(1);
}

export function trackBrowserErrors(
  page: Page,
  options?: { readonly ignoreConsole?: (text: string, url: string) => boolean },
): { readonly assertNoErrors: () => void } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const url = msg.location().url;
      if (!options?.ignoreConsole?.(text, url)) {
        consoleErrors.push(`${text} (${url})`);
      }
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return {
    assertNoErrors: () => {
      expect(consoleErrors, 'browser console errors').toEqual([]);
      expect(pageErrors, 'uncaught page errors').toEqual([]);
    },
  };
}
