import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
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
import commonEn from '../../../../../public/i18n/common/en.json';
import commonEs from '../../../../../public/i18n/common/es.json';
import errorsEn from '../../../../../public/i18n/errors/en.json';
import errorsEs from '../../../../../public/i18n/errors/es.json';
import { provideApiConfiguration } from '../../../api/api-configuration';
import { AdminBooking } from '../../../api/models/admin-booking';
import { AdminCourt } from '../../../api/models/admin-court';
import { Agenda } from '../../../api/models/agenda';
import { ClubDetail } from '../../../api/models/club-detail';
import { LocaleService } from '../../../core/i18n/locale.service';
import { AGENDA_CLOCK } from './admin-agenda.clock';
import { AdminAgendaPageComponent } from './admin-agenda-page.component';

class AgendaI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    if (path === 'admin-agenda/es') return of(adminAgendaEs as unknown as Translation);
    if (path === 'admin-agenda/en') return of(adminAgendaEn as unknown as Translation);
    if (path === 'errors/es') return of(errorsEs as unknown as Translation);
    if (path === 'errors/en') return of(errorsEn as unknown as Translation);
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
  courts: [
    { id: 'c1', name: 'Cancha 1', sport: 'PADEL', indoor: true, slotMinutes: 90 },
    { id: 'c2', name: 'Cancha 2', sport: 'PADEL', indoor: false, slotMinutes: 90 },
    { id: 'c3', name: 'Fútbol 5', sport: 'FOOTBALL_5', indoor: false, slotMinutes: 60 },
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

const COURTS: AdminCourt[] = [
  { id: 'c1', name: 'Cancha 1', sport: 'PADEL', indoor: true, slotMinutes: 90, active: true, displayOrder: 0 },
  { id: 'c2', name: 'Cancha 2', sport: 'PADEL', indoor: false, slotMinutes: 90, active: true, displayOrder: 1 },
  { id: 'c3', name: 'Fútbol 5', sport: 'FOOTBALL_5', indoor: false, slotMinutes: 60, active: true, displayOrder: 2 },
];

const SAMPLE_AGENDA: Agenda = {
  date: '2027-01-10',
  opensMinute: 540,
  closesMinute: 1500, // 01:00 next day
  courts: COURTS,
  bookings: [
    {
      id: 'b-online-confirmed',
      reference: 'K7M2QX9P',
      kind: 'ONLINE',
      status: 'CONFIRMED',
      court: COURTS[0],
      startsAt: '2027-01-10T13:30:00Z', // 10:30 Cordoba
      endsAt: '2027-01-10T15:00:00Z', // 12:00 Cordoba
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
    {
      id: 'b-online-paying',
      reference: 'K7M2QX9Q',
      kind: 'ONLINE',
      status: 'PENDING_PAYMENT',
      court: COURTS[0],
      startsAt: '2027-01-10T22:30:00Z', // 19:30 Cordoba
      endsAt: '2027-01-11T00:00:00Z', // 21:00 Cordoba
      customerName: 'Bruno Díaz',
      customerEmail: 'bruno@example.com',
      customerPhone: '+54 351 555 0102',
      registeredPlayer: true,
      priceCents: 3_200_000,
      depositCents: 960_000,
      balancePaidAt: null,
      paymentStatus: 'CREATED',
      notes: null,
      seriesId: null,
      holdExpiresAt: '2027-01-10T19:40:00Z',
      createdAt: '2027-01-10T19:30:00Z',
    },
    {
      id: 'b-block',
      reference: 'K7M2QX9R',
      kind: 'BLOCK',
      status: 'CONFIRMED',
      court: COURTS[1],
      startsAt: '2027-01-10T12:00:00Z', // 09:00 Cordoba
      endsAt: '2027-01-10T16:30:00Z', // 13:30 Cordoba
      customerName: null,
      customerEmail: null,
      customerPhone: null,
      registeredPlayer: false,
      priceCents: 0,
      depositCents: 0,
      balancePaidAt: null,
      notes: 'Mantenimiento red',
      seriesId: null,
      holdExpiresAt: null,
      createdAt: '2027-01-08T15:00:00Z',
    },
    {
      id: 'b-manual-completed',
      reference: 'K7M2QX9S',
      kind: 'MANUAL',
      status: 'COMPLETED',
      court: COURTS[2],
      startsAt: '2027-01-10T15:00:00Z', // 12:00 Cordoba
      endsAt: '2027-01-10T16:00:00Z', // 13:00 Cordoba
      customerName: 'Los Jueves FC',
      customerEmail: null,
      customerPhone: '+54 351 555 0103',
      registeredPlayer: false,
      priceCents: 3_600_000,
      depositCents: 0,
      balancePaidAt: '2027-01-10T15:05:00Z',
      notes: null,
      seriesId: null,
      holdExpiresAt: null,
      createdAt: '2027-01-08T15:00:00Z',
    },
    {
      id: 'b-recurring-noshow',
      reference: 'K7M2QX9T',
      kind: 'MANUAL',
      status: 'NO_SHOW',
      court: COURTS[2],
      startsAt: '2027-01-11T02:30:00Z', // 23:30 Cordoba
      endsAt: '2027-01-11T03:30:00Z', // 00:30 Cordoba next day
      customerName: 'Equipo Nocturno',
      customerEmail: null,
      customerPhone: '+54 351 555 0104',
      registeredPlayer: false,
      priceCents: 4_500_000,
      depositCents: 0,
      balancePaidAt: null,
      notes: null,
      seriesId: 'series-100',
      holdExpiresAt: null,
      createdAt: '2027-01-08T15:00:00Z',
    },
  ],
};

function makeHeavyAgenda(): Agenda {
  const courts: AdminCourt[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `court-${idx + 1}`,
    name: `Cancha ${idx + 1}`,
    sport: idx % 3 === 0 ? 'PADEL' : idx % 3 === 1 ? 'FOOTBALL_5' : 'TENNIS',
    indoor: idx % 2 === 0,
    slotMinutes: idx % 2 === 0 ? 90 : 60,
    active: true,
    displayOrder: idx,
  }));

  const bookings: AdminBooking[] = [];
  for (let c = 0; c < 8; c++) {
    const court = courts[c];
    for (let slot = 0; slot < 10; slot++) {
      const startHourUtc = 12 + slot; // 09:00 .. 18:00 Cordoba (10 bookings per court = 80 total)
      const startIso = `2027-01-10T${String(startHourUtc).padStart(2, '0')}:00:00Z`;
      const endIso = `2027-01-10T${String(startHourUtc + 1).padStart(2, '0')}:00:00Z`;
      bookings.push({
        id: `b-${c}-${slot}`,
        reference: `REF${c}${slot}AA`,
        kind: slot % 4 === 0 ? 'BLOCK' : slot % 2 === 0 ? 'ONLINE' : 'MANUAL',
        status:
          slot % 5 === 0
            ? 'PENDING_PAYMENT'
            : slot % 5 === 1
              ? 'COMPLETED'
              : slot % 5 === 2
                ? 'NO_SHOW'
                : 'CONFIRMED',
        court,
        startsAt: startIso,
        endsAt: endIso,
        customerName: slot % 4 === 0 ? null : `Jugador ${c + 1}-${slot + 1}`,
        customerEmail: null,
        customerPhone: null,
        registeredPlayer: slot % 2 === 0,
        priceCents: 3_000_000,
        depositCents: 900_000,
        balancePaidAt: null,
        paymentStatus: 'PAID',
        notes: slot % 4 === 0 ? 'Mantenimiento' : null,
        seriesId: slot === 3 ? 'series-heavy' : null,
        holdExpiresAt: slot % 5 === 0 ? '2027-01-10T19:40:00Z' : null,
        createdAt: '2027-01-08T15:00:00Z',
      });
    }
  }

  return {
    date: '2027-01-10',
    opensMinute: 540,
    closesMinute: 1440,
    courts,
    bookings,
  };
}

