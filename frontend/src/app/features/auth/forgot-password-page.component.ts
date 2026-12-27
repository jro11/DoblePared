import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  email as emailRule,
  form,
  FormField,
  FormRoot,
  maxLength,
  required,
} from '@angular/forms/signals';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../api/api';
import { forgotPassword } from '../../api/fn/auth/forgot-password';
import { LocaleService } from '../../core/i18n/locale.service';
import { ButtonComponent, FieldComponent, InputDirective } from '../../shared/ui';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  firstFieldErrorKind,
  MAX_EMAIL_LENGTH,
  resolveAuthBackLink,
  resolveFieldErrorCode,
  resolveServerErrorMessage,
  returnUrlQueryParams,
  ServerErrorState,
  toServerErrorState,
} from './auth.utils';

@Component({
  selector: 'app-forgot-password-page',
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
        <h1 class="text-title text-ink">{{ 'auth.forgotPassword.heading' | transloco }}</h1>

        @if (submitted()) {
          <div
            role="status"
            aria-live="polite"
            class="mt-6 border-2 border-ink bg-surface px-4 py-4"
          >
            <h2 class="text-lead text-ink">{{ 'auth.forgotPassword.sentTitle' | transloco }}</h2>
            <p class="mt-2 text-body text-muted">{{ 'auth.forgotPassword.sentBody' | transloco }}</p>
          </div>

          <div class="mt-6 flex flex-wrap items-center gap-4">
            <a
              routerLink="/ingresar"
              [queryParams]="loginQueryParams()"
              class="inline-flex min-h-[3.375rem] items-center justify-center bg-ink px-6 py-3 text-action text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
            >
              {{ 'auth.common.backToLogin' | transloco }}
            </a>
            <app-button variant="quiet" (click)="resetForm()">
              {{ 'auth.forgotPassword.sendAnother' | transloco }}
            </app-button>
          </div>
        } @else {
          <p class="mt-2 text-body text-muted">{{ 'auth.forgotPassword.subtitle' | transloco }}</p>

          @if (bannerMessage()) {
            <div
              role="alert"
              class="mt-6 border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
            >
              {{ bannerMessage() }}
            </div>
          }

          <form [formRoot]="forgotForm" novalidate class="mt-6 flex flex-col gap-5">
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
                [formField]="forgotForm.email"
              />
            </app-field>

            <app-button
              type="submit"
              variant="primary"
              [fullWidth]="true"
              [busy]="submitting()"
            >
              {{ (submitting() ? 'auth.forgotPassword.submitting' : 'auth.forgotPassword.submit') | transloco }}
            </app-button>
          </form>

          <div class="mt-8 border-t-[3px] border-ink pt-5">
            <a
              routerLink="/ingresar"
              [queryParams]="loginQueryParams()"
              class="text-body font-bold text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
            >
              {{ 'auth.common.backToLogin' | transloco }}
            </a>
          </div>
        }
      </div>
    </section>
  `,
})
export class ForgotPasswordPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);

  private readonly rawReturnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  protected readonly backLink = resolveAuthBackLink(this.rawReturnUrl);
  protected readonly loginQueryParams = signal(returnUrlQueryParams(this.rawReturnUrl));

  protected readonly submitting = signal(false);
  protected readonly attempted = signal(false);
  protected readonly submitted = signal(false);
  protected readonly serverError = signal<ServerErrorState | null>(null);

  protected readonly model = signal({
    email: '',
  });

  protected readonly forgotForm = form(
    this.model,
    (path) => {
      required(path.email);
      emailRule(path.email);
      maxLength(path.email, MAX_EMAIL_LENGTH);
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
            await this.api.invoke(forgotPassword, {
              body: { email: this.model().email.trim() },
            });
            this.submitted.set(true);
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
    const field = this.forgotForm.email();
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

  protected resetForm(): void {
    this.model.set({ email: '' });
    this.attempted.set(false);
    this.serverError.set(null);
    this.submitted.set(false);
  }
}
