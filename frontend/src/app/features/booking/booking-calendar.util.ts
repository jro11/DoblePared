import { Booking } from '../../api/models/booking';
import { AppLang } from '../../core/i18n/locale.service';
import { formatClubTime } from '../../core/pipes/club-time.pipe';

export interface CalendarLabels {
  readonly summary: string;
  readonly description: string;
}

/**
 * Escapes RFC 5545 TEXT values: backslash, semicolon, comma, and newlines.
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Folds an iCalendar content line to at most 75 UTF-8 octets per RFC 5545 Section 3.1.
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) {
    return line;
  }

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;

  for (const char of line) {
    const charBytes = encoder.encode(char).length;
    if (currentBytes + charBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ` ${char}`;
      currentBytes = 1 + charBytes;
      limit = 75;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks.join('\r\n');
}

function formatUtcTimestamp(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const h = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  const s = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${h}${min}${s}Z`;
}

function formatLocalTimestamp(date: Date, timeZone: string): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  return `${parts['year']}${parts['month']}${parts['day']}T${parts['hour']}${parts['minute']}${parts['second']}`;
}

/**
 * Resolves the UTC offset in RFC 5545 format (e.g. `-0300`, `+0200`) for a given instant and IANA zone.
 */
export function resolveIcsUtcOffset(date: Date, timeZone: string): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  const asUtcMs = Date.UTC(
    parts['year'],
    parts['month'] - 1,
    parts['day'],
    parts['hour'],
    parts['minute'],
    parts['second'],
  );
  const offsetMinutes = Math.round((asUtcMs - date.getTime()) / 60_000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absMinutes = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absMinutes / 60)).padStart(2, '0');
  const minutes = String(absMinutes % 60).padStart(2, '0');
  return `${sign}${hours}${minutes}`;
}

function sanitizeTzid(timeZone: string): string {
  return timeZone.replace(/[^A-Za-z0-9_/+.-]/g, '');
}

/**
 * Generates an RFC 5545 `.ics` file in the club's IANA time zone with escaped text and folded lines.
 * Never includes any manage token.
 */
export function buildBookingIcs(booking: Booking, labels: CalendarLabels, nowMs: number): string {
  const tzid = sanitizeTzid(booking.club.timezone);
  const startDate = new Date(booking.startsAt);
  const endDate = new Date(booking.endsAt);
  const stampDate = new Date(nowMs);
  const offset = resolveIcsUtcOffset(startDate, booking.club.timezone);
  const location = `${booking.club.address}, ${booking.club.city}`;

  const rawLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Doble Pared//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    `TZID:${tzid}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    `TZOFFSETFROM:${offset}`,
    `TZOFFSETTO:${offset}`,
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:doblepared-${booking.reference}@doblepared.invalid`,
    `DTSTAMP:${formatUtcTimestamp(stampDate)}`,
    `DTSTART;TZID=${tzid}:${formatLocalTimestamp(startDate, booking.club.timezone)}`,
    `DTEND;TZID=${tzid}:${formatLocalTimestamp(endDate, booking.club.timezone)}`,
    `SUMMARY:${escapeIcsText(labels.summary)}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DESCRIPTION:${escapeIcsText(labels.description)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${rawLines.map(foldIcsLine).join('\r\n')}\r\n`;
}

export function triggerIcsDownload(document: Document, filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Builds a WhatsApp share URL with the match details in the club's timezone.
 * Never includes the manage token or a private manage link.
 */
export function buildWhatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function formatBookingDateTimeRange(booking: Booking, lang: AppLang): string {
  const startLabel = formatClubTime(booking.startsAt, booking.club.timezone, 'datetime', lang);
  const endTime = formatClubTime(booking.endsAt, booking.club.timezone, 'time', lang);
  return `${startLabel} – ${endTime}`;
}
