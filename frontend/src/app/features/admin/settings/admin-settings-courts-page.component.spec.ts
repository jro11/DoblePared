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
import { apiErrorInterceptor } from '../../../core/http/api-error.interceptor';
import { SessionService } from '../../../core/session/session.service';
import { AdminSettingsCourtsPageComponent } from './admin-settings-courts-page.component';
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
class CourtsI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    return of(TRANSLATIONS[path] ?? {});
  }
}

const SAMPLE_CLUB: ClubDetail = {
  id: CLUB_ID,
  slug: 'club-demo',
  name: 'Club Demo',
  description: null,
  address: 'Av. 24 de Septiembre 1500',
  city: 'Córdoba',
  phone: null,
  timezone: 'America/Argentina/Cordoba',
  currency: 'ARS',
  courts: [],
  openingHours: [],
  policy: {
    depositPercent: 30,
    holdMinutes: 10,
    cancellationDeadlineHours: 24,
    guestBookingWindowDays: 7,
    memberBookingWindowDays: 14,
    loyaltyEnabled: false,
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
  {
    id: 'court-2',
    name: 'Cancha 2',
    sport: 'TENNIS',
    indoor: false,
    slotMinutes: 60,
    active: false,
    displayOrder: 1,
  },
];

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

async function setup(role: 'OWNER' | 'STAFF' = 'OWNER'): Promise<{
  fixture: ComponentFixture<AdminSettingsCourtsPageComponent>;
  httpMock: HttpTestingController;
}> {
  const paramMap = convertToParamMap({ clubId: CLUB_ID });
  const fakeRoute = {
    paramMap: of(paramMap),
    snapshot: { paramMap },
    pathFromRoot: [{ paramMap: of(paramMap) }],
  };

  await TestBed.configureTestingModule({
    imports: [AdminSettingsCourtsPageComponent],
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
        loader: CourtsI18nLoader,
      }),
      provideTranslocoScope('admin-settings'),
      provideTranslocoScope('errors'),
      { provide: ActivatedRoute, useValue: fakeRoute },
      // 2027-01-10T01:30:00Z = 2027-01-09 22:30 in Cordoba!
      { provide: ADMIN_SETTINGS_CLOCK, useValue: () => new Date('2027-01-10T01:30:00Z') },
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

  const fixture = TestBed.createComponent(AdminSettingsCourtsPageComponent);
  fixture.detectChanges();
  return { fixture, httpMock: TestBed.inject(HttpTestingController) };
}

function flushLoad(httpMock: HttpTestingController, courts: AdminCourt[] = SAMPLE_COURTS): void {
  httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
  httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/courts`).flush(courts);
}

describe('AdminSettingsCourtsPageComponent', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('renders loading, empty, error with retry, and success states', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();

    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}`)
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Error' });
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/courts`).flush([]);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('No pudimos cargar las canchas');

    const retryBtn = fixture.nativeElement.querySelector('app-error-state button') as HTMLButtonElement;
    retryBtn.click();
    fixture.detectChanges();
    flushLoad(httpMock, []);
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Todavía no hay canchas');
  });

  it('hides mutating controls for STAFF', async () => {
    const { fixture, httpMock } = await setup('STAFF');
    flushLoad(httpMock);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('Solo lectura');
    expect(fixture.nativeElement.textContent).toContain('Cancha 1');
    expect(fixture.nativeElement.querySelector('[data-testid="new-court-btn"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="edit-court-court-1"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="deactivate-court-court-1"]')).toBeNull();
  });

  it('shows duplicated name CONFLICT error next to name field, moves focus, and double-click saves once', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushLoad(httpMock);
    await settle(fixture);

    (fixture.nativeElement.querySelector('[data-testid="new-court-btn"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    const nameInput = fixture.nativeElement.querySelector('[data-testid="court-name-input"]') as HTMLInputElement;
    nameInput.value = 'Cancha 1';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const saveBtn = fixture.nativeElement.querySelector('[data-testid="save-court-btn"] button') as HTMLButtonElement;
    const formEl = fixture.nativeElement.querySelector('[data-testid="court-editor"] form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(saveBtn.disabled).toBe(true);
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const req = httpMock.expectOne({ method: 'POST', url: `/api/v1/admin/clubs/${CLUB_ID}/courts` });
    req.flush({ code: 'CONFLICT', status: 409 }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('Ya existe otra cancha con ese nombre');
    expect(document.activeElement).toBe(nameInput);
  });

  it('checks future bookings with courtId in club timezone before deactivating, and allows reactivating', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushLoad(httpMock);
    await settle(fixture);

    const deactivateBtn = fixture.nativeElement.querySelector(
      '[data-testid="deactivate-court-court-1"] button',
    ) as HTMLButtonElement;
    deactivateBtn.click();
    fixture.detectChanges();

    const checkReq = httpMock.expectOne(
      (r) =>
        r.method === 'GET' &&
        r.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings` &&
        r.params.get('courtId') === 'court-1' &&
        r.params.get('from') === '2027-01-09' &&
        r.params.getAll('status')?.join(',') === 'CONFIRMED,PENDING_PAYMENT',
    );
    checkReq.flush({ items: [], page: 0, size: 1, totalItems: 3 });
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('3 reservas o bloqueos desde hoy');
    expect(fixture.nativeElement.textContent).toContain('siguen en la agenda');

    const confirmBtn = fixture.nativeElement.querySelector(
      '[data-testid="confirm-deactivate-court-btn"] button',
    ) as HTMLButtonElement;
    confirmBtn.click();
    fixture.detectChanges();

    const putReq = httpMock.expectOne({
      method: 'PUT',
      url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-1`,
    });
    expect(putReq.request.body.active).toBe(false);
    putReq.flush({ ...SAMPLE_COURTS[0], active: false });
    await settle(fixture);

    // Reactivate court-2
    const activateBtn = fixture.nativeElement.querySelector(
      '[data-testid="activate-court-court-2"] button',
    ) as HTMLButtonElement;
    activateBtn.click();
    fixture.detectChanges();

    const activateReq = httpMock.expectOne({
      method: 'PUT',
      url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-2`,
    });
    expect(activateReq.request.body.active).toBe(true);
    activateReq.flush({ ...SAMPLE_COURTS[1], active: true });
    await settle(fixture);

    // Focus moves to the replacement button (Deactivate) after reactivating
    const deactivateCourt2Btn = fixture.nativeElement.querySelector(
      '[data-testid="deactivate-court-court-2"] button',
    );
    expect(document.activeElement).toBe(deactivateCourt2Btn);
  });

  it('keeps current active state when saving an open editor after deactivating or reactivating (both directions)', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushLoad(httpMock);
    await settle(fixture);

    // Direction 1: open edit on active court-1 -> deactivate court-1 -> change name & save -> must send active: false
    (fixture.nativeElement.querySelector('[data-testid="edit-court-court-1"] button') as HTMLButtonElement).click();
    await settle(fixture);

    const nameInput = fixture.nativeElement.querySelector('[data-testid="court-name-input"]') as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    (fixture.nativeElement.querySelector('[data-testid="deactivate-court-court-1"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpMock
      .expectOne((r) => r.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings`)
      .flush({ items: [], page: 0, size: 1, totalItems: 0 });
    await settle(fixture);

    (fixture.nativeElement.querySelector('[data-testid="confirm-deactivate-court-btn"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpMock
      .expectOne({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-1` })
      .flush({ ...SAMPLE_COURTS[0], active: false });
    await settle(fixture);

    nameInput.value = 'Cancha 1 Renombrada';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const formEl = fixture.nativeElement.querySelector('[data-testid="court-editor"] form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const saveDeactivatedReq = httpMock.expectOne({
      method: 'PUT',
      url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-1`,
    });
    expect(saveDeactivatedReq.request.body.active).toBe(false);
    saveDeactivatedReq.flush({ ...SAMPLE_COURTS[0], name: 'Cancha 1 Renombrada', active: false });
    await settle(fixture);

    // Direction 2: open edit on inactive court-2 -> reactivate court-2 -> change name & save -> must send active: true
    (fixture.nativeElement.querySelector('[data-testid="edit-court-court-2"] button') as HTMLButtonElement).click();
    await settle(fixture);

    (fixture.nativeElement.querySelector('[data-testid="activate-court-court-2"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpMock
      .expectOne({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-2` })
      .flush({ ...SAMPLE_COURTS[1], active: true });
    await settle(fixture);

    const nameInput2 = fixture.nativeElement.querySelector('[data-testid="court-name-input"]') as HTMLInputElement;
    nameInput2.value = 'Cancha 2 Activa';
    nameInput2.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const formEl2 = fixture.nativeElement.querySelector('[data-testid="court-editor"] form') as HTMLFormElement;
    formEl2.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const saveActivatedReq = httpMock.expectOne({
      method: 'PUT',
      url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-2`,
    });
    expect(saveActivatedReq.request.body.active).toBe(true);
    saveActivatedReq.flush({ ...SAMPLE_COURTS[1], name: 'Cancha 2 Activa', active: true });
    await settle(fixture);
  });

  it('AC-08-06 asks before switching to another court when dirty, tracks name-only changes, and restores focus on cancel', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushLoad(httpMock, [SAMPLE_COURTS[0]]);
    await settle(fixture);

    // Singular count "1 cancha"
    expect(fixture.nativeElement.textContent).toContain('1 cancha');
    expect(fixture.nativeElement.textContent).not.toContain('1 canchas');

    const editBtn = fixture.nativeElement.querySelector(
      '[data-testid="edit-court-court-1"] button',
    ) as HTMLButtonElement;
    editBtn.click();
    await settle(fixture);

    const nameInput = fixture.nativeElement.querySelector('[data-testid="court-name-input"]') as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

    // Changing only name counts as unsaved change and triggers beforeunload
    nameInput.value = 'Cancha 1 Editada';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

    const unloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);

    // Cancel closes without asking and restores focus to the button that opened it
    const cancelBtn = fixture.nativeElement.querySelector(
      '[data-testid="court-editor"] app-button[variant="secondary"] button',
    ) as HTMLButtonElement;
    cancelBtn.click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-testid="court-editor"]')).toBeNull();
    expect(document.activeElement).toBe(editBtn);
  });

  it('AC-08-06 prompts when clicking Edit on another court with unsaved changes', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushLoad(httpMock);
    await settle(fixture);

    (fixture.nativeElement.querySelector('[data-testid="edit-court-court-1"] button') as HTMLButtonElement).click();
    await settle(fixture);

    const nameInput = fixture.nativeElement.querySelector('[data-testid="court-name-input"]') as HTMLInputElement;
    nameInput.value = 'Modificada';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Click Edit on court-2 -> must open unsaved dialog
    (fixture.nativeElement.querySelector('[data-testid="edit-court-court-2"] button') as HTMLButtonElement).click();
    await settle(fixture);

    const stayBtn = fixture.nativeElement.querySelector('[data-testid="unsaved-stay-btn"] button') as HTMLButtonElement;
    expect(stayBtn).not.toBeNull();
    stayBtn.click();
    await settle(fixture);
    expect(nameInput.value).toBe('Modificada');

    // Click Edit on court-2 again and choose Leave -> replaces form with court-2
    (fixture.nativeElement.querySelector('[data-testid="edit-court-court-2"] button') as HTMLButtonElement).click();
    await settle(fixture);
    const leaveBtn = fixture.nativeElement.querySelector('[data-testid="unsaved-leave-btn"] button') as HTMLButtonElement;
    leaveBtn.click();
    await settle(fixture);

    const updatedNameInput = fixture.nativeElement.querySelector('[data-testid="court-name-input"]') as HTMLInputElement;
    expect(updatedNameInput.value).toBe('Cancha 2');
  });

  it('disables deactivate when future bookings check fails and ignores stale check responses (checkSeq)', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    flushLoad(httpMock, [SAMPLE_COURTS[0], { ...SAMPLE_COURTS[1], active: true }]);
    await settle(fixture);

    // Failed check blocks deactivation
    (fixture.nativeElement.querySelector('[data-testid="deactivate-court-court-1"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpMock
      .expectOne((r) => r.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings` && r.params.get('courtId') === 'court-1')
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Error' });
    await settle(fixture);

    const confirmBtn = fixture.nativeElement.querySelector(
      '[data-testid="confirm-deactivate-court-btn"] button',
    ) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    confirmBtn.click();
    fixture.detectChanges();
    httpMock.expectNone({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}/courts/court-1` });

    // Stale checkSeq: open court-1 (pending), cancel, open court-2, flush court-2 (0), then flush stale court-1 (5)
    (fixture.nativeElement.querySelector('app-dialog [dialog-footer] app-button button') as HTMLButtonElement).click();
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('[data-testid="deactivate-court-court-1"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    const staleReq = httpMock.expectOne(
      (r) => r.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings` && r.params.get('courtId') === 'court-1',
    );

    (fixture.nativeElement.querySelector('app-dialog [dialog-footer] app-button button') as HTMLButtonElement).click();
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('[data-testid="deactivate-court-court-2"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    const freshReq = httpMock.expectOne(
      (r) => r.url === `/api/v1/admin/clubs/${CLUB_ID}/bookings` && r.params.get('courtId') === 'court-2',
    );

    freshReq.flush({ items: [], page: 0, size: 1, totalItems: 0 });
    await settle(fixture);
    staleReq.flush({ items: [], page: 0, size: 1, totalItems: 5 });
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('No tiene reservas ni bloqueos futuros');
    expect(fixture.nativeElement.textContent).not.toContain('5 reservas');
  });
});
