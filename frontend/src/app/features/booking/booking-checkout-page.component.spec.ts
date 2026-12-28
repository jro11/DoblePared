import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideTransloco,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom, Observable, of } from 'rxjs';
import bookingEn from '../../../../public/i18n/booking/en.json';
import bookingEs from '../../../../public/i18n/booking/es.json';
import commonEn from '../../../../public/i18n/common/en.json';
import commonEs from '../../../../public/i18n/common/es.json';
import errorsEn from '../../../../public/i18n/errors/en.json';
import errorsEs from '../../../../public/i18n/errors/es.json';
import { provideApiConfiguration } from '../../api/api-configuration';
import { ClubDetail } from '../../api/models/club-detail';
import { DayAvailability } from '../../api/models/day-availability';
import { apiErrorInterceptor } from '../../core/http/api-error.interceptor';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/ui/toast.service';
import { BookingDraftService } from './booking-draft.service';
import { BOOKING_ROUTES } from './booking.routes';
import { BOOKING_CLOCK, BOOKING_NAVIGATION, BOOKING_UUID_GENERATOR } from './booking-tokens';
import { ManageTokenStore } from './manage-token-store.service';

const TRANSLATIONS: Record<string, unknown> = {
  es: commonEs,
  en: commonEn,
  'booking/es': bookingEs,
  'booking/en': bookingEn,
  'errors/es': errorsEs,
  'errors/en': errorsEn,
};

@Injectable()
class BookingI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    if (!(path in TRANSLATIONS)) {
      return of({} as Translation);
    }
    return of(TRANSLATIONS[path] as Translation);
  }
}

@Injectable()
class DelayedBookingI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    const data = (TRANSLATIONS[path] ?? {}) as Translation;
    if (path.startsWith('booking/') || path.startsWith('errors/')) {
      return new Observable<Translation>((subscriber) => {
        queueMicrotask(() => {
          subscriber.next(data);
          subscriber.complete();
        });
      });
    }
    return of(data);
  }
}

@Component({ selector: 'app-test-club-page-stub', template: 'club page stub' })
class ClubPageStubComponent {}

@Component({ selector: 'app-test-dev-checkout-stub', template: 'dev checkout stub' })
class DevCheckoutStubComponent {}

const COURT_ID = '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c1';

const CLUB_DETAIL: ClubDetail = {
  id: '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0001',
  slug: 'club-demo',
  name: 'Club Demo',
  description: 'Tres canchas en barrio General Paz.',
  address: 'Av. 24 de Septiembre 1500',
  city: 'Córdoba',
  phone: '+54 351 555 0100',
  timezone: 'America/Argentina/Cordoba',
  currency: 'ARS',
  courts: [
    {
      id: COURT_ID,
      name: 'Cancha 1',
      sport: 'PADEL',
      indoor: true,
      slotMinutes: 90,
    },
  ],
  openingHours: [{ weekday: 7, opensMinute: 540, closesMinute: 1440 }],
  policy: {
    depositPercent: 30,
    holdMinutes: 10,
    cancellationDeadlineHours: 24,
    guestBookingWindowDays: 7,
    memberBookingWindowDays: 14,
    loyaltyEnabled: true,
    loyaltyMinCompleted: 5,
    loyaltyDepositPercent: 15,
  },
};

const AVAILABILITY: DayAvailability = {
  date: '2027-01-10',
  open: true,
  lastBookableDate: '2027-01-17',
  courts: [
    {
      court: CLUB_DETAIL.courts[0],
      slots: [
        {
          startsAt: '2027-01-10T22:30:00Z', // 19:30 in America/Argentina/Cordoba
          endsAt: '2027-01-11T00:00:00Z',
          status: 'AVAILABLE',
          priceCents: 3_200_000,
          depositCents: 960_000,
        },
        {
          startsAt: '2027-01-11T00:00:00Z', // 21:00 in America/Argentina/Cordoba
          endsAt: '2027-01-11T01:30:00Z',
          status: 'TAKEN',
          priceCents: 3_200_000,
          depositCents: 960_000,
        },
      ],
    },
  ],
};

