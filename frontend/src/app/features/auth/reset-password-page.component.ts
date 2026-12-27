import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import {
  form,
  FormField,
  FormRoot,
  minLength,
  required,
  validate,
} from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../api/api';
import { resetPassword } from '../../api/fn/auth/reset-password';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { ButtonComponent, FieldComponent, InputDirective } from '../../shared/ui';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  firstFieldErrorKind,
  isPasswordWithinBcryptLimit,
  MIN_PASSWORD_LENGTH,
  resolveAuthBackLink,
  resolveFieldErrorCode,
  resolveServerErrorMessage,
  ServerErrorState,
  toServerErrorState,
} from './auth.utils';

type ResetViewState = 'missing-token' | 'form' | 'invalid-token' | 'success';

@Component({
  selector: 'app-reset-password-page',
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
        <h1 class="text-title text-ink">{{ 'auth.resetPassword.heading' | transloco }}</h1>

        @switch (viewState()) {
          @case ('missing-token') {
            <div role="alert" class="mt-6 border-2 border-danger bg-surface px-4 py-4">
              <h2 class="text-lead text-ink">
                {{ 'auth.resetPassword.missingTokenTitle' | transloco }}
              </h2>
              <p class="mt-2 text-body text-muted">
                {{ 'auth.resetPassword.missingTokenBody' | transloco }}
              </p>
            </div>
            <div class="mt-6">
              <a
                routerLink="/recuperar-clave"
                class="inline-flex min-h-[3.375rem] items-center justify-center bg-ink px-6 py-3 text-action text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
              >
                {{ 'auth.resetPassword.requestNewLink' | transloco }}
              </a>
            </div>
          }

          @case ('invalid-token') {
            <div role="alert" class="mt-6 border-2 border-danger bg-surface px-4 py-4">
              <h2 class="text-lead text-ink">
                {{ 'auth.resetPassword.invalidTokenTitle' | transloco }}
              </h2>
              <p class="mt-2 text-body text-muted">
                {{ 'auth.resetPassword.invalidTokenBody' | transloco }}
              </p>
            </div>
            <div class="mt-6">
              <a
                routerLink="/recuperar-clave"
                class="inline-flex min-h-[3.375rem] items-center justify-center bg-ink px-6 py-3 text-action text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
              >
                {{ 'auth.resetPassword.requestNewLink' | transloco }}
              </a>
            </div>
          }

          @case ('success') {
            <div
              role="status"
              aria-live="polite"
              class="mt-6 border-2 border-turf bg-surface px-4 py-4"
            >
              <h2 class="text-lead text-ink">
                {{ 'auth.resetPassword.successTitle' | transloco }}
              </h2>
              <p class="mt-2 text-body text-muted">
                {{ 'auth.resetPassword.successBody' | transloco }}
              </p>
            </div>
            <div class="mt-6">
              <a
                routerLink="/ingresar"
                class="inline-flex min-h-[3.375rem] items-center justify-center bg-ink px-6 py-3 text-action text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
              >
                {{ 'auth.resetPassword.goToLogin' | transloco }}
              </a>
            </div>
          }

          @case ('form') {
            <p class="mt-2 text-body text-muted">{{ 'auth.resetPassword.subtitle' | transloco }}</p>

            @if (bannerMessage()) {
              <div
                role="alert"
                class="mt-6 border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
              >
                {{ bannerMessage() }}
              </div>
            }

            <form [formRoot]="resetForm" novalidate class="mt-6 flex flex-col gap-5">
              <app-field
                [label]="'auth.common.newPasswordLabel' | transloco"
                [required]="true"
                [help]="'auth.common.passwordHelp' | transloco"
                [error]="passwordError()"
              >
                <input
                  appInput
                  type="password"
                  autocomplete="new-password"
                  [formField]="resetForm.password"
                />
              </app-field>

              <app-field
                [label]="'auth.common.confirmPasswordLabel' | transloco"
                [required]="true"
                [error]="confirmPasswordError()"
              >
                <input
                  appInput
                  type="password"
                  autocomplete="new-password"
                  [formField]="resetForm.confirmPassword"
                />
              </app-field>

              <app-button
                type="submit"
                variant="primary"
                [fullWidth]="true"
                [busy]="submitting()"
              >
                {{
                  (submitting() ? 'auth.resetPassword.submitting' : 'auth.resetPassword.submit')
                    | transloco
                }}
              </app-button>
            </form>
          }
        }
      </div>
    </section>
  `,
})
export class ResetPasswordPageComponent implements OnInit {
  private readonly api = inject(Api);
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);

  private readonly token = signal<string | null>(null);
  protected readonly backLink = resolveAuthBackLink(
    this.route.snapshot.queryParamMap.get('returnUrl'),
  );
  protected readonly viewState = signal<ResetViewState>('missing-token');
  protected readonly submitting = signal(false);
  protected readonly attempted = signal(false);
  protected readonly serverError = signal<ServerErrorState | null>(null);

  protected readonly model = signal({
    password: '',
    confirmPassword: '',
  });

  protected readonly resetForm = form(
    this.model,
    (path) => {
      required(path.password);
      minLength(path.password, MIN_PASSWORD_LENGTH);
      validate(path.password, ({ value }) => {
        const current = value();
        if (current && !isPasswordWithinBcryptLimit(current)) {
          return { kind: 'maxUtf8Bytes' };
        }
        return undefined;
      });

      required(path.confirmPassword);
      validate(path.confirmPassword, ({ value, valueOf }) => {
        const confirm = value();
        if (confirm && confirm !== valueOf(path.password)) {
          return { kind: 'passwordsMismatch' };
        }
        return undefined;
      });
    },
    {
      submission: {
        action: async () => {
          this.attempted.set(true);
          const currentToken = this.token();
          if (!currentToken || this.submitting()) {
            return;
          }

          this.serverError.set(null);
          this.submitting.set(true);

          try {
            await this.api.invoke(resetPassword, {
              body: {
                token: currentToken,
                password: this.model().password,
              },
            });
            this.session.clear();
            this.token.set(null);
            this.viewState.set('success');
          } catch (error: unknown) {
            const mapped = toServerErrorState(error);
            if (mapped.code === 'TOKEN_INVALID') {
              this.token.set(null);
              this.viewState.set('invalid-token');
            } else {
              this.serverError.set(mapped);
            }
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

  ngOnInit(): void {
    const rawToken = this.route.snapshot.queryParamMap.get('token')?.trim() ?? '';
    if (rawToken) {
      this.token.set(rawToken);
      this.viewState.set('form');
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { token: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    } else {
      this.viewState.set('missing-token');
    }
  }

  protected readonly bannerMessage = computed(() =>
    resolveServerErrorMessage(this.serverError(), this.transloco, this.locale.lang()),
  );

  protected readonly passwordError = computed(() => {
    const lang = this.locale.lang();
    const field = this.resetForm.password();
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

  protected readonly confirmPasswordError = computed(() => {
    const lang = this.locale.lang();
    const field = this.resetForm.confirmPassword();
    if (field.touched() || this.attempted()) {
      const kind = firstFieldErrorKind(field.errors());
      if (kind === 'required') {
        return this.transloco.translate('auth.common.validation.confirmPasswordRequired', {}, lang);
      }
      if (kind === 'passwordsMismatch') {
        return this.transloco.translate('auth.common.validation.passwordsMismatch', {}, lang);
      }
    }
    return '';
  });
}
