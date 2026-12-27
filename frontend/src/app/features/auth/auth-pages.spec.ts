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
import authEn from '../../../../public/i18n/auth/en.json';
import authEs from '../../../../public/i18n/auth/es.json';
import commonEn from '../../../../public/i18n/common/en.json';
import commonEs from '../../../../public/i18n/common/es.json';
import errorsEn from '../../../../public/i18n/errors/en.json';
import errorsEs from '../../../../public/i18n/errors/es.json';
import { provideApiConfiguration } from '../../api/api-configuration';
import { Session } from '../../api/models/session';
import { apiErrorInterceptor } from '../../core/http/api-error.interceptor';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { ForgotPasswordPageComponent } from './forgot-password-page.component';
import { LoginPageComponent } from './login-page.component';
import { RegisterPageComponent } from './register-page.component';
import { ResetPasswordPageComponent } from './reset-password-page.component';
import { VerifyEmailPageComponent } from './verify-email-page.component';

const TRANSLATIONS: Record<string, Translation> = {
  es: commonEs as unknown as Translation,
  en: commonEn as unknown as Translation,
  'auth/es': authEs as unknown as Translation,
  'auth/en': authEn as unknown as Translation,
  'errors/es': errorsEs as unknown as Translation,
  'errors/en': errorsEn as unknown as Translation,
};

@Injectable()
class AuthI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    return of(TRANSLATIONS[path] ?? {});
  }
}

const AUTH_SESSION: Session = {
  authenticated: true,
  demo: false,
  memberships: [],
  user: {
    id: '7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0a01',
    email: 'player@example.com',
    fullName: 'Lucía Pérez',
    phone: null,
    locale: 'es',
    emailVerified: false,
  },
};

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
}

function setInputValue(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('blur'));
}

async function setupAuthTest(queryParams: Record<string, string> = {}): Promise<{
  httpMock: HttpTestingController;
  router: Router;
  session: SessionService;
  locale: LocaleService;
}> {
  await TestBed.configureTestingModule({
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
        },
        loader: AuthI18nLoader,
      }),
      provideTranslocoScope('auth'),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: convertToParamMap(queryParams),
          },
        },
      },
    ],
  }).compileComponents();

  const transloco = TestBed.inject(TranslocoService);
  await firstValueFrom(transloco.load('es'));
  await firstValueFrom(transloco.load('errors/es'));
  await firstValueFrom(transloco.load('auth/es'));

  return {
    httpMock: TestBed.inject(HttpTestingController),
    router: TestBed.inject(Router),
    session: TestBed.inject(SessionService),
    locale: TestBed.inject(LocaleService),
  };
}

