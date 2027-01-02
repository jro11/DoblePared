import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { combineLatest } from 'rxjs';
import { Api } from '../../../api/api';
import { adminGetAgenda } from '../../../api/fn/admin-bookings/admin-get-agenda';
import { adminGetClub } from '../../../api/fn/admin-club/admin-get-club';
import { AdminBooking } from '../../../api/models/admin-booking';
import { AdminCourt } from '../../../api/models/admin-court';
import { Agenda } from '../../../api/models/agenda';
import { ClubDetail } from '../../../api/models/club-detail';
import { isApiError } from '../../../core/http/api-error';
import { LocaleService } from '../../../core/i18n/locale.service';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  InputDirective,
  SkeletonComponent,
} from '../../../shared/ui';
import { AGENDA_CLOCK } from './admin-agenda.clock';
import {
  addDaysIso,
  AgendaCourtColumn,
  AgendaEmptyCell,
  AgendaPlacedBooking,
  buildAgendaGridModel,
  computeNowIndicator,
  formatAgendaDateHeading,
  isIsoDate,
  todayInClubTimeZone,
} from './admin-agenda.utils';
import { AdminAgendaBlockComponent, AgendaBlockLabels } from './admin-agenda-block.component';
import { AdminBookingDetailDrawerComponent } from './admin-booking-detail-drawer.component';
import {
  AdminNewBookingDialogComponent,
  NewBookingPreset,
} from './admin-new-booking-dialog.component';

type AgendaLoadState = 'loading' | 'success' | 'error';
type PhoneViewMode = 'court' | 'upcoming';

const FALLBACK_TIMEZONE = 'America/Argentina/Cordoba';

