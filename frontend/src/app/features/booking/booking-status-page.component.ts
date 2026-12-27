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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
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
import {
  ButtonComponent,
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
import { bookingScheduleQueryParams, formatRemainingDuration } from './booking-params.util';
import { BOOKING_CLOCK } from './booking-tokens';
import { resolveCheckoutUrl } from './checkout-url.util';
import { ManageTokenStore } from './manage-token-store.service';

type ViewState = 'loading' | 'noAccess' | 'error' | 'ready';

interface TranslatedKey {
  readonly key: string;
  readonly scope?: string;
}

const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 60_000;
const COUNTDOWN_TICK_MS = 1_000;

@Component({
  selector: 'app-booking-status-page',
  imports: [
    RouterLink,
    TranslocoPipe,
    MoneyPipe,
    ClubTimePipe,
    ButtonComponent,
    SkeletonComponent,
    ErrorStateComponent,
    StatusTagComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .confirmed-lines path,
    .confirmed-lines rect,
    .confirmed-lines circle {
      stroke-dasharray: 1;
      stroke-dashoffset: 0;
      animation: draw-court-lines 900ms cubic-bezier(0.2, 0, 0, 1) 1 forwards;
    }

    @keyframes draw-court-lines {
      from {
        stroke-dashoffset: 1;
      }
      to {
        stroke-dashoffset: 0;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .confirmed-lines path,
      .confirmed-lines rect,
      .confirmed-lines circle {
        stroke-dasharray: none;
        stroke-dashoffset: 0;
        animation: none !important;
      }
    }
  `,
  template: `
    @switch (state()) {
      @case ('loading') {
        <section class="court-container py-8 pb-12">
          <div
            class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
          >
            <div data-booking-area="primary" class="min-w-0 space-y-6">
              <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                {{ 'booking.status.heading' | transloco }}
              </h1>
              <app-skeleton
                variant="line"
                [count]="4"
                [label]="'booking.status.loading' | transloco"
              />
            </div>

            <aside
              data-booking-area="summary"
              class="min-w-0 border-[3px] border-line bg-surface p-5"
            >
              <app-skeleton
                variant="line"
                [count]="4"
                [label]="'booking.status.loading' | transloco"
              />
            </aside>
          </div>
        </section>
      }

      @case ('noAccess') {
        <section class="court-container py-8 pb-12">
          <div class="max-w-xl min-w-0 space-y-5">
            <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
              {{ 'booking.status.heading' | transloco }}
            </h1>

            <div class="border-2 border-ink bg-surface p-6 space-y-4">
              <h2 class="text-lead text-ink [overflow-wrap:anywhere]">
                {{ 'booking.status.noAccessHeading' | transloco }}
              </h2>
              <p class="text-body text-muted break-words">
                {{ 'booking.status.noAccessDescription' | transloco }}
              </p>

              <div class="flex flex-wrap items-center gap-3 pt-1">
                <a
                  routerLink="/arrepentimiento"
                  class="inline-flex min-h-[2.75rem] max-w-full items-center bg-ink px-5 py-2.5 text-body font-bold break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                >
                  {{ 'booking.status.resendLink' | transloco }}
                </a>
                <a
                  routerLink="/clubes"
                  class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                >
                  {{ 'booking.status.browseClubs' | transloco }}
                </a>
              </div>
            </div>
          </div>
        </section>
      }

      @case ('error') {
        <section class="court-container py-8 pb-12">
          <div class="max-w-xl min-w-0 space-y-6">
            <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
              {{ 'booking.status.heading' | transloco }}
            </h1>
            <app-error-state
              [title]="'booking.status.errorTitle' | transloco"
              [message]="errorKey() | transloco"
              (retry)="checkAgain()"
            />
          </div>
        </section>
      }

      @case ('ready') {
        @if (booking(); as current) {
          @switch (current.status) {
            @case ('CONFIRMED') {
              <section
                data-focus-surface="dark"
                class="relative overflow-hidden bg-court text-surface"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 960 360"
                  preserveAspectRatio="xMidYMid slice"
                  class="confirmed-lines pointer-events-none absolute inset-0 h-full w-full opacity-25"
                  fill="none"
                >
                  @switch (current.court.sport) {
                    @case ('FOOTBALL_5') {
                      <g stroke="#FFFFFF" stroke-width="5">
                        <rect pathLength="1" x="40" y="30" width="880" height="300" />
                        <path pathLength="1" d="M480 30V330" />
                        <circle pathLength="1" cx="480" cy="180" r="64" />
                        <path pathLength="1" d="M40 95H150V265H40M920 95H810V265H920" />
                      </g>
                    }
                    @case ('TENNIS') {
                      <g stroke="#FFFFFF" stroke-width="5">
                        <rect pathLength="1" x="40" y="34" width="880" height="292" />
                        <path pathLength="1" d="M40 78H920M40 282H920M260 78V282M700 78V282M260 180H700" />
                        <path pathLength="1" d="M480 20V340" stroke-width="8" />
                      </g>
                    }
                    @default {
                      <g stroke="#FFFFFF" stroke-width="5">
                        <rect pathLength="1" x="40" y="30" width="880" height="300" />
                        <path pathLength="1" d="M180 30V330M780 30V330M180 180H780" />
                        <path pathLength="1" d="M480 18V342" stroke-width="8" />
                      </g>
                    }
                  }
                </svg>

                <div class="court-container relative z-10 py-10 sm:py-12">
                  <div class="max-w-2xl min-w-0 space-y-4">
                    <span
                      class="inline-flex max-w-full items-center border-2 border-surface bg-surface px-3 py-1 text-small font-extrabold text-court uppercase"
                    >
                      {{ 'booking.status.confirmedBadge' | transloco }}
                    </span>

                    <h1 class="text-hero text-surface max-w-full min-w-0 [overflow-wrap:anywhere]">
                      {{ 'booking.status.confirmedHeading' | transloco }}
                    </h1>

                    <p class="text-hero text-surface max-w-full min-w-0 [overflow-wrap:anywhere]">
                      {{ current.startsAt | clubTime: current.club.timezone : 'time' }}
                    </p>

                    <div class="space-y-1 border-t-[4px] border-surface pt-4">
                      <p class="text-lead text-surface">
                        {{ current.startsAt | clubTime: current.club.timezone : 'date' }} ·
                        {{ current.startsAt | clubTime: current.club.timezone : 'time' }} –
                        {{ current.endsAt | clubTime: current.club.timezone : 'time' }}
                      </p>
                      <p class="text-body font-semibold text-surface">
                        {{ current.club.name }} · {{ current.court.name }} ({{
                          'ui.sports.' + current.court.sport | transloco
                        }})
                      </p>
                      <p class="text-small text-surface">
                        {{ current.club.address }}, {{ current.club.city }} ·
                        {{
                          'booking.status.confirmedReference'
                            | transloco: { reference: current.reference }
                        }}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              <section class="court-container py-8 pb-12">
                <div
                  class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
                >
                  <div data-booking-area="primary" class="min-w-0 space-y-6">
                    <p class="border-l-4 border-ink bg-taken px-4 py-3 text-body break-words text-ink">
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

                    <div class="flex flex-wrap items-center gap-3">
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

                      <a
                        [routerLink]="['/reserva', current.reference]"
                        [fragment]="fragmentForNavigation()"
                        class="inline-flex min-h-[2.75rem] max-w-full items-center px-2 text-body font-bold break-words text-court underline decoration-2 underline-offset-4 hover:text-court-strong"
                      >
                        {{
                          (current.canCancel
                            ? 'booking.status.viewBooking'
                            : 'booking.status.viewDetails') | transloco
                        }}
                      </a>
                    </div>

                    @if (!session.authenticated()) {
                      <aside class="border-2 border-line bg-surface p-5 space-y-3">
                        <h2 class="text-lead text-ink">
                          {{ 'booking.status.createAccountTitle' | transloco }}
                        </h2>
                        <p class="text-body text-muted">
                          {{ 'booking.status.createAccountDescription' | transloco }}
                        </p>
                        <a
                          routerLink="/crear-cuenta"
                          class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-ink hover:text-surface"
                        >
                          {{ 'booking.status.createAccountAction' | transloco }}
                        </a>
                      </aside>
                    }
                  </div>

                  <aside
                    data-booking-area="summary"
                    class="min-w-0 border-[3px] border-ink bg-surface p-5 space-y-4 min-[900px]:sticky min-[900px]:top-6"
                  >
                    <div class="space-y-1">
                      <p class="text-small font-bold text-muted uppercase">
                        {{
                          'booking.status.confirmedReference'
                            | transloco: { reference: current.reference }
                        }}
                      </p>
                      <p class="text-lead text-ink break-words">
                        {{ current.club.name }} · {{ current.court.name }}
                      </p>
                      <p class="text-body text-ink break-words">
                        {{ current.startsAt | clubTime: current.club.timezone : 'datetime' }} –
                        {{ current.endsAt | clubTime: current.club.timezone : 'time' }}
                      </p>
                    </div>

                    <dl class="space-y-3 border-t-2 border-line pt-4">
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ 'booking.detail.depositPaidLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.depositCents | money }}
                        </dd>
                      </div>
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ 'booking.detail.balanceAtClubLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ balanceCents(current) | money }}
                        </dd>
                      </div>
                      <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
                        <dt class="text-small font-semibold text-ink">
                          {{ 'booking.detail.totalPriceLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.priceCents | money }}
                        </dd>
                      </div>
                    </dl>
                  </aside>
                </div>
              </section>
            }

            @case ('PENDING_PAYMENT') {
              <section class="court-container py-8 pb-12">
                <div
                  class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
                >
                  <div data-booking-area="primary" class="min-w-0 space-y-6">
                    <div class="flex min-w-0 flex-col gap-3">
                      <app-status-tag class="self-start" bookingStatus="PENDING_PAYMENT" />

                      <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                        @if (pollingTimedOut()) {
                          {{ 'booking.status.pendingSlowHeading' | transloco }}
                        } @else {
                          {{ 'booking.status.pendingHeading' | transloco }}
                        }
                      </h1>

                      <p role="status" aria-live="polite" class="text-body text-muted break-words">
                        @if (pollingTimedOut()) {
                          {{ 'booking.status.pendingSlowDescription' | transloco }}
                        } @else {
                          {{ 'booking.status.pendingDescription' | transloco }}
                        }
                      </p>

                      @if (holdRemainingLabel(); as remaining) {
                        <p class="border-2 border-warn bg-held px-4 py-3 text-body font-bold break-words text-warn">
                          {{ 'booking.status.pendingTimeLeft' | transloco: { time: remaining } }}
                        </p>
                      }
                    </div>

                    <div class="flex flex-wrap items-center gap-3">
                      @if (pollingTimedOut()) {
                        <app-button variant="primary" [busy]="checking()" [disabled]="cancelling()" (click)="checkAgain()">
                          {{ 'booking.status.checkAgain' | transloco }}
                        </app-button>
                      }

                      @if (safeCheckoutUrl(current); as checkout) {
                        @if (checkout.kind === 'internal') {
                          <a
                            [routerLink]="checkout.pathname"
                            [queryParams]="checkout.queryParams"
                            class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                          >
                            {{ 'booking.status.continuePayment' | transloco }}
                          </a>
                        } @else {
                          <a
                            [href]="checkout.href"
                            rel="noopener noreferrer"
                            class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                          >
                            {{ 'booking.status.continuePayment' | transloco }}
                          </a>
                        }
                      }
                    </div>

                    <div class="space-y-2 border-t-2 border-line pt-5">
                      @if (cancelErrorMessage(); as cancelErr) {
                        <p
                          role="alert"
                          class="border-2 border-danger bg-danger-tint px-4 py-3 text-small font-semibold text-danger"
                        >
                          {{ cancelErr }}
                        </p>
                      }

                      <app-button
                        variant="secondary"
                        [busy]="cancelling()"
                        [disabled]="cancelling()"
                        (click)="cancelPending(current)"
                      >
                        {{
                          (cancelling()
                            ? 'booking.status.cancellingAndChoosing'
                            : 'booking.status.cancelAndChooseAnother') | transloco
                        }}
                      </app-button>

                      <p class="text-small text-muted break-words">
                        {{ 'booking.status.cancelRefundReassurance' | transloco }}
                      </p>
                    </div>
                  </div>

                  <aside
                    data-booking-area="summary"
                    class="min-w-0 border-[3px] border-ink bg-surface p-5 space-y-4 min-[900px]:sticky min-[900px]:top-6"
                  >
                    <div class="space-y-1">
                      <p class="text-lead text-ink break-words">
                        {{ current.club.name }} · {{ current.court.name }}
                      </p>
                      <p class="text-body text-ink break-words">
                        {{ current.startsAt | clubTime: current.club.timezone : 'datetime' }} –
                        {{ current.endsAt | clubTime: current.club.timezone : 'time' }}
                      </p>
                    </div>

                    <dl class="space-y-2 border-t-2 border-line pt-4">
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ 'booking.detail.depositPendingLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.depositCents | money }}
                        </dd>
                      </div>
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ 'booking.detail.balanceAtClubLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ balanceCents(current) | money }}
                        </dd>
                      </div>
                      <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-2">
                        <dt class="text-small font-semibold text-ink">
                          {{ 'booking.detail.totalPriceLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.priceCents | money }}
                        </dd>
                      </div>
                    </dl>
                  </aside>
                </div>
              </section>
            }

            @case ('EXPIRED') {
              <section class="court-container py-8 pb-12">
                <div
                  class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
                >
                  <div data-booking-area="primary" class="min-w-0 space-y-6">
                    <div class="flex min-w-0 flex-col gap-3">
                      <app-status-tag class="self-start" bookingStatus="EXPIRED" />
                      <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                        {{ 'booking.status.expiredHeading' | transloco }}
                      </h1>
                      <p class="text-body text-muted break-words">
                        {{ 'booking.status.expiredDescription' | transloco }}
                      </p>
                    </div>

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

                    <div class="flex flex-wrap items-center gap-3">
                      <a
                        [routerLink]="['/c', current.club.slug]"
                        [queryParams]="scheduleQueryParams(current)"
                        [replaceUrl]="true"
                        class="inline-flex min-h-[3.375rem] max-w-full items-center bg-ink px-6 py-3 text-action break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                      >
                        {{ 'booking.status.pickAnotherSlot' | transloco }}
                      </a>

                      <a
                        [routerLink]="['/reserva', current.reference]"
                        [fragment]="fragmentForNavigation()"
                        class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                      >
                        {{ 'booking.status.viewDetails' | transloco }}
                      </a>
                    </div>
                  </div>

                  <aside
                    data-booking-area="summary"
                    class="min-w-0 border-[3px] border-ink bg-surface p-5 space-y-4 min-[900px]:sticky min-[900px]:top-6"
                  >
                    <div class="space-y-1">
                      <p class="text-lead text-ink break-words">
                        {{ current.club.name }} · {{ current.court.name }}
                      </p>
                      <p class="text-body text-muted break-words">
                        {{ current.startsAt | clubTime: current.club.timezone : 'datetime' }}
                      </p>
                    </div>

                    <dl class="space-y-2 border-t-2 border-line pt-4">
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ depositLabelKey(current) | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.depositCents | money }}
                        </dd>
                      </div>
                      <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-2">
                        <dt class="text-small font-semibold text-ink">
                          {{ 'booking.detail.totalPriceLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.priceCents | money }}
                        </dd>
                      </div>
                    </dl>
                  </aside>
                </div>
              </section>
            }

            @case ('CANCELLED') {
              <section class="court-container py-8 pb-12">
                <div
                  class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
                >
                  <div data-booking-area="primary" class="min-w-0 space-y-6">
                    <div class="flex min-w-0 flex-col gap-3">
                      <app-status-tag class="self-start" bookingStatus="CANCELLED" />
                      <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                        {{ 'booking.status.cancelledHeading' | transloco }}
                      </h1>
                      <p class="text-body text-muted break-words">
                        {{ 'booking.status.cancelledDescription' | transloco }}
                      </p>
                    </div>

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
                          cancelledLatePaymentKey(refund.status)
                            | transloco: { amount: (refund.amountCents | money) }
                        }}
                      </div>
                    }

                    <div class="flex flex-wrap items-center gap-3">
                      <a
                        [routerLink]="['/c', current.club.slug]"
                        [queryParams]="scheduleQueryParams(current)"
                        [replaceUrl]="true"
                        class="inline-flex min-h-[3.375rem] max-w-full items-center bg-ink px-6 py-3 text-action break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                      >
                        {{ 'booking.status.pickAnotherSlot' | transloco }}
                      </a>

                      <a
                        [routerLink]="['/reserva', current.reference]"
                        [fragment]="fragmentForNavigation()"
                        class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                      >
                        {{ 'booking.status.viewDetails' | transloco }}
                      </a>
                    </div>
                  </div>

                  <aside
                    data-booking-area="summary"
                    class="min-w-0 border-[3px] border-ink bg-surface p-5 space-y-4 min-[900px]:sticky min-[900px]:top-6"
                  >
                    <div class="space-y-1">
                      <p class="text-lead text-ink break-words">
                        {{ current.club.name }} · {{ current.court.name }}
                      </p>
                      <p class="text-body text-muted break-words">
                        {{ current.startsAt | clubTime: current.club.timezone : 'datetime' }}
                      </p>
                    </div>

                    <dl class="space-y-2 border-t-2 border-line pt-4">
                      <div class="flex flex-wrap items-baseline justify-between gap-2">
                        <dt class="text-small text-muted">
                          {{ depositLabelKey(current) | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.depositCents | money }}
                        </dd>
                      </div>
                      <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-2">
                        <dt class="text-small font-semibold text-ink">
                          {{ 'booking.detail.totalPriceLabel' | transloco }}
                        </dt>
                        <dd class="text-price text-ink">
                          {{ current.priceCents | money }}
                        </dd>
                      </div>
                    </dl>
                  </aside>
                </div>
              </section>
            }

            @default {
              <section class="court-container py-8 pb-12">
                <div
                  class="grid grid-cols-1 gap-8 min-[900px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[900px]:items-start min-[1100px]:gap-12"
                >
                  <div data-booking-area="primary" class="min-w-0 space-y-6">
                    <div class="flex min-w-0 flex-col gap-3">
                      <app-status-tag class="self-start" [bookingStatus]="current.status" />
                      <h1 class="text-title text-ink max-w-full min-w-0 [overflow-wrap:anywhere]">
                        {{ 'booking.status.otherStatusHeading' | transloco }}
                      </h1>
                      <p class="text-body text-muted break-words">
                        {{ 'booking.status.otherStatusDescription' | transloco }}
                      </p>
                    </div>

                    <div class="flex flex-wrap items-center gap-3">
                      <a
                        [routerLink]="['/reserva', current.reference]"
                        [fragment]="fragmentForNavigation()"
                        class="inline-flex min-h-[3.375rem] max-w-full items-center bg-ink px-6 py-3 text-action break-words text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
                      >
                        {{ 'booking.status.viewDetails' | transloco }}
                      </a>

                      <a
                        [routerLink]="['/c', current.club.slug]"
                        [queryParams]="scheduleQueryParams(current)"
                        class="inline-flex min-h-[2.75rem] max-w-full items-center border-2 border-ink bg-surface px-5 py-2.5 text-body font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                      >
                        {{ 'booking.status.pickAnotherSlot' | transloco }}
                      </a>
                    </div>
                  </div>

                  <aside
                    data-booking-area="summary"
                    class="min-w-0 border-[3px] border-ink bg-surface p-5 space-y-2 min-[900px]:sticky min-[900px]:top-6"
                  >
                    <p class="text-lead text-ink break-words">
                      {{ current.club.name }} · {{ current.court.name }}
                    </p>
                    <p class="text-body text-muted break-words">
                      {{ current.startsAt | clubTime: current.club.timezone : 'datetime' }}
                    </p>
                  </aside>
                </div>
              </section>
            }
          }
        }
      }
    }
  `,
})
export class BookingStatusPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  protected readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly tokenStore = inject(ManageTokenStore);
  private readonly layout = inject(PlayerLayoutService);
  private readonly clock = inject(BOOKING_CLOCK);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<ViewState>('loading');
  protected readonly booking = signal<Booking | null>(null);
  protected readonly pollingTimedOut = signal(false);
  protected readonly checking = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly errorKey = signal<string>('booking.status.errorDescription');
  protected readonly cancelError = signal<TranslatedKey | null>(null);
  private readonly clockTick = signal(0);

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
  private pollingStartedAtMs = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private activeNavId = 0;
  private activeLoadId = 0;
  private destroyed = false;

  private readonly onVisibilityChange = (): void => {
    if (this.destroyed) {
      return;
    }
    if (this.isHidden()) {
      this.clearTimers();
      return;
    }

    const current = this.booking();
    if (this.state() === 'ready' && current?.status === 'PENDING_PAYMENT') {
      this.startCountdownTimer();
      if (!this.pollingTimedOut()) {
        const elapsed = this.clock.now() - this.pollingStartedAtMs;
        if (elapsed >= POLL_TIMEOUT_MS) {
          this.pollingTimedOut.set(true);
          this.clearPollTimer();
          return;
        }
        void this.pollOnce();
      }
    }
  };

  protected readonly holdRemainingLabel = computed(() => {
    this.clockTick();
    const current = this.booking();
    if (!current || current.status !== 'PENDING_PAYMENT' || !current.holdExpiresAt) {
      return null;
    }
    const expiresMs = Date.parse(current.holdExpiresAt);
    if (Number.isNaN(expiresMs)) {
      return null;
    }
    const remaining = expiresMs - this.clock.now();
    if (remaining <= 0) {
      return null;
    }
    return formatRemainingDuration(remaining);
  });

  constructor() {
    this.document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.clearTimers();
      this.document.removeEventListener('visibilitychange', this.onVisibilityChange);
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

  protected fragmentForNavigation(): string | undefined {
    return this.tokenCameFromFragment && this.manageToken ? this.manageToken : undefined;
  }

  protected safeCheckoutUrl(booking: Booking) {
    return resolveCheckoutUrl(booking.checkoutUrl, booking.reference);
  }

  protected isRefundableNow(booking: Booking): boolean {
    const deadlineMs = Date.parse(booking.refundableUntil);
    return !Number.isNaN(deadlineMs) && this.clock.now() <= deadlineMs;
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

  protected cancelledLatePaymentKey(status: 'PENDING' | 'SUCCEEDED' | 'FAILED'): string {
    if (status === 'SUCCEEDED') {
      return 'booking.status.cancelledLatePaymentRefundSucceeded';
    }
    if (status === 'FAILED') {
      return 'booking.status.cancelledLatePaymentRefundFailed';
    }
    return 'booking.status.cancelledLatePaymentRefundPending';
  }

  protected depositLabelKey(booking: Booking): string {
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
    return 'booking.detail.depositNeutralLabel';
  }

  protected scheduleQueryParams(booking: Booking): Record<string, string> {
    return bookingScheduleQueryParams(booking);
  }

  protected async cancelPending(current: Booking): Promise<void> {
    if (this.cancelling()) {
      return;
    }
    this.clearTimers();
    this.cancelling.set(true);
    this.cancelError.set(null);

    try {
      const updated = await this.api.invoke(cancelBooking, {
        reference: current.reference,
        unpaidOnly: true,
        ...(this.manageToken ? { 'X-Manage-Token': this.manageToken } : {}),
      });
      if (this.destroyed) {
        return;
      }
      await this.router.navigate(['/c', updated.club.slug], {
        queryParams: bookingScheduleQueryParams(updated),
        replaceUrl: true,
      });
    } catch (error: unknown) {
      if (this.destroyed) {
        return;
      }
      if (isApiError(error)) {
        if (error.code === 'CANCELLATION_NOT_ALLOWED') {
          this.cancelling.set(false);
          await this.fetchBooking(false);
          return;
        }
        if (error.code === 'NOT_FOUND') {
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
      if (!this.isHidden() && this.booking()?.status === 'PENDING_PAYMENT') {
        this.startCountdownTimer();
        if (!this.pollingTimedOut()) {
          this.scheduleNextPoll();
        }
      }
    } finally {
      this.cancelling.set(false);
    }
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

  protected checkAgain(): void {
    if (!this.reference) {
      return;
    }
    this.clearTimers();
    this.pollingStartedAtMs = this.clock.now();
    this.pollingTimedOut.set(false);
    void this.fetchBooking(this.state() !== 'ready');
  }

  private async initialize(fragment: string | null): Promise<void> {
    const navId = ++this.activeNavId;
    this.clearTimers();
    this.layout.setHeaderTone('surface');
    this.booking.set(null);
    this.pollingTimedOut.set(false);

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

    this.pollingStartedAtMs = this.clock.now();
    await this.fetchBooking(true);
  }

  private async fetchBooking(showLoading: boolean): Promise<void> {
    const loadId = ++this.activeLoadId;
    if (showLoading) {
      this.state.set('loading');
    }
    this.checking.set(true);

    try {
      const loaded = await this.api.invoke(getBooking, {
        reference: this.reference,
        ...(this.manageToken ? { 'X-Manage-Token': this.manageToken } : {}),
      });

      if (this.destroyed || loadId !== this.activeLoadId) {
        return;
      }

      if (loaded.status === 'EXPIRED' && !loaded.refund) {
        this.clearTimers();
        this.layout.setHeaderTone('surface');
        const message = await firstValueFrom(
          this.transloco.selectTranslate('status.paymentIncompleteToast', {}, 'booking'),
        );
        if (this.destroyed || loadId !== this.activeLoadId) {
          return;
        }
        this.toast.warning(message);
        await this.router.navigate(['/c', loaded.club.slug], {
          queryParams: bookingScheduleQueryParams(loaded),
          replaceUrl: true,
        });
        return;
      }

      this.booking.set(loaded);
      this.state.set('ready');
      this.layout.setHeaderTone(loaded.status === 'CONFIRMED' ? 'court' : 'surface');

      if (loaded.status === 'PENDING_PAYMENT') {
        if (!this.isHidden()) {
          this.startCountdownTimer();
        }
        const elapsed = this.clock.now() - this.pollingStartedAtMs;
        if (elapsed >= POLL_TIMEOUT_MS) {
          this.pollingTimedOut.set(true);
          this.clearPollTimer();
        } else if (!this.isHidden()) {
          this.scheduleNextPoll();
        }
      } else {
        this.clearTimers();
      }
    } catch (error: unknown) {
      if (this.destroyed || loadId !== this.activeLoadId) {
        return;
      }

      if (isApiError(error) && error.code === 'NOT_FOUND') {
        this.clearTimers();
        this.layout.setHeaderTone('surface');
        this.state.set('noAccess');
        return;
      }

      // Transient poll error while PENDING_PAYMENT is already visible: stay on waiting screen and keep polling.
      if (!showLoading && this.state() === 'ready' && this.booking()?.status === 'PENDING_PAYMENT') {
        const elapsed = this.clock.now() - this.pollingStartedAtMs;
        if (elapsed >= POLL_TIMEOUT_MS) {
          this.pollingTimedOut.set(true);
          this.clearPollTimer();
        } else if (!this.isHidden()) {
          this.scheduleNextPoll();
        }
        return;
      }

      this.clearTimers();
      this.layout.setHeaderTone('surface');
      this.errorKey.set(
        isApiError(error) && error.code === 'NETWORK_ERROR'
          ? 'errors.network'
          : 'booking.status.errorDescription',
      );
      this.state.set('error');
    } finally {
      if (loadId === this.activeLoadId) {
        this.checking.set(false);
      }
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.destroyed || this.isHidden() || this.checking()) {
      return;
    }
    const elapsed = this.clock.now() - this.pollingStartedAtMs;
    if (elapsed >= POLL_TIMEOUT_MS) {
      this.pollingTimedOut.set(true);
      this.clearPollTimer();
      return;
    }
    await this.fetchBooking(false);
  }

  private scheduleNextPoll(): void {
    this.clearPollTimer();
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.pollOnce();
    }, POLL_INTERVAL_MS);
  }

  private startCountdownTimer(): void {
    if (this.countdownTimer !== null) {
      return;
    }
    this.countdownTimer = setInterval(() => {
      this.clockTick.update((v) => v + 1);
      const expiresAt = this.booking()?.holdExpiresAt;
      if (!expiresAt || Date.parse(expiresAt) <= this.clock.now()) {
        this.clearCountdownTimer();
      }
    }, COUNTDOWN_TICK_MS);
  }

  private clearPollTimer(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearCountdownTimer(): void {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearPollTimer();
    this.clearCountdownTimer();
  }

  private isHidden(): boolean {
    return this.document.visibilityState === 'hidden';
  }
}
