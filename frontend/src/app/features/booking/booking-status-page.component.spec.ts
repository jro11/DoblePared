import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideTransloco,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom, Observable, of, Subject } from 'rxjs';
import bookingEn from '../../../../public/i18n/booking/en.json';
import bookingEs from '../../../../public/i18n/booking/es.json';
import commonEn from '../../../../public/i18n/common/en.json';
import commonEs from '../../../../public/i18n/common/es.json';
import errorsEn from '../../../../public/i18n/errors/en.json';
import errorsEs from '../../../../public/i18n/errors/es.json';
import { provideApiConfiguration } from '../../api/api-configuration';
import { Booking } from '../../api/models/booking';
import { apiErrorInterceptor } from '../../core/http/api-error.interceptor';
import { SessionService } from '../../core/session/session.service';
import { BOOKING_ROUTES } from './booking.routes';
import { BOOKING_CLOCK } from './booking-tokens';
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
    return of((TRANSLATIONS[path] ?? {}) as Translation);
  }
}

@Component({ template: 'stub' })
class RouteStubComponent {}

function makeBooking(overrides: Partial<Booking> = {}): Booking {
  return {
    reference: 'K7M2QX9P',
    status: 'CONFIRMED',
    club: {
      id: '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0001',
      slug: 'club-demo',
      name: 'Club Demo',
      address: 'Av. 24 de Septiembre 1500',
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
    startsAt: '2027-01-10T22:30:00Z', // 19:30 in Cordoba
    endsAt: '2027-01-11T00:00:00Z',
    customerName: 'Ana Pérez',
    priceCents: 3_200_000,
    depositCents: 960_000,
    checkoutUrl: null,
    holdExpiresAt: null,
    refundableUntil: '2027-01-09T22:30:00Z',
    canCancel: true,
    ...overrides,
  };
}

describe('BookingStatusPageComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let nowMs: number;
  let visibilityState: DocumentVisibilityState;

  beforeEach(async () => {
    localStorage.clear();
    nowMs = Date.UTC(2027, 0, 10, 18, 0, 0);
    visibilityState = 'visible';

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibilityState,
    });

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          ...BOOKING_ROUTES,
          { path: 'c/:slug', component: RouteStubComponent },
          { path: 'arrepentimiento', component: RouteStubComponent },
          { path: 'crear-cuenta', component: RouteStubComponent },
          { path: 'clubes', component: RouteStubComponent },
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
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    TestBed.inject(SessionService).clear();
    const transloco = TestBed.inject(TranslocoService);
    await firstValueFrom(transloco.load('es'));
    await firstValueFrom(transloco.load('errors/es'));
    await firstValueFrom(transloco.load('booking/es'));
  });

  afterEach(() => {
    vi.useRealTimers();
    httpMock.verify();
    localStorage.clear();
  });

  async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    harness.detectChanges();
  }

  const rootEl = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => rootEl().textContent ?? '';

  it('AC-07-06: opening /estado manually with ?status=approved on an unpaid booking never says confirmed', async () => {
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-unpaid');

    harness = await RouterTestingHarness.create(
      '/reserva/K7M2QX9P/estado?status=approved&collection_status=approved',
    );
    await flushMicrotasks();

    const req = httpMock.expectOne('/api/v1/bookings/K7M2QX9P');
    expect(req.request.headers.get('X-Manage-Token')).toBe('tok-unpaid');
    req.flush(
      makeBooking({
        status: 'PENDING_PAYMENT',
        holdExpiresAt: new Date(nowMs + 5 * 60 * 1000).toISOString(),
        checkoutUrl: '/dev/checkout/order-1?reference=K7M2QX9P',
        canCancel: false,
      }),
    );
    await flushMicrotasks();

    expect(text()).toContain('Estamos confirmando tu pago');
    expect(text()).toContain('05:00');
    expect(text()).not.toContain('Reserva confirmada');
    expect(text()).not.toContain('Seña pagada');
    expect(TestBed.inject(Title).getTitle()).not.toContain('tok-unpaid');
  });

  it('polls every 2s up to 60s, pauses when hidden, resumes when visible, and allows manual recheck', async () => {
    vi.useFakeTimers();
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-poll');

    const pending = makeBooking({
      status: 'PENDING_PAYMENT',
      holdExpiresAt: new Date(nowMs + 8 * 60 * 1000).toISOString(),
      canCancel: false,
    });

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();

    // Initial load
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(pending);
    await flushMicrotasks();
    expect(text()).toContain('Estamos confirmando tu pago');

    // After 2s -> second poll
    nowMs += 2_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(pending);
    await flushMicrotasks();

    // Tab becomes hidden -> polling stops
    visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    nowMs += 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');

    // Tab becomes visible again -> immediately polls once
    visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(pending);
    await flushMicrotasks();

    // Advance past 60s total elapsed -> stops polling and shows slow notice + button
    nowMs += 50_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');

    expect(text()).toContain('Está tardando más de lo normal. Te avisamos por mail');
    const checkBtn = Array.from(rootEl().querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Volver a consultar'),
    ) as HTMLButtonElement;
    expect(checkBtn).toBeTruthy();

    // Clicking "Volver a consultar" checks again and transitions to CONFIRMED
    checkBtn.click();
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking({ status: 'CONFIRMED' }));
    await flushMicrotasks();

    expect(text()).toContain('Reserva confirmada');
    expect(text()).toContain('19:30');
    expect(rootEl().querySelector('svg.confirmed-lines')).not.toBeNull();
  });

  it('stops polling when the component is destroyed', async () => {
    vi.useFakeTimers();
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-leave');

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(
      makeBooking({
        status: 'PENDING_PAYMENT',
        holdExpiresAt: new Date(nowMs + 5 * 60 * 1000).toISOString(),
      }),
    );
    await flushMicrotasks();

    harness.fixture.destroy();
    nowMs += 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');
  });

  it('AC-07-08: renders loading, noAccess without token, error with retry, and confirmed state with token-free WhatsApp', async () => {
    // 1) Without token and not logged in -> neutral noAccess (never reveals reference existence)
    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');
    expect(text()).toContain('Necesitás el enlace de tu email');
    expect(rootEl().querySelector('a[href="/arrepentimiento"]')).not.toBeNull();

    // 2) With token in fragment -> loading then error then retry -> CONFIRMED
    await harness.navigateByUrl('/reserva/K7M2QX9P/estado#frag-secret-token');
    await flushMicrotasks();
    expect(rootEl().querySelector('app-skeleton [aria-busy="true"]')).not.toBeNull();

    const errReq = httpMock.expectOne('/api/v1/bookings/K7M2QX9P');
    expect(errReq.request.headers.get('X-Manage-Token')).toBe('frag-secret-token');
    errReq.error(new ProgressEvent('error'));
    await flushMicrotasks();

    expect(rootEl().querySelector('app-error-state')).not.toBeNull();
    (rootEl().querySelector('app-error-state button') as HTMLButtonElement).click();
    await flushMicrotasks();

    const okReq = httpMock.expectOne('/api/v1/bookings/K7M2QX9P');
    okReq.flush(makeBooking({ status: 'CONFIRMED' }));
    await flushMicrotasks();

    expect(text()).toContain('Reserva confirmada');
    expect(text()).toContain('19:30');
    expect(text()).toContain('Crear cuenta'); // guest sees account offer

    const whatsappLink = rootEl().querySelector('a[href^="https://wa.me/"]') as HTMLAnchorElement;
    expect(whatsappLink).not.toBeNull();
    expect(whatsappLink.href).not.toContain('frag-secret-token');
  });

  it('loads without X-Manage-Token for a logged-in registered owner and hides the create-account offer', async () => {
    TestBed.inject(SessionService).setSession({
      authenticated: true,
      demo: false,
      memberships: [],
      user: {
        id: 'u-1',
        email: 'ana@example.com',
        fullName: 'Ana Pérez',
        phone: null,
        locale: 'es',
        emailVerified: true,
      },
    });

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();

    const req = httpMock.expectOne('/api/v1/bookings/K7M2QX9P');
    expect(req.request.headers.has('X-Manage-Token')).toBe(false);
    req.flush(makeBooking({ status: 'CONFIRMED' }));
    await flushMicrotasks();

    expect(text()).toContain('Reserva confirmada');
    expect(text()).not.toContain('Crear cuenta');
  });

  it('renders EXPIRED without refund, EXPIRED with late-payment refund, and terminal statuses', async () => {
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-exp');

    // EXPIRED without refund
    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();
    httpMock
      .expectOne('/api/v1/bookings/K7M2QX9P')
      .flush(makeBooking({ status: 'EXPIRED', canCancel: false, refund: null }));
    await flushMicrotasks();

    expect(text()).toContain('La reserva venció');
    expect(text()).toContain('Elegir otro horario');
    expect(text()).toContain('Ver detalle de la reserva');
    expect(text()).not.toContain('Ver o cancelar reserva');
    expect(text()).not.toContain('Recibimos tu pago tarde');

    // EXPIRED with late-payment refund PENDING
    await harness.navigateByUrl('/reserva/K7M2QX9Q/estado#tok-late');
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9Q').flush(
      makeBooking({
        reference: 'K7M2QX9Q',
        status: 'EXPIRED',
        canCancel: false,
        refund: { amountCents: 960_000, status: 'PENDING', completedAt: null },
      }),
    );
    await flushMicrotasks();

    expect(text()).toContain('Recibimos tu pago tarde');
    expect(text()).toContain('9.600');
    expect(text()).toContain('en camino de vuelta');

    // CANCELLED / COMPLETED / NO_SHOW fallback status view
    for (const status of ['CANCELLED', 'COMPLETED', 'NO_SHOW'] as const) {
      await harness.navigateByUrl(`/reserva/REF${status.slice(0, 4)}/estado#tok`);
      await flushMicrotasks();
      httpMock
        .expectOne(`/api/v1/bookings/REF${status.slice(0, 4)}`)
        .flush(makeBooking({ reference: `REF${status.slice(0, 4)}`, status, canCancel: false }));
      await flushMicrotasks();
      expect(text()).toContain('Estado actual de tu reserva');
    }
  });

  it('keeps the hold countdown running after the 60s polling timeout while polling stays stopped', async () => {
    vi.useFakeTimers();
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-countdown');

    const pending = makeBooking({
      status: 'PENDING_PAYMENT',
      holdExpiresAt: new Date(nowMs + 10 * 60 * 1000).toISOString(),
      canCancel: false,
    });

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(pending);
    await flushMicrotasks();
    expect(text()).toContain('10:00');

    // Hit the 60s polling timeout
    nowMs += 60_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');
    expect(text()).toContain('Está tardando más de lo normal');
    expect(text()).toContain('09:00');

    // Two minutes later: polling is still stopped, but countdown continues ticking down
    nowMs += 120_000;
    await vi.advanceTimersByTimeAsync(1_000);
    await flushMicrotasks();
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');
    expect(text()).toContain('07:00');
    expect(text()).not.toContain('09:00');
  });

  it('ignores transient poll failures (503 / network) when PENDING_PAYMENT is already shown, keeps polling, and still handles 404', async () => {
    vi.useFakeTimers();
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-flaky');

    const pending = makeBooking({
      status: 'PENDING_PAYMENT',
      holdExpiresAt: new Date(nowMs + 8 * 60 * 1000).toISOString(),
      canCancel: false,
    });

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(pending);
    await flushMicrotasks();
    expect(text()).toContain('Estamos confirmando tu pago');

    // Second poll fails with 503 -> stay on waiting screen and keep polling
    nowMs += 2_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    httpMock
      .expectOne('/api/v1/bookings/K7M2QX9P')
      .flush({ code: 'INTERNAL_ERROR', status: 503 }, { status: 503, statusText: 'Unavailable' });
    await flushMicrotasks();

    expect(rootEl().querySelector('app-error-state')).toBeNull();
    expect(text()).toContain('Estamos confirmando tu pago');

    // Third poll fails with network error -> still waiting and keeps polling
    nowMs += 2_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').error(new ProgressEvent('error'));
    await flushMicrotasks();

    expect(rootEl().querySelector('app-error-state')).toBeNull();
    expect(text()).toContain('Estamos confirmando tu pago');

    // Fourth poll returns 404 -> must transition to noAccess
    nowMs += 2_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();
    httpMock
      .expectOne('/api/v1/bookings/K7M2QX9P')
      .flush({ code: 'NOT_FOUND', status: 404 }, { status: 404, statusText: 'Not Found' });
    await flushMicrotasks();

    expect(text()).toContain('Necesitás el enlace de tu email');
  });

  it('AC-07-09: keeps status headings constrained to parent width without items-start shrink-to-fit across every state', async () => {
    harness = await RouterTestingHarness.create();
    for (const [ref, status] of [
      ['PEN00001', 'PENDING_PAYMENT'],
      ['EXP00001', 'EXPIRED'],
      ['CAN00001', 'CANCELLED'],
      ['CNF00001', 'CONFIRMED'],
    ] as const) {
      TestBed.inject(ManageTokenStore).save(ref, `tok-${ref}`);
      await harness.navigateByUrl(`/reserva/${ref}/estado`);
      await flushMicrotasks();
      httpMock.expectOne(`/api/v1/bookings/${ref}`).flush(
        makeBooking({
          reference: ref,
          status,
          holdExpiresAt: status === 'PENDING_PAYMENT' ? new Date(nowMs + 5 * 60 * 1000).toISOString() : null,
          canCancel: status === 'CONFIRMED',
        }),
      );
      await flushMicrotasks();

      const h1 = rootEl().querySelector('h1') as HTMLElement;
      expect(h1, `h1 for ${status}`).not.toBeNull();
      expect(h1.className, `wrapping classes on h1 for ${status}`).toContain('[overflow-wrap:anywhere]');
      expect(h1.className, `min-w-0 on h1 for ${status}`).toContain('min-w-0');

      const headerBlock = h1.parentElement as HTMLElement;
      expect(headerBlock.classList.contains('items-start'), `no items-start on ${status}`).toBe(false);

      const tag = headerBlock.querySelector('app-status-tag');
      if (tag) {
        expect(headerBlock.classList.contains('gap-3'), `gap between tag and h1 on ${status}`).toBe(true);
        expect(tag.classList.contains('self-start'), `self-start on tag for ${status}`).toBe(true);
      }

      const areas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
        el.getAttribute('data-booking-area'),
      );
      expect(areas, `two areas in order for ${status}`).toEqual(['primary', 'summary']);
    }
  });

  it('renders primary and summary areas once each in DOM order during loading and slow pending states', async () => {
    vi.useFakeTimers();
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-areas');

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado');
    await flushMicrotasks();

    const loadingAreas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
      el.getAttribute('data-booking-area'),
    );
    expect(loadingAreas).toEqual(['primary', 'summary']);

    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(
      makeBooking({
        status: 'PENDING_PAYMENT',
        holdExpiresAt: new Date(nowMs + 10 * 60 * 1000).toISOString(),
        canCancel: false,
      }),
    );
    await flushMicrotasks();

    nowMs += 60_000;
    await vi.advanceTimersByTimeAsync(2_000);
    await flushMicrotasks();

    const slowAreas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
      el.getAttribute('data-booking-area'),
    );
    expect(slowAreas).toEqual(['primary', 'summary']);
  });
});

