import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideTransloco,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { Observable, of } from 'rxjs';
import commonEn from '../../../../public/i18n/common/en.json';
import commonEs from '../../../../public/i18n/common/es.json';
import checkoutEn from '../../../../public/i18n/dev-checkout/en.json';
import checkoutEs from '../../../../public/i18n/dev-checkout/es.json';
import { provideApiConfiguration } from '../../api/api-configuration';
import { Booking } from '../../api/models/booking';
import { apiErrorInterceptor } from '../../core/http/api-error.interceptor';
import { ManageTokenStore } from '../booking/manage-token-store.service';
import { DEV_CHECKOUT_ROUTES } from './dev-checkout.routes';

const APPROVE_URL = '/api/v1/dev/fake-payments/fake-1/approve';
const REJECT_URL = '/api/v1/dev/fake-payments/fake-1/reject';

const TRANSLATIONS: Record<string, unknown> = {
  es: commonEs,
  en: commonEn,
  'dev-checkout/es': checkoutEs,
  'dev-checkout/en': checkoutEn,
};

@Injectable()
class CheckoutI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    return of((TRANSLATIONS[path] ?? {}) as Translation);
  }
}

@Component({ selector: 'app-test-status-stub', template: 'status page' })
class StatusPageStubComponent {}

@Component({ selector: 'app-test-club-stub', template: 'club page' })
class ClubPageStubComponent {}

function makeCancelledBooking(overrides: Partial<Booking> = {}): Booking {
  return {
    reference: 'K7M2QX9P',
    status: 'CANCELLED',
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
    startsAt: '2027-01-10T22:30:00Z',
    endsAt: '2027-01-11T00:00:00Z',
    customerName: 'Ana Pérez',
    priceCents: 3_200_000,
    depositCents: 960_000,
    checkoutUrl: null,
    holdExpiresAt: null,
    refundableUntil: '2027-01-09T22:30:00Z',
    canCancel: false,
    cancelledBy: 'CUSTOMER',
    ...overrides,
  };
}

