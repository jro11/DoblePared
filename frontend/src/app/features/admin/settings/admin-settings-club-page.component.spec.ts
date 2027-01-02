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
import { ClubDetail } from '../../../api/models/club-detail';
import { apiErrorInterceptor } from '../../../core/http/api-error.interceptor';
import { SessionService } from '../../../core/session/session.service';
import { AdminSettingsClubPageComponent } from './admin-settings-club-page.component';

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
class ClubI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    return of(TRANSLATIONS[path] ?? {});
  }
}

const SAMPLE_CLUB: ClubDetail = {
  id: CLUB_ID,
  slug: 'club-demo',
  name: 'Club Demo',
  description: 'Tres canchas en barrio General Paz.',
  address: 'Av. 24 de Septiembre 1500',
  city: 'Córdoba',
  phone: '+54 351 555 0100',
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
    loyaltyEnabled: true,
    loyaltyMinCompleted: 5,
    loyaltyDepositPercent: 15,
  },
};

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('blur'));
}

async function setup(role: 'OWNER' | 'STAFF' = 'OWNER'): Promise<{
  fixture: ComponentFixture<AdminSettingsClubPageComponent>;
  httpMock: HttpTestingController;
}> {
  const paramMap = convertToParamMap({ clubId: CLUB_ID });
  const fakeRoute = {
    paramMap: of(paramMap),
    snapshot: { paramMap },
    pathFromRoot: [{ paramMap: of(paramMap) }],
  };

  await TestBed.configureTestingModule({
    imports: [AdminSettingsClubPageComponent],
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
        loader: ClubI18nLoader,
      }),
      provideTranslocoScope('admin-settings'),
      provideTranslocoScope('errors'),
      { provide: ActivatedRoute, useValue: fakeRoute },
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

  const fixture = TestBed.createComponent(AdminSettingsClubPageComponent);
  fixture.detectChanges();
  return { fixture, httpMock: TestBed.inject(HttpTestingController) };
}

describe('AdminSettingsClubPageComponent', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('shows loading, then club details with live policy examples for OWNER', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Con 30 %, un turno de $\u00A032.000 tiene una seña de $\u00A09.600.');
    expect(text).toContain('Con 15 %, un turno de $\u00A032.000 tiene una seña reducida de $\u00A04.800.');
    expect(fixture.nativeElement.querySelector('[data-testid="club-save-btn"]')).not.toBeNull();
  });

  it('shows inline cross-field policy errors before sending (spec 02 rule 9)', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    const memberWindowInput = fixture.nativeElement.querySelector(
      '[data-testid="policy-member-window-input"]',
    ) as HTMLInputElement;
    typeInto(memberWindowInput, '5');

    const loyaltyDepositInput = fixture.nativeElement.querySelector(
      '[data-testid="policy-loyalty-deposit-input"]',
    ) as HTMLInputElement;
    typeInto(loyaltyDepositInput, '45');
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Debe ser al menos 7 días');
    expect(text).toContain('Debe ser como máximo 30 %');

    const saveBtn = fixture.nativeElement.querySelector(
      '[data-testid="club-save-btn"] button',
    ) as HTMLButtonElement;
    saveBtn.click();
    fixture.detectChanges();

    httpMock.expectNone(`/api/v1/admin/clubs/${CLUB_ID}`);
  });

  it('displays backend error codes cleanly when saving fails', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="club-name-input"]',
    ) as HTMLInputElement;
    typeInto(nameInput, 'Club Demo Nuevo');
    fixture.detectChanges();

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const putReq = httpMock.expectOne({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}` });
    putReq.flush(
      { code: 'VALIDATION_FAILED', status: 400 },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle(fixture);

    const banner = fixture.nativeElement.querySelector('[data-testid="club-save-error"]');
    expect(banner?.textContent).toContain('Revisá los datos marcados');
  });

  it('renders read-only view without save controls for STAFF', async () => {
    const { fixture, httpMock } = await setup('STAFF');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="club-readonly-view"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="club-save-btn"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Solo lectura');
    expect(fixture.nativeElement.textContent).toContain('Club Demo');
  });

  it('shows error state and retries on failure', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}`)
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Error' });
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('No pudimos cargar la configuración del club');

    const retryBtn = fixture.nativeElement.querySelector('app-error-state button') as HTMLButtonElement;
    retryBtn.click();
    fixture.detectChanges();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-testid="club-details-panel"]')).not.toBeNull();
  });

  it('omits raw IANA timezone, moves focus to first invalid field on failed submit, and double-click saves once', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).not.toContain('America/Argentina/Cordoba');

    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="club-name-input"]',
    ) as HTMLInputElement;
    typeInto(nameInput, 'A');
    fixture.detectChanges();

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    await settle(fixture);

    expect(document.activeElement).toBe(nameInput);

    // Fix name and double submit -> only ONE PUT
    typeInto(nameInput, 'Club Demo Actualizado');
    fixture.detectChanges();

    formEl.dispatchEvent(new Event('submit'));
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const putReq = httpMock.expectOne({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}` });
    putReq.flush({ ...SAMPLE_CLUB, name: 'Club Demo Actualizado' });
    await settle(fixture);
  });

  it('AC-08-06: blocks unload when dirty and stops asking right after saving', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    const comp = fixture.componentInstance as unknown as {
      hasUnsavedChanges(): boolean;
    };
    expect(comp.hasUnsavedChanges()).toBe(false);

    const nameInput = fixture.nativeElement.querySelector(
      '[data-testid="club-name-input"]',
    ) as HTMLInputElement;
    typeInto(nameInput, 'Club Demo Editado');
    fixture.detectChanges();

    expect(comp.hasUnsavedChanges()).toBe(true);
    const unloadDirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadDirty);
    expect(unloadDirty.defaultPrevented).toBe(true);

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const putReq = httpMock.expectOne({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}` });
    putReq.flush({ ...SAMPLE_CLUB, name: 'Club Demo Editado' });
    await settle(fixture);

    expect(comp.hasUnsavedChanges()).toBe(false);
    const unloadClean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadClean);
    expect(unloadClean.defaultPrevented).toBe(false);
  });
});
