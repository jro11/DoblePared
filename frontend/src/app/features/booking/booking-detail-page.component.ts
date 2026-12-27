import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { combineLatest, firstValueFrom, of, switchMap } from 'rxjs';
import { Api } from '../../api/api';
import { cancelBooking } from '../../api/fn/bookings/cancel-booking';
import { getBooking } from '../../api/fn/bookings/get-booking';
import { Booking } from '../../api/models/booking';
import { isApiError } from '../../core/http/api-error';
import { AppLang, LocaleService } from '../../core/i18n/locale.service';
import { ClubTimePipe } from '../../core/pipes/club-time.pipe';
import { formatMoney, MoneyPipe } from '../../core/pipes/money.pipe';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/ui/toast.service';
import { PlayerLayoutService } from '../../shared/layouts/player-layout/player-layout.service';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  ButtonComponent,
  DialogComponent,
  ErrorStateComponent,
  SkeletonComponent,
  StatusTagComponent,
} from '../../shared/ui';
import {
  buildBookingIcs,
  buildWhatsAppShareUrl,
  formatBookingDateTimeRange,
  triggerIcsDownload,
} from './booking-calendar.util';
import { bookingScheduleQueryParams } from './booking-params.util';
import { BOOKING_CLOCK } from './booking-tokens';
import { resolveCheckoutUrl } from './checkout-url.util';
import { ManageTokenStore } from './manage-token-store.service';

type ViewState = 'loading' | 'noAccess' | 'error' | 'ready';

interface TranslatedKey {
  readonly key: string;
  readonly scope?: string;
}

