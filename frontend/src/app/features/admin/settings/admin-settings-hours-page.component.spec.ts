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
import { AdminSettingsHoursPageComponent } from './admin-settings-hours-page.component';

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
class HoursI18nLoader implements TranslocoLoader {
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
  openingHours: [
    { weekday: 1, opensMinute: 540, closesMinute: 1530 },
    { weekday: 6, opensMinute: 600, closesMinute: 1440 },
  ],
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

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

async function setup(role: 'OWNER' | 'STAFF' = 'OWNER'): Promise<{
  fixture: ComponentFixture<AdminSettingsHoursPageComponent>;
  httpMock: HttpTestingController;
}> {
  const paramMap = convertToParamMap({ clubId: CLUB_ID });
  const fakeRoute = {
    paramMap: of(paramMap),
    snapshot: { paramMap },
    pathFromRoot: [{ paramMap: of(paramMap) }],
  };

  await TestBed.configureTestingModule({
    imports: [AdminSettingsHoursPageComponent],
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
        loader: HoursI18nLoader,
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

  const fixture = TestBed.createComponent(AdminSettingsHoursPageComponent);
  fixture.detectChanges();
  return { fixture, httpMock: TestBed.inject(HttpTestingController) };
}

describe('AdminSettingsHoursPageComponent', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('shows post-midnight (del día siguiente), copies to every day, and replaces whole week in one PUT', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('01:30 (del día siguiente)');
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

    // Copy Monday (09:00 -> 01:30 next day) to every day
    const copyBtn = fixture.nativeElement.querySelector(
      '[data-testid="hours-copy-all-1"] button',
    ) as HTMLButtonElement;
    copyBtn.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

    // Double submit -> only ONE PUT with all 7 weekdays
    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const putReq = httpMock.expectOne({
      method: 'PUT',
      url: `/api/v1/admin/clubs/${CLUB_ID}/opening-hours`,
    });
    expect(putReq.request.body).toHaveLength(7);
    expect(putReq.request.body[6]).toEqual({ weekday: 7, opensMinute: 540, closesMinute: 1530 });
    putReq.flush(putReq.request.body);
    await settle(fixture);

    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });

  it('renders read-only opening hours without controls for STAFF', async () => {
    const { fixture, httpMock } = await setup('STAFF');
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="hours-readonly-view"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="hours-save-btn"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('09:00–01:30 (del día siguiente)');
    expect(fixture.nativeElement.textContent).toContain('Cerrado');
  });

  it('shows error state and retries cleanly', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    httpMock
      .expectOne(`/api/v1/admin/clubs/${CLUB_ID}`)
      .flush({ code: 'INTERNAL_ERROR', status: 500 }, { status: 500, statusText: 'Error' });
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('No pudimos cargar los horarios');
    (fixture.nativeElement.querySelector('app-error-state button') as HTMLButtonElement).click();
    fixture.detectChanges();

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`).flush(SAMPLE_CLUB);
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('[data-testid="hours-editor-panel"]')).not.toBeNull();
  });

  it('omits closed days in PUT, blocks invalid end<=start ranges, keeps focus on save button, blocks beforeunload when dirty, and ignores stale loads', async () => {
    const { fixture, httpMock } = await setup('OWNER');
    // Stale load check: issue reload before first completes
    const req1 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`);
    (fixture.componentInstance as unknown as { reload(): void }).reload();
    const req2 = httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}`);

    req2.flush(SAMPLE_CLUB); // 2 open days (Mon, Sat), 5 closed days
    await settle(fixture);
    req1.flush({
      ...SAMPLE_CLUB,
      openingHours: [{ weekday: 3, opensMinute: 480, closesMinute: 900 }],
    });
    await settle(fixture);

    // Clean: beforeunload does not preventDefault
    const unloadClean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadClean);
    expect(unloadClean.defaultPrevented).toBe(false);

    // Make invalid range (closesMinute <= opensMinute) on Monday -> must NOT send PUT
    (fixture.componentInstance as unknown as { updateOpensMinute(d: number, v: number): void }).updateOpensMinute(1, 1530);
    fixture.detectChanges();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

    const unloadDirty = new Event('beforeunload', { cancelable: true });
    const preventDefaultSpy = vi.spyOn(unloadDirty, 'preventDefault');
    window.dispatchEvent(unloadDirty);
    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
    expect(unloadDirty.defaultPrevented).toBe(true);

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    await settle(fixture);
    httpMock.expectNone({ method: 'PUT', url: `/api/v1/admin/clubs/${CLUB_ID}/opening-hours` });

    // Fix Monday back to valid 08:00-01:30 (+1) and save -> only 2 open days sent (no closed days), focus stays on save button
    (fixture.componentInstance as unknown as { updateOpensMinute(d: number, v: number): void }).updateOpensMinute(1, 480);
    fixture.detectChanges();

    const saveBtn = fixture.nativeElement.querySelector('[data-testid="hours-save-btn"] button') as HTMLButtonElement;
    saveBtn.focus();
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const putReq = httpMock.expectOne({
      method: 'PUT',
      url: `/api/v1/admin/clubs/${CLUB_ID}/opening-hours`,
    });
    expect(putReq.request.body).toEqual([
      { weekday: 1, opensMinute: 480, closesMinute: 1530 },
      { weekday: 6, opensMinute: 600, closesMinute: 1440 },
    ]);
    putReq.flush(putReq.request.body);
    await settle(fixture);

    expect(document.activeElement).toBe(saveBtn);
  });
});
