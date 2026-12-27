import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  email as emailRule,
  form,
  FormField,
  FormRoot,
  maxLength,
  required,
  validate,
} from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../api/api';
import { login } from '../../api/fn/auth/login';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { ButtonComponent, FieldComponent, InputDirective } from '../../shared/ui';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  firstFieldErrorKind,
  isPasswordWithinBcryptLimit,
  MAX_EMAIL_LENGTH,
  resolveAuthBackLink,
  resolveFieldErrorCode,
  resolveServerErrorMessage,
  returnUrlQueryParams,
  sanitizeReturnUrl,
  ServerErrorState,
  toServerErrorState,
} from './auth.utils';

@Component({
  selector: 'app-login-page',
  imports: [
    FormField,
    FormRoot,
    RouterLink,
    TranslocoPipe,
    BackLinkComponent,
    ButtonComponent,
    FieldComponent,
    InputDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="court-container pt-4 pb-10 min-[700px]:pb-14">
      <div class="mx-auto w-full max-w-[27.5rem]">
        <app-back-link
          [label]="backLink.labelKey | transloco"
          [to]="backLink.link.path"
          [queryParams]="backLink.link.queryParams"
          [fragment]="backLink.link.fragment"
          class="mb-4"
        />
        <h1 class="text-title text-ink">{{ 'auth.login.heading' | transloco }}</h1>
        <p class="mt-2 text-body text-muted">{{ 'auth.login.subtitle' | transloco }}</p>

        @if (bannerMessage()) {
          <div
            role="alert"
            class="mt-6 border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
          >
            {{ bannerMessage() }}
          </div>
        }

        <form [formRoot]="loginForm" novalidate class="mt-6 flex flex-col gap-5">
          <app-field
            [label]="'auth.common.emailLabel' | transloco"
            [required]="true"
            [error]="emailError()"
          >
            <input
              appInput
              type="email"
              autocomplete="email"
              inputmode="email"
              [placeholder]="'auth.common.emailPlaceholder' | transloco"
              [formField]="loginForm.email"
            />
          </app-field>

          <app-field
            [label]="'auth.common.passwordLabel' | transloco"
            [required]="true"
            [error]="passwordError()"
          >
            <input
              appInput
              type="password"
              autocomplete="current-password"
              [formField]="loginForm.password"
            />
          </app-field>

          <app-button
            type="submit"
            variant="primary"
            [fullWidth]="true"
            [busy]="submitting()"
          >
            {{ (submitting() ? 'auth.login.submitting' : 'auth.login.submit') | transloco }}
          </app-button>

          <p class="text-small">
            <a
              routerLink="/recuperar-clave"
              [queryParams]="registerQueryParams()"
              class="font-semibold text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
            >
              {{ 'auth.login.forgotLink' | transloco }}
            </a>
          </p>
        </form>

        <div class="mt-8 border-t-[3px] border-ink pt-5 text-body text-muted">
          {{ 'auth.login.noAccount' | transloco }}
          <a
            routerLink="/crear-cuenta"
            [queryParams]="registerQueryParams()"
            class="font-bold text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
          >
            {{ 'auth.login.registerLink' | transloco }}
          </a>
        </div>
      </div>
    </section>
  `,
})
export class LoginPageComponent {
  private readonly api = inject(Api);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);

  private readonly rawReturnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  protected readonly safeReturnUrl = sanitizeReturnUrl(this.rawReturnUrl);
  protected readonly backLink = resolveAuthBackLink(this.rawReturnUrl);
  protected readonly registerQueryParams = signal(returnUrlQueryParams(this.rawReturnUrl));

  protected readonly submitting = signal(false);
  protected readonly attempted = signal(false);
  protected readonly serverError = signal<ServerErrorState | null>(null);

  protected readonly model = signal({
    email: '',
    password: '',
  });

  protected readonly loginForm = form(
    this.model,
    (path) => {
      required(path.email);
      emailRule(path.email);
      maxLength(path.email, MAX_EMAIL_LENGTH);
      required(path.password);
      validate(path.password, ({ value }) => {
        const current = value();
        if (current && !isPasswordWithinBcryptLimit(current)) {
          return { kind: 'maxUtf8Bytes' };
        }
        return undefined;
      });
    },
    {
      submission: {
        action: async () => {
          this.attempted.set(true);
          if (this.submitting()) {
            return;
          }

          this.serverError.set(null);
          this.submitting.set(true);

          try {
            const { email, password } = this.model();
            const nextSession = await this.api.invoke(login, {
              body: { email: email.trim(), password },
            });
            this.session.setSession(nextSession);
            await this.router.navigateByUrl(this.safeReturnUrl);
          } catch (error: unknown) {
            this.serverError.set(toServerErrorState(error));
          } finally {
            this.submitting.set(false);
          }
        },
        onInvalid: () => {
          this.attempted.set(true);
        },
      },
    },
  );

  protected readonly bannerMessage = computed(() =>
    resolveServerErrorMessage(this.serverError(), this.transloco, this.locale.lang()),
  );

  protected readonly emailError = computed(() => {
    const lang = this.locale.lang();
    const field = this.loginForm.email();
    if (field.touched() || this.attempted()) {
      const kind = firstFieldErrorKind(field.errors());
      if (kind === 'required') {
        return this.transloco.translate('auth.common.validation.emailRequired', {}, lang);
      }
      if (kind === 'email') {
        return this.transloco.translate('auth.common.validation.emailInvalid', {}, lang);
      }
      if (kind === 'maxLength') {
        return this.transloco.translate('auth.common.validation.emailMaxLength', {}, lang);
      }
    }
    return resolveFieldErrorCode(this.serverError()?.fieldErrors['email'], 'email', this.transloco, lang);
  });

  protected readonly passwordError = computed(() => {
    const lang = this.locale.lang();
    const field = this.loginForm.password();
    if (field.touched() || this.attempted()) {
      const kind = firstFieldErrorKind(field.errors());
      if (kind === 'required') {
        return this.transloco.translate('auth.common.validation.passwordRequired', {}, lang);
      }
      if (kind === 'maxUtf8Bytes') {
        return this.transloco.translate('auth.common.validation.passwordMaxBytes', {}, lang);
      }
    }
    return resolveFieldErrorCode(this.serverError()?.fieldErrors['password'], 'password', this.transloco, lang);
  });
}