describe('DevCheckoutPageComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'dev/checkout', children: DEV_CHECKOUT_ROUTES },
          { path: 'reserva/:reference/estado', component: StatusPageStubComponent },
          { path: 'c/:slug', component: ClubPageStubComponent },
        ]),
        provideApiConfiguration('/api/v1'),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
            scopes: { keepCasing: true },
          },
          loader: CheckoutI18nLoader,
        }),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
  });

  async function open(url = '/dev/checkout/fake-1'): Promise<void> {
    harness = await RouterTestingHarness.create(url);
    await settle();
  }

  async function settle(): Promise<void> {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  const element = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const text = (): string => element().textContent ?? '';
  const buttons = (): HTMLButtonElement[] => Array.from(element().querySelectorAll('button'));
  const labels = (): string[] => buttons().map((button) => button.textContent?.trim() ?? '');
  const noContent = { status: 204, statusText: 'No Content' };

  it('says clearly that it is a simulation, in Spanish and in English', async () => {
    await open();

    expect(text()).toContain('Esto es una simulación');
    expect(text()).toContain('fake-1');
    expect(labels()).toEqual(['Pagar', 'Simular tarjeta rechazada']);

    TestBed.inject(TranslocoService).setActiveLang('en');
    await settle();

    expect(text()).toContain('This is a simulation');
    expect(labels()).toEqual(['Pay', 'Simulate declined card']);
  });

  it('AC-07-14: cancels with unpaidOnly=true using stored token and replaces URL to club schedule of that day and sport', async () => {
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-sim-cancel');
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate');

    await open('/dev/checkout/fake-1?reference=K7M2QX9P');
    expect(labels()).toEqual([
      'Pagar',
      'Simular tarjeta rechazada',
      'Cancelar y elegir otro horario',
    ]);

    buttons()[2].click();
    const req = httpMock.expectOne('/api/v1/bookings/K7M2QX9P/cancel?unpaidOnly=true');
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('X-Manage-Token')).toBe('tok-sim-cancel');
    req.flush(makeCancelledBooking());
    await settle();

    expect(navSpy).toHaveBeenCalledWith(['/c', 'club-demo'], {
      queryParams: { dia: '2027-01-10', deporte: 'padel' },
      replaceUrl: true,
    });
    expect(router.url).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
  });

  it('AC-07-14: if payment was approved before cancelling in simulator (409), goes to /estado with replaceUrl', async () => {
    TestBed.inject(ManageTokenStore).save('K7M2QX9P', 'tok-sim-race');
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate');

    await open('/dev/checkout/fake-1?reference=K7M2QX9P');
    buttons()[2].click();
    httpMock
      .expectOne('/api/v1/bookings/K7M2QX9P/cancel?unpaidOnly=true')
      .flush({ code: 'CANCELLATION_NOT_ALLOWED', status: 409 }, { status: 409, statusText: 'Conflict' });
    await settle();

    expect(navSpy).toHaveBeenCalledWith(['/reserva', 'K7M2QX9P', 'estado'], { replaceUrl: true });
    expect(router.url).toBe('/reserva/K7M2QX9P/estado');
  });

  it('approves the order and goes back to the status page of the booking', async () => {
    await open('/dev/checkout/fake-1?reference=K7M2QX9P');

    buttons()[0].click();
    const request = httpMock.expectOne(APPROVE_URL);
    expect(request.request.method).toBe('POST');
    request.flush('', noContent);
    await settle();

    expect(TestBed.inject(Router).url).toBe('/reserva/K7M2QX9P/estado');
  });

  it('rejects the order and, with nowhere to go back to, shows the result', async () => {
    await open();

    buttons()[1].click();
    httpMock.expectOne(REJECT_URL).flush('', noContent);
    await settle();

    expect(text()).toContain('El pago simulado se rechazó');
    expect(buttons()).toEqual([]);
  });

  it('sends one answer while the first one is on its way', async () => {
    await open();

    buttons()[0].click();
    await settle();

    expect(buttons().every((button) => button.disabled)).toBe(true);
    buttons()[1].click();

    httpMock.expectOne(APPROVE_URL).flush('', noContent);
    await settle();
    expect(text()).toContain('El pago simulado se aprobó');
  });

  it('says so when the provider has no such order', async () => {
    await open();

    buttons()[0].click();
    httpMock
      .expectOne(APPROVE_URL)
      .flush({ code: 'NOT_FOUND', status: 404 }, { status: 404, statusText: 'Not Found' });
    await settle();

    expect(element().querySelector('app-empty-state')).not.toBeNull();
    expect(text()).toContain('No encontramos esa orden');
    expect(text()).toContain('Puede que el link esté mal. Reservá el horario de nuevo.');
    expect(text()).not.toContain('reiniciado');

    TestBed.inject(TranslocoService).setActiveLang('en');
    await settle();

    expect(text()).toContain('The link may be wrong. Book the time slot again.');
    expect(text()).not.toContain('restarted');
  });

  it('says so when the order already ended in another way', async () => {
    await open();

    buttons()[1].click();
    httpMock
      .expectOne(REJECT_URL)
      .flush({ code: 'CONFLICT', status: 409 }, { status: 409, statusText: 'Conflict' });
    await settle();

    expect(element().querySelector('app-empty-state')).not.toBeNull();
    expect(element().querySelector('app-error-state')).toBeNull();
    expect(text()).toContain('Esta orden ya terminó');

    TestBed.inject(TranslocoService).setActiveLang('en');
    await settle();

    expect(text()).toContain('This order has already ended');
  });

  it('retries the same answer after an error', async () => {
    await open();

    buttons()[1].click();
    httpMock.expectOne(REJECT_URL).flush('', { status: 500, statusText: 'Server Error' });
    await settle();
    expect(text()).toContain('No pudimos terminar el pago');

    buttons()[0].click();
    httpMock.expectOne(REJECT_URL).flush('', noContent);
    await settle();

    expect(text()).toContain('El pago simulado se rechazó');
  });
});
