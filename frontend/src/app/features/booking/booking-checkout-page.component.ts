import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  email,
  form,
  FormField,
  maxLength,
  minLength,
  required,
  submit,
  validate,
  ValidationError,
  WithOptionalFieldTree,
} from '@angular/forms/signals';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, of, switchMap } from 'rxjs';
import { Api } from '../../api/api';
import { getAvailability } from '../../api/fn/availability/get-availability';
import { createBooking } from '../../api/fn/bookings/create-booking';
import { getClub } from '../../api/fn/clubs/get-club';
import { ClubDetail } from '../../api/models/club-detail';
import { Court } from '../../api/models/court';
import { Slot } from '../../api/models/slot';
import { ApiError, isApiError } from '../../core/http/api-error';
import { LocaleService } from '../../core/i18n/locale.service';
import { ClubTimePipe, formatClubTime } from '../../core/pipes/club-time.pipe';
import { MoneyPipe } from '../../core/pipes/money.pipe';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/ui/toast.service';
import { PlayerLayoutService } from '../../shared/layouts/player-layout/player-layout.service';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  InputDirective,
  SkeletonComponent,
} from '../../shared/ui';
import { BookingDraftService } from './booking-draft.service';
import {
  computeRefundableUntil,
  isValidLocalDate,
  isValidLocalTime,
  matchSlotInAvailability,
  sportToQueryParam,
} from './booking-params.util';
import { BOOKING_CLOCK, BOOKING_NAVIGATION } from './booking-tokens';
import { resolveCheckoutUrl } from './checkout-url.util';
import { ManageTokenStore } from './manage-token-store.service';

type ViewState = 'loading' | 'empty' | 'error' | 'ready';

interface CheckoutCustomerModel {
  name: string;
  email: string;
  phone: string;
}

interface CheckoutSelection {
  readonly clubSlug: string;
  readonly day: string;
  readonly club: ClubDetail;
  readonly court: Court;
  readonly slot: Slot;
}

interface TranslatedKey {
  readonly key: string;
  readonly scope?: string;
}

