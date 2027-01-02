import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Injectable } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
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
import { Member } from '../../../api/models/member';
import { apiErrorInterceptor } from '../../../core/http/api-error.interceptor';
import { SessionService } from '../../../core/session/session.service';
import { AdminSettingsTeamPageComponent } from './admin-settings-team-page.component';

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
class TeamI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    return of(TRANSLATIONS[path] ?? {});
  }
}

const SAMPLE_MEMBERS: Member[] = [
  { userId: 'u-1', email: 'owner@example.com', fullName: 'Ana Dueña', role: 'OWNER' },
  { userId: 'u-2', email: 'staff@example.com', fullName: 'Sam Equipo', role: 'STAFF' },
];

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

async function setup(): Promise<{
  fixture: ComponentFixture<AdminSettingsTeamPageComponent>;
  httpMock: HttpTestingController;
}> {
  const paramMap = convertToParamMap({ clubId: CLUB_ID });
  const fakeRoute = {
    paramMap: of(paramMap),
    snapshot: { paramMap },
    pathFromRoot: [{ paramMap: of(paramMap) }],
  };

  await TestBed.configureTestingModule({
    imports: [AdminSettingsTeamPageComponent],
    providers: [
      provideHttpClient(withInterceptors([apiErrorInterceptor])),
      provideHttpClientTesting(),
      provideRouter([
        { path: 'admin', children: [] },
      ]),
      provideApiConfiguration('/api/v1'),
      provideTransloco({
        config: {
          availableLangs: ['es', 'en'],
          defaultLang: 'es',
          reRenderOnLangChange: true,
          scopes: { keepCasing: true },
        },
        loader: TeamI18nLoader,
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

  const fixture = TestBed.createComponent(AdminSettingsTeamPageComponent);
  fixture.detectChanges();
  return { fixture, httpMock: TestBed.inject(HttpTestingController) };
}

describe('AdminSettingsTeamPageComponent', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('shows USER_NOT_FOUND next to email field with focus, and double-click adds once', async () => {
    const { fixture, httpMock } = await setup();
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/members`).flush(SAMPLE_MEMBERS);
    await settle(fixture);

    const emailInput = fixture.nativeElement.querySelector(
      '[data-testid="team-email-input"]',
    ) as HTMLInputElement;
    emailInput.value = 'missing@example.com';
    emailInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const postReq = httpMock.expectOne({
      method: 'POST',
      url: `/api/v1/admin/clubs/${CLUB_ID}/members`,
    });
    postReq.flush(
      { code: 'USER_NOT_FOUND', status: 422 },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('No existe ninguna cuenta con ese email');
    expect(document.activeElement).toBe(emailInput);
  });

  it('asks before removing, shows LAST_OWNER in plain words, and moves focus after removing', async () => {
    const { fixture, httpMock } = await setup();
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/members`).flush(SAMPLE_MEMBERS);
    await settle(fixture);

    // Attempt to remove owner -> LAST_OWNER
    (
      fixture.nativeElement.querySelector(
        '[data-testid="remove-member-u-1"] button',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector(
        '[data-testid="confirm-remove-member-btn"] button',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    const delOwnerReq = httpMock.expectOne({
      method: 'DELETE',
      url: `/api/v1/admin/clubs/${CLUB_ID}/members/u-1`,
    });
    delOwnerReq.flush({ code: 'LAST_OWNER', status: 409 }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="team-remove-error"]')?.textContent).toContain(
      'No podés quitar al único dueño del club',
    );

    // Cancel and remove staff member instead -> focus moves to remaining remove button
    (
      fixture.nativeElement.querySelector('app-dialog [dialog-footer] app-button button') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector(
        '[data-testid="remove-member-u-2"] button',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector(
        '[data-testid="confirm-remove-member-btn"] button',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    const delStaffReq = httpMock.expectOne({
      method: 'DELETE',
      url: `/api/v1/admin/clubs/${CLUB_ID}/members/u-2`,
    });
    delStaffReq.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);

    expect(fixture.nativeElement.textContent).not.toContain('Sam Equipo');
    const remainingRemoveBtn = fixture.nativeElement.querySelector(
      '[data-testid="remove-member-u-1"] button',
    );
    expect(document.activeElement).toBe(remainingRemoveBtn);
  });

  it('does not delete before confirmation, sends selected OWNER role, disables submit while adding, resets touched error and returns focus to email', async () => {
    const { fixture, httpMock } = await setup();
    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/members`).flush([SAMPLE_MEMBERS[0]]);
    await settle(fixture);

    // Singular count "1 integrante"
    expect(fixture.nativeElement.textContent).toContain('1 integrante');
    expect(fixture.nativeElement.textContent).not.toContain('1 integrantes');

    // Pressing Remove opens dialog without sending DELETE
    (fixture.nativeElement.querySelector('[data-testid="remove-member-u-1"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpMock.expectNone({ method: 'DELETE', url: `/api/v1/admin/clubs/${CLUB_ID}/members/u-1` });
    (fixture.nativeElement.querySelector('app-dialog [dialog-footer] app-button button') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Select OWNER role and add member
    (fixture.componentInstance as unknown as { onRoleChange(r: 'OWNER' | 'STAFF'): void }).onRoleChange('OWNER');
    const emailInput = fixture.nativeElement.querySelector('[data-testid="team-email-input"]') as HTMLInputElement;
    emailInput.value = 'newowner@example.com';
    emailInput.dispatchEvent(new Event('input'));
    emailInput.dispatchEvent(new Event('blur'));
    fixture.detectChanges();

    const addBtn = fixture.nativeElement.querySelector('[data-testid="team-add-btn"] button') as HTMLButtonElement;
    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    // Button is disabled while in-flight
    expect(addBtn.disabled).toBe(true);

    const postReq = httpMock.expectOne({
      method: 'POST',
      url: `/api/v1/admin/clubs/${CLUB_ID}/members`,
    });
    expect(postReq.request.body).toEqual({ email: 'newowner@example.com', role: 'OWNER' });
    postReq.flush({
      userId: 'u-3',
      email: 'newowner@example.com',
      fullName: 'Nuevo Dueño',
      role: 'OWNER',
    });
    await settle(fixture);

    // No red "Escribí un email." error after reset, focus returns to email input, and blurring empty still shows no required error
    expect(fixture.nativeElement.textContent).not.toContain('Escribí un email.');
    expect(document.activeElement).toBe(emailInput);

    emailInput.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Escribí un email.');

    // Invalid format still reports on blur
    emailInput.value = 'not-an-email';
    emailInput.dispatchEvent(new Event('input'));
    emailInput.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Ingresá un email válido.');

    // Submitting empty shows required error
    emailInput.value = '';
    emailInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    formEl.dispatchEvent(new Event('submit'));
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Escribí un email.');
  });

  it('warns when removing self, refreshes session and leaves the club panel after self-removal', async () => {
    const { fixture, httpMock } = await setup();
    const session = TestBed.inject(SessionService);
    const router = TestBed.inject(Router);
    session.setSession({
      authenticated: true,
      demo: false,
      memberships: [{ clubId: CLUB_ID, clubSlug: 'club-demo', clubName: 'Club Demo', role: 'OWNER' }],
      user: {
        id: 'u-1',
        email: 'owner@example.com',
        fullName: 'Ana Dueña',
        phone: null,
        locale: 'es',
        emailVerified: true,
      },
    });

    httpMock.expectOne(`/api/v1/admin/clubs/${CLUB_ID}/members`).flush(SAMPLE_MEMBERS);
    await settle(fixture);

    (fixture.nativeElement.querySelector('[data-testid="remove-member-u-1"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Vas a perder tu propio acceso');

    (fixture.nativeElement.querySelector('[data-testid="confirm-remove-member-btn"] button') as HTMLButtonElement).click();
    fixture.detectChanges();

    httpMock
      .expectOne({ method: 'DELETE', url: `/api/v1/admin/clubs/${CLUB_ID}/members/u-1` })
      .flush(null, { status: 204, statusText: 'No Content' });

    await Promise.resolve();
    await Promise.resolve();
    const sessionReq = httpMock.expectOne('/api/v1/auth/session');
    sessionReq.flush({
      authenticated: true,
      demo: false,
      memberships: [],
      user: session.user(),
    });
    await settle(fixture);

    expect(router.url).toBe('/admin');
  });
});
