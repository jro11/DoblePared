import { AdminBooking } from '../../../api/models/admin-booking';
import { AdminCourt } from '../../../api/models/admin-court';
import { Agenda } from '../../../api/models/agenda';
import { AppLang } from '../../../core/i18n/locale.service';
import { formatClubTime } from '../../../core/pipes/club-time.pipe';

export type AgendaBlockKind = 'ONLINE' | 'MANUAL' | 'RECURRING' | 'BLOCK';

export const AGENDA_ROW_MINUTES = 30;
const MINUTES_PER_DAY = 1440;
const CORRECTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface AgendaRowTick {
  readonly minute: number;
  readonly label: string;
  readonly isHour: boolean;
  readonly isAfterMidnight: boolean;
  readonly isOutsideHours: boolean;
}

export interface AgendaPlacedBooking {
  readonly booking: AdminBooking;
  readonly kind: AgendaBlockKind;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly durationMinutes: number;
  readonly rowStart: number;
  readonly rowSpan: number;
  readonly startTimeLabel: string;
  readonly endTimeLabel: string;
  readonly timeRangeLabel: string;
  readonly displayName: string;
  readonly isCompact: boolean;
  readonly isOutsideHours: boolean;
}

export interface AgendaEmptyCell {
  readonly id: string;
  readonly courtId: string;
  readonly courtName: string;
  readonly courtActive: boolean;
  readonly courtSlotMinutes: 60 | 90 | 120;
  readonly minute: number;
  readonly endMinute: number;
  readonly rowStart: number;
  readonly timeLabel: string;
  readonly isOutsideHours: boolean;
}

export interface AgendaCourtColumn {
  readonly court: AdminCourt;
  readonly bookings: readonly AgendaPlacedBooking[];
  /** Number of actual bookings on this court (excludes maintenance blocks). */
  readonly bookingCount: number;
  readonly blockCount: number;
  readonly emptyCells: readonly AgendaEmptyCell[];
}

export interface AgendaGridModel {
  readonly date: string;
  readonly isClosedDay: boolean;
  readonly opensMinute: number | null;
  readonly closesMinute: number | null;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly rowCount: number;
  readonly rows: readonly AgendaRowTick[];
  readonly courts: readonly AgendaCourtColumn[];
  /** Number of actual bookings on this day (excludes maintenance blocks). */
  readonly totalBookings: number;
  readonly totalBlocks: number;
  /** Total occupied items on the grid (bookings + blocks). */
  readonly totalItems: number;
  readonly upcomingBookings: readonly AgendaPlacedBooking[];
}

export interface AgendaNowIndicator {
  readonly minute: number;
  readonly timeLabel: string;
  readonly rowIndex: number;
  readonly offsetPercentInRow: number;
}

export interface BookingActionEligibility {
  readonly isBlock: boolean;
  readonly canMarkCompleted: boolean;
  readonly canMarkNoShow: boolean;
  readonly statusLockedBeforeStart: boolean;
  readonly correctionWindowClosed: boolean;
  readonly balanceCents: number;
  readonly canRecordBalance: boolean;
  readonly canEditNotes: boolean;
  readonly requiresNonEmptyNotes: boolean;
  readonly canCancel: boolean;
  readonly willRefundDeposit: boolean;
}

function parseIsoParts(isoDate: string): [number, number, number] | null {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return [year, month, day];
}

export function isIsoDate(value: string | null | undefined): value is string {
  return typeof value === 'string' && parseIsoParts(value) !== null;
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const from = parseIsoParts(fromIso);
  const to = parseIsoParts(toIso);
  if (!from || !to) {
    return 0;
  }
  const msPerDay = 86_400_000;
  const fromMs = Date.UTC(from[0], from[1] - 1, from[2]);
  const toMs = Date.UTC(to[0], to[1] - 1, to[2]);
  return Math.round((toMs - fromMs) / msPerDay);
}