describe('Auth pages', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  describe('LoginPageComponent', () => {
    it('AC-01-03: shows INVALID_CREDENTIALS error and handles RATE_LIMITED, VALIDATION_FAILED, and network error', async () => {
      const { httpMock } = await setupAuthTest();
      const fixture = TestBed.createComponent(LoginPageComponent);
      fixture.detectChanges();

      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = fixture.nativeElement.querySelector('input[type="password"]') as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      setInputValue(emailInput, 'player@example.com');
      setInputValue(passwordInput, 'wrong-password-123');
      fixture.detectChanges();

      // INVALID_CREDENTIALS
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock
        .expectOne('/api/v1/auth/login')
        .flush({ code: 'INVALID_CREDENTIALS', status: 401 }, { status: 401, statusText: 'Unauthorized' });
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(errorsEs.INVALID_CREDENTIALS);

      // RATE_LIMITED
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock
        .expectOne('/api/v1/auth/login')
        .flush({ code: 'RATE_LIMITED', status: 429 }, { status: 429, statusText: 'Too Many Requests' });
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(errorsEs.RATE_LIMITED);

      // VALIDATION_FAILED with field error
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock.expectOne('/api/v1/auth/login').flush(
        {
          code: 'VALIDATION_FAILED',
          status: 400,
          errors: [{ field: 'email', code: 'Email' }],
        },
        { status: 400, statusText: 'Bad Request' },
      );
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(errorsEs.VALIDATION_FAILED);
      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.emailInvalid);

      // Network error
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock.expectOne('/api/v1/auth/login').error(new ProgressEvent('error'));
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(commonEs.errors.network);
    });

    it('navigates to safe returnUrl with query and fragment, and forwards it to /crear-cuenta', async () => {
      const targetUrl = '/c/club-demo?dia=2027-01-10#hora-19';
      const { httpMock, router, session } = await setupAuthTest({ returnUrl: targetUrl });
      const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

      const fixture = TestBed.createComponent(LoginPageComponent);
      fixture.detectChanges();

      const registerLink = fixture.nativeElement.querySelector('a[href*="/crear-cuenta"]') as HTMLAnchorElement;
      expect(registerLink.getAttribute('href')).toContain('returnUrl=');

      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = fixture.nativeElement.querySelector('input[type="password"]') as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      setInputValue(emailInput, 'player@example.com');
      setInputValue(passwordInput, 'valid-password-123');
      fixture.detectChanges();

      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();

      httpMock.expectOne('/api/v1/auth/login').flush(AUTH_SESSION);
      await settle(fixture);

      expect(session.authenticated()).toBe(true);
      expect(navSpy).toHaveBeenCalledWith(targetUrl);
    });

    it('falls back to / for unsafe returnUrl like //evil.com and keeps form data on language switch (AC-07-02)', async () => {
      const { httpMock, router, locale } = await setupAuthTest({ returnUrl: '//evil.com' });
      const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

      const fixture = TestBed.createComponent(LoginPageComponent);
      fixture.detectChanges();

      const registerLink = fixture.nativeElement.querySelector('a[href*="/crear-cuenta"]') as HTMLAnchorElement;
      expect(registerLink.getAttribute('href')).toBe('/crear-cuenta');

      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = fixture.nativeElement.querySelector('input[type="password"]') as HTMLInputElement;

      setInputValue(emailInput, 'player@example.com');
      setInputValue(passwordInput, 'valid-password-123');
      fixture.detectChanges();

      await locale.setLang('en', { persist: false, syncProfile: false });
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(authEn.login.heading);
      expect(emailInput.value).toBe('player@example.com');
      expect(passwordInput.value).toBe('valid-password-123');

      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();

      httpMock.expectOne('/api/v1/auth/login').flush(AUTH_SESSION);
      await settle(fixture);
      expect(navSpy).toHaveBeenCalledWith('/');
    });

    it('blocks passwords exceeding 72 UTF-8 bytes before calling the server', async () => {
      await setupAuthTest();
      const fixture = TestBed.createComponent(LoginPageComponent);
      fixture.detectChanges();

      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = fixture.nativeElement.querySelector('input[type="password"]') as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      setInputValue(emailInput, 'player@example.com');
      setInputValue(passwordInput, 'ñ'.repeat(37)); // 37 chars, 74 UTF-8 bytes
      fixture.detectChanges();

      formEl.dispatchEvent(new Event('submit'));
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.passwordMaxBytes);
    });

    it('AC-07-12: renders back link to Inicio/Home by default and to safe returnUrl when present', async () => {
      const { locale } = await setupAuthTest();
      const fixture = TestBed.createComponent(LoginPageComponent);
      fixture.detectChanges();

      const backLink = fixture.nativeElement.querySelector('app-back-link a') as HTMLAnchorElement;
      expect(backLink).not.toBeNull();
      expect(backLink.textContent?.trim()).toBe('Inicio');
      expect(backLink.getAttribute('href')).toBe('/');

      await locale.setLang('en', { persist: false, syncProfile: false });
      await settle(fixture);
      expect(backLink.textContent?.trim()).toBe('Home');

      TestBed.resetTestingModule();
      await setupAuthTest({ returnUrl: '/c/club-demo?dia=2027-01-10&deporte=padel' });
      const fixtureWithReturn = TestBed.createComponent(LoginPageComponent);
      fixtureWithReturn.detectChanges();
      const returnBack = fixtureWithReturn.nativeElement.querySelector(
        'app-back-link a',
      ) as HTMLAnchorElement;
      expect(returnBack).not.toBeNull();
      expect(returnBack.textContent?.trim()).toBe('Horarios');
      expect(returnBack.getAttribute('href')).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
    });

    it('AC-07-12: renders back link to Inicio (/) when returnUrl is external even if its path matches an internal route', async () => {
      await setupAuthTest({ returnUrl: 'https://evil.com/c/club-demo' });
      const fixture = TestBed.createComponent(LoginPageComponent);
      fixture.detectChanges();

      const backLink = fixture.nativeElement.querySelector('app-back-link a') as HTMLAnchorElement;
      expect(backLink).not.toBeNull();
      expect(backLink.textContent?.trim()).toBe('Inicio');
      expect(backLink.getAttribute('href')).toBe('/');
    });
  });

  describe('RegisterPageComponent', () => {
    it('AC-01-01 & AC-01-02: registers, updates session, handles EMAIL_ALREADY_REGISTERED, and rejects >72-byte passwords', async () => {
      const { httpMock, router, session } = await setupAuthTest({ returnUrl: '/clubes' });
      const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

      const fixture = TestBed.createComponent(RegisterPageComponent);
      fixture.detectChanges();

      const fullNameInput = fixture.nativeElement.querySelector('input[autocomplete="name"]') as HTMLInputElement;
      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = fixture.nativeElement.querySelector('input[type="password"]') as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      // >72 UTF-8 bytes blocked client-side
      setInputValue(fullNameInput, 'Lucía Pérez');
      setInputValue(emailInput, 'player@example.com');
      setInputValue(passwordInput, 'ñ'.repeat(37));
      fixture.detectChanges();
      formEl.dispatchEvent(new Event('submit'));
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.passwordMaxBytes);

      // EMAIL_ALREADY_REGISTERED
      setInputValue(passwordInput, 'clave-segura-123');
      fixture.detectChanges();
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock
        .expectOne('/api/v1/auth/register')
        .flush({ code: 'EMAIL_ALREADY_REGISTERED', status: 409 }, { status: 409, statusText: 'Conflict' });
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(errorsEs.EMAIL_ALREADY_REGISTERED);

      // Success
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      const req = httpMock.expectOne('/api/v1/auth/register');
      expect(req.request.body).toEqual({
        fullName: 'Lucía Pérez',
        email: 'player@example.com',
        password: 'clave-segura-123',
        locale: 'es',
      });
      req.flush(AUTH_SESSION, { status: 201, statusText: 'Created' });
      await settle(fixture);

      expect(session.authenticated()).toBe(true);
      expect(navSpy).toHaveBeenCalledWith('/clubes');
    });

    it('treats whitespace-only fullName as empty and sends no request', async () => {
      const { httpMock } = await setupAuthTest();
      const fixture = TestBed.createComponent(RegisterPageComponent);
      fixture.detectChanges();

      const fullNameInput = fixture.nativeElement.querySelector('input[autocomplete="name"]') as HTMLInputElement;
      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const passwordInput = fixture.nativeElement.querySelector('input[type="password"]') as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      setInputValue(fullNameInput, '    ');
      setInputValue(emailInput, 'player@example.com');
      setInputValue(passwordInput, 'clave-segura-123');
      fixture.detectChanges();

      formEl.dispatchEvent(new Event('submit'));
      await settle(fixture);

      httpMock.expectNone('/api/v1/auth/register');
      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.fullNameRequired);
      expect(fixture.nativeElement.textContent).not.toContain(
        authEs.common.validation.fullNameMinLength,
      );
    });

    it('AC-07-12: renders back link to safe returnUrl or Inicio', async () => {
      await setupAuthTest({ returnUrl: '/clubes' });
      const fixture = TestBed.createComponent(RegisterPageComponent);
      fixture.detectChanges();

      const backLink = fixture.nativeElement.querySelector('app-back-link a') as HTMLAnchorElement;
      expect(backLink).not.toBeNull();
      expect(backLink.textContent?.trim()).toBe('Clubes');
      expect(backLink.getAttribute('href')).toBe('/clubes');
    });
  });

  describe('ForgotPasswordPageComponent', () => {
    it('shows neutral confirmation on 204 without promising an email was sent, and handles RATE_LIMITED', async () => {
      const { httpMock } = await setupAuthTest();
      const fixture = TestBed.createComponent(ForgotPasswordPageComponent);
      fixture.detectChanges();

      const emailInput = fixture.nativeElement.querySelector('input[type="email"]') as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      setInputValue(emailInput, 'nobody@example.com');
      fixture.detectChanges();

      // RATE_LIMITED
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock
        .expectOne('/api/v1/auth/forgot-password')
        .flush(JSON.stringify({ code: 'RATE_LIMITED', status: 429 }), {
          status: 429,
          statusText: 'Too Many Requests',
        });
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(errorsEs.RATE_LIMITED);

      // 204 neutral response
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      httpMock.expectOne('/api/v1/auth/forgot-password').flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain('Si existe una cuenta con ese email');
    });

    it('AC-07-12: renders back link to Inicio or safe returnUrl', async () => {
      await setupAuthTest();
      const fixture = TestBed.createComponent(ForgotPasswordPageComponent);
      fixture.detectChanges();

      const backLink = fixture.nativeElement.querySelector('app-back-link a') as HTMLAnchorElement;
      expect(backLink).not.toBeNull();
      expect(backLink.textContent?.trim()).toBe('Inicio');
      expect(backLink.getAttribute('href')).toBe('/');
    });
  });

  describe('ResetPasswordPageComponent', () => {
    it('reads token from query param, strips it from the URL, and handles TOKEN_INVALID (AC-01-05) and success', async () => {
      const rawToken = 'reset-token-12345678901234567890';
      const { httpMock, router, session } = await setupAuthTest({ token: rawToken });
      session.setSession(AUTH_SESSION);
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const fixture = TestBed.createComponent(ResetPasswordPageComponent);
      fixture.detectChanges();

      expect(navSpy).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { token: null },
          replaceUrl: true,
        }),
      );

      const passwordInputs = fixture.nativeElement.querySelectorAll('input[type="password"]');
      const newPass = passwordInputs[0] as HTMLInputElement;
      const confirmPass = passwordInputs[1] as HTMLInputElement;
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      setInputValue(newPass, 'nueva-clave-segura-123');
      setInputValue(confirmPass, 'nueva-clave-segura-123');
      fixture.detectChanges();

      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();

      const req = httpMock.expectOne('/api/v1/auth/reset-password');
      expect(req.request.body).toEqual({
        token: rawToken,
        password: 'nueva-clave-segura-123',
      });
      req.flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);

      expect(session.authenticated()).toBe(false);
      expect(fixture.nativeElement.textContent).toContain(authEs.resetPassword.successTitle);
    });

    it('AC-01-05: shows invalid-token state on TOKEN_INVALID', async () => {
      const rawToken = 'expired-token-12345678901234567890';
      const { httpMock, router } = await setupAuthTest({ token: rawToken });
      vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const fixture = TestBed.createComponent(ResetPasswordPageComponent);
      fixture.detectChanges();

      const passwordInputs = fixture.nativeElement.querySelectorAll('input[type="password"]');
      setInputValue(passwordInputs[0] as HTMLInputElement, 'nueva-clave-segura-123');
      setInputValue(passwordInputs[1] as HTMLInputElement, 'nueva-clave-segura-123');
      fixture.detectChanges();

      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
      formEl.dispatchEvent(new Event('submit'));
      fixture.detectChanges();

      httpMock
        .expectOne('/api/v1/auth/reset-password')
        .flush(JSON.stringify({ code: 'TOKEN_INVALID', status: 422 }), {
          status: 422,
          statusText: 'Unprocessable',
        });
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(authEs.resetPassword.invalidTokenTitle);
    });

    it('blocks mismatched passwords on /restablecer-clave and sends no request', async () => {
      const { httpMock, router } = await setupAuthTest({
        token: 'reset-token-12345678901234567890',
      });
      vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const fixture = TestBed.createComponent(ResetPasswordPageComponent);
      fixture.detectChanges();

      const passwordInputs = fixture.nativeElement.querySelectorAll('input[type="password"]');
      setInputValue(passwordInputs[0] as HTMLInputElement, 'nueva-clave-segura-123');
      setInputValue(passwordInputs[1] as HTMLInputElement, 'otra-clave-distinta-123');
      fixture.detectChanges();

      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
      formEl.dispatchEvent(new Event('submit'));
      await settle(fixture);

      httpMock.expectNone('/api/v1/auth/reset-password');
      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.passwordsMismatch);
    });

    it('blocks passwords over 72 UTF-8 bytes (accents and emoji) on /restablecer-clave and sends no request', async () => {
      const { httpMock, router } = await setupAuthTest({
        token: 'reset-token-12345678901234567890',
      });
      vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const fixture = TestBed.createComponent(ResetPasswordPageComponent);
      fixture.detectChanges();

      const passwordInputs = fixture.nativeElement.querySelectorAll('input[type="password"]');
      const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;

      const tooLongAccent = 'ñ'.repeat(37); // 74 bytes
      setInputValue(passwordInputs[0] as HTMLInputElement, tooLongAccent);
      setInputValue(passwordInputs[1] as HTMLInputElement, tooLongAccent);
      fixture.detectChanges();
      formEl.dispatchEvent(new Event('submit'));
      await settle(fixture);

      httpMock.expectNone('/api/v1/auth/reset-password');
      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.passwordMaxBytes);

      const tooLongEmoji = '🎾'.repeat(19); // 76 bytes
      setInputValue(passwordInputs[0] as HTMLInputElement, tooLongEmoji);
      setInputValue(passwordInputs[1] as HTMLInputElement, tooLongEmoji);
      fixture.detectChanges();
      formEl.dispatchEvent(new Event('submit'));
      await settle(fixture);

      httpMock.expectNone('/api/v1/auth/reset-password');
      expect(fixture.nativeElement.textContent).toContain(authEs.common.validation.passwordMaxBytes);
    });

    it('AC-07-12: renders back link to Inicio or safe returnUrl on reset password', async () => {
      await setupAuthTest({ returnUrl: '/clubes' });
      const fixture = TestBed.createComponent(ResetPasswordPageComponent);
      fixture.detectChanges();

      const backLink = fixture.nativeElement.querySelector('app-back-link a') as HTMLAnchorElement;
      expect(backLink).not.toBeNull();
      expect(backLink.textContent?.trim()).toBe('Clubes');
      expect(backLink.getAttribute('href')).toBe('/clubes');
    });
  });

  describe('VerifyEmailPageComponent', () => {
    it('strips token from URL, verifies email, and handles TOKEN_INVALID (AC-01-05) and network retry', async () => {
      const rawToken = 'verify-token-12345678901234567890';
      const { httpMock, router } = await setupAuthTest({ token: rawToken });
      const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const fixture = TestBed.createComponent(VerifyEmailPageComponent);
      fixture.detectChanges();

      expect(navSpy).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { token: null },
          replaceUrl: true,
        }),
      );

      // Network error first, then retry succeeds
      const firstReq = httpMock.expectOne('/api/v1/auth/verify-email');
      expect(firstReq.request.body).toEqual({ token: rawToken });
      firstReq.error(new ProgressEvent('error'));
      await settle(fixture);
      expect(fixture.nativeElement.textContent).toContain(commonEs.errors.network);

      const retryBtn = fixture.nativeElement.querySelector('app-button button') as HTMLButtonElement;
      retryBtn.click();
      fixture.detectChanges();

      const secondReq = httpMock.expectOne('/api/v1/auth/verify-email');
      expect(secondReq.request.body).toEqual({ token: rawToken });
      secondReq.flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(authEs.verifyEmail.successTitle);
    });

    it('AC-01-05: shows invalid-token state and lets signed-in user resend verification', async () => {
      const rawToken = 'used-token-12345678901234567890';
      const { httpMock, router, session } = await setupAuthTest({ token: rawToken });
      session.setSession(AUTH_SESSION);
      vi.spyOn(router, 'navigate').mockResolvedValue(true);

      const fixture = TestBed.createComponent(VerifyEmailPageComponent);
      fixture.detectChanges();

      httpMock
        .expectOne('/api/v1/auth/verify-email')
        .flush(JSON.stringify({ code: 'TOKEN_INVALID', status: 422 }), {
          status: 422,
          statusText: 'Unprocessable',
        });
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(authEs.verifyEmail.invalidTokenTitle);

      const resendBtn = fixture.nativeElement.querySelector('app-button button') as HTMLButtonElement;
      resendBtn.click();
      fixture.detectChanges();

      httpMock
        .expectOne('/api/v1/auth/resend-verification')
        .flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);

      expect(fixture.nativeElement.textContent).toContain(authEs.verifyEmail.resentNotice);
    });
  });
});
