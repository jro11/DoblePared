import { TestBed } from '@angular/core/testing';
import { Booking } from '../../api/models/booking';
import { DayAvailability } from '../../api/models/day-availability';
import {
  buildBookingIcs,
  buildWhatsAppShareUrl,
  escapeIcsText,
  foldIcsLine,
} from './booking-calendar.util';
import { BookingDraftService } from './booking-draft.service';
import {
  computeRefundableUntil,
  formatRemainingDuration,
  isValidLocalDate,
  isValidLocalTime,
  matchSlotInAvailability,
} from './booking-params.util';
import { BOOKING_CLOCK, BOOKING_UUID_GENERATOR } from './booking-tokens';
import { resolveCheckoutUrl } from './checkout-url.util';
import { ManageTokenStore } from './manage-token-store.service';

const SAMPLE_BOOKING: Booking = {
  reference: 'K7M2QX9P',
  status: 'CONFIRMED',
  club: {
    id: '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0001',
    slug: 'club-demo',
    name: 'Club Demo; Sur, Padel\\Pro',
    address: 'Av. 24 de Septiembre 1500, Local 2',
    city: 'Córdoba',
    phone: '+54 351 555 0100',
    timezone: 'America/Argentina/Cordoba',
  },
  court: {
    id: '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c1',
    name: 'Cancha 1',
    sport: 'PADEL',
    indoor: true,
    slotMinutes: 90,
  },
  startsAt: '2027-01-10T22:30:00Z',
  endsAt: '2027-01-11T00:00:00Z',
  customerName: 'Ana Pérez',
  priceCents: 3_200_000,
  depositCents: 960_000,
  checkoutUrl: null,
  holdExpiresAt: null,
  refundableUntil: '2027-01-09T22:30:00Z',
  canCancel: true,
};

describe('resolveCheckoutUrl', () => {
  it('accepts a relative path on this site and appends reference for dev-checkout when absent', () => {
    const resolved = resolveCheckoutUrl('/dev/checkout/mock-order', 'K7M2QX9P');
    expect(resolved).toEqual({
      kind: 'internal',
      url: '/dev/checkout/mock-order?reference=K7M2QX9P',
      pathname: '/dev/checkout/mock-order',
      queryParams: { reference: 'K7M2QX9P' },
    });

    const alreadyTagged = resolveCheckoutUrl('/dev/checkout/fake-1?reference=ALREADY1', 'K7M2QX9P');
    expect(alreadyTagged).toEqual({
      kind: 'internal',
      url: '/dev/checkout/fake-1?reference=ALREADY1',
      pathname: '/dev/checkout/fake-1',
      queryParams: { reference: 'ALREADY1' },
    });
  });

  it('accepts an https provider URL without credentials', () => {
    const resolved = resolveCheckoutUrl(
      'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123',
      'K7M2QX9P',
    );
    expect(resolved).toEqual({
      kind: 'external',
      href: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123',
    });
  });

  it('rejects non-https, javascript, data, protocol-relative, backslash, credential, and control-char URLs', () => {
    const invalid = [
      '',
      null,
      undefined,
      'http://mercadopago.com.ar/checkout',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example/checkout',
      '/\\evil.example/checkout',
      'https://user:pass@evil.example/pay',
      ' /dev/checkout/mock-order',
      '/dev/checkout/mock-order\nLocation: https://evil.example',
      'ftp://example.com/file',
    ];
    for (const candidate of invalid) {
      expect(resolveCheckoutUrl(candidate, 'K7M2QX9P'), String(candidate)).toBeNull();
    }
  });
});

describe('booking-calendar.util', () => {
  it('escapes RFC 5545 special characters and folds lines over 75 octets', () => {
    expect(escapeIcsText('A\\B;C,D\nE\r\nF')).toBe('A\\\\B\\;C\\,D\\nE\\nF');

    const longLine = `DESCRIPTION:${'á'.repeat(60)}`;
    const folded = foldIcsLine(longLine);
    expect(folded).toContain('\r\n ');
    for (const part of folded.split('\r\n')) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    }
  });

  it('builds a valid .ics file in the club timezone with escaped texts and no manage token', () => {
    const ics = buildBookingIcs(
      SAMPLE_BOOKING,
      {
        summary: 'Club Demo; Sur, Padel\\Pro · Cancha 1 (Pádel)',
        description: 'Reserva K7M2QX9P.\nSaldo en el club: $ 22.400.',
      },
      Date.UTC(2027, 0, 10, 15, 0, 0),
    );

    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('BEGIN:VTIMEZONE\r\n');
    expect(ics).toContain('TZID:America/Argentina/Cordoba\r\n');
    expect(ics).toContain('TZOFFSETFROM:-0300\r\n');
    expect(ics).toContain('TZOFFSETTO:-0300\r\n');
    expect(ics).toContain('DTSTART;TZID=America/Argentina/Cordoba:20270110T193000\r\n');
    expect(ics).toContain('DTEND;TZID=America/Argentina/Cordoba:20270110T210000\r\n');
    expect(ics).toContain('SUMMARY:Club Demo\\; Sur\\, Padel\\\\Pro · Cancha 1 (Pádel)\r\n');
    expect(ics).toContain('LOCATION:Av. 24 de Septiembre 1500\\, Local 2\\, Córdoba\r\n');
    expect(ics).toContain('DESCRIPTION:Reserva K7M2QX9P.\\nSaldo en el club: $ 22.400.\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
  });

  it('builds a WhatsApp share URL without exposing any token', () => {
    const url = buildWhatsAppShareUrl('Reservé Cancha 1 en Club Demo el domingo 10 de enero, 19:30.');
    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1])).toContain('Club Demo');
    expect(url).not.toContain('manageToken');
  });
});

