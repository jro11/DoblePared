import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe, TranslocoService, translateSignal } from '@jsverse/transloco';
import { BookingStatus } from '../../api/models/booking-status';
import { Sport } from '../../api/models/sport';
import { LocaleService } from '../../core/i18n/locale.service';
import { ClubTimePipe } from '../../core/pipes/club-time.pipe';
import { formatMoney, MoneyPipe } from '../../core/pipes/money.pipe';
import { ToastService } from '../../core/ui/toast.service';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import { BookingBarComponent } from '../../shared/ui/booking-bar/booking-bar.component';
import { ButtonComponent } from '../../shared/ui/button/button.component';
import { CheckboxComponent } from '../../shared/ui/checkbox/checkbox.component';
import { ClubHeroComponent } from '../../shared/ui/club-hero/club-hero.component';
import { CourtPlanComponent } from '../../shared/ui/court-plan/court-plan.component';
import {
  DataTableColumn,
  DataTableComponent,
  TableCellDirective,
} from '../../shared/ui/data-table/data-table.component';
import { DateStripComponent, DateStripDay } from '../../shared/ui/date-strip/date-strip.component';
import { DialogComponent } from '../../shared/ui/dialog/dialog.component';
import { DrawerComponent } from '../../shared/ui/drawer/drawer.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state/error-state.component';
import { FieldComponent } from '../../shared/ui/field/field.component';
import { InputDirective } from '../../shared/ui/input/input.directive';
import { PaginationComponent } from '../../shared/ui/pagination/pagination.component';
import { SelectComponent, SelectOption } from '../../shared/ui/select/select.component';
import { SkeletonComponent } from '../../shared/ui/skeleton/skeleton.component';
import {
  SlotButtonComponent,
  SlotButtonState,
} from '../../shared/ui/slot-button/slot-button.component';
import { SportTabsComponent } from '../../shared/ui/sport-tabs/sport-tabs.component';
import { StatusTagComponent } from '../../shared/ui/status-tag/status-tag.component';

interface ColorSwatch {
  readonly name: string;
  readonly token: string;
  readonly contrast?: string;
  readonly contrastKey?: string;
  readonly darkText: boolean;
}

interface PreviewSlot {
  readonly id: string;
  readonly courtKey: string;
  readonly priceCents: number;
  readonly baseState: Exclude<SlotButtonState, 'SELECTED'>;
  readonly showAlert?: boolean;
}

interface PreviewHourRow {
  readonly time: string;
  readonly slots: readonly PreviewSlot[];
}

interface SampleBookingRow {
  readonly reference: string;
  readonly time: string;
  readonly courtKey: string;
  readonly player: string;
  readonly depositCents: number;
  readonly status: BookingStatus;
}

const PREVIEW_ROWS_BY_SPORT: Record<Sport, readonly PreviewHourRow[]> = {
  PADEL: [
    {
      time: '16:30',
      slots: [
        { id: 'padel-1630-1', courtKey: 'dev-ui.preview.court1', priceCents: 2_400_000, baseState: 'AVAILABLE' },
        { id: 'padel-1630-2', courtKey: 'dev-ui.preview.court2', priceCents: 2_400_000, baseState: 'AVAILABLE' },
      ],
    },
    {
      time: '18:00',
      slots: [
        { id: 'padel-1800-1', courtKey: 'dev-ui.preview.court1', priceCents: 3_200_000, baseState: 'TAKEN' },
        { id: 'padel-1800-2', courtKey: 'dev-ui.preview.court2', priceCents: 3_200_000, baseState: 'AVAILABLE' },
      ],
    },
    {
      time: '19:30',
      slots: [
        { id: 'padel-1930-1', courtKey: 'dev-ui.preview.court1', priceCents: 3_200_000, baseState: 'AVAILABLE' },
        { id: 'padel-1930-2', courtKey: 'dev-ui.preview.court2', priceCents: 3_200_000, baseState: 'HELD' },
      ],
    },
    {
      time: '21:00',
      slots: [
        { id: 'padel-2100-1', courtKey: 'dev-ui.preview.court1', priceCents: 3_200_000, baseState: 'AVAILABLE' },
        { id: 'padel-2100-2', courtKey: 'dev-ui.preview.court2', priceCents: 3_200_000, baseState: 'TAKEN', showAlert: true },
      ],
    },
  ],
  FOOTBALL_5: [
    {
      time: '18:00',
      slots: [
        { id: 'f5-1800-3', courtKey: 'dev-ui.preview.court3', priceCents: 4_500_000, baseState: 'TAKEN' },
      ],
    },
    {
      time: '19:00',
      slots: [
        { id: 'f5-1900-3', courtKey: 'dev-ui.preview.court3', priceCents: 4_500_000, baseState: 'AVAILABLE' },
      ],
    },
    {
      time: '20:00',
      slots: [
        { id: 'f5-2000-3', courtKey: 'dev-ui.preview.court3', priceCents: 4_500_000, baseState: 'HELD' },
      ],
    },
    {
      time: '21:00',
      slots: [
        { id: 'f5-2100-3', courtKey: 'dev-ui.preview.court3', priceCents: 4_500_000, baseState: 'AVAILABLE' },
      ],
    },
  ],
  TENNIS: [
    {
      time: '17:00',
      slots: [
        { id: 'ten-1700-4', courtKey: 'dev-ui.preview.court4', priceCents: 2_800_000, baseState: 'AVAILABLE' },
      ],
    },
    {
      time: '18:30',
      slots: [
        { id: 'ten-1830-4', courtKey: 'dev-ui.preview.court4', priceCents: 2_800_000, baseState: 'AVAILABLE' },
      ],
    },
    {
      time: '20:00',
      slots: [
        { id: 'ten-2000-4', courtKey: 'dev-ui.preview.court4', priceCents: 3_000_000, baseState: 'TAKEN', showAlert: true },
      ],
    },
  ],
};