export function addDaysIso(isoDate: string, days: number): string {
  const parsed = parseIsoParts(isoDate);
  if (!parsed) {
    return isoDate;
  }
  const [year, month, day] = parsed;
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const CLUB_PART_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function getClubPartFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = CLUB_PART_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    CLUB_PART_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function extractClubDateTimeParts(
  instant: Date,
  timeZone: string,
): { isoDate: string; year: number; month: number; day: number; hour: number; minute: number } {
  const parts = getClubPartFormatter(timeZone).formatToParts(instant);

  let year = '1970';
  let month = '01';
  let day = '01';
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = part.value;
        break;
      case 'month':
        month = part.value;
        break;
      case 'day':
        day = part.value;
        break;
      case 'hour': {
        const parsedHour = Number(part.value);
        hour = parsedHour === 24 ? 0 : parsedHour;
        break;
      }
      case 'minute':
        minute = Number(part.value);
        break;
    }
  }

  return {
    isoDate: `${year}-${month}-${day}`,
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour,
    minute,
  };
}

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in the club's IANA time zone.
 */
export function todayInClubTimeZone(timeZone: string, now: Date): string {
  return extractClubDateTimeParts(now, timeZone).isoDate;
}

/**
 * Converts a club-local date (`YYYY-MM-DD`) + minutes from local midnight (supports >= 1440 for
 * post-midnight times) to an exact UTC ISO-8601 instant, completely independent of browser timezone.
 */