describe('BookingStatusPageComponent cold-start console cleanliness', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('logs no Missing translation warnings when CONFIRMED renders before the lazy booking scope finishes loading', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bookingEsGate = new Subject<Translation>();

    @Injectable()
    class GatedBookingI18nLoader implements TranslocoLoader {
      getTranslation(path: string): Observable<Translation> {
        if (path === 'booking/es') {
          return bookingEsGate.asObservable();
        }
        return of((TRANSLATIONS[path] ?? {}) as Translation);
      }
    }

    try {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([apiErrorInterceptor])),
          provideHttpClientTesting(),
          provideRouter([
            ...BOOKING_ROUTES,
            { path: 'c/:slug', component: RouteStubComponent },
            { path: 'crear-cuenta', component: RouteStubComponent },
          ]),
          provideApiConfiguration('/api/v1'),
          provideTransloco({
            config: {
              availableLangs: ['es', 'en'],
              defaultLang: 'es',
              reRenderOnLangChange: true,
              scopes: { keepCasing: true },
            },
            loader: GatedBookingI18nLoader,
          }),
        ],
      });

      const httpMock = TestBed.inject(HttpTestingController);
      TestBed.inject(SessionService).clear();
      const harness = await RouterTestingHarness.create('/reserva/K7M2QX9P/estado#tok-clean');
      await Promise.resolve();
      await Promise.resolve();

      // API answers CONFIRMED BEFORE booking/es.json finishes loading
      httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking({ status: 'CONFIRMED' }));
      await Promise.resolve();
      await Promise.resolve();
      harness.detectChanges();

      const missingBeforeLoad = warnSpy.mock.calls
        .flat()
        .map(String)
        .filter((msg) => msg.includes('Missing translation'));
      expect(missingBeforeLoad).toEqual([]);

      // Now booking/es.json finishes loading
      bookingEsGate.next(bookingEs as unknown as Translation);
      bookingEsGate.complete();
      await Promise.resolve();
      await Promise.resolve();
      harness.detectChanges();

      const wa = harness.routeNativeElement?.querySelector(
        'a[href^="https://wa.me/"]',
      ) as HTMLAnchorElement;
      expect(wa).not.toBeNull();
      expect(decodeURIComponent(wa.href)).toContain('Reservé Cancha 1 en Club Demo');
      expect(wa.href).not.toContain('tok-clean');
      httpMock.verify();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