const VALID_URL = `/reservar?club=club-demo&dia=2027-01-10&cancha=${COURT_ID}&hora=19:30`;

describe('BookingCheckoutPageComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let nowMs: number;
  let uuidSeq: number;
  let externalUrls: string[];

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    nowMs = Date.UTC(2027, 0, 8, 15, 0, 0); // 2 days before slot -> refundable
    uuidSeq = 0;
    externalUrls = [];

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          ...BOOKING_ROUTES,
          { path: 'c/:slug', component: ClubPageStubComponent },
          { path: 'dev/checkout/:orderId', component: DevCheckoutStubComponent },
        ]),
        provideApiConfiguration('/api/v1'),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
            scopes: { keepCasing: true },
          },
          loader: BookingI18nLoader,
        }),
        { provide: BOOKING_CLOCK, useValue: { now: () => nowMs } },
        {
          provide: BOOKING_UUID_GENERATOR,
          useValue: () => `11111111-1111-4111-8111-00000000000${++uuidSeq}`,
        },
        {
          provide: BOOKING_NAVIGATION,
          useValue: { goToExternal: (url: string) => externalUrls.push(url) },
        },
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    const transloco = TestBed.inject(TranslocoService);
    await firstValueFrom(transloco.load('es'));
    await firstValueFrom(transloco.load('errors/es'));
    await firstValueFrom(transloco.load('booking/es'));
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  async function settle(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function openValidSlot(availability: DayAvailability = AVAILABILITY): Promise<void> {
    harness = await RouterTestingHarness.create(VALID_URL);
    harness.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(CLUB_DETAIL);
    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10').flush(availability);
    await settle();
  }

  const rootEl = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => rootEl().textContent ?? '';

  function fillForm(values: { name: string; email: string; phone: string }): void {
    const inputs = Array.from(rootEl().querySelectorAll('input')) as HTMLInputElement[];
    expect(inputs.length).toBe(3);
    const ordered = [values.name, values.email, values.phone];
    inputs.forEach((input, idx) => {
      input.value = ordered[idx];
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('blur', { bubbles: true }));
    });
    harness.detectChanges();
  }

  function submitForm(): void {
    const button = rootEl().querySelector('button[type="submit"]') as HTMLButtonElement;
    button.click();
    harness.detectChanges();
  }

  it('AC-07-08: renders loading, empty, error with retry, and success states with club timezone and deposit breakdown', async () => {
    // Empty state when opened without slot query params
    harness = await RouterTestingHarness.create('/reservar');
    await settle();
    expect(rootEl().querySelector('app-empty-state')).not.toBeNull();
    expect(text()).toContain('Elegí un horario para reservar');

    // Loading then error state, then retry -> success
    await harness.navigateByUrl(VALID_URL);
    harness.detectChanges();
    expect(rootEl().querySelector('app-skeleton [aria-busy="true"]')).not.toBeNull();

    httpMock
      .expectOne('/api/v1/clubs/club-demo')
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Error' });
    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10').flush(AVAILABILITY);
    await settle();

    expect(rootEl().querySelector('app-error-state')).not.toBeNull();

    const retryBtn = rootEl().querySelector('app-error-state button') as HTMLButtonElement;
    retryBtn.click();
    harness.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(CLUB_DETAIL);
    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10').flush(AVAILABILITY);
    await settle();

    const rendered = text();
    expect(rendered).toContain('Club Demo');
    expect(rendered).toContain('Cancha 1');
    // 2027-01-10T22:30:00Z in America/Argentina/Cordoba is 19:30 – 21:00
    expect(rendered).toContain('19:30');
    expect(rendered).toContain('21:00');
    // Pay now (deposit), balance at club, total
    expect(rendered).toContain('9.600');
    expect(rendered).toContain('22.400');
    expect(rendered).toContain('32.000');
    // Pre-booking cancellation policy computed from startsAt - 24h in club timezone
    expect(rendered).toContain('Podés cancelar con devolución hasta el sábado 9 de enero, 19:30.');
    expect(rendered).toContain('Pagar seña de');
  });

  it('shows non-refundable notice when pre-booking cancellation deadline has already passed', async () => {
    nowMs = Date.UTC(2027, 0, 10, 10, 0, 0); // 12.5 hours before slot (< 24h deadline)
    await openValidSlot();
    expect(text()).toContain('Esta reserva no tiene devolución.');
  });

  it('redirects back to the club page with toast when the chosen slot is not available', async () => {
    harness = await RouterTestingHarness.create(
      `/reservar?club=club-demo&dia=2027-01-10&cancha=${COURT_ID}&hora=21:00`,
    );
    harness.detectChanges();
    httpMock.expectOne('/api/v1/clubs/club-demo').flush(CLUB_DETAIL);
    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10').flush(AVAILABILITY);
    await settle();

    expect(TestBed.inject(Router).url).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
    expect(TestBed.inject(ToastService).toasts().length).toBeGreaterThan(0);
  });

  it('pre-fills customer details when a registered player is logged in', async () => {
    TestBed.inject(SessionService).setSession({
      authenticated: true,
      demo: false,
      memberships: [],
      user: {
        id: 'u-1',
        email: 'ana@example.com',
        fullName: 'Ana Pérez',
        phone: '+54 351 555 0100',
        locale: 'es',
        emailVerified: true,
      },
    });

    await openValidSlot();
    const inputs = Array.from(rootEl().querySelectorAll('input')) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(['Ana Pérez', 'ana@example.com', '+54 351 555 0100']);
  });

  it('AC-07-02: switching language mid-form preserves typed data and keeps the same Idempotency-Key', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    // Trigger a network failure first so an Idempotency-Key is established
    submitForm();
    const req1 = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    const firstKey = req1.request.headers.get('Idempotency-Key');
    expect(firstKey).toBe('11111111-1111-4111-8111-000000000001');
    req1.error(new ProgressEvent('error'));
    await settle();
    expect(text()).toContain('No pudimos conectarnos');

    // Switch language to English in the middle of the form
    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle();

    const inputs = Array.from(rootEl().querySelectorAll('input')) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(['Ana Pérez', 'ana@example.com', '+54 351 555 0100']);
    expect(text()).toContain('Your details and deposit');
    expect(text()).toContain('Pay');

    // Retry after language change must reuse the exact same Idempotency-Key and send locale 'en'
    submitForm();
    const req2 = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    expect(req2.request.headers.get('Idempotency-Key')).toBe(firstKey);
    expect(req2.request.body.locale).toBe('en');
    req2.flush(
      {
        reference: 'K7M2QX9P',
        manageToken: 'secret-tok-123',
        checkoutUrl: '/dev/checkout/mock-order',
        holdExpiresAt: '2027-01-10T22:40:00Z',
      },
      { status: 201, statusText: 'Created' },
    );
    await settle();
  });

  it('pressing pay twice quickly sends only one booking request', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    const button = rootEl().querySelector('button[type="submit"]') as HTMLButtonElement;
    button.click();
    button.click();
    harness.detectChanges();

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');

    const requests = httpMock.match('/api/v1/clubs/club-demo/bookings');
    expect(requests.length).toBe(1);

    requests[0].flush(
      {
        reference: 'K7M2QX9P',
        manageToken: 'secret-tok-123',
        checkoutUrl: '/dev/checkout/mock-order',
        holdExpiresAt: '2027-01-10T22:40:00Z',
      },
      { status: 201, statusText: 'Created' },
    );
    await settle();
  });

  it('handles SLOT_TAKEN by redirecting to club page with day and sport, showing a toast, and keeping PII only in memory', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    submitForm();
    const req = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    req.flush(
      { code: 'SLOT_TAKEN', status: 409, type: 'about:blank', title: 'Conflict' },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();

    const router = TestBed.inject(Router);
    expect(router.url).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
    expect(router.url).not.toContain('Ana');
    expect(router.url).not.toContain('ana@example.com');
    expect(router.url).not.toContain('555');

    // PII must never reach localStorage or sessionStorage
    expect(JSON.stringify(localStorage)).not.toContain('Ana');
    expect(JSON.stringify(localStorage)).not.toContain('ana@example.com');
    expect(JSON.stringify(localStorage)).not.toContain('555');
    expect(sessionStorage.length).toBe(0);

    // Toast survives navigation
    const toasts = TestBed.inject(ToastService).toasts();
    expect(toasts.some((t) => t.message.includes('Alguien reservó ese horario recién'))).toBe(true);

    // Details remain in memory when returning to /reservar
    expect(TestBed.inject(BookingDraftService).getDraft()).toEqual({
      name: 'Ana Pérez',
      email: 'ana@example.com',
      phone: '+54 351 555 0100',
    });
  });

  it('AC-07-11: shows why and what to do in both languages on RATE_LIMITED while keeping the slot and typed details', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    submitForm();
    httpMock.expectOne('/api/v1/clubs/club-demo/bookings').flush(
      { code: 'RATE_LIMITED', status: 429, type: 'about:blank', title: 'Too Many Requests' },
      { status: 429, statusText: 'Too Many Requests' },
    );
    await settle();

    const router = TestBed.inject(Router);
    expect(router.url).toBe(VALID_URL);

    const alert = rootEl().querySelector('[role="alert"]') as HTMLElement | null;
    expect(alert).not.toBeNull();
    expect(alert?.textContent?.trim()).toBe(
      'Tenés reservas sin pagar o hiciste muchos intentos seguidos. Pagá las pendientes o esperá unos minutos y probá de nuevo.',
    );
    expect(text()).toContain('Club Demo');
    expect(text()).toContain('Cancha 1');
    expect(text()).toContain('19:30');
    const inputsEs = Array.from(rootEl().querySelectorAll('input')) as HTMLInputElement[];
    expect(inputsEs.map((i) => i.value)).toEqual(['Ana Pérez', 'ana@example.com', '+54 351 555 0100']);

    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle();

    const alertEn = rootEl().querySelector('[role="alert"]') as HTMLElement | null;
    expect(alertEn?.textContent?.trim()).toBe(
      'You have unpaid bookings or made too many attempts in a row. Pay for the pending ones, or wait a few minutes and try again.',
    );
    expect(text()).toContain('Club Demo');
    expect(text()).toContain('Cancha 1');
    expect(text()).toContain('19:30');
    const inputsEn = Array.from(rootEl().querySelectorAll('input')) as HTMLInputElement[];
    expect(inputsEn.map((i) => i.value)).toEqual(['Ana Pérez', 'ana@example.com', '+54 351 555 0100']);
  });

  it('rotates Idempotency-Key after PAYMENT_PROVIDER_UNAVAILABLE and CONFLICT, and keeps it on RATE_LIMITED', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    // 1) RATE_LIMITED keeps the same key
    submitForm();
    const r1 = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    const key1 = r1.request.headers.get('Idempotency-Key');
    r1.flush(
      { code: 'RATE_LIMITED', status: 429, type: 'about:blank', title: 'Too Many Requests' },
      { status: 429, statusText: 'Too Many Requests' },
    );
    await settle();
    expect(text()).toContain('Tenés reservas sin pagar o hiciste muchos intentos seguidos.');

    // 2) Retry uses same key, gets PAYMENT_PROVIDER_UNAVAILABLE -> rotates key
    submitForm();
    const r2 = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    expect(r2.request.headers.get('Idempotency-Key')).toBe(key1);
    r2.flush(
      { code: 'PAYMENT_PROVIDER_UNAVAILABLE', status: 502, type: 'about:blank', title: 'Bad Gateway' },
      { status: 502, statusText: 'Bad Gateway' },
    );
    await settle();
    expect(text()).toContain('No pudimos conectar con el medio de pago');

    // 3) Next try MUST send a brand-new key; server returns CONFLICT -> rotates key again
    submitForm();
    const r3 = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    const key2 = r3.request.headers.get('Idempotency-Key');
    expect(key2).not.toBe(key1);
    r3.flush(
      { code: 'CONFLICT', status: 409, type: 'about:blank', title: 'Conflict' },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();
    expect(text()).toContain('Hubo un cambio recién');

    // 4) Next try MUST send a third distinct key
    submitForm();
    const r4 = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    const key3 = r4.request.headers.get('Idempotency-Key');
    expect(key3).not.toBe(key2);
    r4.flush(
      {
        reference: 'K7M2QX9P',
        manageToken: 'secret-tok',
        checkoutUrl: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=ok',
        holdExpiresAt: '2027-01-10T22:40:00Z',
      },
      { status: 201, statusText: 'Created' },
    );
    await settle();

    expect(externalUrls).toEqual(['https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=ok']);
  });

  it('displays server VALIDATION_FAILED field errors inline', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    submitForm();
    const req = httpMock.expectOne('/api/v1/clubs/club-demo/bookings');
    req.flush(
      {
        code: 'VALIDATION_FAILED',
        status: 400,
        type: 'about:blank',
        title: 'Bad Request',
        errors: [
          { field: 'customer.email', code: 'Email' },
          { field: 'customer.phone', code: 'Size' },
        ],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();

    expect(text()).toContain('Revisá los datos marcados');
    expect(text()).toContain('Ingresá un email válido.');
    expect(text()).toContain('Ingresá al menos 6 dígitos o caracteres.');
  });

  it('stores manageToken in localStorage (without PII), never leaks it to URL/title/console, and rejects unsafe checkoutUrl', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await openValidSlot();
      fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

      // Unsafe checkoutUrl must be rejected
      submitForm();
      httpMock.expectOne('/api/v1/clubs/club-demo/bookings').flush(
        {
          reference: 'K7M2QX9P',
          manageToken: 'secret-token-never-leak',
          checkoutUrl: 'javascript:alert(1)',
          holdExpiresAt: '2027-01-10T22:40:00Z',
        },
        { status: 201, statusText: 'Created' },
      );
      await settle();

      expect(text()).toContain('No pudimos abrir el medio de pago');
      expect(externalUrls).toEqual([]);
      expect(TestBed.inject(ManageTokenStore).get('K7M2QX9P')).toBeNull();

      // Safe relative checkoutUrl succeeds
      submitForm();
      httpMock.expectOne('/api/v1/clubs/club-demo/bookings').flush(
        {
          reference: 'K7M2QX9P',
          manageToken: 'secret-token-never-leak',
          checkoutUrl: '/dev/checkout/mock-order',
          holdExpiresAt: '2027-01-10T22:40:00Z',
        },
        { status: 201, statusText: 'Created' },
      );
      await settle();

      const router = TestBed.inject(Router);
      expect(router.url).toBe('/dev/checkout/mock-order?reference=K7M2QX9P');
      expect(router.url).not.toContain('secret-token-never-leak');
      expect(TestBed.inject(Title).getTitle()).not.toContain('secret-token-never-leak');
      expect(TestBed.inject(ManageTokenStore).get('K7M2QX9P')).toBe('secret-token-never-leak');

      // Nothing else of the booking is stored in localStorage
      const rawStorage = JSON.stringify(localStorage);
      expect(rawStorage).not.toContain('Ana Pérez');
      expect(rawStorage).not.toContain('ana@example.com');
      expect(rawStorage).not.toContain('+54 351');

      const allLogs = [
        ...logSpy.mock.calls,
        ...warnSpy.mock.calls,
        ...errorSpy.mock.calls,
      ].flat().join(' ');
      expect(allLogs).not.toContain('secret-token-never-leak');
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('translates PAYMENT_PROVIDER_UNAVAILABLE, RATE_LIMITED, and CONFLICT in es and en without showing raw error codes', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    submitForm();
    httpMock.expectOne('/api/v1/clubs/club-demo/bookings').flush(
      { code: 'PAYMENT_PROVIDER_UNAVAILABLE', status: 502, type: 'about:blank', title: 'Bad Gateway' },
      { status: 502, statusText: 'Bad Gateway' },
    );
    await settle();

    expect(text()).toContain('No pudimos conectar con el medio de pago');
    expect(text()).not.toContain('PAYMENT_PROVIDER_UNAVAILABLE');

    // Switch language while the error is on screen -> must show English sentence, never raw code
    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle();

    expect(text()).toContain("We couldn't reach the payment provider");
    expect(text()).not.toContain('PAYMENT_PROVIDER_UNAVAILABLE');
  });

  it('keeps the pay button busy while external checkout loads, blocks a second press, and restores it on persisted pageshow', async () => {
    await openValidSlot();
    fillForm({ name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0100' });

    const button = rootEl().querySelector('button[type="submit"]') as HTMLButtonElement;
    button.click();
    harness.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo/bookings').flush(
      {
        reference: 'K7M2QX9P',
        manageToken: 'secret-tok',
        checkoutUrl: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=slow',
        holdExpiresAt: '2027-01-10T22:40:00Z',
      },
      { status: 201, statusText: 'Created' },
    );
    await settle();

    expect(externalUrls).toEqual(['https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=slow']);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');

    // Second click while external page is still loading must not send another POST
    button.click();
    harness.detectChanges();
    httpMock.expectNone('/api/v1/clubs/club-demo/bookings');

    // Returning via browser back-forward cache (pageshow with persisted=true) re-enables the page
    const pageShow = new Event('pageshow');
    Object.defineProperty(pageShow, 'persisted', { value: true });
    window.dispatchEvent(pageShow);
    harness.detectChanges();

    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it('renders summary and primary areas once each in DOM order across loading and ready states', async () => {
    harness = await RouterTestingHarness.create(VALID_URL);
    harness.detectChanges();

    const loadingAreas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
      el.getAttribute('data-booking-area'),
    );
    expect(loadingAreas).toEqual(['summary', 'primary']);

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(CLUB_DETAIL);
    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10').flush(AVAILABILITY);
    await settle();

    const readyAreas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
      el.getAttribute('data-booking-area'),
    );
    expect(readyAreas).toEqual(['summary', 'primary']);

    const primary = rootEl().querySelector('[data-booking-area="primary"]') as HTMLElement;
    expect(primary.className).toContain('max-w-[27.5rem]');
    expect(rootEl().querySelector('.court-container')).not.toBeNull();
  });

  it('AC-07-12: renders a Horarios/Schedule back link keeping dia and deporte and replaces Cambiar horario', async () => {
    await openValidSlot();

    const backLink = rootEl().querySelector('app-back-link a') as HTMLAnchorElement;
    expect(backLink).not.toBeNull();
    expect(backLink.textContent?.trim()).toBe('Horarios');
    expect(backLink.getAttribute('href')).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
    expect(text()).not.toContain('Cambiar horario');

    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle();
    expect(backLink.textContent?.trim()).toBe('Schedule');
    expect(text()).not.toContain('Change time slot');

    backLink.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
  });
});