@Component({
  selector: 'app-admin-agenda-page',
  imports: [
    TranslocoPipe,
    ButtonComponent,
    InputDirective,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    AdminAgendaBlockComponent,
    AdminNewBookingDialogComponent,
    AdminBookingDetailDrawerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-1 flex-col',
    '(window:keydown)': 'onWindowKeydown($event)',
  },
  template: `
    <div class="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
      <section
        class="rounded-[var(--radius-ui)] border border-line bg-surface p-4"
        [attr.aria-label]="'admin-agenda.dayControlsLabel' | transloco"
      >
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1
                #pageHeading
                tabindex="-1"
                class="text-title text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                {{ 'admin-agenda.heading' | transloco }}
              </h1>
              @if (state() === 'success') {
                <span class="text-small font-semibold text-muted" data-testid="agenda-summary">
                  @if ((gridModel()?.totalBookings ?? 0) === 0) {
                    {{ 'admin-agenda.summary.empty' | transloco }}
                  } @else if (gridModel()?.totalBookings === 1) {
                    {{ 'admin-agenda.summary.one' | transloco }}
                  } @else {
                    {{
                      'admin-agenda.summary.many'
                        | transloco: { count: gridModel()?.totalBookings ?? 0 }
                    }}
                  }
                </span>
              }
            </div>

            @if (selectedDate()) {
              <p class="text-body font-bold text-ink" data-testid="agenda-date-heading">
                {{ formattedDateHeading() }}
              </p>
            }
          </div>

          <div class="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <app-button
              variant="secondary"
              size="sm"
              [ariaLabel]="'admin-agenda.previousDayAria' | transloco"
              (click)="stepDay(-1)"
            >
              <span aria-hidden="true">←</span>
              <span>{{ 'admin-agenda.previousDay' | transloco }}</span>
            </app-button>

            <app-button
              [variant]="isViewingToday() ? 'primary' : 'secondary'"
              size="sm"
              (click)="goToToday()"
            >
              {{ 'admin-agenda.today' | transloco }}
            </app-button>

            <app-button
              variant="secondary"
              size="sm"
              [ariaLabel]="'admin-agenda.nextDayAria' | transloco"
              (click)="stepDay(1)"
            >
              <span>{{ 'admin-agenda.nextDay' | transloco }}</span>
              <span aria-hidden="true">→</span>
            </app-button>

            <label class="flex w-full min-w-0 max-w-full items-center sm:inline-flex sm:w-auto">
              <span class="sr-only">{{ 'admin-agenda.pickDate' | transloco }}</span>
              <input
                type="date"
                appInput
                data-testid="agenda-date-picker"
                class="w-full min-w-0 max-w-full tabular-nums sm:w-auto"
                [value]="selectedDate()"
                [attr.aria-label]="'admin-agenda.pickDate' | transloco"
                (change)="onDatePickerChange($event)"
              />
            </label>

            @if (activeCourts().length > 0) {
              <app-button
                variant="primary"
                size="sm"
                data-testid="agenda-new-booking-btn"
                (click)="openNewBookingFromToolbar()"
              >
                <span aria-hidden="true">+</span>
                <span>{{ 'admin-agenda.newBookingAction' | transloco }}</span>
              </app-button>
            }
          </div>
        </div>

        <div
          class="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3"
        >
          <ul
            class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-small text-muted"
            [attr.aria-label]="'admin-agenda.legend.label' | transloco"
          >
            <li class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class="inline-block h-3 w-3 shrink-0 rounded-[2px] bg-court"
              ></span>
              <span>{{ 'admin-agenda.status.CONFIRMED' | transloco }}</span>
            </li>
            <li class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class="inline-block h-3 w-3 shrink-0 rounded-[2px] border border-dashed border-warn bg-held"
              ></span>
              <span>{{ 'admin-agenda.status.PENDING_PAYMENT' | transloco }}</span>
            </li>
            <li class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class="inline-block h-3 w-3 shrink-0 rounded-[2px] border border-turf bg-turf-tint"
              ></span>
              <span>{{ 'admin-agenda.status.COMPLETED' | transloco }}</span>
            </li>
            <li class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class="inline-block h-3 w-3 shrink-0 rounded-[2px] border border-danger bg-danger-tint"
              ></span>
              <span>{{ 'admin-agenda.status.NO_SHOW' | transloco }}</span>
            </li>
            <li class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class="inline-block h-3 w-3 shrink-0 rounded-[2px] border border-control bg-taken"
              ></span>
              <span>{{ 'admin-agenda.kinds.BLOCK' | transloco }}</span>
            </li>
            <li class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                class="inline-block h-2 w-4 shrink-0 border border-ink bg-ball"
              ></span>
              <span>{{ 'admin-agenda.legend.now' | transloco }}</span>
            </li>
          </ul>

          <p class="hidden text-small text-muted md:block">
            {{ 'admin-agenda.keyboardHint' | transloco }}
          </p>
        </div>

        <div class="sr-only" aria-live="polite" aria-atomic="true">
          @if (announcedDate()) {
            {{ 'admin-agenda.dayChangedAnnouncement' | transloco: { date: formattedDateHeading() } }}
          }
        </div>
      </section>

      @switch (state()) {
        @case ('loading') {
          <section
            role="status"
            aria-busy="true"
            [attr.aria-label]="'admin-agenda.loading' | transloco"
            class="rounded-[var(--radius-ui)] border border-line bg-surface p-4"
            data-testid="agenda-loading"
          >
            <span class="sr-only">{{ 'admin-agenda.loading' | transloco }}</span>
            <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
              <app-skeleton variant="line" [count]="1" height="2.75rem" />
              <app-skeleton variant="line" [count]="1" height="2.75rem" class="hidden md:block" />
              <app-skeleton variant="line" [count]="1" height="2.75rem" class="hidden md:block" />
            </div>
            <div class="mt-4">
              <app-skeleton variant="row" [count]="8" />
            </div>
          </section>
        }

        @case ('error') {
          <app-error-state
            [title]="'admin-agenda.errorTitle' | transloco"
            [message]="errorMessageKey() | transloco"
            (retry)="reload()"
          />
        }

        @case ('success') {
          @if (gridModel(); as model) {
            @if (model.courts.length === 0) {
              <app-empty-state
                [showPlan]="false"
                [title]="'admin-agenda.empty.noCourtsTitle' | transloco"
                [description]="'admin-agenda.empty.noCourtsDescription' | transloco"
              />
            } @else if (model.isClosedDay && model.totalItems === 0) {
              <app-empty-state
                [showPlan]="false"
                data-testid="agenda-closed-empty"
                [title]="'admin-agenda.empty.closedTitle' | transloco"
                [description]="'admin-agenda.empty.closedDescription' | transloco"
              >
                @if (!isViewingToday()) {
                  <app-button variant="secondary" (click)="goToToday()">
                    {{ 'admin-agenda.empty.goToToday' | transloco }}
                  </app-button>
                }
              </app-empty-state>
            } @else {
              @if (model.isClosedDay && model.totalItems > 0) {
                <div
                  role="status"
                  data-testid="agenda-closed-banner"
                  class="rounded-[var(--radius-ui)] border border-warn/50 border-l-4 border-l-warn bg-held px-4 py-3 text-small font-semibold text-warn"
                >
                  {{ 'admin-agenda.closedBanner' | transloco }}
                </div>
              } @else if (model.totalItems === 0) {
                <div
                  role="status"
                  data-testid="agenda-empty-day"
                  class="rounded-[var(--radius-ui)] border border-line border-l-4 border-l-court bg-surface px-4 py-3 text-small font-semibold text-ink"
                >
                  {{ 'admin-agenda.emptyDayBanner' | transloco }}
                </div>
              }

              <!-- Phone view controls (< 768px) -->
              <div class="flex flex-col gap-3 md:hidden" data-testid="agenda-phone-view">
                <div
                  role="group"
                  [attr.aria-label]="'admin-agenda.phone.viewModeLabel' | transloco"
                  class="flex flex-wrap gap-1 rounded-[var(--radius-ui)] border border-line bg-surface p-1"
                >
                  <button
                    type="button"
                    data-testid="phone-mode-court"
                    [attr.aria-pressed]="phoneViewMode() === 'court' ? 'true' : 'false'"
                    (click)="phoneViewMode.set('court')"
                    class="min-h-[2.75rem] min-w-[min(7.5rem,100%)] flex-1 rounded-[var(--radius-ui)] px-3 text-small font-bold transition-colors duration-[var(--motion-fast)]"
                    [class.bg-ink]="phoneViewMode() === 'court'"
                    [class.text-surface]="phoneViewMode() === 'court'"
                    [class.bg-transparent]="phoneViewMode() !== 'court'"
                    [class.text-ink]="phoneViewMode() !== 'court'"
                  >
                    {{ 'admin-agenda.phone.byCourt' | transloco }}
                  </button>
                  <button
                    type="button"
                    data-testid="phone-mode-upcoming"
                    [attr.aria-pressed]="phoneViewMode() === 'upcoming' ? 'true' : 'false'"
                    (click)="phoneViewMode.set('upcoming')"
                    class="min-h-[2.75rem] min-w-[min(7.5rem,100%)] flex-1 rounded-[var(--radius-ui)] px-3 text-small font-bold transition-colors duration-[var(--motion-fast)]"
                    [class.bg-ink]="phoneViewMode() === 'upcoming'"
                    [class.text-surface]="phoneViewMode() === 'upcoming'"
                    [class.bg-transparent]="phoneViewMode() !== 'upcoming'"
                    [class.text-ink]="phoneViewMode() !== 'upcoming'"
                  >
                    {{ 'admin-agenda.phone.upcoming' | transloco }}
                  </button>
                </div>

                @if (phoneViewMode() === 'court') {
                  <div
                    role="tablist"
                    [attr.aria-label]="'admin-agenda.phone.courtTabsLabel' | transloco"
                    class="flex gap-1.5 overflow-x-auto border-b-[3px] border-ink bg-surface px-2 pt-2"
                  >
                    @for (col of model.courts; track col.court.id) {
                      <button
                        type="button"
                        role="tab"
                        [id]="'court-tab-' + col.court.id"
                        [attr.aria-selected]="activePhoneCourt()?.court?.id === col.court.id ? 'true' : 'false'"
                        [attr.aria-controls]="'court-panel-' + col.court.id"
                        [attr.tabindex]="activePhoneCourt()?.court?.id === col.court.id ? 0 : -1"
                        (click)="selectPhoneCourt(col.court.id)"
                        (keydown)="onCourtTabKeydown($event, model.courts)"
                        class="flex min-h-[2.75rem] shrink-0 items-center gap-1.5 rounded-t-[var(--radius-ui)] px-3 py-2 text-small font-bold whitespace-nowrap transition-colors duration-[var(--motion-fast)]"
                        [class.bg-ink]="activePhoneCourt()?.court?.id === col.court.id"
                        [class.text-surface]="activePhoneCourt()?.court?.id === col.court.id"
                        [class.bg-transparent]="activePhoneCourt()?.court?.id !== col.court.id"
                        [class.text-ink]="activePhoneCourt()?.court?.id !== col.court.id"
                      >
                        <span>{{ col.court.name }}</span>
                        <span
                          class="rounded-[var(--radius-ui)] px-1.5 py-0.5 text-small tabular-nums"
                          [class.bg-court-strong]="activePhoneCourt()?.court?.id === col.court.id"
                          [class.text-surface]="activePhoneCourt()?.court?.id === col.court.id"
                          [class.bg-taken]="activePhoneCourt()?.court?.id !== col.court.id"
                          [class.text-muted]="activePhoneCourt()?.court?.id !== col.court.id"
                        >
                          {{ col.bookingCount }}
                        </span>
                      </button>
                    }
                  </div>

                  @if (activePhoneCourt(); as phoneCol) {
                    <div
                      role="tabpanel"
                      [id]="'court-panel-' + phoneCol.court.id"
                      [attr.aria-labelledby]="'court-tab-' + phoneCol.court.id"
                      class="rounded-[var(--radius-ui)] border border-line bg-surface"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2.5">
                        <div class="min-w-0">
                          <h2 class="text-lead text-ink">{{ phoneCol.court.name }}</h2>
                          <p class="text-small text-muted">
                            {{ 'ui.sports.' + phoneCol.court.sport | transloco }} ·
                            {{
                              (phoneCol.court.indoor
                                ? 'admin-agenda.grid.indoor'
                                : 'admin-agenda.grid.outdoor') | transloco
                            }}
                            ·
                            {{
                              'admin-agenda.grid.slotMinutes'
                                | transloco: { minutes: phoneCol.court.slotMinutes }
                            }}
                          </p>
                        </div>
                        @if (!phoneCol.court.active) {
                          <span
                            class="rounded-[var(--radius-ui)] border border-line bg-taken px-2 py-0.5 text-small font-semibold text-muted"
                          >
                            {{ 'admin-agenda.grid.inactiveCourt' | transloco }}
                          </span>
                        }
                      </div>

                      <div
                        class="relative grid min-w-0 max-w-full overflow-x-auto"
                        style="grid-template-columns: 6.75rem minmax(0, 1fr);"
                        [style.grid-template-rows]="gridRowsTemplate(model.rowCount)"
                      >
                        @for (row of model.rows; track row.minute; let rIdx = $index) {
                          <div
                            class="flex flex-col items-start justify-start border-r border-line pl-2 pr-1 pt-1 text-left tabular-nums"
                            [class.border-t]="rIdx > 0"
                            [class.border-t-line]="rIdx > 0 && !row.isHour"
                            [class.border-t-control]="rIdx > 0 && row.isHour"
                            [class.bg-taken]="row.isOutsideHours"
                            [class.bg-surface]="!row.isOutsideHours"
                            [style.grid-column]="1"
                            [style.grid-row]="rIdx + 1"
                          >
                            <span
                              data-testid="agenda-hour-label"
                              class="text-small leading-none"
                              [class.font-extrabold]="row.isHour"
                              [class.text-ink]="row.isHour"
                              [class.text-muted]="!row.isHour"
                            >
                              {{ row.label }}
                            </span>
                            @if (row.isAfterMidnight && row.isHour) {
                              <span class="mt-0.5 text-small font-bold text-muted">
                                {{ 'admin-agenda.grid.nextDayTag' | transloco }}
                              </span>
                            }
                          </div>
                        }

                        @for (cell of phoneCol.emptyCells; track cell.id) {
                          @if (cell.courtActive) {
                            <button
                              type="button"
                              data-testid="agenda-empty-slot"
                              [attr.aria-label]="emptyCellLabel(cell)"
                              (click)="onEmptySlotSelected(cell)"
                              class="min-h-[2.75rem] w-full border-0 text-left transition-colors duration-[var(--motion-fast)] hover:bg-court-tint"
                              [class.border-t]="cell.rowStart > 1"
                              [class.border-t-line]="cell.rowStart > 1 && cell.minute % 60 !== 0"
                              [class.border-t-control]="cell.rowStart > 1 && cell.minute % 60 === 0"
                              [class.bg-taken]="cell.isOutsideHours"
                              [class.bg-surface]="!cell.isOutsideHours"
                              [style.grid-column]="2"
                              [style.grid-row]="cell.rowStart"
                            ></button>
                          } @else {
                            <div
                              data-testid="agenda-inactive-slot"
                              class="min-h-[2.75rem] w-full bg-taken/70"
                              [class.border-t]="cell.rowStart > 1"
                              [class.border-t-line]="cell.rowStart > 1 && cell.minute % 60 !== 0"
                              [class.border-t-control]="cell.rowStart > 1 && cell.minute % 60 === 0"
                              [style.grid-column]="2"
                              [style.grid-row]="cell.rowStart"
                            ></div>
                          }
                        }

                        @for (booking of phoneCol.bookings; track booking.booking.id) {
                          <div
                            class="z-10 min-w-0 p-1"
                            [style.grid-column]="2"
                            [style.grid-row]="booking.rowStart + ' / span ' + booking.rowSpan"
                          >
                            <app-admin-agenda-block
                              [item]="booking"
                              [labels]="blockLabels()"
                              mode="grid"
                              (selected)="onBookingSelected($event)"
                            />
                          </div>
                        }

                        <!-- Phone "now" indicator: unified row container so pill and bar always share vertical center -->
                        @if (nowIndicator(); as now) {
                          <div
                            #phoneNowLineEl
                            data-testid="agenda-phone-now-line"
                            aria-hidden="true"
                            class="pointer-events-none relative z-20 flex w-full -translate-y-1/2 items-center self-start"
                            style="grid-column: 1 / -1;"
                            [style.grid-row]="now.rowIndex"
                            [style.top.%]="now.offsetPercentInRow"
                          >
                            <div class="flex w-[6.75rem] shrink-0 items-center justify-end pr-1">
                              <span
                                data-testid="agenda-phone-now-pill"
                                class="rounded-[var(--radius-ui)] border-2 border-ink bg-ball px-1 py-0.5 text-small font-extrabold leading-none text-ink tabular-nums"
                              >
                                {{ now.timeLabel }}
                              </span>
                            </div>
                            <div
                              data-testid="agenda-phone-now-bar"
                              class="h-1.5 flex-1 border-y border-ink bg-ball"
                            ></div>
                          </div>
                        }
                      </div>
                    </div>
                  }
                } @else {
                  <!-- Phone Upcoming List view -->
                  @if (model.upcomingBookings.length === 0) {
                    <app-empty-state
                      [showPlan]="false"
                      data-testid="phone-upcoming-empty"
                      [title]="'admin-agenda.empty.noBookingsTitle' | transloco"
                      [description]="'admin-agenda.empty.noBookingsDescription' | transloco"
                    />
                  } @else {
                    <div class="flex flex-col gap-4" data-testid="phone-upcoming-list">
                      @if (phoneUpcomingSplit().upcoming.length > 0) {
                        <section class="flex flex-col gap-2">
                          <h2 class="text-small font-bold uppercase text-muted">
                            {{
                              (isViewingToday()
                                ? 'admin-agenda.phone.upcomingHeading'
                                : 'admin-agenda.phone.allDayHeading') | transloco
                            }}
                          </h2>
                          <ul class="flex flex-col gap-2">
                            @for (item of phoneUpcomingSplit().upcoming; track item.booking.id) {
                              <li>
                                <app-admin-agenda-block
                                  [item]="item"
                                  [labels]="blockLabels()"
                                  mode="list"
                                  (selected)="onBookingSelected($event)"
                                />
                              </li>
                            }
                          </ul>
                        </section>
                      }

                      @if (phoneUpcomingSplit().earlier.length > 0) {
                        <section class="flex flex-col gap-2">
                          <h2 class="text-small font-bold uppercase text-muted">
                            {{ 'admin-agenda.phone.earlierHeading' | transloco }}
                          </h2>
                          <ul class="flex flex-col gap-2">
                            @for (item of phoneUpcomingSplit().earlier; track item.booking.id) {
                              <li>
                                <app-admin-agenda-block
                                  [item]="item"
                                  [labels]="blockLabels()"
                                  mode="list"
                                  (selected)="onBookingSelected($event)"
                                />
                              </li>
                            }
                          </ul>
                        </section>
                      }
                    </div>
                  }
                }
              </div>

              <!-- Desktop & Tablet Multi-Court Grid (>= 768px) -->
              <section
                class="hidden overflow-x-auto rounded-[var(--radius-ui)] border border-line bg-surface md:block"
                [attr.aria-label]="'admin-agenda.grid.gridLabel' | transloco"
                data-testid="agenda-desktop-grid"
              >
                <div
                  class="relative grid min-w-full"
                  [style.grid-template-columns]="desktopColumnsTemplate(model.courts.length)"
                  [style.grid-template-rows]="desktopRowsTemplate(model.rowCount)"
                >
                  <!-- Sticky corner cell -->
                  <div
                    class="sticky top-0 left-0 z-40 flex items-end justify-start border-r border-b-[3px] border-r-line border-b-ink bg-surface px-2.5 py-2.5"
                    style="grid-column: 1; grid-row: 1;"
                  >
                    <span class="text-small font-bold text-muted uppercase">
                      {{ 'admin-agenda.grid.hourColumn' | transloco }}
                    </span>
                  </div>

                  <!-- Court headers -->
                  @for (col of model.courts; track col.court.id; let cIdx = $index) {
                    <div
                      class="sticky top-0 z-30 flex flex-col justify-between gap-1 border-b-[3px] border-b-ink bg-surface px-3 py-2.5"
                      [class.border-l]="cIdx > 0"
                      [class.border-l-line]="cIdx > 0"
                      [style.grid-column]="cIdx + 2"
                      [style.grid-row]="1"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <h2 class="text-lead text-ink">{{ col.court.name }}</h2>
                        @if (!col.court.active) {
                          <span
                            class="rounded-[var(--radius-ui)] border border-line bg-taken px-1.5 py-0.5 text-small font-semibold text-muted"
                          >
                            {{ 'admin-agenda.grid.inactiveCourt' | transloco }}
                          </span>
                        }
                      </div>
                      <p class="text-small text-muted">
                        {{ 'ui.sports.' + col.court.sport | transloco }} ·
                        {{
                          (col.court.indoor
                            ? 'admin-agenda.grid.indoor'
                            : 'admin-agenda.grid.outdoor') | transloco
                        }}
                        ·
                        {{
                          'admin-agenda.grid.slotMinutes'
                            | transloco: { minutes: col.court.slotMinutes }
                        }}
                      </p>
                    </div>
                  }

                  <!-- Sticky time axis (left-aligned hour labels so right-aligned now-pill never overlaps) -->
                  @for (row of model.rows; track row.minute; let rIdx = $index) {
                    <div
                      class="sticky left-0 z-20 flex flex-col items-start justify-start border-r border-r-line pl-2.5 pr-1 pt-1 text-left tabular-nums"
                      [class.border-t]="rIdx > 0"
                      [class.border-t-line]="rIdx > 0 && !row.isHour"
                      [class.border-t-control]="rIdx > 0 && row.isHour"
                      [class.bg-taken]="row.isOutsideHours"
                      [class.bg-surface]="!row.isOutsideHours"
                      [style.grid-column]="1"
                      [style.grid-row]="rIdx + 2"
                    >
                      <span
                        data-testid="agenda-hour-label"
                        class="text-small leading-none"
                        [class.font-extrabold]="row.isHour"
                        [class.text-ink]="row.isHour"
                        [class.text-muted]="!row.isHour"
                      >
                        {{ row.label }}
                      </span>
                      @if (row.isAfterMidnight && row.isHour) {
                        <span class="mt-0.5 text-small font-bold text-muted">
                          {{ 'admin-agenda.grid.nextDayTag' | transloco }}
                        </span>
                      }
                    </div>
                  }

                  <!-- Empty slots and booking blocks for each court -->
                  @for (col of model.courts; track col.court.id; let cIdx = $index) {
                    @for (cell of col.emptyCells; track cell.id) {
                      @if (cell.courtActive) {
                        <button
                          type="button"
                          data-testid="agenda-empty-slot"
                          [attr.aria-label]="emptyCellLabel(cell)"
                          (click)="onEmptySlotSelected(cell)"
                          class="group min-h-[2.75rem] w-full border-0 text-left transition-colors duration-[var(--motion-fast)] hover:bg-court-tint focus-visible:z-10"
                          [class.border-l]="cIdx > 0"
                          [class.border-l-line]="cIdx > 0"
                          [class.border-t]="cell.rowStart > 1"
                          [class.border-t-line]="cell.rowStart > 1 && cell.minute % 60 !== 0"
                          [class.border-t-control]="cell.rowStart > 1 && cell.minute % 60 === 0"
                          [class.bg-taken]="cell.isOutsideHours"
                          [class.bg-surface]="!cell.isOutsideHours"
                          [style.grid-column]="cIdx + 2"
                          [style.grid-row]="cell.rowStart + 1"
                        ></button>
                      } @else {
                        <div
                          data-testid="agenda-inactive-slot"
                          class="min-h-[2.75rem] w-full bg-taken/70"
                          [class.border-l]="cIdx > 0"
                          [class.border-l-line]="cIdx > 0"
                          [class.border-t]="cell.rowStart > 1"
                          [class.border-t-line]="cell.rowStart > 1 && cell.minute % 60 !== 0"
                          [class.border-t-control]="cell.rowStart > 1 && cell.minute % 60 === 0"
                          [style.grid-column]="cIdx + 2"
                          [style.grid-row]="cell.rowStart + 1"
                        ></div>
                      }
                    }

                    @for (booking of col.bookings; track booking.booking.id) {
                      <div
                        class="z-10 min-w-0 p-1"
                        [class.border-l]="cIdx > 0"
                        [class.border-l-line]="cIdx > 0"
                        [style.grid-column]="cIdx + 2"
                        [style.grid-row]="booking.rowStart + 1 + ' / span ' + booking.rowSpan"
                      >
                        <app-admin-agenda-block
                          [item]="booking"
                          [labels]="blockLabels()"
                          mode="grid"
                          (selected)="onBookingSelected($event)"
                        />
                      </div>
                    }
                  }

                  <!-- Desktop "Now" line: unified relative row container so pill (sticky left-0 only) and bar always share vertical center -->
                  @if (nowIndicator(); as now) {
                    <div
                      #desktopNowLineEl
                      data-testid="agenda-now-line"
                      role="status"
                      [attr.aria-label]="
                        'admin-agenda.grid.nowLine' | transloco: { time: now.timeLabel }
                      "
                      class="pointer-events-none relative z-20 flex w-full -translate-y-1/2 items-center self-start"
                      style="grid-column: 1 / -1;"
                      [style.grid-row]="now.rowIndex + 1"
                      [style.top.%]="now.offsetPercentInRow"
                    >
                      <div class="sticky left-0 z-20 flex w-[7.25rem] shrink-0 items-center justify-end pr-1">
                        <span
                          data-testid="agenda-now-pill"
                          class="rounded-[var(--radius-ui)] border-2 border-ink bg-ball px-1 py-0.5 text-small font-extrabold leading-none text-ink tabular-nums"
                        >
                          {{ now.timeLabel }}
                        </span>
                      </div>
                      <div
                        data-testid="agenda-now-bar"
                        aria-hidden="true"
                        class="h-1.5 flex-1 border-y border-ink bg-ball"
                      ></div>
                    </div>
                  }
                </div>
              </section>
            }
          }
        }
      }

      <!-- New Booking / Block modal (outside @switch so background agenda reloads never close it) -->
      <app-admin-new-booking-dialog
        [(open)]="newBookingOpen"
        [clubId]="clubId()"
        [timeZone]="clubTimeZone()"
        [activeCourts]="activeCourts()"
        [preset]="newBookingPreset()"
        (created)="onBookingCreated()"
        (slotClash)="reload()"
      />

      <!-- Booking detail side panel (outside @switch so T-206 agenda reloads never close it) -->
      <app-admin-booking-detail-drawer
        [(open)]="detailDrawerOpen"
        [clubId]="clubId()"
        [clubName]="club()?.name ?? ''"
        [timeZone]="clubTimeZone()"
        [booking]="selectedBooking()"
        [courtActive]="selectedBookingCourtActive()"
        (updated)="onBookingMutated($event)"
        (cancelled)="onBookingCancelled()"
      />
    </div>
  `,
})
export class AdminAgendaPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly clock = inject(AGENDA_CLOCK);
  private readonly locale = inject(LocaleService);
  private readonly transloco = inject(TranslocoService);
  private readonly i18nEvent = toSignal(this.transloco.events$);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  private readonly pageHeading = viewChild<ElementRef<HTMLElement>>('pageHeading');
  private readonly desktopNowLineEl = viewChild<ElementRef<HTMLElement>>('desktopNowLineEl');
  private readonly phoneNowLineEl = viewChild<ElementRef<HTMLElement>>('phoneNowLineEl');

  protected readonly clubId = signal<string>('');
  protected readonly club = signal<ClubDetail | null>(null);
  private readonly agenda = signal<Agenda | null>(null);
  private readonly loadState = signal<AgendaLoadState>('loading');
  protected readonly errorMessageKey = signal<string>('admin-agenda.errorDescription');

  protected readonly selectedDate = signal<string>('');
  protected readonly phoneViewMode = signal<PhoneViewMode>('court');
  protected readonly selectedPhoneCourtId = signal<string>('');
  protected readonly announcedDate = signal<string>('');

  protected readonly newBookingOpen = signal(false);
  protected readonly newBookingPreset = signal<NewBookingPreset | null>(null);

  protected readonly detailDrawerOpen = signal(false);
  private readonly selectedBookingId = signal<string | null>(null);
  private readonly selectedBookingFallback = signal<AdminBooking | null>(null);

  private requestSeq = 0;
  private hasScrolledToNowForDate = '';

  protected readonly state = this.loadState.asReadonly();

  protected readonly clubTimeZone = computed(
    () => this.club()?.timezone || FALLBACK_TIMEZONE,
  );

  protected readonly clubToday = computed(() =>
    todayInClubTimeZone(this.clubTimeZone(), this.clock.now()),
  );

  protected readonly isViewingToday = computed(
    () => Boolean(this.selectedDate()) && this.selectedDate() === this.clubToday(),
  );

  protected readonly formattedDateHeading = computed(() => {
    const date = this.selectedDate();
    return date ? formatAgendaDateHeading(date, this.locale.lang()) : '';
  });

  protected readonly gridModel = computed(() => {
    const current = this.agenda();
    if (!current) {
      return null;
    }
    return buildAgendaGridModel(current, this.clubTimeZone());
  });

  protected readonly activeCourts = computed<readonly AdminCourt[]>(() => {
    const model = this.gridModel();
    if (model) {
      return model.courts.map((c) => c.court).filter((c) => c.active);
    }
    const clubDetail = this.club();
    if (!clubDetail) {
      return [];
    }
    return clubDetail.courts.map((court, idx) => ({
      ...court,
      active: true,
      displayOrder: idx,
    }));
  });

  protected readonly selectedBooking = computed<AdminBooking | null>(() => {
    const id = this.selectedBookingId();
    if (!id) {
      return null;
    }
    const fresh = this.agenda()?.bookings.find((b) => b.id === id);
    return fresh ?? this.selectedBookingFallback();
  });

  protected readonly selectedBookingCourtActive = computed<boolean>(() => {
    const current = this.selectedBooking();
    if (!current) {
      return true;
    }
    const court = this.agenda()?.courts.find((c) => c.id === current.court.id);
    return court ? court.active : true;
  });

  protected readonly nowIndicator = computed(() => {
    const model = this.gridModel();
    const date = this.selectedDate();
    if (!model || !date || model.rowCount === 0) {
      return null;
    }
    return computeNowIndicator(
      this.clock.now(),
      date,
      this.clubTimeZone(),
      model.startMinute,
      model.endMinute,
    );
  });

  protected readonly activePhoneCourt = computed<AgendaCourtColumn | null>(() => {
    const model = this.gridModel();
    if (!model || model.courts.length === 0) {
      return null;
    }
    const chosenId = this.selectedPhoneCourtId();
    return model.courts.find((col) => col.court.id === chosenId) ?? model.courts[0];
  });

  protected readonly phoneUpcomingSplit = computed<{
    readonly upcoming: readonly AgendaPlacedBooking[];
    readonly earlier: readonly AgendaPlacedBooking[];
  }>(() => {
    const model = this.gridModel();
    if (!model) {
      return { upcoming: [], earlier: [] };
    }
    const now = this.nowIndicator();
    if (!now) {
      return { upcoming: model.upcomingBookings, earlier: [] };
    }
    const upcoming: AgendaPlacedBooking[] = [];
    const earlier: AgendaPlacedBooking[] = [];
    for (const item of model.upcomingBookings) {
      if (item.endMinute >= now.minute) {
        upcoming.push(item);
      } else {
        earlier.push(item);
      }
    }
    return { upcoming, earlier };
  });

  constructor() {
    const paramMaps$ = this.route.pathFromRoot.map((segment) => segment.paramMap);
    combineLatest([...paramMaps$, this.route.queryParamMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((maps) => {
        const queryParams = maps[maps.length - 1];
        let nextClubId = '';
        for (let i = maps.length - 2; i >= 0; i--) {
          const candidate = maps[i].get('clubId');
          if (candidate) {
            nextClubId = candidate;
            break;
          }
        }
        const queryDate = queryParams.get('dia');
        const validQueryDate = isIsoDate(queryDate) ? queryDate : null;

        if (!nextClubId) {
          return;
        }

        const clubChanged = nextClubId !== this.clubId();
        if (clubChanged) {
          this.clubId.set(nextClubId);
          this.club.set(null);
          this.agenda.set(null);
          this.hasScrolledToNowForDate = '';
          void this.loadClubAndAgenda(nextClubId, validQueryDate);
          return;
        }

        if (this.club() && validQueryDate && validQueryDate !== this.selectedDate()) {
          this.selectedDate.set(validQueryDate);
          this.announceDay(validQueryDate);
          void this.loadAgenda(nextClubId, validQueryDate, false);
        }
      });

    afterRenderEffect(() => {
      const state = this.loadState();
      const date = this.selectedDate();
      const now = this.nowIndicator();
      const desktopEl = this.desktopNowLineEl()?.nativeElement ?? null;
      const phoneEl = this.phoneNowLineEl()?.nativeElement ?? null;

      if (state !== 'success' || !now || this.hasScrolledToNowForDate === date) {
        return;
      }

      const target = this.pickVisibleNowElement(desktopEl, phoneEl);
      if (!target) {
        return;
      }

      this.hasScrolledToNowForDate = date;
      if (typeof target.scrollIntoView === 'function') {
        const view = this.document.defaultView;
        const rect = target.getBoundingClientRect();
        const viewportHeight = view?.innerHeight ?? 0;
        const alreadyVisible = viewportHeight > 0 && rect.top >= 0 && rect.bottom <= viewportHeight;
        if (!alreadyVisible) {
          target.scrollIntoView({
            block: 'center',
            inline: 'nearest',
            behavior: this.prefersReducedMotion() ? 'auto' : 'smooth',
          });
        }
      }
    });
  }

  /**
   * Single reload entry point for the agenda (used by retry, mutations, and T-206 SSE updates).
   * Reloads silently in-place when already loaded so open dialogs/drawers never close or lose input.
   * No polling is used.
   */
  reload(): void {
    const id = this.clubId();
    if (!id) {
      return;
    }
    if (!this.club()) {
      const date = this.selectedDate() || null;
      void this.loadClubAndAgenda(id, date);
      return;
    }
    const targetDate = this.selectedDate() || this.clubToday();
    const silent = this.loadState() === 'success';
    void this.loadAgenda(id, targetDate, silent);
  }

  protected stepDay(delta: number): void {
    const base = this.selectedDate() || this.clubToday();
    this.selectDate(addDaysIso(base, delta));
  }

  protected goToToday(): void {
    this.selectDate(this.clubToday());
  }

  protected onDatePickerChange(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    const value = target?.value ?? '';
    if (isIsoDate(value)) {
      this.selectDate(value);
    }
  }

  protected selectPhoneCourt(courtId: string): void {
    this.selectedPhoneCourtId.set(courtId);
  }

  protected onCourtTabKeydown(event: KeyboardEvent, courts: readonly AgendaCourtColumn[]): void {
    if (courts.length === 0) {
      return;
    }
    const currentId = this.activePhoneCourt()?.court.id;
    const currentIdx = Math.max(
      0,
      courts.findIndex((c) => c.court.id === currentId),
    );

    let nextIdx = -1;
    if (event.key === 'ArrowRight') {
      nextIdx = (currentIdx + 1) % courts.length;
    } else if (event.key === 'ArrowLeft') {
      nextIdx = (currentIdx - 1 + courts.length) % courts.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = courts.length - 1;
    }

    if (nextIdx >= 0) {
      event.preventDefault();
      event.stopPropagation();
      const nextCourt = courts[nextIdx].court;
      this.selectedPhoneCourtId.set(nextCourt.id);
      const tabEl = this.document.getElementById(`court-tab-${nextCourt.id}`);
      tabEl?.focus();
    }
  }

  protected onWindowKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (this.newBookingOpen() || this.detailDrawerOpen()) {
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    if (this.shouldIgnoreGlobalArrow(event.target)) {
      return;
    }

    event.preventDefault();
    this.stepDay(event.key === 'ArrowLeft' ? -1 : 1);
  }

  protected openNewBookingFromToolbar(): void {
    const firstActive = this.activeCourts()[0];
    if (!firstActive) {
      return;
    }
    const model = this.gridModel();
    const defaultStart = model?.opensMinute ?? 540;
    this.newBookingPreset.set({
      courtId: firstActive.id,
      date: this.selectedDate() || this.clubToday(),
      startMinute: defaultStart,
      durationMinutes: firstActive.slotMinutes,
    });
    this.newBookingOpen.set(true);
  }

  protected onEmptySlotSelected(cell: AgendaEmptyCell): void {
    if (!cell.courtActive) {
      return;
    }
    this.newBookingPreset.set({
      courtId: cell.courtId,
      date: this.selectedDate() || this.clubToday(),
      startMinute: cell.minute,
      durationMinutes: cell.courtSlotMinutes,
    });
    this.newBookingOpen.set(true);
  }

  protected onBookingSelected(item: AgendaPlacedBooking): void {
    this.selectedBookingId.set(item.booking.id);
    this.selectedBookingFallback.set(item.booking);
    this.detailDrawerOpen.set(true);
  }

  protected onBookingCreated(): void {
    this.reload();
  }

  protected onBookingMutated(updated: AdminBooking): void {
    this.selectedBookingFallback.set(updated);
    this.reload();
  }

  protected onBookingCancelled(): void {
    this.selectedBookingId.set(null);
    this.selectedBookingFallback.set(null);
    this.reload();
    afterNextRender(
      () => {
        queueMicrotask(() => {
          this.pageHeading()?.nativeElement.focus();
        });
      },
      { injector: this.injector },
    );
  }

  protected readonly blockLabels = computed<AgendaBlockLabels>(() => {
    this.locale.lang();
    this.i18nEvent();
    return {
      kinds: {
        ONLINE: this.transloco.translate('admin-agenda.kinds.ONLINE'),
        MANUAL: this.transloco.translate('admin-agenda.kinds.MANUAL'),
        RECURRING: this.transloco.translate('admin-agenda.kinds.RECURRING'),
        BLOCK: this.transloco.translate('admin-agenda.kinds.BLOCK'),
      },
      statuses: {
        PENDING_PAYMENT: this.transloco.translate('admin-agenda.status.PENDING_PAYMENT'),
        CONFIRMED: this.transloco.translate('admin-agenda.status.CONFIRMED'),
        COMPLETED: this.transloco.translate('admin-agenda.status.COMPLETED'),
        NO_SHOW: this.transloco.translate('admin-agenda.status.NO_SHOW'),
        CANCELLED: this.transloco.translate('admin-agenda.status.CANCELLED'),
        EXPIRED: this.transloco.translate('admin-agenda.status.EXPIRED'),
      },
      outsideHours: this.transloco.translate('admin-agenda.grid.outsideHours'),
      defaultBlockTitle: this.transloco.translate('admin-agenda.block.defaultBlockTitle'),
    };
  });

  private readonly emptySlotTemplates = computed(() => {
    this.locale.lang();
    this.i18nEvent();
    return {
      normal: this.transloco.translate('admin-agenda.grid.emptySlotAria', {
        court: '{court}',
        time: '{time}',
      }),
      outside: this.transloco.translate('admin-agenda.grid.emptySlotOutsideAria', {
        court: '{court}',
        time: '{time}',
      }),
    };
  });

  protected emptyCellLabel(cell: AgendaEmptyCell): string {
    const template = cell.isOutsideHours
      ? this.emptySlotTemplates().outside
      : this.emptySlotTemplates().normal;
    return template.replace('{court}', cell.courtName).replace('{time}', cell.timeLabel);
  }

  protected desktopColumnsTemplate(courtCount: number): string {
    return `7.25rem repeat(${Math.max(1, courtCount)}, minmax(11.5rem, 1fr))`;
  }

  protected desktopRowsTemplate(rowCount: number): string {
    return `auto repeat(${Math.max(1, rowCount)}, minmax(2.75rem, auto))`;
  }

  protected gridRowsTemplate(rowCount: number): string {
    return `repeat(${Math.max(1, rowCount)}, minmax(2.75rem, auto))`;
  }

  private pickVisibleNowElement(
    desktopEl: HTMLElement | null,
    phoneEl: HTMLElement | null,
  ): HTMLElement | null {
    const candidates = [phoneEl, desktopEl].filter((el): el is HTMLElement => el !== null);
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return el;
      }
    }
    return null;
  }

  private selectDate(nextDate: string): void {
    if (!isIsoDate(nextDate) || nextDate === this.selectedDate()) {
      return;
    }
    this.selectedDate.set(nextDate);
    this.announceDay(nextDate);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { dia: nextDate },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    const id = this.clubId();
    if (id && this.club()) {
      void this.loadAgenda(id, nextDate, false);
    }
  }

  private async loadClubAndAgenda(clubId: string, requestedDate: string | null): Promise<void> {
    const seq = ++this.requestSeq;
    this.loadState.set('loading');

    try {
      const clubDetail = await this.api.invoke(adminGetClub, { clubId });
      if (seq !== this.requestSeq) {
        return;
      }
      this.club.set(clubDetail);

      const targetDate = requestedDate ?? todayInClubTimeZone(clubDetail.timezone, this.clock.now());
      this.selectedDate.set(targetDate);

      await this.loadAgendaWithSequence(clubId, targetDate, seq, false);
    } catch (error) {
      if (seq !== this.requestSeq) {
        return;
      }
      this.handleLoadError(error);
    }
  }

  private async loadAgenda(clubId: string, date: string, silent: boolean): Promise<void> {
    const seq = ++this.requestSeq;
    if (!silent) {
      this.loadState.set('loading');
    }
    await this.loadAgendaWithSequence(clubId, date, seq, silent);
  }

  private async loadAgendaWithSequence(
    clubId: string,
    date: string,
    seq: number,
    silent: boolean,
  ): Promise<void> {
    try {
      const response = await this.api.invoke(adminGetAgenda, { clubId, date });
      if (seq !== this.requestSeq) {
        return;
      }
      this.agenda.set({
        ...response,
        date: response.date || date,
      });
      if (response.courts.length > 0 && !this.selectedPhoneCourtId()) {
        const firstCourt = response.courts
          .slice()
          .sort((a, b) => a.displayOrder - b.displayOrder)[0];
        if (firstCourt) {
          this.selectedPhoneCourtId.set(firstCourt.id);
        }
      }
      this.loadState.set('success');
    } catch (error) {
      if (seq !== this.requestSeq) {
        return;
      }
      if (!silent) {
        this.handleLoadError(error);
      }
    }
  }

  private handleLoadError(error: unknown): void {
    if (isApiError(error) && error.code === 'NETWORK_ERROR') {
      this.errorMessageKey.set('errors.network');
    } else {
      this.errorMessageKey.set('admin-agenda.errorDescription');
    }
    this.loadState.set('error');
  }

  private announceDay(isoDate: string): void {
    this.announcedDate.set(isoDate);
  }

  private shouldIgnoreGlobalArrow(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
      return true;
    }
    return target.closest('[role="tablist"]') !== null || target.closest('[role="dialog"]') !== null;
  }

  private prefersReducedMotion(): boolean {
    const view = this.document.defaultView;
    if (!view || typeof view.matchMedia !== 'function') {
      return false;
    }
    return view.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
}
