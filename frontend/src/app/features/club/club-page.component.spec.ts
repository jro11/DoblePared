import { NgTemplateOutlet } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, inject, Injectable } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router, RouterOutlet, TitleStrategy } from '@angular/router';
import {
  provideTransloco,
  provideTranslocoScope,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom, Observable, of } from 'rxjs';
import clubEn from '../../../../public/i18n/club/en.json';
import clubEs from '../../../../public/i18n/club/es.json';
import commonEn from '../../../../public/i18n/common/en.json';
import commonEs from '../../../../public/i18n/common/es.json';
import { provideApiConfiguration } from '../../api/api-configuration';
import { ClubDetail } from '../../api/models/club-detail';
import { DayAvailability } from '../../api/models/day-availability';
import { LocaleService } from '../../core/i18n/locale.service';
import { TranslatedTitleStrategy } from '../../core/i18n/translated-title.strategy';
import { PlayerLayoutService } from '../../shared/layouts/player-layout/player-layout.service';
import { COURT_SCENE_SCHEDULER, CourtSceneScheduler } from '../../shared/ui';
import { ClubPageComponent } from './club-page.component';
import { CLUB_CLOCK } from './club-time.utils';

@Injectable()
class ClubPageI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    if (path === 'club/es') {
      return of(clubEs as unknown as Translation);
    }
    if (path === 'club/en') {
      return of(clubEn as unknown as Translation);
    }
    if (path === 'en') {
      return of(commonEn as unknown as Translation);
    }
    return of(commonEs as unknown as Translation);
  }
}

