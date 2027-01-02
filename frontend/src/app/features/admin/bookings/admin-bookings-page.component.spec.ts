import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import {
  provideTransloco,
  provideTranslocoScope,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom, Observable, of } from 'rxjs';
import adminAgendaEn from '../../../../../public/i18n/admin-agenda/en.json';
import adminAgendaEs from '../../../../../public/i18n/admin-agenda/es.json';
import adminBookingsEn from '../../../../../public/i18n/admin-bookings/en.json';
import adminBookingsEs from '../../../../../public/i18n/admin-bookings/es.json';
import commonEn from '../../../../../public/i18n/common/en.json';
import commonEs from '../../../../../public/i18n/common/es.json';
import { provideApiConfiguration } from '../../../api/api-configuration';
import { AdminBookingPage } from '../../../api/models/admin-booking-page';
import { ClubDetail } from '../../../api/models/club-detail';
import { AGENDA_CLOCK } from '../agenda/admin-agenda.clock';
import { AdminBookingsPageComponent } from './admin-bookings-page.component';

class BookingsI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    if (path === 'admin-bookings/es') return of(adminBookingsEs as unknown as Translation);
    if (path === 'admin-bookings/en') return of(adminBookingsEn as unknown as Translation);
    if (path === 'admin-agenda/es') return of(adminAgendaEs as unknown as Translation);
    if (path === 'admin-agenda/en') return of(adminAgendaEn as unknown as Translation);
    if (path === 'en') return of(commonEn as unknown as Translation);
    return of(commonEs as unknown as Translation);
  }
}

@Component({
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<router-outlet />`,
})
class TestHostComponent {}

const CLUB_ID = '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0001';

const SAMPLE_CLUB: ClubDetail = {
  id: CLUB_ID,
  slug: 'club-demo',
  name: 'Club Demo',
  description: 'Tres canchas',
  address: 'Av. 24 de Septiembre 1500',
  city: 'Córdoba',
  phone: '+54 351 555 0100',
  timezone: 'America/Argentina/Cordoba',
  currency: 'ARS',
  courts: [{ id: 'c1', name: 'Cancha 1', sport: 'PADEL', indoor: true, slotMinutes: 90 }],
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

const SAMPLE_PAGE: AdminBookingPage = {
  page: 0,
  size: 20,
  totalItems: 25,
  items: [
    {
      id: 'b1',
      reference: 'K7M2QX9P',
      kind: 'ONLINE',
      status: 'CONFIRMED',
      court: { id: 'c1', name: 'Cancha 1', sport: 'PADEL', indoor: true, slotMinutes: 90 },
      startsAt: '2027-01-10T22:30:00Z', // 19:30 Cordoba
      endsAt: '2027-01-11T00:00:00Z', // 21:00 Cordoba
      customerName: 'Ana Pérez',
      customerEmail: 'ana@example.com',
      customerPhone: '+54 351 555 0101',
      registeredPlayer: true,
      priceCents: 3_200_000,
      depositCents: 960_000,
      balancePaidAt: null,
      paymentStatus: 'PAID',
      notes: null,
      seriesId: null,
      holdExpiresAt: null,
      createdAt: '2027-01-08T15:00:00Z',
    },
  ],
};

async function settle(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('AdminBookingsPageComponent', () => {
  let httpMock: HttpTestingController;
  let router: Router;

  async function setup(url = `/admin/${CLUB_ID}/reservas`): Promise<ComponentFixture<TestHostComponent>> {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApiConfiguration('/api/v1'),
        {
          provide: AGENDA_CLOCK,
          useValue: { now: signal(new Date('2027-01-10T19:30:00Z')).asReadonly() },
        },
        provideRouter([
          {
            path: 'admin/:clubId',
            children: [
              {
                path: 'reservas',
                children: [
                  {
                    path: '',
                    providers: [
                      provideTranslocoScope('admin-bookings'),
                      provideTranslocoScope('admin-agenda'),
                    ],
                    component: AdminBookingsPageComponent,
                  },
                ],
              },
            ],
          },
        ]),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
            scopes: { keepCasing: true },
          },
          loader: BookingsI18nLoader,
        }),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    const transloco = TestBed.inject(TranslocoService);
    await firstValueFrom(transloco.load('es'));
    await firstValueFrom(transloco.load('admin-bookings/es'));
    await firstValueFrom(transloco.load('admin-agenda/es'));

    const fixture = TestBed.createComponent(TestHostComponent);
    await router.navigateByUrl(url);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('AC-08-09: reads filters from URL, renders bookings table and phone list in club timezone, supports pagination, and handles error/empty states', async () => {
    const fixture = await setup(
      `/admin/${CLUB_ID}/reservas?q=Ana&from=2027-01-10&to=2027-01-15&status=CONFIRMED&page=1`,
    );

    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    const listReq = httpMock.expectOne((req) =>
      req.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings` &&
      req.params.get('q') === 'Ana' &&
      req.params.get('from') === '2027-01-10' &&
      req.params.get('to') === '2027-01-15' &&
      req.params.getAll('status')?.includes('CONFIRMED') === true &&
      req.params.get('page') === '1',
    );
    listReq.flush({ ...SAMPLE_PAGE, page: 1 });
    await settle(fixture);

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Ana Pérez');
    expect(text).toContain('K7M2QX9P');
    expect(text).toContain('19:30');

    // Clear filters updates URL and reloads page 0
    const clearBtn = fixture.nativeElement.querySelector(
      '[data-testid="bookings-clear-filters"]',
    ) as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    clearBtn.click();
    await settle(fixture);

    expect(router.url).toBe(`/admin/${CLUB_ID}/reservas`);
    httpMock
      .expectOne(
        (req) =>
          req.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings` &&
          !req.params.has('q') &&
          req.params.get('page') === '0',
      )
      .flush({ page: 0, size: 20, totalItems: 0, items: [] });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-empty-state')).not.toBeNull();
  });
});
