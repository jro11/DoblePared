import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField, FormRoot, maxLength, minLength, required } from '@angular/forms/signals';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../../api/api';
import { adminGetClub } from '../../../api/fn/admin-club/admin-get-club';
import { adminUpdateClub } from '../../../api/fn/admin-club/admin-update-club';
import { ClubDetail } from '../../../api/models/club-detail';
import { UpdateClubRequest } from '../../../api/models/update-club-request';
import { LocaleService } from '../../../core/i18n/locale.service';
import { formatMoney } from '../../../core/pipes/money.pipe';
import { SessionService } from '../../../core/session/session.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
  CheckboxComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  InputDirective,
  SkeletonComponent,
  StatusTagComponent,
} from '../../../shared/ui';
import { AdminSettingsLeaveDialogComponent } from './admin-settings-leave-dialog.component';
import { computeDepositCents } from './admin-settings-pricing';
import { UnsavedChangesGuardTarget } from './admin-settings-unsaved.guard';
import {
  focusFirstInvalidControl,
  observeClubId,
  parseStrictInt,
  PolicyFieldError,
  resolveSettingsErrorMessage,
  SettingsServerError,
  toSettingsServerError,
  validateBookingPolicy,
} from './admin-settings.utils';

type LoadState = 'loading' | 'success' | 'empty' | 'error';

const EXAMPLE_SLOT_PRICE_CENTS = 3_200_000;

interface ClubFormModel {
  readonly name: string;
  readonly description: string;
  readonly address: string;
  readonly city: string;
  readonly phone: string;
  readonly depositPercent: string;
  readonly holdMinutes: string;
  readonly cancellationDeadlineHours: string;
  readonly guestBookingWindowDays: string;
  readonly memberBookingWindowDays: string;
  readonly loyaltyMinCompleted: string;
  readonly loyaltyDepositPercent: string;
}

const EMPTY_CLUB_MODEL: ClubFormModel = {
  name: '',
  description: '',
  address: '',
  city: '',
  phone: '',
  depositPercent: '30',
  holdMinutes: '10',
  cancellationDeadlineHours: '24',
  guestBookingWindowDays: '7',
  memberBookingWindowDays: '14',
  loyaltyMinCompleted: '5',
  loyaltyDepositPercent: '15',
};

function toClubFormModel(club: ClubDetail): ClubFormModel {
  return {
    name: club.name,
    description: club.description ?? '',
    address: club.address,
    city: club.city,
    phone: club.phone ?? '',
    depositPercent: String(club.policy.depositPercent),
    holdMinutes: String(club.policy.holdMinutes),
    cancellationDeadlineHours: String(club.policy.cancellationDeadlineHours),
    guestBookingWindowDays: String(club.policy.guestBookingWindowDays),
    memberBookingWindowDays: String(club.policy.memberBookingWindowDays),
    loyaltyMinCompleted: String(club.policy.loyaltyMinCompleted),
    loyaltyDepositPercent: String(club.policy.loyaltyDepositPercent),
  };
}