@Component({
  selector: 'app-booking-checkout-page',
  imports: [
    RouterLink,
    FormField,
    TranslocoPipe,
    MoneyPipe,
    ClubTimePipe,
    BackLinkComponent,
    ButtonComponent,
    FieldComponent,
    InputDirective,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="court-container pt-4 pb-12">
      @if (state() !== 'loading' && backLinkTarget(); as back) {
        <app-back-link
          [label]="'nav.schedule' | transloco"
          [to]="back.to"
          [queryParams]="back.queryParams"
          class="mb-4"
        />
      }
      @switch (state()) {
        @case ('loading') {
          <div
            class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
          >
            <section
              data-booking-area="summary"
              class="min-w-0 border-[3px] border-line bg-surface p-5 min-[900px]:col-start-2 min-[900px]:row-start-1"
            >
              <app-skeleton
                variant="line"
                [count]="4"
                [label]="'booking.checkout.loading' | transloco"
              />
            </section>

            <div
              data-booking-area="primary"
              class="min-w-0 max-w-[27.5rem] min-[900px]:col-start-1 min-[900px]:row-start-1"
            >
              <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                {{ 'booking.checkout.heading' | transloco }}
              </h1>
              <div class="mt-6">
                <app-skeleton
                  variant="line"
                  [count]="5"
                  [label]="'booking.checkout.loading' | transloco"
                />
              </div>
            </div>
          </div>
        }

        @case ('empty') {
          <div class="max-w-[27.5rem] min-w-0">
            <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
              {{ 'booking.checkout.heading' | transloco }}
            </h1>
            <div class="mt-6">
              <app-empty-state
                [title]="'booking.checkout.emptyTitle' | transloco"
                [description]="'booking.checkout.emptyDescription' | transloco"
              >
                <a
                  routerLink="/clubes"
                  class="inline-flex min-h-[2.75rem] max-w-full items-center bg-ink px-5 py-2.5 text-body font-bold break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                >
                  {{ 'booking.checkout.browseClubs' | transloco }}
                </a>
              </app-empty-state>
            </div>
          </div>
        }

        @case ('error') {
          <div class="max-w-[27.5rem] min-w-0">
            <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
              {{ 'booking.checkout.heading' | transloco }}
            </h1>
            <div class="mt-6">
              <app-error-state
                [title]="'booking.checkout.errorTitle' | transloco"
                [message]="loadErrorKey() | transloco"
                (retry)="retryLoad()"
              />
            </div>
          </div>
        }

        @case ('ready') {
          @if (selection(); as sel) {
            <div
              class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
            >
              <aside
                data-booking-area="summary"
                class="min-w-0 border-[3px] border-ink bg-ball p-5 text-ink min-[900px]:sticky min-[900px]:top-6 min-[900px]:col-start-2 min-[900px]:row-start-1"
                [attr.aria-label]="'booking.checkout.summaryRegion' | transloco"
              >
                <div class="space-y-4">
                  <div class="min-w-0 space-y-1">
                    <p class="text-small font-bold tracking-wide text-ink uppercase break-words">
                      {{ sel.club.name }} · {{ 'ui.sports.' + sel.court.sport | transloco }}
                    </p>
                    <p class="text-lead text-ink break-words">
                      {{ sel.court.name }} ·
                      {{ sel.slot.startsAt | clubTime: sel.club.timezone : 'datetime' }} –
                      {{ sel.slot.endsAt | clubTime: sel.club.timezone : 'time' }}
                    </p>
                  </div>

                  <dl class="space-y-3 border-t-2 border-ink pt-4">
                    <div class="min-w-0">
                      <dt class="text-small font-semibold text-ink">
                        {{ 'booking.checkout.payNowLabel' | transloco }}
                      </dt>
                      <dd class="mt-0.5 text-hour text-ink">
                        {{ sel.slot.depositCents | money }}
                      </dd>
                    </div>

                    <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-ink/25 pt-3">
                      <dt class="text-small font-semibold text-ink">
                        {{ 'booking.checkout.payAtClubLabel' | transloco }}
                      </dt>
                      <dd class="text-price text-ink">
                        {{ balanceCents() | money }}
                      </dd>
                    </div>

                    <div class="flex flex-wrap items-baseline justify-between gap-2">
                      <dt class="text-small font-semibold text-ink">
                        {{ 'booking.checkout.totalPriceLabel' | transloco }}
                      </dt>
                      <dd class="text-price text-ink">
                        {{ sel.slot.priceCents | money }}
                      </dd>
                    </div>
                  </dl>
                </div>
              </aside>

              <div
                data-booking-area="primary"
                class="min-w-0 max-w-[27.5rem] min-[900px]:col-start-1 min-[900px]:row-start-1"
              >
                <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                  {{ 'booking.checkout.heading' | transloco }}
                </h1>

                <form
                  novalidate
                  class="mt-6 flex flex-col gap-5"
                  (submit)="onSubmit($event)"
                >
                  <app-field
                    [label]="'booking.checkout.nameLabel' | transloco"
                    [required]="true"
                    [error]="nameErrorKey() ? (nameErrorKey() | transloco) : ''"
                  >
                    <input
                      appInput
                      type="text"
                      autocomplete="name"
                      [attr.placeholder]="'booking.checkout.namePlaceholder' | transloco"
                      [formField]="customerForm.name"
                      (input)="onFieldInput()"
                    />
                  </app-field>

                  <app-field
                    [label]="'booking.checkout.emailLabel' | transloco"
                    [required]="true"
                    [help]="'booking.checkout.emailHelp' | transloco"
                    [error]="emailErrorKey() ? (emailErrorKey() | transloco) : ''"
                  >
                    <input
                      appInput
                      type="email"
                      autocomplete="email"
                      inputmode="email"
                      [attr.placeholder]="'booking.checkout.emailPlaceholder' | transloco"
                      [formField]="customerForm.email"
                      (input)="onFieldInput()"
                    />
                  </app-field>

                  <app-field
                    [label]="'booking.checkout.phoneLabel' | transloco"
                    [required]="true"
                    [help]="'booking.checkout.phoneHelp' | transloco"
                    [error]="phoneErrorKey() ? (phoneErrorKey() | transloco) : ''"
                  >
                    <input
                      appInput
                      type="tel"
                      autocomplete="tel"
                      inputmode="tel"
                      [attr.placeholder]="'booking.checkout.phonePlaceholder' | transloco"
                      [formField]="customerForm.phone"
                      (input)="onFieldInput()"
                    />
                  </app-field>

                  <section
                    class="border-2 border-line border-l-4 border-l-ink bg-surface px-4 py-3.5"
                    [attr.aria-label]="'booking.checkout.policyHeading' | transloco"
                  >
                    <h2 class="text-small font-bold text-ink">
                      {{ 'booking.checkout.policyHeading' | transloco }}
                    </h2>
                    <p class="mt-1 text-body text-ink">
                      @if (refundableDeadlineText(); as deadline) {
                        {{ 'booking.checkout.policyRefundable' | transloco: { deadline } }}
                      } @else {
                        {{ 'booking.checkout.policyNonRefundable' | transloco }}
                      }
                    </p>
                  </section>

                  <div class="flex flex-col gap-3">
                    @if (submitErrorMessage(); as submitErrMsg) {
                      <div
                        role="alert"
                        class="border-2 border-danger border-l-4 bg-danger-tint px-4 py-3 text-small font-semibold text-danger"
                      >
                        {{ submitErrMsg }}
                      </div>
                    }

                    <app-button
                      type="submit"
                      variant="primary"
                      [fullWidth]="true"
                      [busy]="submitting()"
                      [disabled]="submitting()"
                    >
                      @if (submitting()) {
                        {{ 'booking.checkout.payingButton' | transloco }}
                      } @else {
                        {{
                          'booking.checkout.payButton'
                            | transloco: { deposit: (sel.slot.depositCents | money) }
                        }}
                      }
                    </app-button>
                  </div>
                </form>
              </div>
            </div>
          }
        }
      }
    </div>
  `,
})
export class BookingCheckoutPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly draftService = inject(BookingDraftService);
  private readonly tokenStore = inject(ManageTokenStore);
  private readonly layout = inject(PlayerLayoutService);
  private readonly clock = inject(BOOKING_CLOCK);
  private readonly navigation = inject(BOOKING_NAVIGATION);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<ViewState>('loading');
  protected readonly selection = signal<CheckoutSelection | null>(null);
  private readonly requestedClubSlug = signal('');
  private readonly requestedDay = signal('');
  protected readonly submitting = signal(false);

  protected readonly backLinkTarget = computed(() => {
    const sel = this.selection();
    if (sel) {
      return {
        to: ['/c', sel.clubSlug] as readonly string[],
        queryParams: { dia: sel.day, deporte: sportToQueryParam(sel.court.sport) },
      };
    }
    const slug = this.requestedClubSlug();
    if (!slug) {
      return null;
    }
    const day = this.requestedDay();
    return {
      to: ['/c', slug] as readonly string[],
      queryParams: isValidLocalDate(day) ? { dia: day } : null,
    };
  });
  protected readonly loadErrorKey = signal<string>('booking.checkout.errorDescription');
  protected readonly submitError = signal<TranslatedKey | null>(null);
  protected readonly submitErrorMessage = toSignal(
    toObservable(this.submitError).pipe(
      switchMap((err) => {
        if (!err) {
          return of('');
        }
        return err.scope
          ? this.transloco.selectTranslate(err.key, {}, err.scope)
          : this.transloco.selectTranslate(err.key);
      }),
    ),
    { initialValue: '' },
  );

  protected readonly customerModel = signal<CheckoutCustomerModel>({
    name: '',
    email: '',
    phone: '',
  });

  protected readonly customerForm = form(this.customerModel, (path) => {
    required(path.name);
    validate(path.name, ({ value }) => {
      const trimmed = value().trim();
      if (value().length > 0 && trimmed.length === 0) {
        return { kind: 'required' };
      }
      if (trimmed.length > 0 && trimmed.length < 2) {
        return { kind: 'minLength' };
      }
      return undefined;
    });
    minLength(path.name, 2);
    maxLength(path.name, 120);

    required(path.email);
    email(path.email);
    maxLength(path.email, 254);

    required(path.phone);
    validate(path.phone, ({ value }) => {
      const trimmed = value().trim();
      if (value().length > 0 && trimmed.length === 0) {
        return { kind: 'required' };
      }
      if (trimmed.length > 0 && trimmed.length < 6) {
        return { kind: 'minLength' };
      }
      return undefined;
    });
    minLength(path.phone, 6);
    maxLength(path.phone, 30);
  });

  private lastParams: ParamMap | null = null;
  private loadRequestId = 0;
  private userEdited = false;
  private prefilledFromSession = false;

  private readonly onPageShow = (event: Event): void => {
    if ((event as PageTransitionEvent).persisted) {
      this.submitting.set(false);
    }
  };

  protected readonly balanceCents = computed(() => {
    const sel = this.selection();
    if (!sel) {
      return 0;
    }
    return Math.max(0, sel.slot.priceCents - sel.slot.depositCents);
  });

  protected readonly refundableDeadlineText = computed(() => {
    const lang = this.locale.lang();
    const sel = this.selection();
    if (!sel) {
      return null;
    }
    const deadline = computeRefundableUntil(
      sel.slot.startsAt,
      sel.club.policy.cancellationDeadlineHours,
    );
    if (!deadline || this.clock.now() > deadline.getTime()) {
      return null;
    }
    return formatClubTime(deadline, sel.club.timezone, 'datetime', lang);
  });

  protected readonly nameErrorKey = computed(() => {
    const field = this.customerForm.name();
    if (!field.touched() || !field.invalid()) {
      return '';
    }
    return this.resolveFieldErrorKey('name', field.errors());
  });

  protected readonly emailErrorKey = computed(() => {
    const field = this.customerForm.email();
    if (!field.touched() || !field.invalid()) {
      return '';
    }
    return this.resolveFieldErrorKey('email', field.errors());
  });

  protected readonly phoneErrorKey = computed(() => {
    const field = this.customerForm.phone();
    if (!field.touched() || !field.invalid()) {
      return '';
    }
    return this.resolveFieldErrorKey('phone', field.errors());
  });

  constructor() {
    this.layout.setHeaderTone('surface');
    const win = this.document.defaultView;
    win?.addEventListener('pageshow', this.onPageShow);
    this.destroyRef.onDestroy(() => {
      win?.removeEventListener('pageshow', this.onPageShow);
      this.layout.reset();
    });

    const draft = this.draftService.getDraft();
    if (draft) {
      this.customerModel.set({
        name: draft.name,
        email: draft.email,
        phone: draft.phone,
      });
      this.userEdited = true;
    }

    effect(() => {
      const user = this.session.user();
      if (!user || this.userEdited || this.prefilledFromSession) {
        return;
      }
      this.prefilledFromSession = true;
      this.customerModel.set({
        name: user.fullName ?? '',
        email: user.email ?? '',
        phone: user.phone ?? '',
      });
    });

    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      this.lastParams = params;
      void this.loadSelection(params);
    });
  }

  protected sportParam(court: Court): string {
    return sportToQueryParam(court.sport);
  }

  protected onFieldInput(): void {
    this.userEdited = true;
    this.submitError.set(null);
    this.draftService.saveDraft(this.customerModel());
  }

  protected retryLoad(): void {
    if (this.lastParams) {
      void this.loadSelection(this.lastParams);
    }
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.submitting() || !this.selection()) {
      return;
    }

    void submit(this.customerForm, {
      action: async (fieldTree) => this.executeBookingSubmission(fieldTree),
    });
  }

  private async executeBookingSubmission(
    fieldTree: typeof this.customerForm,
  ): Promise<WithOptionalFieldTree<ValidationError>[] | undefined> {
    const sel = this.selection();
    if (!sel || this.submitting()) {
      return undefined;
    }

    this.submitting.set(true);
    this.submitError.set(null);

    const model = this.customerModel();
    const trimmed = {
      name: model.name.trim(),
      email: model.email.trim(),
      phone: model.phone.trim(),
    };
    this.draftService.saveDraft(trimmed);

    const idempotencyKey = this.draftService.getOrCreateKey({
      clubSlug: sel.clubSlug,
      courtId: sel.court.id,
      startsAt: sel.slot.startsAt,
      name: trimmed.name,
      email: trimmed.email,
      phone: trimmed.phone,
    });

    let keepBusyWhileLeaving = false;

    try {
      const created = await this.api.invoke(createBooking, {
        slug: sel.clubSlug,
        'Idempotency-Key': idempotencyKey,
        body: {
          courtId: sel.court.id,
          startsAt: sel.slot.startsAt,
          customer: trimmed,
          locale: this.locale.lang(),
        },
      });

      const resolvedUrl = resolveCheckoutUrl(created.checkoutUrl, created.reference);
      if (!resolvedUrl) {
        this.draftService.resetKey();
        this.submitError.set({ key: 'checkout.invalidCheckoutUrl', scope: 'booking' });
        return undefined;
      }

      this.tokenStore.save(created.reference, created.manageToken);
      this.draftService.resetKey();

      if (resolvedUrl.kind === 'internal') {
        const navigated = await this.router.navigateByUrl(resolvedUrl.url);
        keepBusyWhileLeaving = navigated;
      } else {
        keepBusyWhileLeaving = true;
        this.navigation.goToExternal(resolvedUrl.href);
      }
      return undefined;
    } catch (error: unknown) {
      return this.handleSubmitError(error, sel, fieldTree);
    } finally {
      if (!keepBusyWhileLeaving) {
        this.submitting.set(false);
      }
    }
  }

  private async handleSubmitError(
    error: unknown,
    sel: CheckoutSelection,
    fieldTree: typeof this.customerForm,
  ): Promise<WithOptionalFieldTree<ValidationError>[] | undefined> {
    if (!isApiError(error)) {
      this.submitError.set({ key: 'INTERNAL_ERROR', scope: 'errors' });
      return undefined;
    }

    if (
      error.code === 'SLOT_TAKEN' ||
      error.code === 'SLOT_NOT_BOOKABLE' ||
      error.code === 'OUTSIDE_BOOKING_WINDOW'
    ) {
      this.draftService.resetKey();
      this.toast.warning(await this.translateErrorCodeAsync(error));
      await this.router.navigate(['/c', sel.clubSlug], {
        queryParams: {
          dia: sel.day,
          deporte: sportToQueryParam(sel.court.sport),
        },
        replaceUrl: true,
      });
      return undefined;
    }

    if (error.code === 'RATE_LIMITED') {
      this.submitError.set({ key: 'checkout.rateLimited', scope: 'booking' });
      return undefined;
    }

    if (error.code === 'PAYMENT_PROVIDER_UNAVAILABLE' || error.code === 'CONFLICT') {
      this.draftService.resetKey();
      this.submitError.set({ key: error.code, scope: 'errors' });
      return undefined;
    }

    if (error.code === 'VALIDATION_FAILED') {
      this.draftService.resetKey();
      const mappedErrors = this.mapServerFieldErrors(error, fieldTree);
      this.submitError.set({ key: 'VALIDATION_FAILED', scope: 'errors' });
      return mappedErrors.length > 0 ? mappedErrors : undefined;
    }

    if (error.code === 'NETWORK_ERROR') {
      this.submitError.set({ key: 'errors.network' });
      return undefined;
    }

    this.submitError.set({ key: error.code, scope: 'errors' });
    return undefined;
  }

  private mapServerFieldErrors(
    error: ApiError,
    fieldTree: typeof this.customerForm,
  ): WithOptionalFieldTree<ValidationError>[] {
    const result: WithOptionalFieldTree<ValidationError>[] = [];

    for (const item of error.fieldErrors) {
      const normalized = item.field.replace(/^customer\./, '');
      const kind = this.mapServerConstraintCode(item.code);
      if (normalized === 'name') {
        result.push({ fieldTree: fieldTree.name, kind });
      } else if (normalized === 'email') {
        result.push({ fieldTree: fieldTree.email, kind });
      } else if (normalized === 'phone') {
        result.push({ fieldTree: fieldTree.phone, kind });
      }
    }

    return result;
  }

  private mapServerConstraintCode(code: string): string {
    const lower = code.toLowerCase();
    if (lower.includes('blank') || lower.includes('empty') || lower.includes('null')) {
      return 'required';
    }
    if (lower.includes('email')) {
      return 'email';
    }
    if (lower.includes('size') || lower.includes('length')) {
      return 'minLength';
    }
    return 'server';
  }

  private async loadSelection(params: ParamMap): Promise<void> {
    const clubSlug = params.get('club')?.trim() ?? '';
    const day = params.get('dia')?.trim() ?? '';
    const courtId = params.get('cancha')?.trim() ?? '';
    const hour = params.get('hora')?.trim() ?? '';
    this.requestedClubSlug.set(clubSlug);
    this.requestedDay.set(day);

    if (!clubSlug) {
      this.selection.set(null);
      this.state.set('empty');
      return;
    }

    if (!isValidLocalDate(day) || !courtId || !isValidLocalTime(hour)) {
      this.toast.warning(await this.translateAsync('checkout.slotUnavailableToast', 'booking'));
      await this.router.navigate(['/c', clubSlug], {
        queryParams: isValidLocalDate(day) ? { dia: day } : {},
        replaceUrl: true,
      });
      return;
    }

    const requestId = ++this.loadRequestId;
    this.state.set('loading');
    this.submitError.set(null);

    try {
      const [club, availability] = await Promise.all([
        this.api.invoke(getClub, { slug: clubSlug }),
        this.api.invoke(getAvailability, { slug: clubSlug, date: day }),
      ]);

      if (requestId !== this.loadRequestId) {
        return;
      }

      const matched = matchSlotInAvailability(availability, club.timezone, courtId, hour);
      if (!availability.open || day > availability.lastBookableDate) {
        const message =
          day > availability.lastBookableDate
            ? await this.translateAsync('OUTSIDE_BOOKING_WINDOW', 'errors')
            : await this.translateAsync('checkout.slotUnavailableToast', 'booking');
        this.toast.warning(message);
        await this.router.navigate(['/c', clubSlug], {
          queryParams: {
            dia: day,
            ...(matched ? { deporte: sportToQueryParam(matched.court.sport) } : {}),
          },
          replaceUrl: true,
        });
        return;
      }

      if (!matched || matched.slot.status !== 'AVAILABLE') {
        const fallbackCourt = club.courts.find((c) => c.id === courtId);
        const sport = matched?.court.sport ?? fallbackCourt?.sport;
        this.toast.warning(await this.translateAsync('checkout.slotUnavailableToast', 'booking'));
        await this.router.navigate(['/c', clubSlug], {
          queryParams: {
            dia: day,
            ...(sport ? { deporte: sportToQueryParam(sport) } : {}),
          },
          replaceUrl: true,
        });
        return;
      }

      this.selection.set({
        clubSlug,
        day,
        club,
        court: matched.court,
        slot: matched.slot,
      });
      this.state.set('ready');
    } catch (error: unknown) {
      if (requestId !== this.loadRequestId) {
        return;
      }
      if (isApiError(error) && error.code === 'NOT_FOUND') {
        await this.router.navigate(['/c', clubSlug], {
          queryParams: { dia: day },
        });
        return;
      }
      this.loadErrorKey.set(
        isApiError(error) && error.code === 'NETWORK_ERROR'
          ? 'errors.network'
          : 'booking.checkout.errorDescription',
      );
      this.state.set('error');
    }
  }

  private resolveFieldErrorKey(
    fieldName: 'name' | 'email' | 'phone',
    errors: readonly { readonly kind: string }[],
  ): string {
    const first = errors[0];
    if (!first) {
      return '';
    }

    const kind = first.kind;
    if (fieldName === 'name') {
      if (kind === 'required') {
        return 'booking.checkout.validation.nameRequired';
      }
      if (kind === 'minLength') {
        return 'booking.checkout.validation.nameTooShort';
      }
      if (kind === 'maxLength') {
        return 'booking.checkout.validation.nameTooLong';
      }
    }

    if (fieldName === 'email') {
      if (kind === 'required') {
        return 'booking.checkout.validation.emailRequired';
      }
      if (kind === 'email') {
        return 'booking.checkout.validation.emailInvalid';
      }
      if (kind === 'maxLength') {
        return 'booking.checkout.validation.emailTooLong';
      }
    }

    if (fieldName === 'phone') {
      if (kind === 'required') {
        return 'booking.checkout.validation.phoneRequired';
      }
      if (kind === 'minLength') {
        return 'booking.checkout.validation.phoneTooShort';
      }
      if (kind === 'maxLength') {
        return 'booking.checkout.validation.phoneTooLong';
      }
    }

    return 'booking.checkout.validation.genericInvalid';
  }

  private translateAsync(key: string, scope?: string): Promise<string> {
    const stream$ = scope
      ? this.transloco.selectTranslate(key, {}, scope)
      : this.transloco.selectTranslate(key);
    return firstValueFrom(stream$);
  }

  private translateErrorCodeAsync(error: ApiError): Promise<string> {
    if (error.code === 'NETWORK_ERROR') {
      return this.translateAsync('errors.network');
    }
    return this.translateAsync(error.code, 'errors');
  }
}
