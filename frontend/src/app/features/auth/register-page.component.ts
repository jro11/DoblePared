import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  email as emailRule,
  form,
  FormField,
  FormRoot,
  maxLength,
  minLength,
  required,
  validate,
} from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../api/api';
import { register } from '../../api/fn/auth/register';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/ui/toast.service';
import { ButtonComponent, FieldComponent, InputDirective } from '../../shared/ui';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  firstFieldErrorKind,
  isPasswordWithinBcryptLimit,
  MAX_EMAIL_LENGTH,
  MAX_FULL_NAME_LENGTH,
  MAX_PHONE_LENGTH,
  MIN_FULL_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  resolveAuthBackLink,
  resolveFieldErrorCode,
  resolveServerErrorMessage,
  returnUrlQueryParams,
  sanitizeReturnUrl,
  ServerErrorState,
  toServerErrorState,
} from './auth.utils';

@Component({
  selector: 'app-register-page',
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
        <h1 class="text-title text-ink">{{ 'auth.register.heading' | transloco }}</h1>
        <p class="mt-2 text-body text-muted">{{ 'auth.register.subtitle' | transloco }}</p>

        @if (bannerMessage()) {
          <div
            role="alert"
            class="mt-6 border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
          >
            <p>{{ bannerMessage() }}</p>
            @if (serverError()?.code === 'EMAIL_ALREADY_REGISTERED') {
              <p class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                <a
                  routerLink="/ingresar"
                  [queryParams]="loginQueryParams()"
                  class="font-bold text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
                >
                  {{ 'auth.register.loginLink' | transloco }}
                </a>
                <a
                  routerLink="/recuperar-clave"
                  [queryParams]="loginQueryParams()"
                  class="font-bold text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
                >
                  {{ 'auth.register.recoverLink' | transloco }}
                </a>
              </p>
            }
          </div>
        }

        <form [formRoot]="registerForm" novalidate class="mt-6 flex flex-col gap-5">
          <app-field
            [label]="'auth.common.fullNameLabel' | transloco"
            [required]="true"
            [error]="fullNameError()"
          >
            <input
              appInput
              type="text"
              autocomplete="name"
              [placeholder]="'auth.common.fullNamePlaceholder' | transloco"
              [formField]="registerForm.fullName"
            />
          </app-field>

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
              [formField]="registerForm.email"
            />
          </app-field>

          <app-field
            [label]="'auth.common.phoneLabel' | transloco"
            [error]="phoneError()"
          >
            <input
              appInput
              type="tel"
              autocomplete="tel"
              inputmode="tel"
              [placeholder]="'auth.common.phonePlaceholder' | transloco"
              [formField]="registerForm.phone"
            />
          </app-field>

          <app-field
            [label]="'auth.common.passwordLabel' | transloco"
            [required]="true"
            [help]="'auth.common.passwordHelp' | transloco"
            [error]="passwordError()"
          >
            <input
              appInput
              type="password"
              autocomplete="new-password"
              [formField]="registerForm.password"
            />
          </app-field>

          <app-button
            type="submit"
            variant="primary"
            [fullWidth]="true"
            [busy]="submitting()"
          >
            {{ (submitting() ? 'auth.register.submitting' : 'auth.register.submit') | transloco }}
          </app-button>
        </form>

        <div class="mt-8 border-t-[3px] border-ink pt-5 text-body text-muted">
          {{ 'auth.register.hasAccount' | transloco }}
          <a
            routerLink="/ingresar"
            [queryParams]="loginQueryParams()"
            class="font-bold text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
          >
            {{ 'auth.register.loginLink' | transloco }}
          </a>
        </div>
      </div>
    </section>
  `,
})
export class RegisterPageComponent {
  private readonly api = inject(Api);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);

  private readonly rawReturnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  protected readonly safeReturnUrl = sanitizeReturnUrl(this.rawReturnUrl);
  protected readonly backLink = resolveAuthBackLink(this.rawReturnUrl);
  protected readonly loginQueryParams = signal(returnUrlQueryParams(this.rawReturnUrl));

  protected readonly submitting = signal(false);
  protected readonly attempted = signal(false);
  protected readonly serverError = signal<ServerErrorState | null>(null);

  protected readonly model = signal({
    fullName: '',
    email: '',
    phone: '',
    password: '',
  });

  protected readonly registerForm = form(
    this.model,
    (path) => {
      required(path.fullName);
      validate(path.fullName, ({ value }) => {
        const trimmed = value().trim();
        if (trimmed.length === 0) {
          return { kind: 'required' };
        }
        if (trimmed.length < MIN_FULL_NAME_LENGTH) {
          return { kind: 'fullNameMinLength' };
        }
        return undefined;
      });
      maxLength(path.fullName, MAX_FULL_NAME_LENGTH);

      required(path.email);
      emailRule(path.email);
      maxLength(path.email, MAX_EMAIL_LENGTH);

      maxLength(path.phone, MAX_PHONE_LENGTH);

      required(path.password);
      minLength(path.password, MIN_PASSWORD_LENGTH);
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
            const { fullName, email, phone, password } = this.model();
            const trimmedPhone = phone.trim();
            const nextSession = await this.api.invoke(register, {
              body: {
                fullName: fullName.trim(),
                email: email.trim(),
                password,
                locale: this.locale.lang(),
                ...(trimmedPhone ? { phone: trimmedPhone } : {}),
              },
            });
            this.session.setSession(nextSession);
            this.toast.success(
              this.transloco.translate('auth.register.verificationSentToast', {}, this.locale.lang()),
            );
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

  protected readonly fullNameError = computed(() => {
    const lang = this.locale.lang();
    const field = this.registerForm.fullName();
    if (field.touched() || this.attempted()) {
      const kind = firstFieldErrorKind(field.errors());
      if (kind === 'required') {
        return this.transloco.translate('auth.common.validation.fullNameRequired', {}, lang);
      }
      if (kind === 'fullNameMinLength') {
        return this.transloco.translate('auth.common.validation.fullNameMinLength', {}, lang);
      }
      if (kind === 'maxLength') {
        return this.transloco.translate('auth.common.validation.fullNameMaxLength', {}, lang);
      }
    }
    return resolveFieldErrorCode(this.serverError()?.fieldErrors['fullName'], 'fullName', this.transloco, lang);
  });

  protected readonly emailError = computed(() => {
    const lang = this.locale.lang();
    const field = this.registerForm.email();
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

  protected readonly phoneError = computed(() => {
    const lang = this.locale.lang();
    const field = this.registerForm.phone();
    if (field.touched() || this.attempted()) {
      const kind = firstFieldErrorKind(field.errors());
      if (kind === 'maxLength') {
        return this.transloco.translate('auth.common.validation.phoneMaxLength', {}, lang);
      }
    }
    return resolveFieldErrorCode(this.serverError()?.fieldErrors['phone'], 'phone', this.transloco, lang);
  });

  protected readonly passwordError = computed(() => {
    const lang = this.locale.lang();
    const field = this.registerForm.password();
    if (field.touched() || this.attempted()) {
      const kind = firstFieldErrorKind(field.errors());
      if (kind === 'required') {
        return this.transloco.translate('auth.common.validation.passwordRequired', {}, lang);
      }
      if (kind === 'minLength') {
        return this.transloco.translate('auth.common.validation.passwordMinLength', {}, lang);
      }
      if (kind === 'maxUtf8Bytes') {
        return this.transloco.translate('auth.common.validation.passwordMaxBytes', {}, lang);
      }
    }
    return resolveFieldErrorCode(this.serverError()?.fieldErrors['password'], 'password', this.transloco, lang);
  });
}