describe('booking-params.util', () => {
  it('validates dates, times, remaining durations, and pre-booking refundableUntil', () => {
    expect(isValidLocalDate('2027-01-10')).toBe(true);
    expect(isValidLocalDate('2027-02-30')).toBe(false);
    expect(isValidLocalDate('bad')).toBe(false);

    expect(isValidLocalTime('19:30')).toBe(true);
    expect(isValidLocalTime('00:00')).toBe(true);
    expect(isValidLocalTime('24:00')).toBe(false);
    expect(isValidLocalTime('9:30')).toBe(false);

    const refundable = computeRefundableUntil('2027-01-10T22:30:00Z', 24);
    expect(refundable?.toISOString()).toBe('2027-01-09T22:30:00.000Z');
    expect(formatRemainingDuration(95_000)).toBe('01:35');
    expect(formatRemainingDuration(0)).toBe('00:00');
  });

  it('matches slots strictly in the club timezone regardless of UTC offset', () => {
    const availability: DayAvailability = {
      date: '2027-01-10',
      open: true,
      lastBookableDate: '2027-01-17',
      courts: [
        {
          court: SAMPLE_BOOKING.court,
          slots: [
            {
              startsAt: '2027-01-10T22:30:00Z',
              endsAt: '2027-01-11T00:00:00Z',
              status: 'AVAILABLE',
              priceCents: 3_200_000,
              depositCents: 960_000,
            },
          ],
        },
      ],
    };

    const matchedCordoba = matchSlotInAvailability(
      availability,
      'America/Argentina/Cordoba',
      SAMPLE_BOOKING.court.id,
      '19:30',
    );
    expect(matchedCordoba?.slot.startsAt).toBe('2027-01-10T22:30:00Z');

    // Same UTC instant is 23:30 in Europe/Madrid, so 19:30 must not match there
    const wrongZone = matchSlotInAvailability(
      availability,
      'Europe/Madrid',
      SAMPLE_BOOKING.court.id,
      '19:30',
    );
    expect(wrongZone).toBeNull();
  });
});

describe('BookingDraftService', () => {
  it('keeps draft strictly in memory and rotates Idempotency-Key only on slot/detail change or reset', () => {
    localStorage.clear();
    sessionStorage.clear();

    let seq = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BOOKING_UUID_GENERATOR,
          useValue: () => `00000000-0000-4000-8000-00000000000${++seq}`,
        },
      ],
    });

    const service = TestBed.inject(BookingDraftService);
    service.saveDraft({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(service.getDraft()).toEqual({
      name: 'Ana Pérez',
      email: 'ana@example.com',
      phone: '+54 351 555 0100',
    });

    const baseAttempt = {
      clubSlug: 'club-demo',
      courtId: 'court-1',
      startsAt: '2027-01-10T22:30:00Z',
      name: 'Ana Pérez',
      email: 'ana@example.com',
      phone: '+54 351 555 0100',
    };

    const key1 = service.getOrCreateKey(baseAttempt);
    expect(key1).toBe('00000000-0000-4000-8000-000000000001');
    // Same attempt (even with surrounding whitespace) keeps the exact same key
    expect(service.getOrCreateKey({ ...baseAttempt, name: '  Ana Pérez  ' })).toBe(key1);

    // Changing customer detail rotates key
    const key2 = service.getOrCreateKey({ ...baseAttempt, phone: '+54 351 555 0199' });
    expect(key2).toBe('00000000-0000-4000-8000-000000000002');

    // Changing slot rotates key
    const key3 = service.getOrCreateKey({
      ...baseAttempt,
      phone: '+54 351 555 0199',
      startsAt: '2027-01-11T00:00:00Z',
    });
    expect(key3).toBe('00000000-0000-4000-8000-000000000003');

    // Explicit reset (e.g. PAYMENT_PROVIDER_UNAVAILABLE) rotates key even for identical details
    service.resetKey();
    const key4 = service.getOrCreateKey({
      ...baseAttempt,
      phone: '+54 351 555 0199',
      startsAt: '2027-01-11T00:00:00Z',
    });
    expect(key4).toBe('00000000-0000-4000-8000-000000000004');
  });
});

describe('ManageTokenStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('stores only reference and token in localStorage and deletes it after 24 hours', () => {
    let nowMs = Date.UTC(2027, 0, 10, 12, 0, 0);

    TestBed.configureTestingModule({
      providers: [{ provide: BOOKING_CLOCK, useValue: { now: () => nowMs } }],
    });

    const store = TestBed.inject(ManageTokenStore);
    store.save('K7M2QX9P', 'secret-token-value');

    const raw = localStorage.getItem('doblepared.booking.manageTokens');
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw as string) as Record<string, Record<string, unknown>>;
    expect(Object.keys(parsed)).toEqual(['K7M2QX9P']);
    expect(Object.keys(parsed['K7M2QX9P']).sort()).toEqual(['expiresAt', 'token']);

    // Fragment takes precedence over localStorage
    expect(store.resolve('K7M2QX9P', '#fragment-token')).toBe('fragment-token');
    expect(store.resolve('K7M2QX9P', null)).toBe('secret-token-value');

    // Still valid at 23h 59m 59s
    nowMs += 24 * 60 * 60 * 1000 - 1_000;
    expect(store.get('K7M2QX9P')).toBe('secret-token-value');

    // Deleted at 24h
    nowMs += 1_000;
    expect(store.get('K7M2QX9P')).toBeNull();
    expect(localStorage.getItem('doblepared.booking.manageTokens')).toBeNull();
  });
});