const DEFAULT_SLOT_BY_SPORT: Record<Sport, string> = {
  PADEL: 'padel-1930-1',
  FOOTBALL_5: 'f5-1900-3',
  TENNIS: 'ten-1830-4',
};

@Component({
  selector: 'app-dev-ui',
  imports: [
    TranslocoPipe,
    MoneyPipe,
    ClubTimePipe,
    BackLinkComponent,
    ClubHeroComponent,
    CourtPlanComponent,
    SportTabsComponent,
    BookingBarComponent,
    ButtonComponent,
    FieldComponent,
    InputDirective,
    SelectComponent,
    CheckboxComponent,
    DateStripComponent,
    SlotButtonComponent,
    StatusTagComponent,
    DialogComponent,
    DrawerComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    DataTableComponent,
    TableCellDirective,
    PaginationComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="court-container py-8 sm:py-12">
      <header class="border-b-[3px] border-ink pb-6">
        <p class="text-small font-bold tracking-wider text-court uppercase">
          {{ 'dev-ui.eyebrow' | transloco }}
        </p>
        <h1 class="mt-2 text-hero-long text-ink">
          {{ 'dev-ui.heading' | transloco }}
        </h1>
        <p class="mt-3 max-w-2xl text-body text-muted">
          {{ 'dev-ui.subtitle' | transloco }}
        </p>
      </header>

      <!-- 01. Interactive Color-by-Sport Club Preview -->
      <section class="border-b-[3px] border-ink py-8" aria-labelledby="sec-preview">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">01</span>
          <h2 id="sec-preview" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.clubPreview' | transloco }}
          </h2>
        </div>

        <div
          [attr.data-sport]="previewSport()"
          class="mt-6 grid grid-cols-1 border-[3px] border-ink bg-surface min-[700px]:grid-cols-[40%_minmax(0,1fr)]"
        >
          <app-club-hero
            [name]="'dev-ui.preview.clubName' | transloco"
            [subtitle]="'dev-ui.preview.clubAddress' | transloco"
            [sport]="previewSport()"
            [sports]="allSports"
            [headingLevel]="2"
            (sportSelected)="onPreviewSportChange($event)"
          />

          <div class="flex min-w-0 flex-col bg-surface">
            <div class="flex flex-col gap-3.5 px-4 pt-4">
              <app-date-strip [days]="sampleDays()" [(selectedDate)]="selectedDate" />
              <app-sport-tabs
                [sports]="allSports"
                [selected]="previewSport()"
                [ariaLabel]="'dev-ui.preview.sportLabel' | transloco"
                (selectedChange)="onPreviewSportChange($event)"
              />
            </div>

            <div class="flex-1 px-4 pt-1 pb-4">
              @for (row of previewRows(); track row.time) {
                <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2 py-2">
                  <time class="w-[4.625rem] shrink-0 text-hour text-ink">{{ row.time }}</time>
                  <div
                    class="grid min-w-[min(14rem,100%)] flex-[1_1_14rem] grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] items-stretch gap-2"
                  >
                    @for (slot of row.slots; track slot.id) {
                      <app-slot-button
                        [timeLabel]="row.time"
                        [courtLabel]="slot.courtKey | transloco"
                        [priceCents]="slot.priceCents"
                        [state]="slotState(slot)"
                        [showAlertAction]="slot.showAlert ?? false"
                        (selected)="toggleSlot(slot.id)"
                        (alertRequested)="requestAlert(row.time, slot)"
                      />
                    }
                  </div>
                </div>
              }
            </div>

            @if (selectedSlotContext(); as ctx) {
              <app-booking-bar
                [sticky]="false"
                [summary]="
                  'dev-ui.preview.bookingSummary'
                    | transloco
                      : {
                          court: (ctx.courtKey | transloco),
                          day: ctx.dayText,
                          time: ctx.time
                        }
                "
                [detail]="
                  'dev-ui.preview.bookingDetail'
                    | transloco: { deposit: ctx.depositText, balance: ctx.balanceText }
                "
                [actionLabel]="'dev-ui.preview.bookingAction' | transloco"
                [ariaLabel]="'dev-ui.preview.bookingBarLabel' | transloco"
                (action)="triggerPreviewBooking(ctx)"
              />
            } @else {
              <p class="border-t border-line px-4 py-3 text-small text-muted" aria-live="polite">
                {{ 'dev-ui.preview.noneSelected' | transloco }}
              </p>
            }
          </div>
        </div>
      </section>

      <!-- 02. Court Plans -->
      <section class="border-b border-line py-8" aria-labelledby="sec-plans">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">02</span>
          <h2 id="sec-plans" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.courtPlans' | transloco }}
          </h2>
        </div>

        <div class="mt-4 grid gap-6 sm:grid-cols-2">
          <div class="flex gap-1">
            @for (sport of allSports; track sport) {
              <app-court-plan [sport]="sport" class="h-[10.625rem] flex-1" />
            }
          </div>

          <div class="flex flex-col justify-between border border-line bg-surface p-4">
            <div class="flex gap-2">
              @for (sport of allSports; track sport) {
                <app-court-plan [sport]="sport" [monochrome]="true" class="h-24 flex-1" />
              }
            </div>
            <p class="mt-2 text-small text-muted">
              {{ 'dev-ui.preview.monochromeLabel' | transloco }}
            </p>
          </div>
        </div>
      </section>

      <!-- 03. Tokens & Typography -->
      <section class="border-b border-line py-8" aria-labelledby="sec-tokens">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">03</span>
          <h2 id="sec-tokens" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.tokens' | transloco }}
          </h2>
        </div>

        <p class="mt-4 text-small font-bold text-muted">
          {{ 'dev-ui.tokens.colors' | transloco }}
        </p>
        <div
          class="mt-2 grid grid-cols-2 border-t border-l border-line sm:grid-cols-4 lg:grid-cols-6"
        >
          @for (swatch of swatches; track swatch.name) {
            <div class="border-r border-b border-line bg-surface">
              <div
                class="flex h-14 items-end justify-between p-2"
                [style.background-color]="'var(' + swatch.token + ')'"
              >
                <span
                  class="text-small font-bold tabular-nums"
                  [class.text-ink]="swatch.darkText"
                  [class.text-surface]="!swatch.darkText"
                >
                  @if (swatch.contrastKey) {
                    {{ swatch.contrastKey | transloco }}
                  } @else {
                    {{ swatch.contrast }}
                  }
                </span>
              </div>
              <div class="p-2">
                <p class="text-small font-bold text-ink">{{ swatch.name }}</p>
                <p class="text-small text-muted">{{ swatch.token }}</p>
              </div>
            </div>
          }
        </div>

        <p class="mt-6 text-small font-bold text-muted">
          {{ 'dev-ui.tokens.type' | transloco }}
        </p>
        <div class="mt-2 divide-y divide-line border border-line bg-surface">
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-hero · 900 · w122</span>
            <p class="min-w-0 text-hero text-ink">{{ 'dev-ui.tokens.heroSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-hero-long · 900 · w122</span>
            <p class="min-w-0 text-hero-long text-ink">{{ 'dev-ui.tokens.heroLongSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-title · 850 · w112</span>
            <p class="min-w-0 text-title text-ink">{{ 'dev-ui.tokens.titleSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-hour · 850 · w84</span>
            <p class="min-w-0 text-hour text-ink">{{ 'dev-ui.tokens.hourSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-price · 800 · w100</span>
            <p class="min-w-0 text-price text-ink">{{ 'dev-ui.tokens.priceSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-lead · 850 · w100</span>
            <p class="min-w-0 text-lead text-ink">{{ 'dev-ui.tokens.leadSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-action · 800 · w100</span>
            <p class="min-w-0 text-action text-ink">{{ 'dev-ui.tokens.actionSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-tab · 750 · w100</span>
            <p class="min-w-0 text-tab text-ink">{{ 'dev-ui.tokens.tabSample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-body · 400 · w100</span>
            <p class="min-w-0 text-body text-ink">{{ 'dev-ui.tokens.bodySample' | transloco }}</p>
          </div>
          <div class="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:items-baseline">
            <span class="min-w-0 break-words text-small text-muted">text-small · 550 · w100</span>
            <p class="min-w-0 text-small text-muted">{{ 'dev-ui.tokens.smallSample' | transloco }}</p>
          </div>
        </div>
      </section>

      <!-- 04. Buttons -->
      <section class="border-b border-line py-8" aria-labelledby="sec-buttons">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">04</span>
          <h2 id="sec-buttons" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.buttons' | transloco }}
          </h2>
        </div>

        <div class="mt-4 flex flex-wrap items-center gap-3 border border-line bg-surface p-4">
          <app-button variant="primary" [busy]="demoBusy()">
            {{ (demoBusy() ? 'dev-ui.buttons.busy' : 'dev-ui.buttons.primary') | transloco }}
          </app-button>
          <app-button variant="secondary">
            {{ 'dev-ui.buttons.secondary' | transloco }}
          </app-button>
          <app-button variant="quiet">
            {{ 'dev-ui.buttons.quiet' | transloco }}
          </app-button>
          <app-button variant="danger">
            {{ 'dev-ui.buttons.danger' | transloco }}
          </app-button>
          <app-button variant="primary" [disabled]="true">
            {{ 'dev-ui.buttons.disabled' | transloco }}
          </app-button>
          <app-button variant="secondary" size="sm" (click)="demoBusy.set(!demoBusy())">
            {{ 'dev-ui.buttons.toggleBusy' | transloco }}
          </app-button>
        </div>

        <div class="mt-4 space-y-2 border border-line bg-surface p-4">
          <p class="text-small font-bold text-muted">
            {{ 'ui.backLink.heading' | transloco }}
          </p>
          <div class="flex flex-wrap items-center gap-6">
            <app-back-link [label]="'nav.clubs' | transloco" to="/clubes" />
            <app-back-link
              [label]="'nav.schedule' | transloco"
              [to]="['/c', 'club-demo']"
              [queryParams]="{ dia: '2027-01-10', deporte: 'padel' }"
            />
            <app-back-link
              [label]="'ui.backLink.clubExample' | transloco"
              [to]="['/c', 'club-demo']"
            />
            <app-back-link [label]="'nav.home' | transloco" to="/" />
          </div>
        </div>
      </section>

      <!-- 05. Form Fields -->
      <section class="border-b border-line py-8" aria-labelledby="sec-fields">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">05</span>
          <h2 id="sec-fields" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.fields' | transloco }}
          </h2>
        </div>

        <div class="mt-4 grid gap-6 border border-line bg-surface p-4 sm:grid-cols-2 sm:p-6">
          <app-field
            [label]="'dev-ui.fields.nameLabel' | transloco"
            [help]="'dev-ui.fields.nameHelp' | transloco"
            [required]="true"
          >
            <input
              appInput
              type="text"
              [value]="nameValue()"
              (input)="onNameInput($event)"
              [placeholder]="'dev-ui.fields.namePlaceholder' | transloco"
            />
          </app-field>

          <app-field
            [label]="'dev-ui.fields.emailLabel' | transloco"
            [error]="'dev-ui.fields.emailError' | transloco"
            [required]="true"
          >
            <input
              appInput
              type="email"
              [value]="emailValue()"
              (input)="onEmailInput($event)"
              [placeholder]="'dev-ui.fields.emailPlaceholder' | transloco"
            />
          </app-field>

          <app-field
            [label]="'dev-ui.fields.sportLabel' | transloco"
            [help]="'dev-ui.fields.sportHelp' | transloco"
          >
            <app-select [options]="sportOptions()" [(value)]="selectedSport" />
          </app-field>

          <div class="flex items-center">
            <app-checkbox
              [(checked)]="acceptedPolicy"
              [label]="'dev-ui.fields.termsLabel' | transloco"
              [help]="'dev-ui.fields.termsHelp' | transloco"
            />
          </div>
        </div>
      </section>

      <!-- 06. Status Tags & Pipes -->
      <section class="border-b border-line py-8" aria-labelledby="sec-status">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">06</span>
          <h2 id="sec-status" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.status' | transloco }}
          </h2>
        </div>

        <div class="mt-4 space-y-6 border border-line bg-surface p-4 sm:p-6">
          <div class="flex flex-wrap gap-2">
            @for (status of bookingStatuses; track status) {
              <app-status-tag [bookingStatus]="status" />
            }
          </div>

          <div class="grid gap-6 border-t border-line pt-4 sm:grid-cols-2">
            <div class="min-w-0">
              <p class="text-small font-bold break-words text-muted">
                {{ 'dev-ui.status.moneyLabel' | transloco }}
              </p>
              <dl class="mt-2 divide-y divide-line border border-line">
                <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                  <dt class="text-small text-muted">{{ 'dev-ui.status.moneyShort' | transloco }}</dt>
                  <dd class="text-price text-ink">{{ 960000 | money }}</dd>
                </div>
                <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                  <dt class="text-small text-muted">{{ 'dev-ui.status.moneyCurrency' | transloco }}</dt>
                  <dd class="text-price text-ink">{{ 960000 | money: 'currency' }}</dd>
                </div>
                <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                  <dt class="text-small text-muted">{{ 'dev-ui.status.moneyCents' | transloco }}</dt>
                  <dd class="text-price text-ink">{{ 3200050 | money }}</dd>
                </div>
              </dl>
            </div>

            <div class="min-w-0">
              <p class="text-small font-bold break-words text-muted">
                {{ 'dev-ui.status.timeLabel' | transloco }}
              </p>
              <dl class="mt-2 divide-y divide-line border border-line">
                <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                  <dt class="text-small text-muted">{{ 'dev-ui.status.timeDateTime' | transloco }}</dt>
                  <dd class="text-small font-bold tabular-nums text-ink">
                    {{ sampleInstant | clubTime: clubTimeZone : 'datetime' }}
                  </dd>
                </div>
                <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                  <dt class="text-small text-muted">{{ 'dev-ui.status.timeOnly' | transloco }}</dt>
                  <dd class="text-hour text-ink">
                    {{ sampleInstant | clubTime: clubTimeZone : 'time' }}
                  </dd>
                </div>
                <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                  <dt class="text-small text-muted">{{ 'dev-ui.status.timeShort' | transloco }}</dt>
                  <dd class="text-small font-bold tabular-nums text-ink">
                    {{ sampleInstant | clubTime: clubTimeZone : 'shortDate' }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </section>

      <!-- 07. Dialog, Drawer & Toasts -->
      <section class="border-b border-line py-8" aria-labelledby="sec-overlays">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">07</span>
          <h2 id="sec-overlays" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.overlays' | transloco }}
          </h2>
        </div>

        <div class="mt-4 flex flex-wrap gap-3 border border-line bg-surface p-4">
          <app-button variant="primary" (click)="dialogOpen.set(true)">
            {{ 'dev-ui.overlays.openDialog' | transloco }}
          </app-button>
          <app-button variant="secondary" (click)="drawerOpen.set(true)">
            {{ 'dev-ui.overlays.openDrawer' | transloco }}
          </app-button>
          <app-button variant="secondary" (click)="showToast('success')">
            {{ 'dev-ui.overlays.toastSuccess' | transloco }}
          </app-button>
          <app-button variant="secondary" (click)="showToast('error')">
            {{ 'dev-ui.overlays.toastError' | transloco }}
          </app-button>
          <app-button variant="quiet" (click)="showToast('info')">
            {{ 'dev-ui.overlays.toastInfo' | transloco }}
          </app-button>
        </div>

        <app-dialog
          [(open)]="dialogOpen"
          [title]="'dev-ui.overlays.dialogTitle' | transloco"
          [description]="'dev-ui.overlays.dialogDescription' | transloco"
        >
          <p class="text-body text-ink">
            {{ 'dev-ui.overlays.dialogBody' | transloco }}
          </p>

          <ng-container dialog-footer>
            <app-button variant="quiet" (click)="dialogOpen.set(false)">
              {{ 'ui.cancel' | transloco }}
            </app-button>
            <app-button variant="danger" (click)="confirmDialog()">
              {{ 'dev-ui.overlays.dialogConfirm' | transloco }}
            </app-button>
          </ng-container>
        </app-dialog>

        <app-drawer
          [(open)]="drawerOpen"
          [title]="'dev-ui.overlays.drawerTitle' | transloco"
        >
          <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-line pb-3">
              <span class="text-hour text-ink">19:30 – 21:00</span>
              <app-status-tag bookingStatus="CONFIRMED" />
            </div>

            <dl class="divide-y divide-line border border-line">
              <div class="px-3 py-2.5">
                <dt class="text-small text-muted">{{ 'dev-ui.table.colCourt' | transloco }}</dt>
                <dd class="text-body font-bold text-ink">
                  {{ 'dev-ui.overlays.drawerCourt' | transloco }}
                </dd>
              </div>
              <div class="px-3 py-2.5">
                <dt class="text-small text-muted">{{ 'dev-ui.table.colPlayer' | transloco }}</dt>
                <dd class="text-body text-ink">
                  {{ 'dev-ui.overlays.drawerCustomer' | transloco }}
                </dd>
              </div>
              <div class="px-3 py-2.5">
                <dt class="text-small text-muted">{{ 'dev-ui.overlays.drawerBalance' | transloco }}</dt>
                <dd class="text-price text-ink">{{ 2240000 | money }}</dd>
              </div>
            </dl>

            <p class="text-small text-muted">
              {{ 'dev-ui.overlays.drawerNotes' | transloco }}
            </p>
          </div>

          <ng-container drawer-footer>
            <app-button variant="quiet" (click)="drawerOpen.set(false)">
              {{ 'ui.cancel' | transloco }}
            </app-button>
            <app-button variant="primary" (click)="drawerAction()">
              {{ 'dev-ui.overlays.drawerAction' | transloco }}
            </app-button>
          </ng-container>
        </app-drawer>
      </section>

      <!-- 08. Loading, Empty & Error States -->
      <section class="border-b border-line py-8" aria-labelledby="sec-states">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">08</span>
          <h2 id="sec-states" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.states' | transloco }}
          </h2>
        </div>

        <div class="mt-4 space-y-6">
          <div class="space-y-2">
            <p class="text-small font-bold text-muted">
              {{ 'dev-ui.states.loadingHeading' | transloco }}
            </p>
            <app-skeleton variant="slot" [count]="4" />
          </div>

          <div class="grid gap-4 lg:grid-cols-2">
            <app-empty-state
              class="min-w-0"
              [sport]="previewSport()"
              [headingLevel]="3"
              [title]="'dev-ui.states.emptyTitle' | transloco"
              [description]="'dev-ui.states.emptyDescription' | transloco"
            >
              <app-button variant="secondary">
                {{ 'dev-ui.states.emptyAction' | transloco }}
              </app-button>
            </app-empty-state>

            <div class="min-w-0 space-y-2">
              <app-error-state
                [headingLevel]="3"
                [title]="'dev-ui.states.errorTitle' | transloco"
                [message]="'dev-ui.states.errorMessage' | transloco"
                (retry)="retryCount.set(retryCount() + 1)"
              />
              @if (retryCount() > 0) {
                <p class="text-small tabular-nums text-muted" aria-live="polite">
                  {{ 'dev-ui.states.retryCount' | transloco: { count: retryCount() } }}
                </p>
              }
            </div>
          </div>
        </div>
      </section>

      <!-- 09. Data Table & Pagination -->
      <section class="py-8" aria-labelledby="sec-table">
        <div class="flex items-baseline gap-3">
          <span class="text-hour text-muted">09</span>
          <h2 id="sec-table" class="min-w-0 text-title text-ink">
            {{ 'dev-ui.sections.table' | transloco }}
          </h2>
        </div>

        <div class="mt-4">
          <app-data-table
            [columns]="tableColumns()"
            [rows]="pagedRows()"
            [caption]="'dev-ui.table.caption' | transloco"
            [trackByFn]="trackBooking"
            [emptyTitle]="'dev-ui.table.emptyFilter' | transloco"
          >
            <ng-template appTableCell="time" let-row>
              <span class="text-hour text-ink">{{ row.time }}</span>
            </ng-template>
            <ng-template appTableCell="court" let-row>
              {{ row.courtKey | transloco }}
            </ng-template>
            <ng-template appTableCell="deposit" let-row>
              <span class="font-bold tabular-nums">{{ row.depositCents | money }}</span>
            </ng-template>
            <ng-template appTableCell="status" let-row>
              <app-status-tag [bookingStatus]="row.status" />
            </ng-template>
          </app-data-table>

          <app-pagination
            [page]="tablePage()"
            [pageSize]="pageSize"
            [totalItems]="allRows.length"
            (pageChange)="tablePage.set($event)"
          />
        </div>
      </section>
    </div>
  `,
})
export class DevUiComponent {
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);

  protected readonly clubTimeZone = 'America/Argentina/Cordoba';
  protected readonly sampleInstant = '2027-01-10T22:30:00Z';
  protected readonly allSports: readonly Sport[] = ['PADEL', 'FOOTBALL_5', 'TENNIS'];

  protected readonly swatches: readonly ColorSwatch[] = [
    { name: 'surface', token: '--color-surface', contrastKey: 'dev-ui.tokens.swatchPage', darkText: true },
    { name: 'bg', token: '--color-bg', contrastKey: 'dev-ui.tokens.swatchPanel', darkText: true },
    { name: 'ink', token: '--color-ink', contrast: '16.2', darkText: false },
    { name: 'muted', token: '--color-muted', contrast: '6.6', darkText: false },
    { name: 'line', token: '--color-line', contrastKey: 'dev-ui.tokens.swatchGrid', darkText: true },
    { name: 'control', token: '--color-control', contrast: '3.9', darkText: true },
    { name: 'court', token: '--color-court', contrast: '6.6', darkText: false },
    { name: 'court-strong', token: '--color-court-strong', contrast: '10.6', darkText: false },
    { name: 'ball', token: '--color-ball', contrast: '12.2', darkText: true },
    { name: 'taken', token: '--color-taken', contrast: '5.7', darkText: true },
    { name: 'turf', token: '--color-turf', contrast: '6.1', darkText: false },
    { name: 'turf-strong', token: '--color-turf-strong', contrast: '9.5', darkText: false },
    { name: 'clay', token: '--color-clay', contrast: '5.8', darkText: false },
    { name: 'clay-strong', token: '--color-clay-strong', contrast: '9.1', darkText: false },
    { name: 'held', token: '--color-held', contrast: '5.8', darkText: true },
    { name: 'warn', token: '--color-warn', contrast: '5.8', darkText: false },
    { name: 'danger', token: '--color-danger', contrast: '6.5', darkText: false },
  ];

  protected readonly bookingStatuses: readonly BookingStatus[] = [
    'CONFIRMED',
    'PENDING_PAYMENT',
    'COMPLETED',
    'NO_SHOW',
    'CANCELLED',
    'EXPIRED',
  ];

  protected readonly previewSport = signal<Sport>('PADEL');
  protected readonly selectedDate = signal('2027-01-10');
  protected readonly selectedSlotId = signal<string | null>(DEFAULT_SLOT_BY_SPORT.PADEL);

  protected readonly demoBusy = signal(false);
  protected readonly nameValue = signal('');
  protected readonly emailValue = signal('ana@');
  protected readonly selectedSport = signal<string | null>('PADEL');
  protected readonly acceptedPolicy = signal(true);

  protected readonly dialogOpen = signal(false);
  protected readonly drawerOpen = signal(false);
  protected readonly retryCount = signal(0);

  protected readonly pageSize = 4;
  protected readonly tablePage = signal(0);

  private readonly sportPadelLabel = translateSignal('fields.sportPadel', {}, 'dev-ui');
  private readonly sportFootball5Label = translateSignal('fields.sportFootball5', {}, 'dev-ui');
  private readonly sportTennisLabel = translateSignal('fields.sportTennis', {}, 'dev-ui');

  private readonly colTimeHeader = translateSignal('table.colTime', {}, 'dev-ui');
  private readonly colCourtHeader = translateSignal('table.colCourt', {}, 'dev-ui');
  private readonly colPlayerHeader = translateSignal('table.colPlayer', {}, 'dev-ui');
  private readonly colDepositHeader = translateSignal('table.colDeposit', {}, 'dev-ui');
  private readonly colStatusHeader = translateSignal('table.colStatus', {}, 'dev-ui');

  protected readonly sportOptions = computed<readonly SelectOption<string>[]>(() => [
    { value: 'PADEL', label: this.sportPadelLabel() },
    { value: 'FOOTBALL_5', label: this.sportFootball5Label() },
    { value: 'TENNIS', label: this.sportTennisLabel() },
  ]);

  protected readonly sampleDays = computed<readonly DateStripDay[]>(() => {
    const lang = this.locale.lang();
    const localeTag = lang === 'en' ? 'en-US' : 'es-AR';
    const base = new Date('2027-01-10T15:00:00Z');
    const weekdayFmt = new Intl.DateTimeFormat(localeTag, {
      weekday: 'short',
      timeZone: this.clubTimeZone,
    });
    const monthFmt = new Intl.DateTimeFormat(localeTag, {
      month: 'short',
      timeZone: this.clubTimeZone,
    });

    return Array.from({ length: 7 }, (_, offset) => {
      const date = new Date(base.getTime() + offset * 86_400_000);
      const iso = date.toISOString().slice(0, 10);
      const rawWeekday = weekdayFmt.format(date).replace(/\.$/, '');
      const weekdayLabel = rawWeekday.charAt(0).toUpperCase() + rawWeekday.slice(1);
      return {
        date: iso,
        weekdayLabel,
        dayNumber: String(10 + offset),
        monthLabel: monthFmt.format(date).replace(/\.$/, ''),
        isToday: offset === 0,
      };
    });
  });

  protected readonly previewRows = computed(() => PREVIEW_ROWS_BY_SPORT[this.previewSport()]);

  protected readonly selectedSlotContext = computed(() => {
    const lang = this.locale.lang();
    const localeTag = lang === 'en' ? 'en-US' : 'es-AR';
    const chosenId = this.selectedSlotId();
    if (!chosenId) {
      return null;
    }

    for (const row of this.previewRows()) {
      for (const slot of row.slots) {
        if (slot.id === chosenId && slot.baseState === 'AVAILABLE') {
          const date = new Date(`${this.selectedDate()}T15:00:00Z`);
          const dayText = new Intl.DateTimeFormat(localeTag, {
            weekday: 'long',
            day: 'numeric',
            timeZone: this.clubTimeZone,
          }).format(date);
          const deposit = Math.round(slot.priceCents * 0.3);
          const balance = slot.priceCents - deposit;

          return {
            courtKey: slot.courtKey,
            time: row.time,
            dayText,
            depositText: formatMoney(deposit),
            balanceText: formatMoney(balance),
          };
        }
      }
    }
    return null;
  });

  protected readonly allRows: readonly SampleBookingRow[] = [
    {
      reference: 'K7M2QX9P',
      time: '18:00',
      courtKey: 'dev-ui.preview.court1',
      player: 'Ana Pérez',
      depositCents: 720000,
      status: 'CONFIRMED',
    },
    {
      reference: 'M4N8RT2V',
      time: '19:30',
      courtKey: 'dev-ui.preview.court1',
      player: 'Lucas Gómez',
      depositCents: 960000,
      status: 'PENDING_PAYMENT',
    },
    {
      reference: 'P9W3HK6D',
      time: '20:00',
      courtKey: 'dev-ui.preview.court3',
      player: 'Martín Ruiz',
      depositCents: 1350000,
      status: 'COMPLETED',
    },
    {
      reference: 'Q2B5YF8L',
      time: '21:00',
      courtKey: 'dev-ui.preview.court2',
      player: 'Sofía Díaz',
      depositCents: 960000,
      status: 'CANCELLED',
    },
    {
      reference: 'R6C9ZN4S',
      time: '21:30',
      courtKey: 'dev-ui.preview.court3',
      player: 'Diego Torres',
      depositCents: 1350000,
      status: 'NO_SHOW',
    },
    {
      reference: 'T8J4VP7X',
      time: '22:30',
      courtKey: 'dev-ui.preview.court2',
      player: 'Valentina Sosa',
      depositCents: 960000,
      status: 'EXPIRED',
    },
    {
      reference: 'W3K7LM5N',
      time: '16:30',
      courtKey: 'dev-ui.preview.court1',
      player: 'Camila Vera',
      depositCents: 720000,
      status: 'CONFIRMED',
    },
    {
      reference: 'X5P2QR8T',
      time: '17:00',
      courtKey: 'dev-ui.preview.court4',
      player: 'Nicolás Paz',
      depositCents: 840000,
      status: 'CONFIRMED',
    },
  ];

  protected readonly tableColumns = computed<readonly DataTableColumn<SampleBookingRow>[]>(() => [
    { key: 'time', header: this.colTimeHeader(), numeric: true },
    { key: 'court', header: this.colCourtHeader() },
    {
      key: 'player',
      header: this.colPlayerHeader(),
      accessor: (row) => row.player,
    },
    {
      key: 'deposit',
      header: this.colDepositHeader(),
      align: 'right',
      numeric: true,
    },
    { key: 'status', header: this.colStatusHeader() },
  ]);

  protected readonly pagedRows = computed(() => {
    const start = this.tablePage() * this.pageSize;
    return this.allRows.slice(start, start + this.pageSize);
  });

  protected readonly trackBooking = (_index: number, row: SampleBookingRow) => row.reference;

  protected onPreviewSportChange(sport: Sport | null): void {
    if (!sport) {
      return;
    }
    this.previewSport.set(sport);
    this.selectedSlotId.set(DEFAULT_SLOT_BY_SPORT[sport]);
  }

  protected slotState(slot: PreviewSlot): SlotButtonState {
    if (slot.baseState === 'AVAILABLE' && this.selectedSlotId() === slot.id) {
      return 'SELECTED';
    }
    return slot.baseState;
  }

  protected toggleSlot(id: string): void {
    this.selectedSlotId.set(this.selectedSlotId() === id ? null : id);
  }

  protected requestAlert(time: string, slot: PreviewSlot): void {
    const court = this.transloco.translate(slot.courtKey);
    const msg = this.transloco.translate('dev-ui.preview.alertRequested', { time, court });
    this.toast.info(msg);
  }

  protected triggerPreviewBooking(ctx: { courtKey: string; time: string }): void {
    const court = this.transloco.translate(ctx.courtKey);
    const msg = this.transloco.translate('dev-ui.preview.bookingTriggered', {
      court,
      time: ctx.time,
    });
    this.toast.success(msg);
  }

  protected onNameInput(event: Event): void {
    this.nameValue.set((event.target as HTMLInputElement).value);
  }

  protected onEmailInput(event: Event): void {
    this.emailValue.set((event.target as HTMLInputElement).value);
  }

  protected showToast(tone: 'success' | 'error' | 'info'): void {
    const key =
      tone === 'success'
        ? 'dev-ui.overlays.toastSuccessMsg'
        : tone === 'error'
          ? 'dev-ui.overlays.toastErrorMsg'
          : 'dev-ui.overlays.toastInfoMsg';
    const message = this.transloco.translate(key);

    if (tone === 'success') {
      this.toast.success(message);
    } else if (tone === 'error') {
      this.toast.error(message);
    } else {
      this.toast.info(message);
    }
  }

  protected confirmDialog(): void {
    this.dialogOpen.set(false);
    this.showToast('success');
  }

  protected drawerAction(): void {
    this.drawerOpen.set(false);
    this.showToast('success');
  }
}