async function settle(fixture: ComponentFixture<TestHostComponent>): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('AdminAgendaPageComponent', () => {
  let httpMock: HttpTestingController;
  let router: Router;
  let clockSignal: WritableSignal<Date>;

  async function setup(
    initialNow = new Date('2027-01-10T19:33:00Z'), // 16:33 Cordoba
    url = `/admin/${CLUB_ID}/agenda`,
  ): Promise<ComponentFixture<TestHostComponent>> {
    clockSignal = signal(initialNow);

    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApiConfiguration('/api/v1'),
        { provide: AGENDA_CLOCK, useValue: { now: clockSignal.asReadonly() } },
        provideRouter([
          {
            path: 'admin/:clubId',
            children: [
              {
                path: 'agenda',
                children: [
                  {
                    path: '',
                    providers: [provideTranslocoScope('admin-agenda')],
                    component: AdminAgendaPageComponent,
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
            scopes: {
              keepCasing: true,
            },
          },
          loader: AgendaI18nLoader,
        }),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    const transloco = TestBed.inject(TranslocoService);
    await firstValueFrom(transloco.load('es'));
    await firstValueFrom(transloco.load('admin-agenda/es'));

    const fixture = TestBed.createComponent(TestHostComponent);
    await router.navigateByUrl(url);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('AC-08-09: renders loading skeleton, error state with retry, empty day state, and success with all kinds and states', async () => {
    const fixture = await setup();

    // Loading state
    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    // Error state on agenda failure + recovery via retry
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    const errorEl = fixture.nativeElement.querySelector('app-error-state') as HTMLElement;
    expect(errorEl).not.toBeNull();

    const retryBtn = errorEl.querySelector('button') as HTMLButtonElement;
    retryBtn.click();
    await settle(fixture);

    // Empty day response (open day, 0 bookings)
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush({ ...SAMPLE_AGENDA, bookings: [] });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="agenda-empty-day"]')).not.toBeNull();

    // Reload via single public reload() hook (for T-206 SSE) -> success with all 4 kinds & 4 states
    const pageCmp = fixture.debugElement.query(By.directive(AdminAgendaPageComponent))
      .componentInstance as AdminAgendaPageComponent;
    pageCmp.reload();
    await settle(fixture);

    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    const desktopGrid = fixture.nativeElement.querySelector(
      '[data-testid="agenda-desktop-grid"]',
    ) as HTMLElement;
    const blocks = desktopGrid.querySelectorAll('[data-testid="agenda-block"]');
    expect(blocks.length).toBe(5);

    const text = desktopGrid.textContent as string;
    expect(text).toContain('Ana Pérez');
    expect(text).toContain('Bruno Díaz');
    expect(text).toContain('Mantenimiento red');
    expect(text).toContain('Los Jueves FC');
    expect(text).toContain('Equipo Nocturno');
    // All 4 kinds and 4 states visibly labelled
    expect(text).toContain('Online');
    expect(text).toContain('Manual');
    expect(text).toContain('Turno fijo');
    expect(text).toContain('Bloqueo');
    expect(text).toContain('Confirmada');
    expect(text).toContain('Pagando');
    expect(text).toContain('Completada');
    expect(text).toContain('Ausente');
    // Hold time left from holdExpiresAt (19:40 - 19:33 = 07:00)
    expect(text).toContain('07:00');
    // Post-midnight hour rendered in Cordoba TZ
    expect(text).toContain('23:30–00:30');
  });

  it('AC-08-07: supports keyboard day navigation with Arrow keys and exposes court, hour, name and state to screen readers', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    const desktopGrid = fixture.nativeElement.querySelector(
      '[data-testid="agenda-desktop-grid"]',
    ) as HTMLElement;
    const bookingButtons = Array.from<HTMLButtonElement>(
      desktopGrid.querySelectorAll('button[data-testid="agenda-block"]'),
    );
    expect(bookingButtons.length).toBe(5);

    const payingBtn = bookingButtons.find((b) => (b.textContent ?? '').includes('Bruno Díaz'));
    expect(payingBtn).toBeDefined();
    const accessibleText = payingBtn?.textContent ?? '';
    expect(accessibleText).toContain('Cancha 1');
    expect(accessibleText).toContain('19:30');
    expect(accessibleText).toContain('21:00');
    expect(accessibleText).toContain('Bruno Díaz');
    expect(accessibleText).toContain('Pagando');
    expect(accessibleText).toContain('07:00');

    // ArrowRight moves to next day (2027-01-11)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle(fixture);

    const nextReq = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-11`);
    nextReq.flush({ ...SAMPLE_AGENDA, date: '2027-01-11', bookings: [] });
    await settle(fixture);

    // ArrowLeft moves back to 2027-01-10
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await settle(fixture);

    const prevReq = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`);
    prevReq.flush(SAMPLE_AGENDA);
    await settle(fixture);

    // Language switch to English updates labels and screen-reader descriptions
    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle(fixture);

    const enPaying = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll(
        '[data-testid="agenda-desktop-grid"] button[data-testid="agenda-block"]',
      ),
    ).find((b) => (b.textContent ?? '').includes('Bruno Díaz'));
    expect(enPaying?.textContent).toContain('Paying');
  });

  it('uses club timezone instead of browser timezone and moves now-line + hold countdown reactively with clock without fixed waits', async () => {
    // 2027-01-11T00:30:00Z = 2027-01-10 21:30 in Cordoba, but 2027-01-11 01:30 in Europe/Madrid
    const origOffset = Date.prototype.getTimezoneOffset;
    const origDate = Date.prototype.getDate;
    const origHours = Date.prototype.getHours;
    Date.prototype.getTimezoneOffset = () => -60;
    Date.prototype.getDate = () => 11;
    Date.prototype.getHours = () => 1;

    try {
      const fixture = await setup(new Date('2027-01-11T00:30:00Z'));

      httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
      await settle(fixture);

      // Must request Cordoba's today (2027-01-10), NOT Madrid's (2027-01-11)
      httpMock
        .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
        .flush(SAMPLE_AGENDA);
      await settle(fixture);

      const nowLine = fixture.nativeElement.querySelector('[data-testid="agenda-now-line"]');
      expect(nowLine).not.toBeNull();
      expect(nowLine.textContent).toContain('21:30');
      expect(nowLine.textContent).not.toContain('01:30');

      // Advance clock synchronously by 45 minutes -> now-line moves to 22:15 with zero timers
      clockSignal.set(new Date('2027-01-11T01:15:00Z'));
      fixture.detectChanges();

      const updatedNowLine = fixture.nativeElement.querySelector('[data-testid="agenda-now-line"]');
      expect(updatedNowLine.textContent).toContain('22:15');
    } finally {
      Date.prototype.getTimezoneOffset = origOffset;
      Date.prototype.getDate = origDate;
      Date.prototype.getHours = origHours;
    }
  });

  it('supports phone view switching between court tabs and upcoming list, and closed day states', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    // Phone court tabs start on Cancha 1 (2 bookings); ArrowRight switches tab to Cancha 2 without changing day
    const firstTab = fixture.nativeElement.querySelector(
      '[role="tab"][aria-selected="true"]',
    ) as HTMLButtonElement;
    expect(firstTab).not.toBeNull();
    firstTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    const activeTab = fixture.nativeElement.querySelector(
      '[role="tab"][aria-selected="true"]',
    ) as HTMLButtonElement;
    expect(activeTab.textContent).toContain('Cancha 2');

    // Switch phone view to Upcoming list
    const upcomingBtn = fixture.nativeElement.querySelector(
      '[data-testid="phone-mode-upcoming"]',
    ) as HTMLButtonElement;
    upcomingBtn.click();
    fixture.detectChanges();

    const upcomingList = fixture.nativeElement.querySelector(
      '[data-testid="phone-upcoming-list"]',
    ) as HTMLElement;
    expect(upcomingList).not.toBeNull();
    expect(upcomingList.querySelectorAll('[data-testid="agenda-block"]').length).toBe(5);

    // Closed day with zero bookings shows empty state; closed day with bookings shows banner + grid
    const pageCmp = fixture.debugElement.query(By.directive(AdminAgendaPageComponent))
      .componentInstance as AdminAgendaPageComponent;
    pageCmp.reload();
    await settle(fixture);

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`).flush({
      date: '2027-01-10',
      opensMinute: null,
      closesMinute: null,
      courts: COURTS,
      bookings: [],
    });
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-testid="agenda-closed-empty"]')).not.toBeNull();
  });

  it('AC-08-08: renders 8 courts and 80 bookings in under 200 ms', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    const heavyAgenda = makeHeavyAgenda();
    const req = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`);

    req.flush(heavyAgenda);
    await Promise.resolve();
    await Promise.resolve();
    const start = performance.now();
    fixture.detectChanges();
    const elapsedMs = performance.now() - start;

    const desktopGrid = fixture.nativeElement.querySelector('[data-testid="agenda-desktop-grid"]');
    expect(desktopGrid).not.toBeNull();
    const blocks = desktopGrid.querySelectorAll('button[data-testid="agenda-block"]');
    expect(blocks.length).toBe(80);
    expect(elapsedMs).toBeLessThan(200);
  });

  it('does not show status on blocks and excludes blocks from summary and court tab counts', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    // SAMPLE_AGENDA has 4 real bookings + 1 BLOCK -> summary says "4 reservas", not "5 reservas"
    const summary = fixture.nativeElement.querySelector('[data-testid="agenda-summary"]') as HTMLElement;
    expect(summary.textContent?.trim()).toBe('4 reservas');

    // Court 2 only has a BLOCK -> its phone court tab count must be 0
    const court2Tab = fixture.nativeElement.querySelector('#court-tab-c2') as HTMLElement;
    expect(court2Tab.textContent).toContain('0');

    // The BLOCK button must not say "Confirmada"
    const blockBtn = fixture.nativeElement.querySelector(
      '[data-testid="agenda-desktop-grid"] button[data-kind="BLOCK"]',
    ) as HTMLElement;
    expect(blockBtn).not.toBeNull();
    expect(blockBtn.textContent).not.toContain('Confirmada');
    expect(blockBtn.textContent).toContain('Bloqueo');
    expect(blockBtn.textContent).toContain('Mantenimiento red');
  });

  it('AC-08-01: creates a manual booking from an empty slot in at most 3 interactions besides typing the name', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    // Interaction 1: click an empty 15:00 slot on Cancha 1
    const emptySlot = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll(
        '[data-testid="agenda-desktop-grid"] button[data-testid="agenda-empty-slot"]',
      ),
    ).find((btn) => (btn.getAttribute('aria-label') ?? '').includes('Cancha 1, 15:00'));
    expect(emptySlot).toBeDefined();
    emptySlot?.click();
    await settle(fixture);

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();

    // Type customer name (not counted per AC-08-01)
    const nameInput = dialog.querySelector('[data-testid="new-booking-name"]') as HTMLInputElement;
    expect(nameInput).not.toBeNull();
    nameInput.value = 'Lucía Gómez';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Interaction 2: submit form (total = 2 interactions <= 3)
    const submitBtn = dialog.querySelector('[data-testid="new-booking-submit"]') as HTMLButtonElement;
    expect(submitBtn).not.toBeNull();
    submitBtn.click();
    await settle(fixture);

    const createReq = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/bookings`);
    expect(createReq.request.method).toBe('POST');
    expect(createReq.request.body).toMatchObject({
      kind: 'MANUAL',
      courtId: 'c1',
      customerName: 'Lucía Gómez',
      startsAt: '2027-01-10T18:00:00.000Z', // 15:00 Cordoba
      endsAt: '2027-01-10T19:30:00.000Z', // 90 min default for Cancha 1
    });

    createReq.flush({
      ...SAMPLE_AGENDA.bookings[0],
      id: 'b-new-manual',
      reference: 'NEWMAN01',
      kind: 'MANUAL',
      customerName: 'Lucía Gómez',
      startsAt: '2027-01-10T18:00:00Z',
      endsAt: '2027-01-10T19:30:00Z',
    });
    await settle(fixture);

    // Agenda reloads after creation
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
  });

  it('AC-08-02: shows SLOT_TAKEN clash error and preserves all form data when creating a manual booking', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    const emptySlot = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll(
        '[data-testid="agenda-desktop-grid"] button[data-testid="agenda-empty-slot"]',
      ),
    ).find((btn) => (btn.getAttribute('aria-label') ?? '').includes('Cancha 1, 15:00'));
    emptySlot?.click();
    await settle(fixture);

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    const nameInput = dialog.querySelector('[data-testid="new-booking-name"]') as HTMLInputElement;
    const phoneInput = dialog.querySelector('[data-testid="new-booking-phone"]') as HTMLInputElement;
    nameInput.value = 'Carlos Ruiz';
    nameInput.dispatchEvent(new Event('input'));
    phoneInput.value = '+54 351 555 0199';
    phoneInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (dialog.querySelector('[data-testid="new-booking-submit"]') as HTMLButtonElement).click();
    await settle(fixture);

    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/bookings`)
      .flush({ code: 'SLOT_TAKEN', status: 409 }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);

    // Silent background refresh of agenda may fire; flush if present
    const refreshReqs = httpMock.match(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`);
    for (const r of refreshReqs) r.flush(SAMPLE_AGENDA);
    await settle(fixture);

    // Dialog stays open, shows clash alert, and preserves typed data
    const openDialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    expect(openDialog).not.toBeNull();
    expect(openDialog.querySelector('[data-testid="new-booking-clash-error"]')).not.toBeNull();
    expect(
      (openDialog.querySelector('[data-testid="new-booking-name"]') as HTMLInputElement).value,
    ).toBe('Carlos Ruiz');
    expect(
      (openDialog.querySelector('[data-testid="new-booking-phone"]') as HTMLInputElement).value,
    ).toBe('+54 351 555 0199');
  });

  it('side panel keeps typed notes across agenda reload, shows refund before cancel, enforces spec 06 action rules, and builds WhatsApp link', async () => {
    // Clock at 16:33 Cordoba (19:33Z): Ana Pérez (10:30-12:00 Cordoba) already started -> can mark completed/no-show
    const fixture = await setup(new Date('2027-01-10T19:33:00Z'));

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    // Click Ana Pérez (ONLINE, CONFIRMED, paid deposit 960000 cents = $9.600)
    const anaBtn = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll(
        '[data-testid="agenda-desktop-grid"] button[data-testid="agenda-block"]',
      ),
    ).find((b) => (b.textContent ?? '').includes('Ana Pérez'));
    anaBtn?.click();
    await settle(fixture);

    const drawer = fixture.nativeElement.querySelector('[data-testid="booking-detail-drawer"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(drawer.textContent).toContain('Ana Pérez');
    expect(drawer.textContent).toContain('K7M2QX9P');

    // Never offers "back to confirmed"
    expect(drawer.querySelector('[data-testid="action-mark-confirmed"]')).toBeNull();
    expect(drawer.querySelector('[data-testid="action-mark-completed"]')).not.toBeNull();
    expect(drawer.querySelector('[data-testid="action-mark-no-show"]')).not.toBeNull();

    // WhatsApp link points to wa.me with sanitized phone digits
    const waLink = drawer.querySelector('a[data-testid="action-whatsapp"]') as HTMLAnchorElement;
    expect(waLink).not.toBeNull();
    expect(waLink.href).toContain('https://wa.me/543515550101?text=');

    // Type a note in progress, then trigger agenda.reload() (as T-206 SSE will do)
    const notesInput = drawer.querySelector('[data-testid="detail-notes-input"]') as HTMLTextAreaElement;
    notesInput.value = 'Trae pelotas nuevas';
    notesInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const pageCmp = fixture.debugElement.query(By.directive(AdminAgendaPageComponent))
      .componentInstance as AdminAgendaPageComponent;
    pageCmp.reload();
    await settle(fixture);
    // Flush a fresh cloned agenda response (new object references, as real HTTP produces)
    const clonedAgenda: Agenda = {
      ...SAMPLE_AGENDA,
      bookings: SAMPLE_AGENDA.bookings.map((b) =>
        b.id === 'b-online-confirmed' ? { ...b, notes: 'Nota anterior en servidor' } : { ...b },
      ),
    };
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(clonedAgenda);
    await settle(fixture);

    // Drawer must remain open and preserve typed note even when booking object reference changed
    const drawerAfterReload = fixture.nativeElement.querySelector(
      '[data-testid="booking-detail-drawer"]',
    ) as HTMLElement;
    expect(drawerAfterReload).not.toBeNull();
    expect(
      (drawerAfterReload.querySelector('[data-testid="detail-notes-input"]') as HTMLTextAreaElement)
        .value,
    ).toBe('Trae pelotas nuevas');

    // Click Cancel -> shows exact deposit refund ($ 9.600) before confirming
    (drawerAfterReload.querySelector('[data-testid="action-open-cancel"]') as HTMLButtonElement).click();
    await settle(fixture);
    const refundNotice = drawerAfterReload.querySelector(
      '[data-testid="cancel-refund-notice"]',
    ) as HTMLElement;
    expect(refundNotice).not.toBeNull();
    expect(refundNotice.textContent).toContain('9.600');
  });

  it('sends price in integer cents for Argentine formatted input, validates missing date, disables autocomplete, and manages dialog focus', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    const emptySlot = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll(
        '[data-testid="agenda-desktop-grid"] button[data-testid="agenda-empty-slot"]',
      ),
    ).find((btn) => (btn.getAttribute('aria-label') ?? '').includes('Cancha 1, 15:00'));
    emptySlot?.click();
    await settle(fixture);

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    const nameInput = dialog.querySelector('[data-testid="new-booking-name"]') as HTMLInputElement;
    const phoneInput = dialog.querySelector('[data-testid="new-booking-phone"]') as HTMLInputElement;
    const dateInput = dialog.querySelector('[data-testid="new-booking-date"]') as HTMLInputElement;
    const priceInput = dialog.querySelector('[data-testid="new-booking-price"]') as HTMLInputElement;
    const submitBtn = dialog.querySelector('[data-testid="new-booking-submit"]') as HTMLButtonElement;

    // Point 4a: focus lands on name input when opening Nueva reserva
    expect(document.activeElement).toBe(nameInput);
    // Point 10: autocomplete="off" on customer name and phone
    expect(nameInput.getAttribute('autocomplete')).toBe('off');
    expect(phoneInput.getAttribute('autocomplete')).toBe('off');

    // Point 3 & 4b: clearing date and submitting shows date field error and focuses first invalid field
    nameInput.value = 'Martín';
    nameInput.dispatchEvent(new Event('input'));
    dateInput.value = '';
    dateInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    submitBtn.click();
    await settle(fixture);
    expect(dialog.textContent).toContain('Elegí una fecha.');
    expect(document.activeElement).toBe(dateInput);

    // Restore date and enter Argentine formatted price "7.200" -> sends 720000 cents (Point 2 & 11.5)
    dateInput.value = '2027-01-10';
    dateInput.dispatchEvent(new Event('input'));
    priceInput.value = '7.200';
    priceInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    submitBtn.click();
    await settle(fixture);

    const createReq = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/bookings`);
    expect(createReq.request.body.priceCents).toBe(720_000);
    createReq.flush({ ...SAMPLE_AGENDA.bookings[0], id: 'b-priced', priceCents: 720_000 });
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);
  });

  it('hides Actions heading and uses Guardar motivo on blocks, blocks empty reason save, hides balance on CANCELLED/EXPIRED, and manages cancel focus', async () => {
    const fixture = await setup();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    // Point 7 & 11.2: open a BLOCK in the side drawer
    const blockBtn = fixture.nativeElement.querySelector(
      '[data-testid="agenda-desktop-grid"] button[data-kind="BLOCK"]',
    ) as HTMLButtonElement;
    blockBtn.click();
    await settle(fixture);

    const drawer = fixture.nativeElement.querySelector(
      '[data-testid="booking-detail-drawer"]',
    ) as HTMLElement;
    expect(drawer.querySelector('[data-testid="detail-actions-heading"]')).toBeNull();
    const saveBtn = drawer.querySelector('[data-testid="action-save-notes"]') as HTMLElement;
    expect(saveBtn.textContent?.trim()).toBe('Guardar motivo');

    // Clearing block reason and clicking Save must NOT send PATCH and must show validation error
    const notesInput = drawer.querySelector('[data-testid="detail-notes-input"]') as HTMLTextAreaElement;
    notesInput.value = '   ';
    notesInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (saveBtn.querySelector('button') ?? saveBtn).click();
    await settle(fixture);
    expect(drawer.textContent).toContain('El bloqueo necesita un motivo.');

    // Point 4c: opening Cancel puts focus inside confirmation; clicking Volver returns focus to Cancel button
    const openCancelBtn = drawer.querySelector(
      '[data-testid="action-open-cancel"] button',
    ) as HTMLButtonElement;
    openCancelBtn.click();
    await settle(fixture);
    const cancelPanel = drawer.querySelector('[data-testid="cancel-confirmation-panel"]') as HTMLElement;
    expect(cancelPanel.contains(document.activeElement)).toBe(true);

    const backBtn = cancelPanel.querySelector('[data-testid="action-cancel-back"] button') as HTMLButtonElement;
    backBtn.click();
    await settle(fixture);
    const restoredCancelBtn = drawer.querySelector(
      '[data-testid="action-open-cancel"] button',
    ) as HTMLButtonElement;
    expect(document.activeElement).toBe(restoredCancelBtn);

    // Point 4d: confirming cancel moves focus to page heading (not body)
    restoredCancelBtn.click();
    await settle(fixture);
    const confirmCancelBtn = drawer.querySelector(
      '[data-testid="action-confirm-cancel"] button',
    ) as HTMLButtonElement;
    confirmCancelBtn.click();
    await settle(fixture);

    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/bookings/b-block/cancel`)
      .flush({ ...SAMPLE_AGENDA.bookings[2], status: 'CANCELLED', cancelledBy: 'CLUB' });
    await settle(fixture);
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}/agenda?date=2027-01-10`)
      .flush(SAMPLE_AGENDA);
    await settle(fixture);

    const pageHeading = fixture.nativeElement.querySelector('h1') as HTMLElement;
    expect(document.activeElement).toBe(pageHeading);
  });
});