export function clubLocalMinuteToUtcIso(
  agendaDate: string,
  minuteOfDay: number,
  timeZone: string,
): string {
  const dayOffset = Math.floor(minuteOfDay / MINUTES_PER_DAY);
  const normalizedMinutes = ((minuteOfDay % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const targetDate = dayOffset === 0 ? agendaDate : addDaysIso(agendaDate, dayOffset);
  const parsed = parseIsoParts(targetDate);
  if (!parsed) {
    return new Date().toISOString();
  }

  const [year, month, day] = parsed;
  const hour = Math.floor(normalizedMinutes / 60);
  const minute = normalizedMinutes % 60;
  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  let guessMs = targetAsUtcMs;
  for (let pass = 0; pass < 2; pass++) {
    const actual = extractClubDateTimeParts(new Date(guessMs), timeZone);
    const actualAsUtcMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      0,
      0,
    );
    const diff = targetAsUtcMs - actualAsUtcMs;
    if (diff === 0) {
      break;
    }
    guessMs += diff;
  }

  return new Date(guessMs).toISOString();
}

/**
 * Formats an ISO local date (`YYYY-MM-DD`) as a full day label without browser timezone drift.
 */
export function formatAgendaDateHeading(isoDate: string, lang: AppLang): string {
  const parsed = parseIsoParts(isoDate);
  if (!parsed) {
    return isoDate;
  }
  const noonUtc = new Date(Date.UTC(parsed[0], parsed[1] - 1, parsed[2], 12, 0, 0));
  const localeTag = lang === 'en' ? 'en-US' : 'es-AR';
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat(localeTag, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).formatToParts(noonUtc)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  const text =
    lang === 'en'
      ? `${parts['weekday']}, ${parts['month']} ${parts['day']}`
      : `${parts['weekday']} ${parts['day']} de ${parts['month']}`;

  return text ? text.charAt(0).toUpperCase() + text.slice(1) : isoDate;
}

export function resolveBlockKind(booking: AdminBooking): AgendaBlockKind {
  if (booking.kind === 'BLOCK') {
    return 'BLOCK';
  }
  if (booking.seriesId) {
    return 'RECURRING';
  }
  if (booking.kind === 'MANUAL') {
    return 'MANUAL';
  }
  return 'ONLINE';
}

/**
 * Converts a UTC instant to minutes relative to 00:00 of `agendaDate` in the club's time zone.
 * Post-midnight instants on the following local day return values >= 1440 (e.g. 01:00 -> 1500).
 */
export function minuteOfDayInTimeZone(
  isoInstant: string | Date,
  agendaDate: string,
  timeZone: string,
): number {
  const date = isoInstant instanceof Date ? isoInstant : new Date(isoInstant);
  if (Number.isNaN(date.getTime())) {
    return 0;
  }
  const local = extractClubDateTimeParts(date, timeZone);
  const dayDelta = diffDaysIso(agendaDate, local.isoDate);
  return dayDelta * MINUTES_PER_DAY + local.hour * 60 + local.minute;
}

export function formatMinuteLabel(minuteOfDay: number): string {
  const normalized = ((minuteOfDay % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function formatHoldRemaining(
  holdExpiresAt: string | null | undefined,
  now: Date,
  lang: AppLang,
): string | null {
  if (!holdExpiresAt) {
    return null;
  }
  const expiresMs = new Date(holdExpiresAt).getTime();
  if (Number.isNaN(expiresMs)) {
    return null;
  }

  const remainingSeconds = Math.ceil((expiresMs - now.getTime()) / 1000);
  if (remainingSeconds <= 0) {
    return lang === 'en' ? 'Expiring' : 'Venciendo';
  }

  if (remainingSeconds >= 3600) {
    const hours = Math.floor(remainingSeconds / 3600);
    const mins = Math.floor((remainingSeconds % 3600) / 60);
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }

  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes which backend actions are valid for a booking at `now`, following Spec 06 rules:
 * - Blocks have no COMPLETED/NO_SHOW transitions and must keep non-empty notes.
 * - CONFIRMED -> COMPLETED/NO_SHOW only once now >= startsAt.
 * - COMPLETED <-> NO_SHOW correction allowed until endsAt + 7 days; never back to CONFIRMED.
 * - Cancel allowed for CONFIRMED and PENDING_PAYMENT; paid online deposits refund in full.
 */
export function computeBookingActions(booking: AdminBooking, now: Date): BookingActionEligibility {
  const isBlock = booking.kind === 'BLOCK';
  const nowMs = now.getTime();
  const startsMs = Date.parse(booking.startsAt);
  const endsMs = Date.parse(booking.endsAt);

  const hasStarted = !Number.isNaN(startsMs) && nowMs >= startsMs;
  const withinCorrectionWindow = !Number.isNaN(endsMs) && nowMs <= endsMs + CORRECTION_WINDOW_MS;

  let canMarkCompleted = false;
  let canMarkNoShow = false;
  let statusLockedBeforeStart = false;
  let correctionWindowClosed = false;

  if (!isBlock) {
    if (booking.status === 'CONFIRMED') {
      if (hasStarted) {
        canMarkCompleted = true;
        canMarkNoShow = true;
      } else {
        statusLockedBeforeStart = true;
      }
    } else if (booking.status === 'COMPLETED') {
      if (withinCorrectionWindow) {
        canMarkNoShow = true;
      } else {
        correctionWindowClosed = true;
      }
    } else if (booking.status === 'NO_SHOW') {
      if (withinCorrectionWindow) {
        canMarkCompleted = true;
      } else {
        correctionWindowClosed = true;
      }
    }
  }

  const balanceCents = Math.max(0, booking.priceCents - booking.depositCents);
  const canRecordBalance =
    !isBlock &&
    balanceCents > 0 &&
    (booking.status === 'CONFIRMED' ||
      booking.status === 'COMPLETED' ||
      booking.status === 'NO_SHOW');

  const canEditNotes = booking.status !== 'CANCELLED' && booking.status !== 'EXPIRED';
  const canCancel = booking.status === 'CONFIRMED' || booking.status === 'PENDING_PAYMENT';
  const willRefundDeposit =
    !isBlock && booking.depositCents > 0 && booking.paymentStatus === 'PAID';

  return {
    isBlock,
    canMarkCompleted,
    canMarkNoShow,
    statusLockedBeforeStart,
    correctionWindowClosed,
    balanceCents,
    canRecordBalance,
    canEditNotes,
    requiresNonEmptyNotes: isBlock,
    canCancel,
    willRefundDeposit,
  };
}

export function buildWhatsAppUrl(
  phone: string | null | undefined,
  message: string,
): string | null {
  if (!phone) {
    return null;
  }
  const digits = phone.replace(/\D+/g, '');
  if (digits.length < 6) {
    return null;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function durationChoicesForKind(kind: 'MANUAL' | 'BLOCK'): readonly number[] {
  if (kind === 'MANUAL') {
    return [30, 60, 90, 120, 150, 180, 240, 300, 360];
  }
  return [30, 60, 90, 120, 180, 240, 360, 480, 720, 1440];
}

const MAX_PRICE_CENTS = 10_000_000_000n;

function padFractionToCents(fraction: string): string {
  return fraction.length === 1 ? `${fraction}0` : fraction;
}

/**
 * Parses Argentine and standard price strings into integer cents.
 * Accepts "7200", "7.200", "40.000,50", "40000,5", "0";
 * refuses scientific notation ("4e4"), negatives ("-5"), and malformed separators ("1.0000").
 */
export function parsePriceToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\$/, '').trim();
  if (!cleaned || !/^[0-9.,]+$/.test(cleaned)) {
    return null;
  }

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let wholeStr: string;
  let decimalStr = '00';

  if (hasDot && hasComma) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      if (!/^[1-9]\d{0,2}(\.\d{3})+,\d{1,2}$/.test(cleaned)) {
        return null;
      }
      const [intPart, decPart] = cleaned.split(',');
      wholeStr = intPart.replaceAll('.', '');
      decimalStr = padFractionToCents(decPart);
    } else {
      if (!/^[1-9]\d{0,2}(,\d{3})+\.\d{1,2}$/.test(cleaned)) {
        return null;
      }
      const [intPart, decPart] = cleaned.split('.');
      wholeStr = intPart.replaceAll(',', '');
      decimalStr = padFractionToCents(decPart);
    }
  } else if (hasDot) {
    if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(cleaned)) {
      wholeStr = cleaned.replaceAll('.', '');
    } else if (/^\d+\.\d{1,2}$/.test(cleaned)) {
      const [intPart, decPart] = cleaned.split('.');
      wholeStr = intPart;
      decimalStr = padFractionToCents(decPart);
    } else {
      return null;
    }
  } else if (hasComma) {
    if (/^[1-9]\d{0,2}(,\d{3})+$/.test(cleaned)) {
      wholeStr = cleaned.replaceAll(',', '');
    } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
      const [intPart, decPart] = cleaned.split(',');
      wholeStr = intPart;
      decimalStr = padFractionToCents(decPart);
    } else {
      return null;
    }
  } else {
    if (!/^\d+$/.test(cleaned)) {
      return null;
    }
    wholeStr = cleaned;
  }

  const cents = BigInt(wholeStr) * 100n + BigInt(decimalStr);
  if (cents < 0n || cents > MAX_PRICE_CENTS) {
    return null;
  }
  return Number(cents);
}

function floorToRow(minute: number): number {
  return Math.floor(minute / AGENDA_ROW_MINUTES) * AGENDA_ROW_MINUTES;
}

function ceilToRow(minute: number): number {
  return Math.ceil(minute / AGENDA_ROW_MINUTES) * AGENDA_ROW_MINUTES;
}

export function buildAgendaGridModel(agenda: Agenda, timeZone: string): AgendaGridModel {
  const isClosedDay = agenda.opensMinute === null || agenda.closesMinute === null;

  const bookingsByCourtId = new Map<string, AdminBooking[]>();
  const bookingCountsByCourtId = new Map<string, number>();

  for (const booking of agenda.bookings) {
    const courtId = booking.court.id;
    const list = bookingsByCourtId.get(courtId);
    if (list) {
      list.push(booking);
    } else {
      bookingsByCourtId.set(courtId, [booking]);
    }
    bookingCountsByCourtId.set(courtId, (bookingCountsByCourtId.get(courtId) ?? 0) + 1);
  }

  const visibleCourts: AdminCourt[] = agenda.courts
    .filter((court) => court.active || (bookingCountsByCourtId.get(court.id) ?? 0) > 0)
    .slice()
    .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));

  const knownCourtIds = new Set(visibleCourts.map((c) => c.id));
  for (const booking of agenda.bookings) {
    if (!knownCourtIds.has(booking.court.id)) {
      knownCourtIds.add(booking.court.id);
      visibleCourts.push({
        ...booking.court,
        active: false,
        displayOrder: visibleCourts.length,
      });
    }
  }

  interface BookingSpan {
    readonly booking: AdminBooking;
    readonly startMinute: number;
    readonly endMinute: number;
  }

  const spansByBookingId = new Map<string, BookingSpan>();
  let minBookingStart = Number.POSITIVE_INFINITY;
  let maxBookingEnd = Number.NEGATIVE_INFINITY;

  for (const booking of agenda.bookings) {
    const startMinute = minuteOfDayInTimeZone(booking.startsAt, agenda.date, timeZone);
    const rawEndMinute = minuteOfDayInTimeZone(booking.endsAt, agenda.date, timeZone);
    const endMinute = Math.max(startMinute + 1, rawEndMinute);
    spansByBookingId.set(booking.id, { booking, startMinute, endMinute });
    if (startMinute < minBookingStart) minBookingStart = startMinute;
    if (endMinute > maxBookingEnd) maxBookingEnd = endMinute;
  }

  let startMinute = 0;
  let endMinute = 0;

  if (!isClosedDay && agenda.opensMinute !== null && agenda.closesMinute !== null) {
    startMinute = floorToRow(agenda.opensMinute);
    endMinute = ceilToRow(agenda.closesMinute);
    if (agenda.bookings.length > 0) {
      startMinute = Math.min(startMinute, floorToRow(minBookingStart));
      endMinute = Math.max(endMinute, ceilToRow(maxBookingEnd));
    }
    if (endMinute <= startMinute) {
      endMinute = startMinute + 60;
    }
  } else if (agenda.bookings.length > 0) {
    startMinute = floorToRow(minBookingStart);
    endMinute = ceilToRow(maxBookingEnd);
    if (endMinute - startMinute < 60) {
      endMinute = startMinute + 60;
    }
  }

  const rowCount = Math.max(0, Math.round((endMinute - startMinute) / AGENDA_ROW_MINUTES));
  const rows: AgendaRowTick[] = [];

  for (let i = 0; i < rowCount; i++) {
    const minute = startMinute + i * AGENDA_ROW_MINUTES;
    const outsideHours =
      isClosedDay ||
      agenda.opensMinute === null ||
      agenda.closesMinute === null ||
      minute < agenda.opensMinute ||
      minute >= agenda.closesMinute;

    rows.push({
      minute,
      label: formatMinuteLabel(minute),
      isHour: ((minute % 60) + 60) % 60 === 0,
      isAfterMidnight: minute >= MINUTES_PER_DAY,
      isOutsideHours: outsideHours,
    });
  }

  const courtOrder = new Map<string, number>();
  visibleCourts.forEach((court, idx) => courtOrder.set(court.id, idx));

  const allPlaced: AgendaPlacedBooking[] = [];
  let totalBookings = 0;
  let totalBlocks = 0;

  const courtColumns: AgendaCourtColumn[] = visibleCourts.map((court) => {
    const rawList = (bookingsByCourtId.get(court.id) ?? []).slice().sort((a, b) => {
      const spanA = spansByBookingId.get(a.id);
      const spanB = spansByBookingId.get(b.id);
      return (
        (spanA?.startMinute ?? 0) - (spanB?.startMinute ?? 0) ||
        (spanA?.endMinute ?? 0) - (spanB?.endMinute ?? 0)
      );
    });

    const occupied = new Uint8Array(rowCount);
    const placed: AgendaPlacedBooking[] = [];
    let courtBookingCount = 0;
    let courtBlockCount = 0;

    for (const booking of rawList) {
      const span = spansByBookingId.get(booking.id);
      if (!span || rowCount === 0) {
        continue;
      }

      const startIdx = Math.max(
        0,
        Math.min(rowCount - 1, Math.floor((span.startMinute - startMinute) / AGENDA_ROW_MINUTES)),
      );
      const endIdxExclusive = Math.max(
        startIdx + 1,
        Math.min(rowCount, Math.ceil((span.endMinute - startMinute) / AGENDA_ROW_MINUTES)),
      );

      for (let r = startIdx; r < endIdxExclusive; r++) {
        occupied[r] = 1;
      }

      const kind = resolveBlockKind(booking);
      if (kind === 'BLOCK') {
        courtBlockCount++;
        totalBlocks++;
      } else {
        courtBookingCount++;
        totalBookings++;
      }

      const startTimeLabel = formatMinuteLabel(span.startMinute);
      const endTimeLabel = formatMinuteLabel(span.endMinute);
      const rowSpan = endIdxExclusive - startIdx;
      const outsideHours =
        isClosedDay ||
        agenda.opensMinute === null ||
        agenda.closesMinute === null ||
        span.startMinute < agenda.opensMinute ||
        span.endMinute > agenda.closesMinute;

      const displayName =
        kind === 'BLOCK'
          ? (booking.notes?.trim() ?? '')
          : booking.customerName?.trim() || booking.reference;

      const item: AgendaPlacedBooking = {
        booking,
        kind,
        startMinute: span.startMinute,
        endMinute: span.endMinute,
        durationMinutes: span.endMinute - span.startMinute,
        rowStart: startIdx + 1,
        rowSpan,
        startTimeLabel,
        endTimeLabel,
        timeRangeLabel: `${startTimeLabel}–${endTimeLabel}`,
        displayName,
        isCompact: rowSpan === 1,
        isOutsideHours: outsideHours,
      };

      placed.push(item);
      allPlaced.push(item);
    }

    const emptyCells: AgendaEmptyCell[] = [];
    for (let r = 0; r < rowCount; r++) {
      if (occupied[r] === 0) {
        const row = rows[r];
        emptyCells.push({
          id: `${court.id}-${row.minute}`,
          courtId: court.id,
          courtName: court.name,
          courtActive: court.active,
          courtSlotMinutes: court.slotMinutes,
          minute: row.minute,
          endMinute: row.minute + AGENDA_ROW_MINUTES,
          rowStart: r + 1,
          timeLabel: row.label,
          isOutsideHours: row.isOutsideHours,
        });
      }
    }

    return {
      court,
      bookings: placed,
      bookingCount: courtBookingCount,
      blockCount: courtBlockCount,
      emptyCells,
    };
  });

  const upcomingBookings = allPlaced.slice().sort((a, b) => {
    return (
      a.startMinute - b.startMinute ||
      (courtOrder.get(a.booking.court.id) ?? 0) - (courtOrder.get(b.booking.court.id) ?? 0) ||
      a.booking.id.localeCompare(b.booking.id)
    );
  });

  return {
    date: agenda.date,
    isClosedDay,
    opensMinute: agenda.opensMinute,
    closesMinute: agenda.closesMinute,
    startMinute,
    endMinute,
    rowCount,
    rows,
    courts: courtColumns,
    totalBookings,
    totalBlocks,
    totalItems: allPlaced.length,
    upcomingBookings,
  };
}

export function computeNowIndicator(
  now: Date,
  agendaDate: string,
  timeZone: string,
  startMinute: number,
  endMinute: number,
): AgendaNowIndicator | null {
  if (endMinute <= startMinute) {
    return null;
  }

  const nowMinute = minuteOfDayInTimeZone(now, agendaDate, timeZone);
  if (nowMinute < startMinute || nowMinute > endMinute) {
    return null;
  }

  const rowCount = Math.round((endMinute - startMinute) / AGENDA_ROW_MINUTES);
  if (rowCount <= 0) {
    return null;
  }

  const offsetMinutes = nowMinute - startMinute;
  const rawRow = Math.floor(offsetMinutes / AGENDA_ROW_MINUTES);
  const clampedRow = Math.min(rowCount - 1, Math.max(0, rawRow));
  const minuteInRow =
    rawRow >= rowCount ? AGENDA_ROW_MINUTES : offsetMinutes - clampedRow * AGENDA_ROW_MINUTES;

  return {
    minute: nowMinute,
    timeLabel: formatClubTime(now, timeZone, 'time'),
    rowIndex: clampedRow + 1,
    offsetPercentInRow: (minuteInRow / AGENDA_ROW_MINUTES) * 100,
  };
}