describe('BookingCheckoutPageComponent cold-start i18n loading', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('shows a translated toast (not a raw key) on direct visit to /reservar with invalid params in es and en before lazy scope loads', async () => {
    for (const [lang, expected] of [
      ['es', 'Ese horario ya no está disponible. Elegí otro.'],
      ['en', 'That time slot is no longer available. Pick another one.'],
    ] as const) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([apiErrorInterceptor])),
          provideHttpClientTesting(),
          provideRouter([
            ...BOOKING_ROUTES,
            { path: 'c/:slug', component: ClubPageStubComponent },
          ]),
          provideApiConfiguration('/api/v1'),
          provideTransloco({
            config: {
              availableLangs: ['es', 'en'],
              defaultLang: lang,
              reRenderOnLangChange: true,
              scopes: { keepCasing: true },
            },
            loader: DelayedBookingI18nLoader,
          }),
        ],
      });

      const harness = await RouterTestingHarness.create(
        '/reservar?club=club-demo&dia=mal&cancha=x&hora=99:99',
      );
      for (let i = 0; i < 8; i++) {
        await Promise.resolve();
      }
      await harness.fixture.whenStable();

      const toasts = TestBed.inject(ToastService).toasts();
      expect(toasts.length).toBeGreaterThan(0);
      expect(toasts[0].message).toBe(expected);
      expect(toasts[0].message).not.toContain('booking.checkout.');
    }
  });
});
