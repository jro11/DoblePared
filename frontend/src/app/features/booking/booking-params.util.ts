import { Booking } from '../../api/models/booking';
import { Court } from '../../api/models/court';
import { DayAvailability } from '../../api/models/day-availability';
import { Slot } from '../../api/models/slot';
import { Sport } from '../../api/models/sport';
import { formatClubTime } from '../../core/pipes/club-time.pipe';

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const SPORT_TO_PARAM: Record<Sport, string> = {
  PADEL: 'padel',
  FOOTBALL_5: 'futbol5',
  TENNIS: 'tenis',
};

export function sportToQueryParam(sport: Sport): string {
  return SPORT_TO_PARAM[sport];
}

/**
 * Extracts the club's local `YYYY-MM-DD` date for a UTC instant, independent of the browser timezone.
 */
export function localDateInTimeZone(isoInstant: string, timeZone: string): string {
  const date = new Date(isoInstant);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  let year = '';
  let month = '';
  let day = '';
  for (const part of parts) {
    if (part.type === 'year') {
      year = part.value;
    } else if (part.type === 'month') {
      month = part.value;
    } else if (part.type === 'day') {
      day = part.value;
    }
  }
  return year && month && day ? `${year}-${month}-${day}` : '';
}

/**
 * Query parameters (`dia` and `deporte`) to return from a booking screen to the club's schedule.
 */
export function bookingScheduleQueryParams(booking: Booking): Record<string, string> {
  const dia = localDateInTimeZone(booking.startsAt, booking.club.timezone);
  const deporte = sportToQueryParam(booking.court.sport);
  return dia ? { dia, deporte } : { deporte };
}

export function isValidLocalDate(value: string | null | undefined): value is string {
  if (!value || !LOCAL_DATE_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isValidLocalTime(value: string | null | undefined): value is string {
  return Boolean(value && LOCAL_TIME_PATTERN.test(value));
}

export interface MatchedSlot {
  readonly court: Court;
  readonly slot: Slot;
}

/**
 * Matches the court and slot from `getAvailability` using the `cancha` (court id)
 * and `hora` (HH:mm in the club's time zone) query parameters from Spec 07.
 */
export function matchSlotInAvailability(
  availability: DayAvailability,
  timeZone: string,
  courtId: string,
  hour: string,
): MatchedSlot | null {
  const courtEntry = availability.courts.find((entry) => entry.court.id === courtId);
  if (!courtEntry) {
    return null;
  }

  const matchedSlot = courtEntry.slots.find(
    (slot) => formatClubTime(slot.startsAt, timeZone, 'time', 'es') === hour,
  );
  if (!matchedSlot) {
    return null;
  }

  return { court: courtEntry.court, slot: matchedSlot };
}

/**
 * Computes the preview cancellation deadline before a booking exists on the server:
 * `startsAt - cancellationDeadlineHours`. Once the booking exists, always display
 * the server's `booking.refundableUntil` instead.
 */
export function computeRefundableUntil(
  startsAtIso: string,
  cancellationDeadlineHours: number,
): Date | null {
  const startMs = Date.parse(startsAtIso);
  if (Number.isNaN(startMs)) {
    return null;
  }
  const hours = Math.max(0, cancellationDeadlineHours);
  return new Date(startMs - hours * 60 * 60 * 1000);
}

export function formatRemainingDuration(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