@Component({
  selector: 'app-booking-detail-page',
  imports: [
    RouterLink,
    TranslocoPipe,
    MoneyPipe,
    ClubTimePipe,
    BackLinkComponent,
    ButtonComponent,
    DialogComponent,
    SkeletonComponent,
    ErrorStateComponent,
    StatusTagComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="court-container pt-4 pb-12">
      @switch (state()) {
        @case ('loading') {
          <div
            class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
          >
            <div data-booking-area="primary" class="min-w-0 space-y-6">
              <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                {{ 'booking.detail.heading' | transloco }}
              </h1>
              <app-skeleton
                variant="line"
                [count]="4"
                [label]="'booking.detail.loading' | transloco"
              />
            </div>

            <aside
              data-booking-area="summary"
              class="min-w-0 border-[3px] border-line bg-surface p-5"
            >
              <app-skeleton
                variant="line"
                [count]="6"
                [label]="'booking.detail.loading' | transloco"
              />
            </aside>
          </div>
        }

        @case ('noAccess') {
          <div class="max-w-xl min-w-0 space-y-5">
            <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
              {{ 'booking.detail.heading' | transloco }}
            </h1>

            <div class="border-2 border-ink bg-surface p-6 space-y-4">
              <h2 class="text-lead text-ink [overflow-wrap:anywhere]">
                {{ 'booking.detail.noAccessHeading' | transloco }}
              </h2>
              <p class="text-body text-muted break-words">
                {{ 'booking.detail.noAccessDescription' | transloco }}
              </p>

              <div class="flex flex-wrap items-center gap-3 pt-1">
                <a
                  routerLink="/arrepentimiento"
                  class="inline-flex min-h-[2.75rem] max-w-full items-center bg-ink px-5 py-2.5 text-body font-bold break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                >
                  {{ 'booking.detail.resendLink' | transloco }}
                </a>
                <a
                  routerLink="/clubes"
                  class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                >
                  {{ 'booking.detail.browseClubs' | transloco }}
                </a>
              </div>
            </div>
          </div>
        }

        @case ('error') {
          <div class="max-w-xl min-w-0 space-y-6">
            <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
              {{ 'booking.detail.heading' | transloco }}
            </h1>
            <app-error-state
              [title]="'booking.detail.errorTitle' | transloco"
              [message]="errorKey() | transloco"
              (retry)="reload()"
            />
          </div>
        }

        @case ('ready') {
          @if (booking(); as current) {
            <app-back-link
              [label]="current.club.name"
              [to]="['/c', current.club.slug]"
              class="mb-4"
            />
            <div
              class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
            >
              <div data-booking-area="primary" class="min-w-0 space-y-6">
                <div class="flex min-w-0 flex-col gap-3">
                  <app-status-tag class="self-start" [bookingStatus]="current.status" />
                  <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                    {{ 'booking.detail.heading' | transloco }}
                  </h1>
                </div>

                @if (current.status === 'PENDING_PAYMENT') {
                  <div class="border-2 border-warn bg-held px-4 py-3.5 text-body text-warn space-y-1 break-words">
                    <p class="font-bold">{{ 'booking.detail.pendingNotice' | transloco }}</p>
                    @if (current.holdExpiresAt) {
                      <p class="text-small font-semibold">
                        {{
                          'booking.detail.pendingExpires'
                            | transloco
                              : {
                                  time:
                                    (current.holdExpiresAt | clubTime: current.club.timezone : 'time'),
                                }
                        }}
                      </p>
                    }
                  </div>
                }

                @if (current.status === 'EXPIRED') {
                  <div class="space-y-3">
                    <p class="border-2 border-line bg-taken px-4 py-3.5 text-body break-words text-ink">
                      {{ 'booking.status.expiredDescription' | transloco }}
                    </p>
                    @if (current.refund; as refund) {
                      <div
                        role="status"
                        class="border-2 px-4 py-3.5 text-body font-semibold break-words"
                        [class.border-turf]="refund.status !== 'FAILED'"
                        [class.bg-turf-tint]="refund.status !== 'FAILED'"
                        [class.text-turf]="refund.status !== 'FAILED'"
                        [class.border-warn]="refund.status === 'FAILED'"
                        [class.bg-held]="refund.status === 'FAILED'"
                        [class.text-warn]="refund.status === 'FAILED'"
                      >
                        {{
                          latePaymentKey(refund.status)
                            | transloco: { amount: (refund.amountCents | money) }
                        }}
                      </div>
                    }
                  </div>
                }

                @if (current.status === 'CANCELLED') {
                  <div class="border-2 border-danger bg-danger-tint px-4 py-3.5 text-body text-danger space-y-1 break-words">
                    <p class="font-bold">{{ cancelledByKey(current) | transloco }}</p>
                  </div>

                  <section
                    class="border-2 border-line bg-surface p-5 space-y-2"
                    [attr.aria-label]="'booking.detail.refundSection' | transloco"
                  >
                    <h2 class="text-small font-bold text-ink uppercase">
                      {{ 'booking.detail.refundSection' | transloco }}
                    </h2>
                    <p class="text-body break-words text-ink">
                      @if (current.refund; as refund) {
                        @if (refund.status === 'SUCCEEDED' && refund.completedAt) {
                          {{
                            'booking.detail.refundSucceededAt'
                              | transloco
                                : {
                                    amount: (refund.amountCents | money),
                                    date:
                                      (refund.completedAt
                                        | clubTime: current.club.timezone : 'datetime'),
                                  }
                          }}
                        } @else if (refund.status === 'SUCCEEDED') {
                          {{
                            'booking.detail.refundSucceeded'
                              | transloco: { amount: (refund.amountCents | money) }
                          }}
                        } @else if (refund.status === 'FAILED') {
                          {{
                            'booking.detail.refundFailed'
                              | transloco: { amount: (refund.amountCents | money) }
                          }}
                        } @else {
                          {{
                            'booking.detail.refundPending'
                              | transloco: { amount: (refund.amountCents | money) }
                          }}
                        }
                      } @else if (current.cancelledBy === 'CUSTOMER' && !isRefundableNow(current)) {
                        {{ 'booking.detail.noRefund' | transloco }}
                      } @else {
                        {{ 'booking.detail.noRefundNeutral' | transloco }}
                      }
                    </p>
                  </section>
                }

                @if (current.status === 'COMPLETED') {
                  <p class="border-2 border-turf bg-turf-tint px-4 py-3.5 text-body font-semibold break-words text-turf">
                    {{ 'booking.detail.completedNotice' | transloco }}
                  </p>
                }

                @if (current.status === 'NO_SHOW') {
                  <p class="border-2 border-danger bg-danger-tint px-4 py-3.5 text-body font-semibold break-words text-danger">
                    {{ 'booking.detail.noShowNotice' | transloco }}
                  </p>
                }

                @if (current.status === 'CONFIRMED') {
                  <section
                    class="border-2 border-line border-l-4 border-l-ink bg-surface px-4 py-3.5"
                    [attr.aria-label]="'booking.detail.policySection' | transloco"
                  >
                    <h2 class="text-small font-bold text-ink uppercase">
                      {{ 'booking.detail.policySection' | transloco }}
                    </h2>
                    <p class="mt-1 text-body break-words text-ink">
                      @if (isRefundableNow(current)) {
                        {{
                          'booking.detail.policyRefundable'
                            | transloco
                              : {
                                  deadline:
                                    (current.refundableUntil
                                      | clubTime: current.club.timezone : 'datetime'),
                                }
                        }}
                      } @else {
                        {{
                          'booking.detail.policyNonRefundable'
                            | transloco
                              : {
                                  deadline:
                                    (current.refundableUntil
                                      | clubTime: current.club.timezone : 'datetime'),
                                }
                        }}
                      }
                    </p>
                  </section>
                }

                <div class="flex flex-wrap items-center gap-3">
                  @if (current.status === 'CONFIRMED') {
                    <app-button variant="primary" (click)="downloadCalendar(current)">
                      {{ 'booking.status.addToCalendar' | transloco }}
                    </app-button>

                    <a
                      [href]="whatsappHref()"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                    >
                      {{ 'booking.status.shareWhatsApp' | transloco }}
                    </a>

                    @if (current.canCancel) {
                      <app-button variant="danger" (click)="openCancelDialog()">
                        {{ 'booking.detail.cancelButton' | transloco }}
                      </app-button>
                    }
                  } @else if (current.status === 'PENDING_PAYMENT') {
                    <a
                      [routerLink]="['/reserva', current.reference, 'estado']"
                      [fragment]="fragmentForNavigation()"
                      class="inline-flex min-h-[3.375rem] max-w-full items-center bg-ink px-6 py-3 text-action break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                    >
                      {{ 'booking.detail.viewStatus' | transloco }}
                    </a>

                    @if (safeCheckoutUrl(current); as checkout) {
                      @if (checkout.kind === 'internal') {
                        <a
                          [routerLink]="checkout.pathname"
                          [queryParams]="checkout.queryParams"
                          class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                        >
                          {{ 'booking.detail.continuePayment' | transloco }}
                        </a>
                      } @else {
                        <a
                          [href]="checkout.href"
                          rel="noopener noreferrer"
                          class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                        >
                          {{ 'booking.detail.continuePayment' | transloco }}
                        </a>
                      }
                    }
                  } @else {
                    <a
                      [routerLink]="['/c', current.club.slug]"
                      [queryParams]="scheduleQueryParams(current)"
                      class="inline-flex min-h-[3.375rem] max-w-full items-center bg-ink px-6 py-3 text-action break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                    >
                      {{ 'booking.detail.bookAgain' | transloco }}
                    </a>
                  }
                </div>
              </div>

              <aside
                data-booking-area="summary"
                class="min-w-0 border-[3px] border-ink bg-surface min-[900px]:sticky min-[900px]:top-6"
              >
                <div class="border-b-2 border-ink bg-court px-5 py-4 text-surface">
                  <p class="text-small font-bold uppercase break-words">
                    {{ 'booking.detail.referenceLabel' | transloco }}: {{ current.reference }}
                  </p>
                  <p class="mt-1 text-hour text-surface">
                    {{ current.startsAt | clubTime: current.club.timezone : 'time' }} –
                    {{ current.endsAt | clubTime: current.club.timezone : 'time' }}
                  </p>
                  <p class="text-lead text-surface break-words">
                    {{ current.startsAt | clubTime: current.club.timezone : 'date' }}
                  </p>
                </div>

                <dl class="grid grid-cols-1 gap-4 p-5">
                  <div class="min-w-0">
                    <dt class="text-small text-muted">{{ 'booking.detail.clubLabel' | transloco }}</dt>
                    <dd class="mt-0.5 text-body font-bold text-ink break-words">
                      {{ current.club.name }}
                    </dd>
                  </div>

                  <div class="min-w-0">
                    <dt class="text-small text-muted">{{ 'booking.detail.courtLabel' | transloco }}</dt>
                    <dd class="mt-0.5 text-body font-bold text-ink break-words">
                      {{ current.court.name }} · {{ 'ui.sports.' + current.court.sport | transloco }}
                      ({{
                        (current.court.indoor ? 'booking.detail.indoor' : 'booking.detail.outdoor')
                          | transloco
                      }})
                    </dd>
                  </div>

                  <div class="min-w-0">
                    <dt class="text-small text-muted">{{ 'booking.detail.playerLabel' | transloco }}</dt>
                    <dd class="mt-0.5 text-body text-ink break-words">{{ current.customerName }}</dd>
                  </div>

                  <div class="min-w-0">
                    <dt class="text-small text-muted">{{ 'booking.detail.addressLabel' | transloco }}</dt>
                    <dd class="mt-0.5 text-body text-ink break-words">
                      <span class="block">{{ current.club.address }}, {{ current.club.city }}</span>
                      <a
                        [href]="mapsUrl(current)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="mt-1 inline-block text-small font-bold text-court underline underline-offset-4 hover:text-court-strong"
                      >
                        {{ 'booking.detail.openMap' | transloco }}
                      </a>
                    </dd>
                  </div>

                  @if (current.club.phone) {
                    <div class="min-w-0">
                      <dt class="text-small text-muted">
                        {{ 'booking.detail.phoneLabel' | transloco }}
                      </dt>
                      <dd class="mt-0.5 text-body text-ink break-words">
                        <a
                          [href]="'tel:' + current.club.phone"
                          class="text-court underline underline-offset-4 hover:text-court-strong"
                        >
                          {{ current.club.phone }}
                        </a>
                      </dd>
                    </div>
                  }
                </dl>

                <div class="border-t-2 border-line px-5 py-4">
                  <h2 class="text-small font-bold text-muted uppercase">
                    {{ 'booking.detail.paymentSection' | transloco }}
                  </h2>
                  <dl class="mt-3 space-y-2.5">
                    <div class="flex flex-wrap items-baseline justify-between gap-2">
                      <dt class="text-small text-muted">
                        {{ depositLabelKey(current) | transloco }}
                      </dt>
                      <dd class="text-price text-ink">
                        {{ current.depositCents | money }}
                      </dd>
                    </div>

                    @if (showsClubBalance(current)) {
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ 'booking.detail.balanceAtClubLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ balanceCents(current) | money }}
                        </dd>
                      </div>
                    }

                    <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-2.5">
                      <dt class="text-small font-semibold text-ink">
                        {{ 'booking.detail.totalPriceLabel' | transloco }}
                      </dt>
                      <dd class="text-price text-ink">
                        {{ current.priceCents | money }}
                      </dd>
                    </div>
                  </dl>
                </div>
              </aside>

              <app-dialog
                [(open)]="cancelDialogOpen"
                [title]="'booking.detail.cancelDialogTitle' | transloco"
                [description]="'booking.detail.cancelDialogDescription' | transloco"
                size="md"
              >
                <div class="space-y-4">
                  <p
                    class="border-2 px-4 py-3.5 text-body font-semibold"
                    [class.border-turf]="isRefundableNow(current)"
                    [class.bg-turf-tint]="isRefundableNow(current)"
                    [class.text-turf]="isRefundableNow(current)"
                    [class.border-warn]="!isRefundableNow(current)"
                    [class.bg-held]="!isRefundableNow(current)"
                    [class.text-warn]="!isRefundableNow(current)"
                  >
                    @if (isRefundableNow(current)) {
                      {{
                        'booking.detail.cancelDialogRefundable'
                          | transloco: { amount: (current.depositCents | money) }
                      }}
                    } @else {
                      {{
                        'booking.detail.cancelDialogNonRefundable'
                          | transloco
                            : {
                                deadline:
                                  (current.refundableUntil
                                    | clubTime: current.club.timezone : 'datetime'),
                                amount: (current.depositCents | money),
                              }
                      }}
                    }
                  </p>

                  @if (cancelErrorMessage(); as cancelErrMsg) {
                    <p
                      role="alert"
                      class="border-2 border-danger bg-danger-tint px-4 py-3 text-small font-semibold text-danger"
                    >
                      {{ cancelErrMsg }}
                    </p>
                  }
                </div>

                <div dialog-footer class="flex flex-wrap items-center justify-end gap-3">
                  <app-button
                    variant="secondary"
                    [disabled]="cancelling()"
                    (click)="closeCancelDialog()"
                  >
                    {{ 'booking.detail.cancelDialogKeep' | transloco }}
                  </app-button>

                  <app-button
                    variant="danger"
                    [busy]="cancelling()"
                    [disabled]="cancelling()"
                    (click)="confirmCancel(current)"
                  >
                    @if (cancelling()) {
                      {{ 'booking.detail.cancelDialogBusy' | transloco }}
                    } @else {
                      {{ 'booking.detail.cancelDialogConfirm' | transloco }}
                    }
                  </app-button>
                </div>
              </app-dialog>
            </div>
          }
        }
      }
    </section>
  `,
})
export class BookingDetailPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly tokenStore = inject(ManageTokenStore);
  private readonly layout = inject(PlayerLayoutService);
  private readonly clock = inject(BOOKING_CLOCK);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<ViewState>('loading');
  protected readonly booking = signal<Booking | null>(null);
  protected readonly cancelDialogOpen = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly errorKey = signal<string>('booking.detail.errorDescription');
  protected readonly cancelError = signal<TranslatedKey | null>(null);

  protected readonly cancelErrorMessage = toSignal(
    toObservable(this.cancelError).pipe(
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

  private readonly whatsappMessage = toSignal(
    combineLatest([toObservable(this.booking), this.transloco.langChanges$]).pipe(
      switchMap(([current, lang]) => {
        if (!current) {
          return of('');
        }
        const dateTime = formatBookingDateTimeRange(current, lang as AppLang);
        return this.transloco.selectTranslate(
          'calendar.whatsappText',
          {
            court: current.court.name,
            club: current.club.name,
            dateTime,
            address: current.club.address,
            city: current.club.city,
          },
          'booking',
        );
      }),
    ),
    { initialValue: '' },
  );

  protected readonly whatsappHref = computed(() => buildWhatsAppShareUrl(this.whatsappMessage()));

  private reference = '';
  private manageToken: string | null = null;
  private tokenCameFromFragment = false;
  private activeNavId = 0;
  private loadId = 0;
  private destroyed = false;

  constructor() {
    this.layout.setHeaderTone('surface');
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.layout.reset();
    });

    combineLatest([this.route.paramMap, this.route.fragment])
      .pipe(takeUntilDestroyed())
      .subscribe(([params, fragment]) => {
        this.reference = params.get('reference')?.trim() ?? '';
        void this.initialize(fragment);
      });
  }

  protected balanceCents(booking: Booking): number {
    return Math.max(0, booking.priceCents - booking.depositCents);
  }

  protected showsClubBalance(booking: Booking): boolean {
    return booking.status !== 'CANCELLED' && booking.status !== 'EXPIRED';
  }

  protected scheduleQueryParams(booking: Booking): Record<string, string> {
    return bookingScheduleQueryParams(booking);
  }

  protected fragmentForNavigation(): string | undefined {
    return this.tokenCameFromFragment && this.manageToken ? this.manageToken : undefined;
  }

  protected safeCheckoutUrl(booking: Booking) {
    return resolveCheckoutUrl(booking.checkoutUrl, booking.reference);
  }

  protected mapsUrl(booking: Booking): string {
    const query = `${booking.club.address}, ${booking.club.city}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  protected isRefundableNow(booking: Booking): boolean {
    const deadlineMs = Date.parse(booking.refundableUntil);
    return !Number.isNaN(deadlineMs) && this.clock.now() <= deadlineMs;
  }

  protected depositLabelKey(booking: Booking): string {
    if (booking.status === 'PENDING_PAYMENT') {
      return 'booking.detail.depositPendingLabel';
    }
    if (booking.refund) {
      if (booking.refund.status === 'SUCCEEDED') {
        return 'booking.detail.depositRefundedLabel';
      }
      if (booking.refund.status === 'PENDING') {
        return 'booking.detail.depositRefundingLabel';
      }
      return 'booking.detail.depositPaidLabel';
    }
    if (booking.status === 'EXPIRED') {
      return 'booking.detail.depositUnpaidLabel';
    }
    if (booking.status === 'CANCELLED') {
      return 'booking.detail.depositNeutralLabel';
    }
    if (booking.depositCents > 0) {
      return 'booking.detail.depositPaidLabel';
    }
    return 'booking.detail.depositNeutralLabel';
  }

  protected cancelledByKey(booking: Booking): string {
    if (booking.cancelledBy === 'CUSTOMER') {
      return 'booking.detail.cancelledByCustomer';
    }
    if (booking.cancelledBy === 'CLUB') {
      return 'booking.detail.cancelledByClub';
    }
    return 'booking.detail.cancelledGeneric';
  }

  protected latePaymentKey(status: 'PENDING' | 'SUCCEEDED' | 'FAILED'): string {
    if (status === 'SUCCEEDED') {
      return 'booking.status.latePaymentRefundSucceeded';
    }
    if (status === 'FAILED') {
      return 'booking.status.latePaymentRefundFailed';
    }
    return 'booking.status.latePaymentRefundPending';
  }

  protected downloadCalendar(booking: Booking): void {
    const lang = this.locale.lang();
    const sport = this.transloco.translate(`ui.sports.${booking.court.sport}`);
    const balance = formatMoney(this.balanceCents(booking));
    const summary = this.transloco.translate(
      'calendar.summary',
      { club: booking.club.name, court: booking.court.name, sport },
      'booking',
    );
    const description = booking.club.phone
      ? this.transloco.translate(
          'calendar.descriptionWithPhone',
          {
            reference: booking.reference,
            club: booking.club.name,
            court: booking.court.name,
            phone: booking.club.phone,
            balance,
          },
          'booking',
        )
      : this.transloco.translate(
          'calendar.description',
          {
            reference: booking.reference,
            club: booking.club.name,
            court: booking.court.name,
            balance,
          },
          'booking',
        );

    const ics = buildBookingIcs(booking, { summary, description }, this.clock.now());
    const filename = lang === 'en' ? `booking-${booking.reference}.ics` : `reserva-${booking.reference}.ics`;
    triggerIcsDownload(this.document, filename, ics);
  }

  protected openCancelDialog(): void {
    this.cancelError.set(null);
    this.cancelDialogOpen.set(true);
  }

  protected closeCancelDialog(): void {
    if (this.cancelling()) {
      return;
    }
    this.cancelDialogOpen.set(false);
    this.cancelError.set(null);
  }

  protected async confirmCancel(current: Booking): Promise<void> {
    if (this.cancelling()) {
      return;
    }
    this.cancelling.set(true);
    this.cancelError.set(null);

    try {
      const updated = await this.api.invoke(cancelBooking, {
        reference: current.reference,
        ...(this.manageToken ? { 'X-Manage-Token': this.manageToken } : {}),
      });
      if (this.destroyed) {
        return;
      }
      this.booking.set(updated);
      this.cancelDialogOpen.set(false);
      const toastMsg = await firstValueFrom(
        this.transloco.selectTranslate('detail.cancelSuccessToast', {}, 'booking'),
      );
      this.toast.success(toastMsg);
    } catch (error: unknown) {
      if (this.destroyed) {
        return;
      }
      if (isApiError(error)) {
        if (error.code === 'NOT_FOUND') {
          this.cancelDialogOpen.set(false);
          this.state.set('noAccess');
          return;
        }
        if (error.code === 'NETWORK_ERROR') {
          this.cancelError.set({ key: 'errors.network' });
        } else {
          this.cancelError.set({ key: error.code, scope: 'errors' });
        }
      } else {
        this.cancelError.set({ key: 'INTERNAL_ERROR', scope: 'errors' });
      }
    } finally {
      this.cancelling.set(false);
    }
  }

  protected reload(): void {
    void this.fetchBooking();
  }

  private async initialize(fragment: string | null): Promise<void> {
    const navId = ++this.activeNavId;
    this.booking.set(null);
    this.cancelDialogOpen.set(false);
    this.cancelError.set(null);

    await this.session.ensureLoaded();
    if (this.destroyed || navId !== this.activeNavId) {
      return;
    }

    const trimmedFragment = fragment?.replace(/^#/, '').trim() ?? '';
    this.tokenCameFromFragment = trimmedFragment.length > 0;
    this.manageToken = this.tokenStore.resolve(this.reference, fragment);

    if (!this.reference || (!this.manageToken && !this.session.authenticated())) {
      this.state.set('noAccess');
      return;
    }

    await this.fetchBooking();
  }

  private async fetchBooking(): Promise<void> {
    const currentLoad = ++this.loadId;
    this.state.set('loading');

    try {
      const loaded = await this.api.invoke(getBooking, {
        reference: this.reference,
        ...(this.manageToken ? { 'X-Manage-Token': this.manageToken } : {}),
      });
      if (this.destroyed || currentLoad !== this.loadId) {
        return;
      }
      this.booking.set(loaded);
      this.state.set('ready');
    } catch (error: unknown) {
      if (this.destroyed || currentLoad !== this.loadId) {
        return;
      }
      if (isApiError(error) && error.code === 'NOT_FOUND') {
        this.state.set('noAccess');
        return;
      }
      this.errorKey.set(
        isApiError(error) && error.code === 'NETWORK_ERROR'
          ? 'errors.network'
          : 'booking.detail.errorDescription',
      );
      this.state.set('error');
    }
  }
}
