import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Injectable } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import {
  provideTransloco,
  provideTranslocoScope,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom, Observable, of } from 'rxjs';
import adminSettingsEn from '../../../../../public/i18n/admin-settings/en.json';
import adminSettingsEs from '../../../../../public/i18n/admin-settings/es.json';
import commonEn from '../../../../../public/i18n/common/en.json';
import commonEs from '../../../../../public/i18n/common/es.json';
import errorsEn from '../../../../../public/i18n/errors/en.json';
import errorsEs from '../../../../../public/i18n/errors/es.json';
import { provideApiConfiguration } from '../../../api/api-configuration';
import { AdminCourt } from '../../../api/models/admin-court';
import { ClubDetail } from '../../../api/models/club-detail';
import { PriceRule } from '../../../api/models/price-rule';
import { apiErrorInterceptor } from '../../../core/http/api-error.interceptor';
import { SessionService } from '../../../core/session/session.service';
import { AdminSettingsPricesPageComponent } from './admin-settings-prices-page.component';
import { ADMIN_SETTINGS_CLOCK } from './admin-settings.utils';

const CLUB_ID = '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0001';

const TRANSLATIONS: Record<string, Translation> = {
  es: commonEs as unknown as Translation,
  en: commonEn as unknown as Translation,
  'admin-settings/es': adminSettingsEs as unknown as Translation,
  'admin-settings/en': adminSettingsEn as unknown as Translation,
  'errors/es': errorsEs as unknown as Translation,
  'errors/en': errorsEn as unknown as Translation,
};

@Injectable()
class SettingsI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    return of(TRANSLATIONS[path] ?? {});
  }
}

