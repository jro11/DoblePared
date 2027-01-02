import { ParamMap } from '@angular/router';
import { BookingStatus } from '../../../api/models/booking-status';
import { isIsoDate } from '../agenda/admin-agenda.utils';

export const BOOKING_STATUS_FILTERS: readonly BookingStatus[] = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'CANCELLED',
  'EXPIRED',
];

const VALID_STATUS_SET = new Set<string>(BOOKING_STATUS_FILTERS);

export const DEFAULT_BOOKINGS_PAGE_SIZE = 20;

export interface BookingsFilterState {
  readonly q: string;
  readonly from: string;
  readonly to: string;
  readonly statuses: readonly BookingStatus[];
  readonly page: number;
}

export function parseBookingsFilters(queryParams: ParamMap): BookingsFilterState {
  const q = (queryParams.get('q') ?? '').trim().slice(0, 100);
  const rawFrom = queryParams.get('from');
  const rawTo = queryParams.get('to');
  const from = isIsoDate(rawFrom) ? rawFrom : '';
  const to = isIsoDate(rawTo) ? rawTo : '';

  const rawStatuses = queryParams.getAll('status');
  const statuses: BookingStatus[] = [];
  const seen = new Set<string>();
  for (const entry of rawStatuses) {
    for (const part of entry.split(',')) {
      const normalized = part.trim().toUpperCase();
      if (VALID_STATUS_SET.has(normalized) && !seen.has(normalized)) {
        seen.add(normalized);
        statuses.push(normalized as BookingStatus);
      }
    }
  }

  const rawPage = Number(queryParams.get('page') ?? '0');
  const page = Number.isInteger(rawPage) && rawPage >= 0 ? rawPage : 0;

  return { q, from, to, statuses, page };
}

export function serializeBookingsFilters(
  filters: BookingsFilterState,
): Record<string, string | string[] | null> {
  return {
    q: filters.q ? filters.q : null,
    from: filters.from ? filters.from : null,
    to: filters.to ? filters.to : null,
    status: filters.statuses.length > 0 ? [...filters.statuses] : null,
    page: filters.page > 0 ? String(filters.page) : null,
  };
}

export function hasActiveBookingsFilters(filters: BookingsFilterState): boolean {
  return (
    filters.q.length > 0 ||
    filters.from.length > 0 ||
    filters.to.length > 0 ||
    filters.statuses.length > 0
  );
}

export function isDateRangeValid(from: string, to: string): boolean {
  if (!from || !to) {
    return true;
  }
  return to >= from;
}
