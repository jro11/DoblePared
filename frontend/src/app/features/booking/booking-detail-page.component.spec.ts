import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
import { Booking } from '../../api/models/booking';
import { apiErrorInterceptor } from '../../core/http/api-error.interceptor';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/ui/toast.service';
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
    // Fixed server deadline (even if club later changes its policy, this exact timestamp is shown)
    refundableUntil: '2027-01-09T20:00:00Z', // 17:00 in Cordoba
    canCancel: true,
    ...overrides,
  };
}

describe('BookingDetailPageComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let nowMs: number;

  beforeEach(async () => {
    localStorage.clear();
    nowMs = Date.UTC(2027, 0, 9, 12, 0, 0); // Before refundableUntil

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          ...BOOKING_ROUTES,
          { path: 'c/:slug', component: RouteStubComponent },
          { path: 'arrepentimiento', component: RouteStubComponent },
          { path: 'clubes', component: RouteStubComponent },
          { path: 'dev/checkout/:orderId', component: RouteStubComponent },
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
    httpMock.verify();
    localStorage.clear();
  });

  async function settle(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  const rootEl = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => rootEl().textContent ?? '';

  it('AC-07-08: renders noAccess without token, loading, error with retry, and success with server refundableUntil in club timezone', async () => {
    // 1) Without token as guest -> neutral noAccess
    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P');
    await settle();
    httpMock.expectNone('/api/v1/bookings/K7M2QX9P');
    expect(text()).toContain('Necesitás el enlace de tu email');

    // 2) With token in fragment -> loading -> error -> retry -> success
    await harness.navigateByUrl('/reserva/K7M2QX9P#secret-detail-token');
    await settle();
    expect(rootEl().querySelector('app-skeleton [aria-busy="true"]')).not.toBeNull();

    const failReq = httpMock.expectOne('/api/v1/bookings/K7M2QX9P');
    expect(failReq.request.headers.get('X-Manage-Token')).toBe('secret-detail-token');
    failReq.flush(
      { code: 'INTERNAL_ERROR', status: 500, type: 'about:blank', title: 'Error' },
      { status: 500, statusText: 'Error' },
    );
    await settle();

    expect(rootEl().querySelector('app-error-state')).not.toBeNull();
    (rootEl().querySelector('app-error-state button') as HTMLButtonElement).click();
    harness.detectChanges();

    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking());
    await settle();

    expect(text()).toContain('Club Demo');
    expect(text()).toContain('Cancha 1');
    expect(text()).toContain('19:30');
    expect(text()).toContain('21:00');
    // Server's exact refundableUntil (2027-01-09T20:00:00Z -> Saturday Jan 9, 17:00 Cordoba)
    expect(text()).toContain('sábado 9 de enero, 17:00');
    expect(text()).toContain('9.600');
    expect(text()).toContain('22.400');

    // WhatsApp link never includes the token
    const wa = rootEl().querySelector('a[href^="https://wa.me/"]') as HTMLAnchorElement;
    expect(wa.href).not.toContain('secret-detail-token');
  });

  it('cancelling BEFORE refundableUntil states full refund in dialog and updates booking on confirm', async () => {
    nowMs = Date.UTC(2027, 0, 9, 19, 0, 0); // 1h before refundableUntil (20:00Z)
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-cancel-refund');

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P');
    await settle();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking());
    await settle();

    const cancelBtn = Array.from(rootEl().querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancelar reserva'),
    ) as HTMLButtonElement;
    cancelBtn.click();
    harness.detectChanges();

    const dialog = rootEl().querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Te vamos a devolver la seña completa de');
    expect(dialog.textContent).toContain('9.600');

    const confirmBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sí, cancelar reserva'),
    ) as HTMLButtonElement;
    confirmBtn.click();
    harness.detectChanges();

    const cancelReq = httpMock.expectOne('/api/v1/bookings/K7M2QX9P/cancel');
    expect(cancelReq.request.method).toBe('POST');
    expect(cancelReq.request.headers.get('X-Manage-Token')).toBe('tok-cancel-refund');
    cancelReq.flush(
      makeBooking({
        status: 'CANCELLED',
        canCancel: false,
        cancelledBy: 'CUSTOMER',
        refund: { amountCents: 960_000, status: 'PENDING', completedAt: null },
      }),
    );
    await settle();

    expect(rootEl().querySelector('[role="dialog"]')).toBeNull();
    expect(text()).toContain('Cancelaste esta reserva.');
    expect(text()).toContain('Devolución en proceso');
    expect(TestBed.inject(ToastService).toasts().length).toBeGreaterThan(0);
  });

  it('cancelling AFTER refundableUntil warns there is no refund before confirming', async () => {
    nowMs = Date.UTC(2027, 0, 9, 21, 0, 0); // 1h AFTER refundableUntil (20:00Z)
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-no-refund');

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P');
    await settle();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking());
    await settle();

    expect(text()).toContain('El plazo con devolución ya pasó');

    const cancelBtn = Array.from(rootEl().querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancelar reserva'),
    ) as HTMLButtonElement;
    cancelBtn.click();
    harness.detectChanges();

    const dialog = rootEl().querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('Ya pasó el plazo con devolución');
    expect(dialog.textContent).toContain('no se devuelve la seña');

    const confirmBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sí, cancelar reserva'),
    ) as HTMLButtonElement;
    confirmBtn.click();
    harness.detectChanges();

    httpMock.expectOne('/api/v1/bookings/K7M2QX9P/cancel').flush(
      makeBooking({
        status: 'CANCELLED',
        canCancel: false,
        cancelledBy: 'CUSTOMER',
        refund: null,
      }),
    );
    await settle();

    expect(text()).toContain('no tiene devolución de seña');
  });

  it('handles every booking status including PENDING_PAYMENT, EXPIRED with late refund, CANCELLED by club, COMPLETED, NO_SHOW, and 404', async () => {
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

    // PENDING_PAYMENT
    harness = await RouterTestingHarness.create('/reserva/REF00001');
    await settle();
    const pendingReq = httpMock.expectOne('/api/v1/bookings/REF00001');
    expect(pendingReq.request.headers.has('X-Manage-Token')).toBe(false);
    pendingReq.flush(
      makeBooking({
        reference: 'REF00001',
        status: 'PENDING_PAYMENT',
        holdExpiresAt: '2027-01-10T22:40:00Z',
        checkoutUrl: '/dev/checkout/order-99?reference=REF00001',
        canCancel: false,
      }),
    );
    await settle();
    expect(text()).toContain('pendiente de pago');
    expect(text()).toContain('Completar pago');

    // EXPIRED with late payment refund SUCCEEDED
    await harness.navigateByUrl('/reserva/REF00002');
    await settle();
    httpMock.expectOne('/api/v1/bookings/REF00002').flush(
      makeBooking({
        reference: 'REF00002',
        status: 'EXPIRED',
        canCancel: false,
        refund: { amountCents: 960_000, status: 'SUCCEEDED', completedAt: '2027-01-10T18:00:00Z' },
      }),
    );
    await settle();
    expect(text()).toContain('Ya devolvimos tu seña');

    // CANCELLED by CLUB with refund FAILED
    await harness.navigateByUrl('/reserva/REF00003');
    await settle();
    httpMock.expectOne('/api/v1/bookings/REF00003').flush(
      makeBooking({
        reference: 'REF00003',
        status: 'CANCELLED',
        canCancel: false,
        cancelledBy: 'CLUB',
        refund: { amountCents: 960_000, status: 'FAILED', completedAt: null },
      }),
    );
    await settle();
    expect(text()).toContain('El club canceló esta reserva.');
    expect(text()).toContain('No pudimos completar la devolución automática');

    // COMPLETED
    await harness.navigateByUrl('/reserva/REF00004');
    await settle();
    httpMock
      .expectOne('/api/v1/bookings/REF00004')
      .flush(makeBooking({ reference: 'REF00004', status: 'COMPLETED', canCancel: false }));
    await settle();
    expect(text()).toContain('Este turno ya se jugó');

    // NO_SHOW
    await harness.navigateByUrl('/reserva/REF00005');
    await settle();
    httpMock
      .expectOne('/api/v1/bookings/REF00005')
      .flush(makeBooking({ reference: 'REF00005', status: 'NO_SHOW', canCancel: false }));
    await settle();
    expect(text()).toContain('registró inasistencia');

    // 404 NOT_FOUND -> neutral noAccess (never says whether reference exists)
    await harness.navigateByUrl('/reserva/UNKNOWN1');
    await settle();
    httpMock
      .expectOne('/api/v1/bookings/UNKNOWN1')
      .flush(
        { code: 'NOT_FOUND', status: 404, type: 'about:blank', title: 'Not Found' },
        { status: 404, statusText: 'Not Found' },
      );
    await settle();
    expect(text()).toContain('Necesitás el enlace de tu email');
  });

  it('never claims the deposit was paid on EXPIRED unpaid or CANCELLED without refund, and matches refund status when refunded', async () => {
    TestBed.inject(ManageTokenStore).save('EXPUNPD1', 'tok-1');
    TestBed.inject(ManageTokenStore).save('EXPREFD1', 'tok-2');
    TestBed.inject(ManageTokenStore).save('CANCNRF1', 'tok-3');

    // EXPIRED unpaid -> explicitly says not paid, never "Seña pagada"
    harness = await RouterTestingHarness.create('/reserva/EXPUNPD1');
    await settle();
    httpMock
      .expectOne('/api/v1/bookings/EXPUNPD1')
      .flush(makeBooking({ reference: 'EXPUNPD1', status: 'EXPIRED', canCancel: false, refund: null }));
    await settle();
    expect(text()).toContain('Seña (no pagada)');
    expect(text()).not.toContain('Seña pagada');

    // EXPIRED with late-payment refund SUCCEEDED -> agrees with refund text
    await harness.navigateByUrl('/reserva/EXPREFD1');
    await settle();
    httpMock.expectOne('/api/v1/bookings/EXPREFD1').flush(
      makeBooking({
        reference: 'EXPREFD1',
        status: 'EXPIRED',
        canCancel: false,
        refund: { amountCents: 960_000, status: 'SUCCEEDED', completedAt: '2027-01-10T18:00:00Z' },
      }),
    );
    await settle();
    expect(text()).toContain('Seña devuelta');
    expect(text()).not.toContain('Seña (no pagada)');

    // CANCELLED without refund -> neutral label (does not guess whether paid or unpaid)
    await harness.navigateByUrl('/reserva/CANCNRF1');
    await settle();
    httpMock.expectOne('/api/v1/bookings/CANCNRF1').flush(
      makeBooking({
        reference: 'CANCNRF1',
        status: 'CANCELLED',
        canCancel: false,
        cancelledBy: 'CLUB',
        refund: null,
      }),
    );
    await settle();
    expect(text()).not.toContain('Seña pagada');
    expect(text()).not.toContain('fuera de plazo');
  });

  it('translates cancel dialog error codes in es and en without showing raw error codes', async () => {
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-err');

    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P');
    await settle();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking());
    await settle();

    const cancelBtn = Array.from(rootEl().querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancelar reserva'),
    ) as HTMLButtonElement;
    cancelBtn.click();
    harness.detectChanges();

    const dialog = rootEl().querySelector('[role="dialog"]') as HTMLElement;
    const confirmBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sí, cancelar reserva'),
    ) as HTMLButtonElement;
    confirmBtn.click();
    harness.detectChanges();

    httpMock.expectOne('/api/v1/bookings/K7M2QX9P/cancel').flush(
      { code: 'CANCELLATION_NOT_ALLOWED', status: 409, type: 'about:blank', title: 'Conflict' },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();

    expect(dialog.textContent).toContain('Ya no se puede cancelar esta reserva.');
    expect(dialog.textContent).not.toContain('CANCELLATION_NOT_ALLOWED');

    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle();

    expect(dialog.textContent).toContain('This booking can no longer be cancelled.');
    expect(dialog.textContent).not.toContain('CANCELLATION_NOT_ALLOWED');
  });

  it('renders primary and summary areas once each in DOM order across loading and every booking state', async () => {
    harness = await RouterTestingHarness.create();

    const cases: readonly (readonly [string, Partial<Booking>])[] = [
      ['DETCNF01', { status: 'CONFIRMED', canCancel: true }],
      ['DETPEN01', { status: 'PENDING_PAYMENT', canCancel: false }],
      [
        'DETCAN01',
        {
          status: 'CANCELLED',
          canCancel: false,
          cancelledBy: 'CUSTOMER',
          refund: { amountCents: 960_000, status: 'PENDING', completedAt: null },
        },
      ],
      [
        'DETCAN02',
        {
          status: 'CANCELLED',
          canCancel: false,
          cancelledBy: 'CUSTOMER',
          refund: null,
        },
      ],
      ['DETEXP01', { status: 'EXPIRED', canCancel: false, refund: null }],
      ['DETCMP01', { status: 'COMPLETED', canCancel: false }],
    ];

    for (const [ref, overrides] of cases) {
      TestBed.inject(ManageTokenStore).save(ref, `tok-${ref}`);
      await harness.navigateByUrl(`/reserva/${ref}`);
      await settle();

      const loadingAreas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
        el.getAttribute('data-booking-area'),
      );
      expect(loadingAreas, `loading areas for ${ref}`).toEqual(['primary', 'summary']);

      httpMock.expectOne(`/api/v1/bookings/${ref}`).flush(makeBooking({ reference: ref, ...overrides }));
      await settle();

      const readyAreas = Array.from(rootEl().querySelectorAll('[data-booking-area]')).map((el) =>
        el.getAttribute('data-booking-area'),
      );
      expect(readyAreas, `ready areas for ${ref}`).toEqual(['primary', 'summary']);
    }
  });

  it('AC-07-12: renders a single back link with the club name to its page when opened from a direct link', async () => {
    harness = await RouterTestingHarness.create('/reserva/K7M2QX9P#direct-link-tok');
    await settle();
    httpMock.expectOne('/api/v1/bookings/K7M2QX9P').flush(makeBooking());
    await settle();

    const backLink = rootEl().querySelector('app-back-link a') as HTMLAnchorElement;
    expect(backLink).not.toBeNull();
    expect(backLink.textContent?.trim()).toBe('Club Demo');
    expect(backLink.getAttribute('href')).toBe('/c/club-demo');

    const clubLinks = Array.from(rootEl().querySelectorAll('a')).filter(
      (a) => a.textContent?.trim() === 'Club Demo',
    );
    expect(clubLinks).toHaveLength(1);
  });

  it('AC-07-15: hides balance at club on CANCELLED booking while keeping total price and deposit', async () => {
    TestBed.inject(ManageTokenStore).save('CANC0001', 'tok-canc');
    harness = await RouterTestingHarness.create('/reserva/CANC0001');
    await settle();
    httpMock.expectOne('/api/v1/bookings/CANC0001').flush(
      makeBooking({
        reference: 'CANC0001',
        status: 'CANCELLED',
        canCancel: false,
        cancelledBy: 'CUSTOMER',
        refund: { amountCents: 960_000, status: 'PENDING', completedAt: null },
      }),
    );
    await settle();

    expect(text()).not.toContain('Saldo en el club');
    expect(text()).not.toContain('22.400');
    expect(text()).toContain('32.000');
    expect(text()).toContain('9.600');

    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle();
    expect(text()).not.toContain('Balance at the club');
    expect(text()).not.toContain('22.400');
    expect(text()).toContain('32.000');
  });

  it('AC-07-15: hides balance at club on EXPIRED booking while keeping total price and deposit', async () => {
    TestBed.inject(ManageTokenStore).save('EXP00001', 'tok-exp');
    harness = await RouterTestingHarness.create('/reserva/EXP00001');
    await settle();
    httpMock.expectOne('/api/v1/bookings/EXP00001').flush(
      makeBooking({
        reference: 'EXP00001',
        status: 'EXPIRED',
        canCancel: false,
        refund: null,
      }),
    );
    await settle();

    expect(text()).not.toContain('Saldo en el club');
    expect(text()).not.toContain('22.400');
    expect(text()).toContain('32.000');
    expect(text()).toContain('9.600');
  });
});
