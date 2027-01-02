import {
  provideHttpClient,
  withInterceptors,
  withXsrfConfiguration,
} from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  provideRouter,
  TitleStrategy,
  withComponentInputBinding,
  withRouterConfig,
} from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { provideApiConfiguration } from './api/api-configuration';
import { APP_NAME } from './app.constants';
import { routes } from './app.routes';
import { apiErrorInterceptor } from './core/http/api-error.interceptor';
import { LocaleService } from './core/i18n/locale.service';
import { TranslatedTitleStrategy } from './core/i18n/translated-title.strategy';
import { SessionService } from './core/session/session.service';
import { TranslocoHttpLoader } from './transloco-loader';

export { APP_NAME };

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(
      withInterceptors([apiErrorInterceptor]),
      withXsrfConfiguration({
        cookieName: 'XSRF-TOKEN',
        headerName: 'X-XSRF-TOKEN',
      }),
    ),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withRouterConfig({ canceledNavigationResolution: 'computed' }),
    ),
    { provide: TitleStrategy, useClass: TranslatedTitleStrategy },
    provideApiConfiguration('/api/v1'),
    provideTransloco({
      config: {
        availableLangs: ['es', 'en'],
        defaultLang: 'es',
        fallbackLang: 'es',
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
        scopes: {
          keepCasing: true,
        },
      },
      loader: TranslocoHttpLoader,
    }),
    provideAppInitializer(async () => {
      const locale = inject(LocaleService);
      const session = inject(SessionService);
      await locale.init();
      void session.load().then((loaded) => locale.applySessionLocale(loaded));
    }),
  ],
};