@Component({
  imports: [NgTemplateOutlet, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (layout.splitHero(); as hero) {
      <div data-testid="split-hero">
        <ng-container [ngTemplateOutlet]="hero" />
      </div>
    }
    <main>
      <router-outlet />
    </main>
  `,
})
class SplitHostComponent {
  protected readonly layout = inject(PlayerLayoutService);
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p data-testid="booking-target">Reservar target</p>`,
})
class DummyBookingTargetComponent {}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p data-testid="clubs-target">Clubs target</p>`,
})
class DummyClubsTargetComponent {}

const COURT_PADEL_1 = '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c1';
const COURT_PADEL_2 = '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c2';
const COURT_FOOTBALL_3 = '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c3';

const SAMPLE_CLUB: ClubDetail = {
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
    { id: COURT_PADEL_1, name: 'Cancha 1', sport: 'PADEL', indoor: true, slotMinutes: 90 },
    { id: COURT_PADEL_2, name: 'Cancha 2', sport: 'PADEL', indoor: false, slotMinutes: 90 },
    { id: COURT_FOOTBALL_3, name: 'Fútbol 5', sport: 'FOOTBALL_5', indoor: false, slotMinutes: 60 },
  ],
  openingHours: [
    { weekday: 2, opensMinute: 540, closesMinute: 1440 },
    { weekday: 3, opensMinute: 540, closesMinute: 1440 },
    { weekday: 4, opensMinute: 540, closesMinute: 1440 },
    { weekday: 5, opensMinute: 540, closesMinute: 1440 },
    { weekday: 6, opensMinute: 540, closesMinute: 1530 },
    { weekday: 7, opensMinute: 540, closesMinute: 1530 },
  ],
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

function sampleAvailability(date = '2027-01-10'): DayAvailability {
  return {
    date,
    open: true,
    lastBookableDate: '2027-01-17',
    courts: [
      {
        court: SAMPLE_CLUB.courts[0],
        slots: [
          {
            startsAt: '2027-01-10T12:00:00Z', // 09:00 Cordoba - PAST
            endsAt: '2027-01-10T13:30:00Z',
            status: 'PAST',
            priceCents: 2_400_000,
            depositCents: 720_000,
          },
          {
            startsAt: '2027-01-10T21:00:00Z', // 18:00 Cordoba
            endsAt: '2027-01-10T22:30:00Z',
            status: 'TAKEN',
            priceCents: 3_200_000,
            depositCents: 960_000,
          },
          {
            startsAt: '2027-01-10T22:30:00Z', // 19:30 Cordoba
            endsAt: '2027-01-11T00:00:00Z',
            status: 'AVAILABLE',
            priceCents: 3_200_000,
            depositCents: 960_000,
          },
          {
            startsAt: '2027-01-11T01:30:00Z', // 22:30 Cordoba
            endsAt: '2027-01-11T03:00:00Z',
            status: 'AVAILABLE',
            priceCents: 3_200_000,
            depositCents: 960_000,
          },
          {
            startsAt: '2027-01-11T03:00:00Z', // 00:00 Cordoba (post-midnight)
            endsAt: '2027-01-11T04:30:00Z',
            status: 'AVAILABLE',
            priceCents: 3_200_000,
            depositCents: 960_000,
          },
        ],
      },
      {
        court: SAMPLE_CLUB.courts[1],
        slots: [
          {
            startsAt: '2027-01-10T21:00:00Z', // 18:00 Cordoba
            endsAt: '2027-01-10T22:30:00Z',
            status: 'AVAILABLE',
            priceCents: 3_200_000,
            depositCents: 960_000,
          },
          {
            startsAt: '2027-01-10T22:30:00Z', // 19:30 Cordoba
            endsAt: '2027-01-11T00:00:00Z',
            status: 'HELD',
            priceCents: 3_200_000,
            depositCents: 960_000,
          },
        ],
      },
      {
        court: SAMPLE_CLUB.courts[2],
        slots: [
          {
            startsAt: '2027-01-10T22:00:00Z', // 19:00 Cordoba
            endsAt: '2027-01-10T23:00:00Z',
            status: 'AVAILABLE',
            priceCents: 4_500_000,
            depositCents: 1_350_000,
          },
        ],
      },
    ],
  };
}

async function settle(fixture: ComponentFixture<SplitHostComponent>): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('ClubPageComponent', () => {
  let httpMock: HttpTestingController;
  let router: Router;
  let fixture: ComponentFixture<SplitHostComponent>;
  let clockNow: Date;
  let rafCalls: number;

  async function setup(now = new Date('2027-01-10T15:00:00Z')): Promise<void> {
    clockNow = now;
    rafCalls = 0;

    const fakeScheduler: CourtSceneScheduler = {
      now: () => 0,
      requestFrame: () => {
        rafCalls++;
        return rafCalls;
      },
      cancelFrame: () => undefined,
    };

    await TestBed.configureTestingModule({
      imports: [SplitHostComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApiConfiguration('/api/v1'),
        { provide: CLUB_CLOCK, useFactory: () => () => clockNow },
        { provide: COURT_SCENE_SCHEDULER, useValue: fakeScheduler },
        provideRouter([
          { path: 'c/:slug', title: 'club:detail.title', component: ClubPageComponent },
          { path: 'reservar', component: DummyBookingTargetComponent },
          { path: 'clubes', title: 'club:list.title', component: DummyClubsTargetComponent },
        ]),
        { provide: TitleStrategy, useClass: TranslatedTitleStrategy },
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: ClubPageI18nLoader,
        }),
        provideTranslocoScope('club'),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    await firstValueFrom(TestBed.inject(TranslocoService).load('es'));
    fixture = TestBed.createComponent(SplitHostComponent);
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('AC-07-08: renders loading skeleton, club hero with map/phone links, hour rows without PAST slots, post-midnight 00:00 at end, booking bar, and /reservar navigation', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    // Split hero rendered with club name, map link, and phone link
    const hero = fixture.nativeElement.querySelector('[data-testid="split-hero"]') as HTMLElement;
    expect(hero).not.toBeNull();
    expect(hero.querySelector('h1')?.textContent?.trim()).toBe('Club Demo');
    const mapLink = hero.querySelector('a[href*="google.com/maps"]') as HTMLAnchorElement;
    expect(mapLink).not.toBeNull();
    expect(mapLink.textContent).toContain('Av. 24 de Septiembre 1500, Córdoba');
    const phoneLink = hero.querySelector('a[href^="tel:"]') as HTMLAnchorElement;
    expect(phoneLink).not.toBeNull();
    expect(phoneLink.textContent).toContain('+54 351 555 0100');

    // Availability loading skeleton while request is in flight
    expect(fixture.nativeElement.querySelector('main [aria-busy="true"]')).not.toBeNull();

    const availReq = httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10');
    availReq.flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    // PAST slot (09:00) must not appear; 00:00 post-midnight slot must appear AFTER 22:30
    const times = Array.from(fixture.nativeElement.querySelectorAll('time')).map((el) =>
      (el as HTMLElement).textContent?.trim(),
    );
    expect(times).toEqual(['18:00', '19:30', '22:30', '00:00']);

    // No alert action buttons from T-302
    expect(fixture.nativeElement.textContent).not.toContain('Avisame');

    // Select the 00:00 post-midnight slot and click Reservar
    const slotButtons = Array.from(
      fixture.nativeElement.querySelectorAll('app-slot-button button'),
    ) as HTMLButtonElement[];
    const midnightBtn = slotButtons.find((btn) => btn.textContent?.includes('00:00'));
    expect(midnightBtn).toBeDefined();
    midnightBtn?.click();
    await settle(fixture);

    const bar = fixture.nativeElement.querySelector('app-booking-bar') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.textContent).toContain('Cancha 1');
    expect(bar.textContent).toContain('00:00');
    expect(bar.textContent).toContain('9.600');
    expect(bar.textContent).toContain('22.400');

    // URL keeps dia=2027-01-10 (operating day) and hora=00:00
    expect(router.url).toContain('dia=2027-01-10');
    expect(router.url).toContain('deporte=padel');
    expect(router.url).toContain(`cancha=${COURT_PADEL_1}`);
    expect(router.url).toContain('hora=00:00');

    // Clicking Reservar navigates with exact Spec 07 query params (no price/state)
    const bookBtn = bar.querySelector('button') as HTMLButtonElement;
    bookBtn.click();
    await settle(fixture);

    expect(router.url).toBe(
      `/reservar?club=club-demo&dia=2027-01-10&cancha=${COURT_PADEL_1}&hora=00:00`,
    );
  });

  it('AC-07-12: renders a back link to /clubes labeled Clubes/Clubs even when opened from a direct link', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();
    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    const backLink = fixture.nativeElement.querySelector('app-back-link a') as HTMLAnchorElement;
    expect(backLink).not.toBeNull();
    expect(backLink.textContent?.trim()).toBe('Clubes');
    expect(backLink.getAttribute('href')).toBe('/clubes');

    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle(fixture);
    expect(backLink.textContent?.trim()).toBe('Clubs');

    backLink.click();
    await settle(fixture);
    expect(router.url).toBe('/clubes');
  });

  it('AC-07-03: renders Cordoba hours and today date even when the browser clock/timezone is Europe/Madrid', async () => {
    // 2027-01-11T00:30:00Z is 2027-01-10 21:30 in Cordoba, but 2027-01-11 01:30 in Madrid.
    await setup(new Date('2027-01-11T00:30:00Z'));

    const origGetTimezoneOffset = Date.prototype.getTimezoneOffset;
    const origGetDate = Date.prototype.getDate;
    const origGetHours = Date.prototype.getHours;
    // Emulate Europe/Madrid (UTC+1 -> getTimezoneOffset = -60, date = 11, hours = 1)
    Date.prototype.getTimezoneOffset = () => -60;
    Date.prototype.getDate = () => 11;
    Date.prototype.getHours = () => 1;

    try {
      await router.navigateByUrl('/c/club-demo');
      fixture.detectChanges();

      httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
      await settle(fixture);

      // Must ask availability for 2027-01-10 (Cordoba today), NOT 2027-01-11 (Madrid today)
      const availReq = httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10');
      availReq.flush(sampleAvailability('2027-01-10'));
      await settle(fixture);

      const times = Array.from(fixture.nativeElement.querySelectorAll('time')).map((el) =>
        (el as HTMLElement).textContent?.trim(),
      );
      // 2027-01-10T22:30:00Z must render as 19:30 (Cordoba), NOT 23:30 (Madrid)
      expect(times).toContain('19:30');
      expect(times).not.toContain('23:30');
      expect(times).toContain('22:30');
      expect(times).not.toContain('02:30');

      // Select 19:30 slot and verify BookingBar uses Cordoba date/time
      const slotBtn = Array.from(
        fixture.nativeElement.querySelectorAll('app-slot-button button'),
      ).find((b) => (b as HTMLElement).textContent?.includes('19:30')) as HTMLButtonElement;
      slotBtn.click();
      await settle(fixture);

      const barText = (fixture.nativeElement.querySelector('app-booking-bar') as HTMLElement)
        .textContent as string;
      expect(barText).toContain('domingo 10 de enero, 19:30');
    } finally {
      Date.prototype.getTimezoneOffset = origGetTimezoneOffset;
      Date.prototype.getDate = origGetDate;
      Date.prototype.getHours = origGetHours;
    }
  });

  it('opens deep-linked sport without initial animation and ignores URL slot that is no longer free', async () => {
    await setup();
    // Deep link to football5 and a taken/non-matching slot
    await router.navigateByUrl(
      `/c/club-demo?dia=2027-01-10&deporte=futbol5&cancha=${COURT_PADEL_1}&hora=18:00`,
    );
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    // CourtScene mounted directly on FOOTBALL_5 with zero animation frames requested
    expect(rafCalls).toBe(0);
    expect(
      fixture.nativeElement.querySelector('app-club-page')?.getAttribute('data-sport'),
    ).toBe('FOOTBALL_5');

    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    // Football slot 19:00 is displayed, invalid/unavailable URL slot is ignored (no BookingBar)
    const times = Array.from(fixture.nativeElement.querySelectorAll('time')).map((el) =>
      (el as HTMLElement).textContent?.trim(),
    );
    expect(times).toEqual(['19:00']);
    expect(fixture.nativeElement.querySelector('app-booking-bar')).toBeNull();
  });

  it('ignores a URL slot on the active sport when its status is TAKEN or HELD', async () => {
    await setup();
    await router.navigateByUrl(
      `/c/club-demo?dia=2027-01-10&deporte=padel&cancha=${COURT_PADEL_2}&hora=19:30`,
    );
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    // Cancha 2 at 19:30 is HELD in sampleAvailability
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-booking-bar')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('app-slot-button button[aria-pressed="true"]'),
    ).toBeNull();
  });

  it('handles fast day switching so only the response of the last chosen day counts, and keeps requested day in URL even when mock returns a fixed date', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    const dayOptions = Array.from(
      fixture.nativeElement.querySelectorAll('app-date-strip [role="option"]'),
    ) as HTMLElement[];

    // Click day 2 (2027-01-11) and immediately click day 3 (2027-01-12) before day 2 responds
    dayOptions[1].click();
    fixture.detectChanges();
    dayOptions[2].click();
    fixture.detectChanges();

    const reqDay2 = httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-11');
    const reqDay3 = httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-12');

    // Day 3 answers first (with fixed mock date '2027-01-10' and a distinct 20:00 slot)
    reqDay3.flush({
      date: '2027-01-10',
      open: true,
      lastBookableDate: '2027-01-17',
      courts: [
        {
          court: SAMPLE_CLUB.courts[0],
          slots: [
            {
              startsAt: '2027-01-10T23:00:00Z', // 20:00 Cordoba
              endsAt: '2027-01-11T00:30:00Z',
              status: 'AVAILABLE',
              priceCents: 3_500_000,
              depositCents: 1_050_000,
            },
          ],
        },
      ],
    });
    await settle(fixture);

    // Day 2 answers LATE (closed) — must be ignored!
    reqDay2.flush({
      date: '2027-01-11',
      open: false,
      lastBookableDate: '2027-01-17',
      courts: [],
    });
    await settle(fixture);

    const times = Array.from(fixture.nativeElement.querySelectorAll('time')).map((el) =>
      (el as HTMLElement).textContent?.trim(),
    );
    expect(times).toEqual(['20:00']);
    // URL keeps requested day 2027-01-12, NOT the mock answer's 2027-01-10
    expect(router.url).toContain('dia=2027-01-12');
  });

  it('AC-07-08: renders closed day state with next open day action and switches when clicked', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo?dia=2027-01-11');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-11').flush({
      date: '2027-01-11',
      open: false,
      lastBookableDate: '2027-01-17',
      courts: [],
    });
    await settle(fixture);

    const empty = fixture.nativeElement.querySelector('app-empty-state') as HTMLElement;
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain('El club está cerrado este día');
    expect(empty.textContent).toContain('Ver el martes 12');

    const nextOpenBtn = empty.querySelector('button') as HTMLButtonElement;
    nextOpenBtn.click();
    await settle(fixture);

    const nextReq = httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-12');
    nextReq.flush(sampleAvailability('2027-01-12'));
    await settle(fixture);

    expect(router.url).toContain('dia=2027-01-12');
    expect(fixture.nativeElement.querySelector('app-empty-state')).toBeNull();
  });

  it('AC-07-08: renders everything-taken state and offers the next day with free slots', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    // Day 2027-01-10: all PADEL slots taken or held
    httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10').flush({
      date: '2027-01-10',
      open: true,
      lastBookableDate: '2027-01-17',
      courts: [
        {
          court: SAMPLE_CLUB.courts[0],
          slots: [
            {
              startsAt: '2027-01-10T22:30:00Z',
              endsAt: '2027-01-11T00:00:00Z',
              status: 'TAKEN',
              priceCents: 3_200_000,
              depositCents: 960_000,
            },
          ],
        },
      ],
    });
    await settle(fixture);

    // Component probes next open day (Tuesday 2027-01-12, since Monday 2027-01-11 is closed)
    const probeReq = httpMock.expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-12');
    probeReq.flush(sampleAvailability('2027-01-12'));
    await settle(fixture);

    const empty = fixture.nativeElement.querySelector('app-empty-state') as HTMLElement;
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain('No quedan horarios libres este día');
    expect(empty.textContent).toContain('Ver horarios del martes 12');

    // Clicking the button jumps to Tuesday 12
    const nextBtn = empty.querySelector('button') as HTMLButtonElement;
    nextBtn.click();
    await settle(fixture);

    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-12')
      .flush(sampleAvailability('2027-01-12'));
    await settle(fixture);

    expect(router.url).toContain('dia=2027-01-12');
  });

  it('AC-07-08: renders 404 page with link to /clubes for an unknown club', async () => {
    await setup();
    await router.navigateByUrl('/c/no-existe');
    fixture.detectChanges();

    httpMock
      .expectOne('/api/v1/clubs/no-existe')
      .flush({ code: 'NOT_FOUND', status: 404 }, { status: 404, statusText: 'Not Found' });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="split-hero"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('No encontramos este club');
    const backLink = fixture.nativeElement.querySelector('a[href="/clubes"]') as HTMLAnchorElement;
    expect(backLink).not.toBeNull();
  });

  it('AC-07-08: renders error state on availability failure and recovers on retry', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    const errorEl = fixture.nativeElement.querySelector('app-error-state') as HTMLElement;
    expect(errorEl).not.toBeNull();
    expect(errorEl.textContent).toContain('No pudimos cargar los horarios');

    const retryBtn = errorEl.querySelector('button') as HTMLButtonElement;
    retryBtn.click();
    await settle(fixture);

    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-error-state')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('time').length).toBe(4);
  });

  it('hides SportTabs for a single-sport club and switches language without losing selected slot', async () => {
    await setup();
    const singleSportClub: ClubDetail = {
      ...SAMPLE_CLUB,
      courts: [SAMPLE_CLUB.courts[0]],
    };

    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(singleSportClub);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-sport-tabs')).toBeNull();

    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    const btn = Array.from(fixture.nativeElement.querySelectorAll('app-slot-button button')).find(
      (b) => (b as HTMLElement).textContent?.includes('19:30'),
    ) as HTMLButtonElement;
    btn.click();
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-booking-bar')?.textContent).toContain(
      'Reservar',
    );

    const locale = TestBed.inject(LocaleService);
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle(fixture);

    const barText = (fixture.nativeElement.querySelector('app-booking-bar') as HTMLElement)
      .textContent as string;
    expect(barText).toContain('Book');
    expect(barText).toContain('Sunday, January 10, 19:30');
    expect(barText).toContain('Deposit');
  });

  it('AC-07-09: uses narrow-safe court columns, min-w-0 containers, and break-words links so layout never overflows at 320 px or 200% text scale', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();

    // Split hero is attached immediately during loading to prevent header jump
    expect(fixture.nativeElement.querySelector('[data-testid="split-hero"]')).not.toBeNull();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    const host = fixture.nativeElement.querySelector('app-club-page') as HTMLElement;
    expect(host.classList.contains('min-w-0')).toBe(true);

    // Every court grid gives columns enough width (>= 8.375rem) to avoid mid-word splits while capping at 100%
    const courtGrids = Array.from(
      fixture.nativeElement.querySelectorAll('section .grid'),
    ) as HTMLElement[];
    expect(courtGrids.length).toBeGreaterThan(0);
    for (const grid of courtGrids) {
      expect(grid.className).toContain('minmax(min(8.375rem,100%),1fr)');
      expect(grid.className).toContain('min-w-[min(12rem,100%)]');
    }

    // Contact links wrap cleanly at 200% text size
    const heroLinks = Array.from(
      fixture.nativeElement.querySelectorAll('[data-testid="split-hero"] a'),
    ) as HTMLElement[];
    expect(heroLinks.length).toBe(2);
    for (const link of heroLinks) {
      expect(link.className).toContain('max-w-full');
      expect(link.className).toContain('break-words');
    }
  });

  it('keeps the club name in the document title across language changes, day changes, sport changes, and slot selection', async () => {
    await setup();
    const title = TestBed.inject(Title);
    const locale = TestBed.inject(LocaleService);

    await router.navigateByUrl('/c/club-demo');
    fixture.detectChanges();
    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    expect(title.getTitle()).toBe('Club Demo · Doble Pared');

    // Toggle language ES -> EN -> ES
    await locale.setLang('en', { persist: false, syncProfile: false });
    await settle(fixture);
    expect(title.getTitle()).toBe('Club Demo · Doble Pared');

    // Change day in English (triggers router query param navigation)
    const dayOptions = Array.from(
      fixture.nativeElement.querySelectorAll('app-date-strip [role="option"]'),
    ) as HTMLElement[];
    dayOptions[2].click();
    await settle(fixture);
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-12')
      .flush(sampleAvailability('2027-01-12'));
    await settle(fixture);
    expect(title.getTitle()).toBe('Club Demo · Doble Pared');

    // Change sport in English
    const footballTab = Array.from(
      fixture.nativeElement.querySelectorAll('app-sport-tabs button'),
    ).find((b) => (b as HTMLElement).textContent?.includes('5-a-side')) as HTMLButtonElement;
    footballTab.click();
    await settle(fixture);
    expect(title.getTitle()).toBe('Club Demo · Doble Pared');

    // Select a slot in English
    const slotBtn = fixture.nativeElement.querySelector(
      'app-slot-button button',
    ) as HTMLButtonElement;
    slotBtn.click();
    await settle(fixture);
    expect(title.getTitle()).toBe('Club Demo · Doble Pared');

    // Toggle back to Spanish
    await locale.setLang('es', { persist: false, syncProfile: false });
    await settle(fixture);
    expect(title.getTitle()).toBe('Club Demo · Doble Pared');

    // Leaving the club page restores the destination route title
    await router.navigateByUrl('/clubes');
    await settle(fixture);
    expect(title.getTitle()).toBe('Clubes · Doble Pared');
  });

  it('shows outside-window message with no slots for a day past lastBookableDate and jumps to the last bookable day', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo?dia=2027-01-18');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    // Server returns available slots even beyond lastBookableDate (2027-01-17)
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-18')
      .flush(sampleAvailability('2027-01-18'));
    await settle(fixture);

    const empty = fixture.nativeElement.querySelector('app-empty-state') as HTMLElement;
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain('Todavía no abrió la reserva para este día');
    expect(empty.textContent).toContain('Ir al domingo 17');
    expect(fixture.nativeElement.querySelectorAll('app-slot-button').length).toBe(0);

    const jumpBtn = empty.querySelector('button') as HTMLButtonElement;
    jumpBtn.click();
    await settle(fixture);

    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-17')
      .flush(sampleAvailability('2027-01-17'));
    await settle(fixture);

    expect(router.url).toContain('dia=2027-01-17');
    expect(fixture.nativeElement.querySelectorAll('app-slot-button').length).toBeGreaterThan(0);
  });

  it('skips consecutive full days in probeNextFreeDay and offers the first day with a free slot for the active sport', async () => {
    await setup();
    await router.navigateByUrl('/c/club-demo?dia=2027-01-12');
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);

    const fullPadelDay = (date: string): DayAvailability => ({
      date,
      open: true,
      lastBookableDate: '2027-01-17',
      courts: [
        {
          court: SAMPLE_CLUB.courts[0],
          slots: [
            {
              startsAt: `${date}T22:30:00Z`,
              endsAt: `${date}T23:59:00Z`,
              status: 'TAKEN',
              priceCents: 3_200_000,
              depositCents: 960_000,
            },
          ],
        },
        {
          // Football has a free slot on this day, but active sport is PADEL
          court: SAMPLE_CLUB.courts[2],
          slots: [
            {
              startsAt: `${date}T22:00:00Z`,
              endsAt: `${date}T23:00:00Z`,
              status: 'AVAILABLE',
              priceCents: 4_500_000,
              depositCents: 1_350_000,
            },
          ],
        },
      ],
    });

    // Day 1 (Tue 12) is full for PADEL
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-12')
      .flush(fullPadelDay('2027-01-12'));
    await settle(fixture);

    // Day 2 (Wed 13) is ALSO full for PADEL -> probe must continue to Day 3
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-13')
      .flush(fullPadelDay('2027-01-13'));
    await settle(fixture);

    // Day 3 (Thu 14) has free PADEL slots -> probe stops and offers Thu 14
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-14')
      .flush(sampleAvailability('2027-01-14'));
    await settle(fixture);

    const empty = fixture.nativeElement.querySelector('app-empty-state') as HTMLElement;
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain('Ver horarios del jueves 14');
    expect(empty.textContent).not.toContain('miércoles 13');
  });

  it('pre-selects a valid free slot from the URL (cancha and hora) and opens its BookingBar', async () => {
    await setup();
    await router.navigateByUrl(
      `/c/club-demo?dia=2027-01-10&deporte=padel&cancha=${COURT_PADEL_1}&hora=19:30`,
    );
    fixture.detectChanges();

    httpMock.expectOne('/api/v1/clubs/club-demo').flush(SAMPLE_CLUB);
    await settle(fixture);
    httpMock
      .expectOne('/api/v1/clubs/club-demo/availability?date=2027-01-10')
      .flush(sampleAvailability('2027-01-10'));
    await settle(fixture);

    const pressedButtons = Array.from(
      fixture.nativeElement.querySelectorAll('app-slot-button button[aria-pressed="true"]'),
    ) as HTMLButtonElement[];
    expect(pressedButtons.length).toBe(1);
    expect(pressedButtons[0].textContent).toContain('19:30');
    expect(pressedButtons[0].textContent).toContain('Cancha 1');

    const bar = fixture.nativeElement.querySelector('app-booking-bar') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.textContent).toContain('Cancha 1');
    expect(bar.textContent).toContain('19:30');
    expect(bar.textContent).toContain('9.600');
    expect(bar.textContent).toContain('22.400');
    expect(bar.textContent).toContain('Reservar');
  });
});