const SAMPLE_CLUB: ClubDetail = {
  id: CLUB_ID,
  slug: 'club-demo',
  name: 'Club Demo',
  description: 'Tres canchas.',
  address: 'Av. 24 de Septiembre 1500',
  city: 'Córdoba',
  phone: '+54 351 555 0100',
  timezone: 'America/Argentina/Cordoba',
  currency: 'ARS',
  courts: [],
  openingHours: [
    { weekday: 1, opensMinute: 540, closesMinute: 720 }, // Mon 09:00-12:00 (2 x 90 min slots)
    { weekday: 5, opensMinute: 1260, closesMinute: 1530 }, // Fri 21:00-01:30 (+1) (3 x 90 min slots)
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

const SAMPLE_COURTS: AdminCourt[] = [
  {
    id: 'court-1',
    name: 'Cancha 1',
    sport: 'PADEL',
    indoor: true,
    slotMinutes: 90,
    active: true,
    displayOrder: 0,
  },
];

const SAMPLE_RULES: PriceRule[] = [
  {
    id: 'rule-1',
    name: 'Tarifa general',
    courtId: null,
    weekdays: [1, 5],
    startsMinute: 630,
    endsMinute: 1530,
    priceCents: 2400000,
    priority: 0,
  },
];

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

async function setup(
  role: 'OWNER' | 'STAFF' = 'OWNER',
  nowUtc = '2027-01-09T01:30:00Z', // Friday 22:30 in America/Argentina/Cordoba (Saturday 02:30 in Madrid!)
): Promise<{
  fixture: ComponentFixture<AdminSettingsPricesPageComponent>;
  httpMock: HttpTestingController;
}> {
  const paramMap = convertToParamMap({ clubId: CLUB_ID });
  const fakeRoute = {
    paramMap: of(paramMap),
    snapshot: { paramMap },
    pathFromRoot: [{ paramMap: of(paramMap) }],
  };

  await TestBed.configureTestingModule({
    imports: [AdminSettingsPricesPageComponent],
    providers: [
      provideHttpClient(withInterceptors([apiErrorInterceptor])),
      provideHttpClientTesting(),
      provideRouter([]),
      provideApiConfiguration('/api/v1'),
      provideTransloco({
        config: {
          availableLangs: ['es', 'en'],
          defaultLang: 'es',
          reRenderOnLangChange: true,
          scopes: { keepCasing: true },
        },
        loader: SettingsI18nLoader,
      }),
      provideTranslocoScope('admin-settings'),
      provideTranslocoScope('errors'),
      { provide: ActivatedRoute, useValue: fakeRoute },
      { provide: ADMIN_SETTINGS_CLOCK, useValue: () => new Date(nowUtc) },
    ],
  }).compileComponents();

  const transloco = TestBed.inject(TranslocoService);
  await firstValueFrom(transloco.load('es'));
  await firstValueFrom(transloco.load('admin-settings/es'));
  await firstValueFrom(transloco.load('errors/es'));

  const session = TestBed.inject(SessionService);
  session.setSession({
    authenticated: true,
    demo: false,
    memberships: [{ clubId: CLUB_ID, clubSlug: 'club-demo', clubName: 'Club Demo', role }],
    user: {
      id: 'user-1',
      email: role === 'OWNER' ? 'owner@example.com' : 'staff@example.com',
      fullName: 'Admin User',
      phone: null,
      locale: 'es',
      emailVerified: true,
    },
  });

  const fixture = TestBed.createComponent(AdminSettingsPricesPageComponent);
  fixture.detectChanges();
  return { fixture, httpMock: TestBed.inject(HttpTestingController) };
}

function flushInitialLoad(
  httpMock: HttpTestingController,
  rules: PriceRule[] = SAMPLE_RULES,
): void {
  httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
  httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/courts`).flush(SAMPLE_COURTS);
  httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/price-rules`).flush(rules);
}

describe('AdminSettingsPricesPageComponent', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('renders loading, success with weekly preview, unpriced slot label, and post-midnight slots', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();

    flushInitialLoad(httpMock);
    await settle(fixture);

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Tarifa general');
    expect(text).toContain('No se puede reservar');
    expect(text).toContain('24.000');

    const unpricedSlot = fixture.nativeElement.querySelector('[data-testid="preview-slot-1-540"]');
    expect(unpricedSlot?.textContent).toContain('No se puede reservar');

    const afterMidnightSlot = fixture.nativeElement.querySelector(
      '[data-testid="preview-slot-5-1440"]',
    );
    expect(afterMidnightSlot?.textContent).toContain('00:00');
    expect(afterMidnightSlot?.textContent).toContain('24.000');
  });

  it('shows empty state when there are no price rules', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushInitialLoad(httpMock, []);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('Todavía no hay reglas de precios');
  });

  it('shows error state and retries cleanly', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}`)
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Error' });
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/courts`).flush(SAMPLE_COURTS);
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/price-rules`).flush(SAMPLE_RULES);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('No pudimos cargar las reglas de precios');

    const retryBtn = fixture.nativeElement.querySelector('app-error-state button') as HTMLButtonElement;
    retryBtn.click();
    fixture.detectChanges();

    flushInitialLoad(httpMock);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Tarifa general');
  });

  it('hides mutating controls for STAFF while keeping rules and weekly preview visible', async () => {
    const { fixture, httpMock } = await setup('STAFF');
    flushInitialLoad(httpMock);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('Solo lectura');
    expect(fixture.nativeElement.textContent).toContain('Tarifa general');
    expect(fixture.nativeElement.querySelector('[data-testid="new-price-rule-btn"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="edit-rule-rule-1"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="delete-rule-rule-1"]')).toBeNull();
  });

  it('updates weekly preview live when OWNER edits a rule before saving', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushInitialLoad(httpMock);
    await settle(fixture);

    const editBtn = fixture.nativeElement.querySelector(
      '[data-testid="edit-rule-rule-1"] button',
    ) as HTMLButtonElement;
    editBtn.click();
    fixture.detectChanges();

    const priceInput = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-amount-input"]',
    ) as HTMLInputElement;
    priceInput.value = '32.000';
    priceInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const slot = fixture.nativeElement.querySelector('[data-testid="preview-slot-1-630"]');
    expect(slot?.textContent).toContain('32.000');
    expect(slot?.textContent).toContain('Cambio sin guardar');
  });

  it('opens phone weekly preview on today in club timezone (not browser/UTC) and switches days with keyboard', async () => {
    // 2027-01-09T01:30:00Z is Friday (weekday 5) 22:30 in Cordoba, but Saturday in UTC/Madrid
    const { fixture, httpMock } = await setup('OWNER', '2027-01-09T01:30:00Z');
    flushInitialLoad(httpMock);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).not.toContain('America/Argentina/Cordoba');

    const fridayTab = fixture.nativeElement.querySelector(
      '[data-testid="preview-day-tab-5"]',
    ) as HTMLButtonElement | null;
    expect(fridayTab).not.toBeNull();
    expect(fridayTab?.getAttribute('aria-selected')).toBe('true');

    fridayTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    const saturdayTab = fixture.nativeElement.querySelector(
      '[data-testid="preview-day-tab-6"]',
    ) as HTMLButtonElement | null;
    expect(saturdayTab?.getAttribute('aria-selected')).toBe('true');
  });

  it('moves focus to first invalid field on failed submit, sends integer cents, and double-click saves once', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushInitialLoad(httpMock);
    await settle(fixture);

    const newBtn = fixture.nativeElement.querySelector(
      '[data-testid="new-price-rule-btn"] button',
    ) as HTMLButtonElement;
    newBtn.click();
    fixture.detectChanges();

    // Submit empty form -> focus must move to name input
    const formEl = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-editor"] form',
    ) as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    await settle(fixture);

    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-name-input"]',
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    // Fill valid rule with Argentine decimal amount "32.050,50"
    nameInput.value = 'Tarifa prueba';
    nameInput.dispatchEvent(new Event('input'));
    const priceInput = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-amount-input"]',
    ) as HTMLInputElement;
    priceInput.value = '32.050,50';
    priceInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Double submit -> only ONE POST with integer cents 3205050
    formEl.dispatchEvent(new Event('submit'));
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const postReq = httpMock.expectOne({
      method: 'POST',
      url: `/api/v1/admin/clubs/${CLUB_ID}/price-rules`,
    });
    expect(postReq.request.body.priceCents).toBe(3205050);
    expect(Number.isInteger(postReq.request.body.priceCents)).toBe(true);
    postReq.flush({
      id: 'rule-new',
      ...postReq.request.body,
    });
    await settle(fixture);
  });

  it('ignores stale reload response that arrives after a newer request', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    const clubReq1 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`);
    const courtsReq1 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/courts`);
    const rulesReq1 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/price-rules`);

    // Trigger a second load before the first resolves
    (fixture.componentInstance as unknown as { reload(): void }).reload();

    const clubReq2 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`);
    const courtsReq2 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/courts`);
    const rulesReq2 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/price-rules`);

    // Newer response arrives first
    clubReq2.flush(SAMPLE_CLUB);
    courtsReq2.flush(SAMPLE_COURTS);
    rulesReq2.flush([{ ...SAMPLE_RULES[0], id: 'rule-new', name: 'Tarifa nueva' }]);
    await settle(fixture);

    // Older response arrives later and must be ignored
    clubReq1.flush(SAMPLE_CLUB);
    courtsReq1.flush(SAMPLE_COURTS);
    rulesReq1.flush([{ ...SAMPLE_RULES[0], id: 'rule-old', name: 'Tarifa vieja' }]);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('Tarifa nueva');
    expect(fixture.nativeElement.textContent).not.toContain('Tarifa vieja');
  });

  it('AC-08-06: asks before leaving when editor has unsaved changes and stays silent when clean', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushInitialLoad(httpMock);
    await settle(fixture);

    const comp = fixture.componentInstance as unknown as {
      hasUnsavedChanges(): boolean;
    };
    expect(comp.hasUnsavedChanges()).toBe(false);

    const newBtn = fixture.nativeElement.querySelector(
      '[data-testid="new-price-rule-btn"] button',
    ) as HTMLButtonElement;
    newBtn.click();
    fixture.detectChanges();

    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-name-input"]',
    ) as HTMLInputElement;
    nameInput.value = 'Regla sin guardar';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(comp.hasUnsavedChanges()).toBe(true);

    const unloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);
  });

  it('AC-08-06 prompts before switching to another price rule when dirty, uses singular count, and manages focus', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    const twoRules: PriceRule[] = [
      SAMPLE_RULES[0],
      {
        ...SAMPLE_RULES[0],
        id: 'rule-2',
        name: 'Tarifa noche',
        priceCents: 3200000,
      },
    ];
    flushInitialLoad(httpMock, [SAMPLE_RULES[0]]);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('1 regla');
    expect(fixture.nativeElement.textContent).not.toContain('1 reglas');

    // Reload with two rules to test switching between rules with unsaved changes
    (fixture.componentInstance as unknown as { reload(): void }).reload();
    flushInitialLoad(httpMock, twoRules);
    await settle(fixture);

    const editRule1Btn = fixture.nativeElement.querySelector(
      '[data-testid="edit-rule-rule-1"] button',
    ) as HTMLButtonElement;
    editRule1Btn.click();
    await settle(fixture);

    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-name-input"]',
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    nameInput.value = 'Tarifa editada';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('[data-testid="edit-rule-rule-2"] button') as HTMLButtonElement).click();
    await settle(fixture);

    const stayBtn = fixture.nativeElement.querySelector('[data-testid="unsaved-stay-btn"] button') as HTMLButtonElement;
    expect(stayBtn).not.toBeNull();
    stayBtn.click();
    await settle(fixture);
    expect(nameInput.value).toBe('Tarifa editada');

    // Cancel restores focus to the button that opened the editor
    const cancelBtn = fixture.nativeElement.querySelector(
      '[data-testid="price-rule-editor"] app-button[variant="secondary"] button',
    ) as HTMLButtonElement;
    cancelBtn.click();
    await settle(fixture);
    expect(document.activeElement).toBe(editRule1Btn);
  });
});