@Component({
  selector: 'app-admin-settings-club-page',
  imports: [
    FormField,
    FormRoot,
    RouterLink,
    TranslocoPipe,
    ButtonComponent,
    CheckboxComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldComponent,
    InputDirective,
    SkeletonComponent,
    StatusTagComponent,
    AdminSettingsLeaveDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-1 flex-col',
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  template: `
    <div class="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
      <section class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6">
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-title break-words text-ink">
              {{ 'admin-settings.club.heading' | transloco }}
            </h1>
            @if (!isOwner()) {
              <app-status-tag tone="neutral" [label]="'admin.readOnly' | transloco" />
            }
          </div>
          <p class="text-small break-words text-muted">
            {{ 'admin-settings.club.subtitle' | transloco }}
          </p>
          @if (club(); as current) {
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-small text-muted">
              <span>
                {{ 'admin-settings.club.currencyLabel' | transloco: { currency: current.currency } }}
              </span>
              <a
                [routerLink]="['/c', current.slug]"
                class="font-semibold break-all text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
              >
                /c/{{ current.slug }}
              </a>
            </div>
          }
        </div>
      </section>

      @if (state() === 'loading') {
        <section
          class="flex flex-col gap-4 rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          [attr.aria-label]="'a11y.loading' | transloco"
          aria-busy="true"
        >
          <app-skeleton height="1.5rem" width="12rem" />
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <app-skeleton height="3.5rem" />
            <app-skeleton height="3.5rem" />
            <app-skeleton height="3.5rem" />
            <app-skeleton height="3.5rem" />
          </div>
        </section>
        <section
          class="flex flex-col gap-4 rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          aria-hidden="true"
        >
          <app-skeleton height="1.5rem" width="14rem" />
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <app-skeleton height="4.5rem" />
            <app-skeleton height="4.5rem" />
            <app-skeleton height="4.5rem" />
            <app-skeleton height="4.5rem" />
          </div>
        </section>
      } @else if (state() === 'error') {
        <app-error-state
          [title]="'admin-settings.club.errorTitle' | transloco"
          [message]="loadErrorMessage()"
          (retry)="reload()"
        />
      } @else if (state() === 'empty' || !club()) {
        <app-empty-state
          [showPlan]="false"
          [title]="'admin-settings.club.emptyTitle' | transloco"
          [description]="'admin-settings.club.emptyDescription' | transloco"
        />
      } @else {
        @if (isOwner()) {
          <form #clubFormEl [formRoot]="clubForm" novalidate class="flex flex-col gap-4">
            @if (saveErrorMessage()) {
              <div
                role="alert"
                class="rounded-[var(--radius-ui)] border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
                data-testid="club-save-error"
              >
                {{ saveErrorMessage() }}
              </div>
            }

            <section
              class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
              data-testid="club-details-panel"
            >
              <h2 class="text-lead text-ink">
                {{ 'admin-settings.club.sections.details' | transloco }}
              </h2>
              <p class="mt-1 text-small text-muted">
                {{ 'admin-settings.club.sections.detailsHelp' | transloco }}
              </p>

              <div class="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div class="sm:col-span-2">
                  <app-field
                    [label]="'admin-settings.club.fields.name' | transloco"
                    [required]="true"
                    [error]="nameError()"
                  >
                    <input
                      appInput
                      type="text"
                      [formField]="clubForm.name"
                      data-testid="club-name-input"
                    />
                  </app-field>
                </div>

                <app-field
                  [label]="'admin-settings.club.fields.address' | transloco"
                  [required]="true"
                  [error]="addressError()"
                >
                  <input
                    appInput
                    type="text"
                    [formField]="clubForm.address"
                    data-testid="club-address-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.club.fields.city' | transloco"
                  [required]="true"
                  [error]="cityError()"
                >
                  <input
                    appInput
                    type="text"
                    [formField]="clubForm.city"
                    data-testid="club-city-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.club.fields.phone' | transloco"
                  [error]="phoneError()"
                  [help]="'admin-settings.club.fields.phoneHelp' | transloco"
                >
                  <input
                    appInput
                    type="tel"
                    [formField]="clubForm.phone"
                    data-testid="club-phone-input"
                  />
                </app-field>

                <div class="sm:col-span-2">
                  <app-field
                    [label]="'admin-settings.club.fields.description' | transloco"
                    [error]="descriptionError()"
                    [help]="'admin-settings.club.fields.descriptionHelp' | transloco"
                  >
                    <textarea
                      appInput
                      rows="3"
                      [formField]="clubForm.description"
                      data-testid="club-description-input"
                    ></textarea>
                  </app-field>
                </div>
              </div>
            </section>

            <section
              class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
              data-testid="club-policy-panel"
            >
              <h2 class="text-lead text-ink">
                {{ 'admin-settings.club.sections.policy' | transloco }}
              </h2>
              <p class="mt-1 text-small text-muted">
                {{ 'admin-settings.club.sections.policyHelp' | transloco }}
              </p>

              <div class="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
                <app-field
                  [label]="'admin-settings.club.fields.depositPercent' | transloco"
                  [required]="true"
                  [error]="policyErrorText('depositPercent')"
                  [help]="depositExample()"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="clubForm.depositPercent"
                    data-testid="policy-deposit-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.club.fields.holdMinutes' | transloco"
                  [required]="true"
                  [error]="policyErrorText('holdMinutes')"
                  [help]="holdExample()"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="clubForm.holdMinutes"
                    data-testid="policy-hold-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.club.fields.cancellationDeadlineHours' | transloco"
                  [required]="true"
                  [error]="policyErrorText('cancellationDeadlineHours')"
                  [help]="cancellationExample()"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="clubForm.cancellationDeadlineHours"
                    data-testid="policy-cancellation-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.club.fields.guestBookingWindowDays' | transloco"
                  [required]="true"
                  [error]="policyErrorText('guestBookingWindowDays')"
                  [help]="guestWindowExample()"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="clubForm.guestBookingWindowDays"
                    data-testid="policy-guest-window-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.club.fields.memberBookingWindowDays' | transloco"
                  [required]="true"
                  [error]="policyErrorText('memberBookingWindowDays')"
                  [help]="memberWindowExample()"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="clubForm.memberBookingWindowDays"
                    data-testid="policy-member-window-input"
                  />
                </app-field>
              </div>

              <div class="mt-6 border-t border-line pt-5">
                <h3 class="text-body font-bold text-ink">
                  {{ 'admin-settings.club.sections.loyalty' | transloco }}
                </h3>
                <p class="mt-1 text-small text-muted">
                  {{ 'admin-settings.club.sections.loyaltyHelp' | transloco }}
                </p>

                <div class="mt-3">
                  <app-checkbox
                    [label]="'admin-settings.club.fields.loyaltyEnabled' | transloco"
                    [help]="'admin-settings.club.fields.loyaltyEnabledHelp' | transloco"
                    [checked]="loyaltyEnabled()"
                    (checkedChange)="loyaltyEnabled.set($event)"
                    data-testid="policy-loyalty-enabled-checkbox"
                  />
                </div>

                <div class="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <app-field
                    [label]="'admin-settings.club.fields.loyaltyMinCompleted' | transloco"
                    [required]="true"
                    [error]="policyErrorText('loyaltyMinCompleted')"
                    [help]="loyaltyMinExample()"
                  >
                    <input
                      appInput
                      type="text"
                      inputmode="numeric"
                      autocomplete="off"
                      [formField]="clubForm.loyaltyMinCompleted"
                      data-testid="policy-loyalty-min-input"
                    />
                  </app-field>

                  <app-field
                    [label]="'admin-settings.club.fields.loyaltyDepositPercent' | transloco"
                    [required]="true"
                    [error]="policyErrorText('loyaltyDepositPercent')"
                    [help]="loyaltyDepositExample()"
                  >
                    <input
                      appInput
                      type="text"
                      inputmode="numeric"
                      autocomplete="off"
                      [formField]="clubForm.loyaltyDepositPercent"
                      data-testid="policy-loyalty-deposit-input"
                    />
                  </app-field>
                </div>
              </div>
            </section>

            <div class="flex flex-wrap items-center justify-end gap-3 rounded-[var(--radius-ui)] border border-line bg-surface p-4">
              <app-button
                variant="secondary"
                type="button"
                [disabled]="saving() || !isDirty()"
                (click)="resetForm()"
                data-testid="club-discard-btn"
              >
                {{ 'admin-settings.common.discardChanges' | transloco }}
              </app-button>
              <app-button
                variant="primary"
                type="submit"
                [busy]="saving()"
                data-testid="club-save-btn"
              >
                {{
                  (saving()
                    ? 'admin-settings.common.saving'
                    : 'admin-settings.common.saveChanges'
                  ) | transloco
                }}
              </app-button>
            </div>
          </form>
        } @else {
          @if (club(); as current) {
            <div class="flex flex-col gap-4" data-testid="club-readonly-view">
              <section class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6">
                <h2 class="text-lead text-ink">
                  {{ 'admin-settings.club.sections.details' | transloco }}
                </h2>

                <dl class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div class="sm:col-span-2">
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.name' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body font-bold text-ink">{{ current.name }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.address' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body text-ink">{{ current.address }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.city' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body text-ink">{{ current.city }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.phone' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body text-ink">
                      {{ current.phone || ('admin-settings.common.notSpecified' | transloco) }}
                    </dd>
                  </div>
                  <div class="sm:col-span-2">
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.description' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body text-ink">
                      {{ current.description || ('admin-settings.common.notSpecified' | transloco) }}
                    </dd>
                  </div>
                </dl>
              </section>

              <section class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6">
                <h2 class="text-lead text-ink">
                  {{ 'admin-settings.club.sections.policy' | transloco }}
                </h2>

                <dl class="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.depositPercent' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body font-bold tabular-nums text-ink">
                      {{ current.policy.depositPercent }} %
                    </dd>
                    <dd class="mt-0.5 text-small text-muted">{{ depositExample() }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.holdMinutes' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body font-bold tabular-nums text-ink">
                      {{ current.policy.holdMinutes }} min
                    </dd>
                    <dd class="mt-0.5 text-small text-muted">{{ holdExample() }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.cancellationDeadlineHours' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body font-bold tabular-nums text-ink">
                      {{ current.policy.cancellationDeadlineHours }} h
                    </dd>
                    <dd class="mt-0.5 text-small text-muted">{{ cancellationExample() }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.guestBookingWindowDays' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body font-bold tabular-nums text-ink">
                      {{ current.policy.guestBookingWindowDays }}
                    </dd>
                    <dd class="mt-0.5 text-small text-muted">{{ guestWindowExample() }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.fields.memberBookingWindowDays' | transloco }}
                    </dt>
                    <dd class="mt-0.5 text-body font-bold tabular-nums text-ink">
                      {{ current.policy.memberBookingWindowDays }}
                    </dd>
                    <dd class="mt-0.5 text-small text-muted">{{ memberWindowExample() }}</dd>
                  </div>
                  <div>
                    <dt class="text-small font-semibold text-muted">
                      {{ 'admin-settings.club.sections.loyalty' | transloco }}
                    </dt>
                    <dd class="mt-1">
                      <app-status-tag
                        [tone]="current.policy.loyaltyEnabled ? 'success' : 'neutral'"
                        [label]="
                          (current.policy.loyaltyEnabled
                            ? 'admin-settings.common.enabled'
                            : 'admin-settings.common.disabled'
                          ) | transloco
                        "
                      />
                    </dd>
                    @if (current.policy.loyaltyEnabled) {
                      <dd class="mt-1 text-small text-muted">
                        {{ loyaltyMinExample() }} {{ loyaltyDepositExample() }}
                      </dd>
                    }
                  </div>
                </dl>
              </section>
            </div>
          }
        }
      }

      <app-admin-settings-leave-dialog #leaveDialog />
    </div>
  `,
})
export class AdminSettingsClubPageComponent implements UnsavedChangesGuardTarget {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly clubFormEl = viewChild<ElementRef<HTMLFormElement>>('clubFormEl');
  private readonly leaveDialog = viewChild.required<AdminSettingsLeaveDialogComponent>('leaveDialog');

  private loadSeq = 0;
  private readonly clubId = signal('');
  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal<SettingsServerError | null>(null);
  protected readonly club = signal<ClubDetail | null>(null);

  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<SettingsServerError | null>(null);
  protected readonly loyaltyEnabled = signal(false);
  protected readonly formModel = signal<ClubFormModel>(EMPTY_CLUB_MODEL);

  protected readonly clubForm = form(
    this.formModel,
    (path) => {
      required(path.name);
      minLength(path.name, 2);
      maxLength(path.name, 120);
      required(path.address);
      minLength(path.address, 2);
      maxLength(path.address, 200);
      required(path.city);
      minLength(path.city, 2);
      maxLength(path.city, 100);
      maxLength(path.phone, 30);
      maxLength(path.description, 1000);
    },
    {
      submission: {
        action: async () => {
          await this.submit();
        },
        onInvalid: () => {
          this.attempted.set(true);
          focusFirstInvalidControl(this.clubFormEl()?.nativeElement);
        },
      },
    },
  );

  protected readonly isOwner = computed(() => this.session.isOwner(this.clubId()));

  protected readonly loadErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.loadError(), this.transloco, this.locale.lang()),
  );

  protected readonly saveErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.saveError(), this.transloco, this.locale.lang()),
  );

  protected readonly parsedPolicy = computed(() => {
    const m = this.formModel();
    return {
      depositPercent: parseStrictInt(m.depositPercent),
      holdMinutes: parseStrictInt(m.holdMinutes),
      cancellationDeadlineHours: parseStrictInt(m.cancellationDeadlineHours),
      guestBookingWindowDays: parseStrictInt(m.guestBookingWindowDays),
      memberBookingWindowDays: parseStrictInt(m.memberBookingWindowDays),
      loyaltyEnabled: this.loyaltyEnabled(),
      loyaltyMinCompleted: parseStrictInt(m.loyaltyMinCompleted),
      loyaltyDepositPercent: parseStrictInt(m.loyaltyDepositPercent),
    };
  });

  protected readonly policyErrors = computed(() => validateBookingPolicy(this.parsedPolicy()));

  protected readonly isDirty = computed(() => {
    const current = this.club();
    if (!current || !this.isOwner()) {
      return false;
    }
    const baseline = toClubFormModel(current);
    const m = this.formModel();
    return (
      m.name !== baseline.name ||
      m.description !== baseline.description ||
      m.address !== baseline.address ||
      m.city !== baseline.city ||
      m.phone !== baseline.phone ||
      m.depositPercent !== baseline.depositPercent ||
      m.holdMinutes !== baseline.holdMinutes ||
      m.cancellationDeadlineHours !== baseline.cancellationDeadlineHours ||
      m.guestBookingWindowDays !== baseline.guestBookingWindowDays ||
      m.memberBookingWindowDays !== baseline.memberBookingWindowDays ||
      m.loyaltyMinCompleted !== baseline.loyaltyMinCompleted ||
      m.loyaltyDepositPercent !== baseline.loyaltyDepositPercent ||
      this.loyaltyEnabled() !== current.policy.loyaltyEnabled
    );
  });

  protected readonly nameError = computed(() => this.textLengthError('name', 2, 120, true));
  protected readonly addressError = computed(() => this.textLengthError('address', 2, 200, true));
  protected readonly cityError = computed(() => this.textLengthError('city', 2, 100, true));
  protected readonly phoneError = computed(() => this.textLengthError('phone', 0, 30, false));
  protected readonly descriptionError = computed(() =>
    this.textLengthError('description', 0, 1000, false),
  );

  protected readonly depositExample = computed(() => {
    const lang = this.locale.lang();
    const percent = this.parsedPolicy().depositPercent ?? this.club()?.policy.depositPercent ?? 30;
    const clamped = Math.min(100, Math.max(1, percent));
    const samplePrice = formatMoney(EXAMPLE_SLOT_PRICE_CENTS, 'short');
    const sampleDeposit = formatMoney(
      computeDepositCents(EXAMPLE_SLOT_PRICE_CENTS, clamped),
      'short',
    );
    return this.transloco.translate(
      'admin-settings.club.examples.deposit',
      { percent: clamped, price: samplePrice, deposit: sampleDeposit },
      lang,
    );
  });

  protected readonly holdExample = computed(() => {
    const lang = this.locale.lang();
    const minutes = this.parsedPolicy().holdMinutes ?? this.club()?.policy.holdMinutes ?? 10;
    return this.transloco.translate('admin-settings.club.examples.hold', { minutes }, lang);
  });

  protected readonly cancellationExample = computed(() => {
    const lang = this.locale.lang();
    const hours =
      this.parsedPolicy().cancellationDeadlineHours ??
      this.club()?.policy.cancellationDeadlineHours ??
      24;
    if (hours === 0) {
      return this.transloco.translate('admin-settings.club.examples.cancellationZero', {}, lang);
    }
    return this.transloco.translate('admin-settings.club.examples.cancellation', { hours }, lang);
  });

  protected readonly guestWindowExample = computed(() => {
    const lang = this.locale.lang();
    const days =
      this.parsedPolicy().guestBookingWindowDays ??
      this.club()?.policy.guestBookingWindowDays ??
      7;
    return this.transloco.translate('admin-settings.club.examples.guestWindow', { days }, lang);
  });

  protected readonly memberWindowExample = computed(() => {
    const lang = this.locale.lang();
    const days =
      this.parsedPolicy().memberBookingWindowDays ??
      this.club()?.policy.memberBookingWindowDays ??
      14;
    return this.transloco.translate('admin-settings.club.examples.memberWindow', { days }, lang);
  });

  protected readonly loyaltyMinExample = computed(() => {
    const lang = this.locale.lang();
    const count =
      this.parsedPolicy().loyaltyMinCompleted ?? this.club()?.policy.loyaltyMinCompleted ?? 5;
    return this.transloco.translate('admin-settings.club.examples.loyaltyMin', { count }, lang);
  });

  protected readonly loyaltyDepositExample = computed(() => {
    const lang = this.locale.lang();
    const percent =
      this.parsedPolicy().loyaltyDepositPercent ?? this.club()?.policy.loyaltyDepositPercent ?? 15;
    const clamped = Math.min(100, Math.max(1, percent));
    const samplePrice = formatMoney(EXAMPLE_SLOT_PRICE_CENTS, 'short');
    const sampleDeposit = formatMoney(
      computeDepositCents(EXAMPLE_SLOT_PRICE_CENTS, clamped),
      'short',
    );
    return this.transloco.translate(
      'admin-settings.club.examples.loyaltyDeposit',
      { percent: clamped, price: samplePrice, deposit: sampleDeposit },
      lang,
    );
  });

  constructor() {
    observeClubId(this.route)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((nextClubId) => {
        if (!nextClubId) {
          return;
        }
        const changed = nextClubId !== this.clubId();
        this.clubId.set(nextClubId);
        if (changed) {
          void this.loadClub(nextClubId);
        }
      });
  }

  hasUnsavedChanges(): boolean {
    return this.isDirty();
  }

  confirmLeave(): Promise<boolean> {
    return this.leaveDialog().confirm();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  protected reload(): void {
    const id = this.clubId();
    if (id) {
      void this.loadClub(id);
    }
  }

  protected resetForm(): void {
    const current = this.club();
    if (!current) {
      return;
    }
    this.applyClubToForm(current);
    this.attempted.set(false);
    this.saveError.set(null);
  }

  protected policyErrorText(
    key:
      | 'depositPercent'
      | 'holdMinutes'
      | 'cancellationDeadlineHours'
      | 'guestBookingWindowDays'
      | 'memberBookingWindowDays'
      | 'loyaltyMinCompleted'
      | 'loyaltyDepositPercent',
  ): string {
    const lang = this.locale.lang();
    const fieldSignal = this.clubForm[key]();
    const err: PolicyFieldError | undefined = this.policyErrors()[key];
    const isCrossField =
      err?.key === 'admin-settings.club.validation.memberWindowAtLeastGuest' ||
      err?.key === 'admin-settings.club.validation.loyaltyDepositAtMostNormal';
    if (!err) {
      return '';
    }
    if (!fieldSignal.touched() && !this.attempted() && !isCrossField) {
      return '';
    }
    return this.transloco.translate(err.key, err.params ?? {}, lang);
  }

  private textLengthError(
    fieldKey: 'name' | 'address' | 'city' | 'phone' | 'description',
    min: number,
    max: number,
    isRequired: boolean,
  ): string {
    const lang = this.locale.lang();
    const field = this.clubForm[fieldKey]();
    if (!field.touched() && !this.attempted()) {
      return '';
    }
    const trimmed = this.formModel()[fieldKey].trim();
    if (isRequired && !trimmed) {
      return this.transloco.translate('admin-settings.club.validation.required', {}, lang);
    }
    if (isRequired && trimmed.length < min) {
      return this.transloco.translate('admin-settings.club.validation.minLength', { min }, lang);
    }
    if (trimmed.length > max) {
      return this.transloco.translate('admin-settings.club.validation.maxLength', { max }, lang);
    }
    return '';
  }

  private applyClubToForm(club: ClubDetail): void {
    this.formModel.set(toClubFormModel(club));
    this.loyaltyEnabled.set(club.policy.loyaltyEnabled);
  }

  private async loadClub(clubId: string): Promise<void> {
    const seq = ++this.loadSeq;
    this.state.set('loading');
    this.loadError.set(null);
    try {
      const loaded = await this.api.invoke(adminGetClub, { clubId });
      if (seq !== this.loadSeq) {
        return;
      }
      if (!loaded) {
        this.club.set(null);
        this.state.set('empty');
        return;
      }
      this.club.set(loaded);
      this.applyClubToForm(loaded);
      this.attempted.set(false);
      this.saveError.set(null);
      this.state.set('success');
    } catch (error: unknown) {
      if (seq !== this.loadSeq) {
        return;
      }
      this.loadError.set(toSettingsServerError(error));
      this.state.set('error');
    }
  }

  private async submit(): Promise<void> {
    this.attempted.set(true);
    const id = this.clubId();
    if (!id || this.saving()) {
      return;
    }

    const m = this.formModel();
    const name = m.name.trim();
    const address = m.address.trim();
    const city = m.city.trim();
    const description = m.description.trim();
    const phone = m.phone.trim();
    const policy = this.parsedPolicy();
    const policyErrs = this.policyErrors();

    if (
      name.length < 2 ||
      name.length > 120 ||
      address.length < 2 ||
      address.length > 200 ||
      city.length < 2 ||
      city.length > 100 ||
      phone.length > 30 ||
      description.length > 1000 ||
      Object.keys(policyErrs).length > 0 ||
      policy.depositPercent === null ||
      policy.holdMinutes === null ||
      policy.cancellationDeadlineHours === null ||
      policy.guestBookingWindowDays === null ||
      policy.memberBookingWindowDays === null ||
      policy.loyaltyMinCompleted === null ||
      policy.loyaltyDepositPercent === null
    ) {
      focusFirstInvalidControl(this.clubFormEl()?.nativeElement);
      return;
    }

    const body: UpdateClubRequest = {
      name,
      address,
      city,
      description: description || null,
      phone: phone || null,
      policy: {
        depositPercent: policy.depositPercent,
        holdMinutes: policy.holdMinutes,
        cancellationDeadlineHours: policy.cancellationDeadlineHours,
        guestBookingWindowDays: policy.guestBookingWindowDays,
        memberBookingWindowDays: policy.memberBookingWindowDays,
        loyaltyEnabled: policy.loyaltyEnabled,
        loyaltyMinCompleted: policy.loyaltyMinCompleted,
        loyaltyDepositPercent: policy.loyaltyDepositPercent,
      },
    };

    this.saving.set(true);
    this.saveError.set(null);
    try {
      const updated = await this.api.invoke(adminUpdateClub, { clubId: id, body });
      this.club.set(updated);
      this.applyClubToForm(updated);
      this.attempted.set(false);
      this.toast.success(
        this.transloco.translate('admin-settings.club.toasts.saved', {}, this.locale.lang()),
      );
    } catch (error: unknown) {
      this.saveError.set(toSettingsServerError(error));
    } finally {
      this.saving.set(false);
    }
  }
}
