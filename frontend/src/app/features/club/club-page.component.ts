import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, NavigationEnd, ParamMap, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService, translateSignal } from '@jsverse/transloco';
import { filter } from 'rxjs';
import { Api } from '../../api/api';
import { getAvailability } from '../../api/fn/availability/get-availability';
import { getClub } from '../../api/fn/clubs/get-club';
import { ClubDetail } from '../../api/models/club-detail';
import { DayAvailability } from '../../api/models/day-availability';
import { Sport } from '../../api/models/sport';
import { APP_NAME } from '../../app.constants';
import { isApiError } from '../../core/http/api-error';
import { LocaleService } from '../../core/i18n/locale.service';
import { formatClubTime } from '../../core/pipes/club-time.pipe';
import { formatMoney } from '../../core/pipes/money.pipe';
import { SessionService } from '../../core/session/session.service';
import { PlayerLayoutService } from '../../shared/layouts/player-layout/player-layout.service';
import { BackLinkComponent } from '../../shared/ui/back-link/back-link.component';
import {
  BookingBarComponent,
  ButtonComponent,
  ClubHeroComponent,
  DateStripComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  SkeletonComponent,
  SlotButtonComponent,
  SlotButtonState,
  SPORT_ORDER,
  SportTabsComponent,
} from '../../shared/ui';
import {
  buildHourRows,
  ClubHourRow,
  ClubSlotCell,
  dayHasAvailableSportSlot,
  findMatchingAvailableSlot,
  findNextOpenDate,
  hasAvailableSlots,
  isTimeParam,
  listCandidateOpenDates,
  resolveLastBookableDate,
  sportFromQueryParam,
  sportToQueryParam,
} from './club-availability.utils';
import {
  buildDateStripDays,
  CLUB_CLOCK,
  formatIsoDateButton,
  formatIsoDateLong,
  isIsoDate,
  todayInTimeZone,
} from './club-time.utils';

type ClubLoadState = 'loading' | 'success' | 'not-found' | 'error';
type AvailabilityLoadState = 'loading' | 'success' | 'error';

interface InitialUrlQuery {
  readonly dia: string | null;
  readonly deporte: string | null;
  readonly cancha: string | null;
  readonly hora: string | null;
}

interface PendingSlotSelection {
  readonly courtId: string;
  readonly timeLabel: string;
}

@Component({
  selector: 'app-club-page',
  imports: [
    RouterLink,
    TranslocoPipe,
    BackLinkComponent,
    ClubHeroComponent,
    DateStripComponent,
    SportTabsComponent,
    SlotButtonComponent,
    BookingBarComponent,
    ButtonComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-1 flex-col',
    '[attr.data-sport]': 'activeSport()',
  },
  template: `
    <ng-template #backLinkTpl>
      <app-back-link
        [label]="'nav.clubs' | transloco"
        to="/clubes"
        [surface]="layout.splitBackLinkInHero() ? 'hero' : 'light'"
      />
    </ng-template>

    <ng-template #heroTpl>
      @if (club(); as currentClub) {
        <app-club-hero
          [name]="currentClub.name"
          [sport]="activeSport()"
          [sports]="clubSports()"
          [headingLevel]="1"
          [splitMode]="true"
          (sportSelected)="onSportSelected($event)"
        >
          <div class="flex min-w-0 flex-col items-start gap-0.5">
            <a
              [href]="mapsUrl(currentClub)"
              target="_blank"
              rel="noopener noreferrer"
              [attr.aria-label]="
                'club.detail.openMapAria' | transloco: { address: fullAddress(currentClub) }
              "
              class="inline-flex min-h-[2.75rem] max-w-full items-center break-words text-body leading-[1.375rem] font-[550] text-surface underline decoration-surface/75 underline-offset-4 hover:decoration-surface"
            >
              {{ fullAddress(currentClub) }}
            </a>

            @if (currentClub.phone) {
              <a
                [href]="phoneHref(currentClub.phone)"
                [attr.aria-label]="
                  'club.detail.callClubAria' | transloco: { phone: currentClub.phone }
                "
                class="inline-flex min-h-[2.75rem] max-w-full items-center break-words text-small leading-5 font-[550] text-surface underline decoration-surface/75 underline-offset-4 hover:decoration-surface"
              >
                {{ currentClub.phone }}
              </a>
            }
          </div>
        </app-club-hero>
      } @else {
        <section
          aria-hidden="true"
          class="flex h-full min-h-[24.375rem] flex-col justify-end bg-taken p-5 min-[700px]:min-h-dvh"
        >
          <div class="flex flex-col gap-3">
            <div class="h-11 w-3/4 animate-pulse bg-line"></div>
            <div class="h-5 w-2/3 animate-pulse bg-line"></div>
          </div>
        </section>
      }
    </ng-template>

    @switch (clubState()) {
      @case ('loading') {
        <div
          class="flex min-w-0 flex-1 flex-col px-4 pb-6"
          [class.pt-3]="!layout.splitBackLinkInHero()"
          [class.pt-[1.125rem]]="layout.splitBackLinkInHero()"
        >
          @if (!layout.splitBackLinkInHero()) {
            <app-back-link [label]="'nav.clubs' | transloco" to="/clubes" class="mb-2" />
          }
          <h1 class="sr-only">{{ 'club.detail.heading' | transloco }}</h1>
          <div
            role="status"
            aria-busy="true"
            [attr.aria-label]="'club.detail.loadingClub' | transloco"
            class="flex flex-col gap-5"
          >
            <span class="sr-only">{{ 'club.detail.loadingClub' | transloco }}</span>
            <app-skeleton variant="line" [count]="1" height="3.75rem" />
            <div aria-hidden="true" class="flex flex-col gap-2 py-2">
              @for (row of skeletonRows; track row) {
                <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2 py-2">
                  <div class="h-8 w-[4.5rem] shrink-0 animate-pulse bg-taken"></div>
                  <div
                    class="grid min-w-[min(12rem,100%)] flex-[1_1_12rem] grid-cols-[repeat(auto-fit,minmax(min(8.375rem,100%),1fr))] gap-2"
                  >
                    <div class="h-[4.125rem] animate-pulse bg-taken"></div>
                    <div class="h-[4.125rem] animate-pulse bg-taken"></div>
                  </div>
                </div>
              }
            </div>
          </div>
        </div>
      }

      @case ('not-found') {
        <section class="court-container pt-4 pb-12 sm:pb-16">
          <app-back-link [label]="'nav.clubs' | transloco" to="/clubes" class="mb-4" />
          <div class="border-2 border-ink bg-surface p-8">
            <p class="text-hour text-muted">404</p>
            <h1 class="mt-2 text-title text-ink">
              {{ 'club.detail.notFoundHeading' | transloco }}
            </h1>
            <p class="mt-2 max-w-md text-body text-muted">
              {{ 'club.detail.notFoundDescription' | transloco }}
            </p>
            <div class="mt-6">
              <a
                routerLink="/clubes"
                class="inline-flex min-h-[3.375rem] items-center justify-center bg-ink px-6 py-3 text-action text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong"
              >
                {{ 'club.detail.backToClubs' | transloco }}
              </a>
            </div>
          </div>
        </section>
      }

      @case ('error') {
        <section class="court-container pt-4 pb-12 sm:pb-16">
          <app-back-link [label]="'nav.clubs' | transloco" to="/clubes" class="mb-4" />
          <h1 class="sr-only">{{ 'club.detail.heading' | transloco }}</h1>
          <app-error-state
            [title]="'club.detail.errorClubTitle' | transloco"
            [message]="clubErrorKey() | transloco"
            (retry)="retryClub()"
          />
        </section>
      }

      @case ('success') {
        <div class="flex min-w-0 flex-1 flex-col">
          <div
            class="flex flex-col gap-3.5 px-4"
            [class.pt-3]="!layout.splitBackLinkInHero()"
            [class.pt-[1.125rem]]="layout.splitBackLinkInHero()"
          >
            @if (!layout.splitBackLinkInHero()) {
              <app-back-link [label]="'nav.clubs' | transloco" to="/clubes" />
            }
            <app-date-strip
              [days]="dateStripDays()"
              [selectedDate]="selectedDate()"
              (selectedDateChange)="onDateSelected($event)"
            />

            @if (clubSports().length > 1) {
              <app-sport-tabs
                [sports]="clubSports()"
                [selected]="activeSport()"
                [ariaLabel]="'club.detail.sportFilterLabel' | transloco"
                (selectedChange)="onSportSelected($event)"
              />
            }
          </div>

          <section
            class="flex-1 px-4 pt-1 pb-6"
            aria-labelledby="club-hours-heading"
          >
            <h2 id="club-hours-heading" class="sr-only">
              {{ 'club.detail.hoursHeading' | transloco }}
            </h2>

            @switch (availabilityState()) {
              @case ('loading') {
                <div
                  role="status"
                  aria-busy="true"
                  [attr.aria-label]="'club.detail.loadingSlots' | transloco"
                  class="flex flex-col gap-2 py-2"
                >
                  <span class="sr-only">{{ 'club.detail.loadingSlots' | transloco }}</span>
                  @for (row of skeletonRows; track row) {
                    <div aria-hidden="true" class="flex flex-wrap items-center gap-x-2.5 gap-y-2 py-2">
                      <div class="h-8 w-[4.5rem] shrink-0 animate-pulse bg-taken"></div>
                      <div
                        class="grid min-w-[min(12rem,100%)] flex-[1_1_12rem] grid-cols-[repeat(auto-fit,minmax(min(8.375rem,100%),1fr))] gap-2"
                      >
                        <div class="h-[4.125rem] animate-pulse bg-taken"></div>
                        <div class="h-[4.125rem] animate-pulse bg-taken"></div>
                      </div>
                    </div>
                  }
                </div>
              }

              @case ('error') {
                <div class="py-4">
                  <app-error-state
                    [headingLevel]="3"
                    [title]="'club.detail.errorSlotsTitle' | transloco"
                    [message]="availabilityErrorKey() | transloco"
                    (retry)="retryAvailability()"
                  />
                </div>
              }

              @case ('success') {
                @if (isOutsideWindow()) {
                  <div class="py-4">
                    <app-empty-state
                      [sport]="activeSport()"
                      [headingLevel]="3"
                      [title]="'club.detail.outsideWindowTitle' | transloco"
                      [description]="
                        'club.detail.outsideWindowDescription'
                          | transloco: { date: lastBookableLongLabel() }
                      "
                    >
                      <app-button
                        variant="primary"
                        (click)="onDateSelected(effectiveLastBookableDate())"
                      >
                        {{
                          'club.detail.goToLastBookable'
                            | transloco: { day: lastBookableButtonLabel() }
                        }}
                      </app-button>
                    </app-empty-state>
                  </div>
                } @else if (availability()?.open === false) {
                  <div class="py-4">
                    <app-empty-state
                      [sport]="activeSport()"
                      [headingLevel]="3"
                      [title]="'club.detail.closedTitle' | transloco"
                      [description]="
                        'club.detail.closedDescription' | transloco: { date: drawnDateLongLabel() }
                      "
                    >
                      @if (nextOpenDate(); as nextDay) {
                        <app-button variant="primary" (click)="onDateSelected(nextDay)">
                          {{ 'club.detail.nextOpenDay' | transloco: { day: formatButtonDay(nextDay) } }}
                        </app-button>
                      }
                    </app-empty-state>
                  </div>
                } @else if (hourRows().length === 0) {
                  <div class="py-4">
                    <app-empty-state
                      [sport]="activeSport()"
                      [headingLevel]="3"
                      [title]="'club.detail.noSlotsLeftTitle' | transloco"
                      [description]="
                        'club.detail.noSlotsLeftDescription'
                          | transloco: { date: drawnDateLongLabel() }
                      "
                    >
                      @if (nextSuggestedDay(); as nextDay) {
                        <app-button variant="primary" (click)="onDateSelected(nextDay)">
                          {{ 'club.detail.nextFreeDay' | transloco: { day: formatButtonDay(nextDay) } }}
                        </app-button>
                      }
                    </app-empty-state>
                  </div>
                } @else {
                  @if (!hasFreeSlots()) {
                    <div class="py-4">
                      <app-empty-state
                        [sport]="activeSport()"
                        [headingLevel]="3"
                        [title]="'club.detail.fullTitle' | transloco"
                        [description]="
                          'club.detail.fullDescription' | transloco: { date: drawnDateLongLabel() }
                        "
                      >
                        @if (nextFreeDayDate(); as nextDay) {
                          <app-button variant="primary" (click)="onDateSelected(nextDay)">
                            {{
                              'club.detail.nextFreeDay' | transloco: { day: formatButtonDay(nextDay) }
                            }}
                          </app-button>
                        }
                      </app-empty-state>
                    </div>
                  }

                  <div>
                    @for (row of hourRows(); track row.startsAt) {
                      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2 py-2">
                        <time
                          [attr.datetime]="row.startsAt"
                          class="w-[4.5rem] shrink-0 text-hour text-ink"
                        >
                          {{ row.timeLabel }}
                        </time>
                        <div
                          class="grid min-w-[min(12rem,100%)] flex-[1_1_12rem] grid-cols-[repeat(auto-fit,minmax(min(8.375rem,100%),1fr))] items-stretch gap-2"
                        >
                          @for (slot of row.slots; track slot.key) {
                            <app-slot-button
                              [timeLabel]="row.timeLabel"
                              [courtLabel]="slot.courtName"
                              [priceCents]="slot.priceCents"
                              [state]="slotButtonState(slot)"
                              [showAlertAction]="false"
                              (selected)="toggleSlot(slot)"
                            />
                          }
                        </div>
                      </div>
                    }
                  </div>
                }
              }
            }
          </section>

          @if (selectedSlot(); as chosen) {
            <app-booking-bar
              [sticky]="true"
              [summary]="
                'club.detail.bookingSummary'
                  | transloco: { court: chosen.courtName, datetime: bookingBarDateTime(chosen) }
              "
              [detail]="
                bookingBarDetailKey(chosen)
                  | transloco: bookingBarDetailParams(chosen)
              "
              [actionLabel]="'club.detail.bookAction' | transloco"
              [ariaLabel]="'club.detail.bookingBarLabel' | transloco"
              (action)="proceedToBooking(chosen)"
            />
          }
        </div>
      }
    }
  `,
})
export class ClubPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly transloco = inject(TranslocoService);
  protected readonly layout = inject(PlayerLayoutService);
  private readonly locale = inject(LocaleService);
  private readonly session = inject(SessionService);
  private readonly clock = inject(CLUB_CLOCK);
  private readonly destroyRef = inject(DestroyRef);

  private readonly heroTpl = viewChild<TemplateRef<unknown>>('heroTpl');
  private readonly backLinkTpl = viewChild<TemplateRef<unknown>>('backLinkTpl');

  private readonly notFoundTitle = translateSignal('detail.notFoundTitle', {}, 'club');

  protected readonly skeletonRows = [0, 1, 2, 3, 4];

  protected readonly clubState = signal<ClubLoadState>('loading');
  protected readonly club = signal<ClubDetail | null>(null);
  protected readonly clubErrorKey = signal('club.detail.errorClubDescription');

  protected readonly availabilityState = signal<AvailabilityLoadState>('loading');
  protected readonly availability = signal<DayAvailability | null>(null);
  protected readonly availabilityErrorKey = signal('club.detail.errorSlotsDescription');

  protected readonly activeSport = signal<Sport>('PADEL');
  protected readonly selectedDate = signal<string>('');
  protected readonly selectedSlotKey = signal<string | null>(null);
  protected readonly nextFreeDayDate = signal<string | null>(null);

  protected readonly clubSports = computed<readonly Sport[]>(() => {
    const current = this.club();
    if (!current) {
      return ['PADEL'];
    }
    const present = new Set<Sport>(current.courts.map((c) => c.sport));
    const ordered = SPORT_ORDER.filter((s) => present.has(s));
    return ordered.length > 0 ? ordered : ['PADEL'];
  });

  protected readonly todayIso = computed<string>(() => {
    const current = this.club();
    const tz = current?.timezone || 'America/Argentina/Cordoba';
    return todayInTimeZone(tz, this.clock());
  });

  protected readonly policyWindowDays = computed<number>(() => {
    const current = this.club();
    if (!current) {
      return 7;
    }
    return this.session.authenticated()
      ? current.policy.memberBookingWindowDays
      : current.policy.guestBookingWindowDays;
  });

  protected readonly effectiveLastBookableDate = computed<string>(() =>
    resolveLastBookableDate(
      this.todayIso(),
      this.policyWindowDays(),
      this.availability(),
      this.selectedDate(),
    ),
  );

  protected readonly isOutsideWindow = computed<boolean>(() => {
    const selected = this.selectedDate();
    const lastBookable = this.effectiveLastBookableDate();
    return Boolean(selected && lastBookable && selected > lastBookable);
  });

  protected readonly dateStripDays = computed(() => {
    const current = this.club();
    if (!current) {
      return [];
    }
    return buildDateStripDays(
      this.todayIso(),
      this.effectiveLastBookableDate(),
      this.selectedDate() || this.todayIso(),
      this.locale.lang(),
      current.openingHours,
    );
  });

  protected readonly hourRows = computed<readonly ClubHourRow[]>(() => {
    const current = this.club();
    const day = this.availability();
    if (!current || !day || !day.open) {
      return [];
    }
    return buildHourRows(day, this.activeSport(), current.timezone);
  });

  protected readonly hasFreeSlots = computed<boolean>(() => hasAvailableSlots(this.hourRows()));

  protected readonly selectedSlot = computed<ClubSlotCell | null>(() => {
    const key = this.selectedSlotKey();
    if (!key || this.isOutsideWindow()) {
      return null;
    }
    for (const row of this.hourRows()) {
      for (const slot of row.slots) {
        if (slot.key === key && slot.status === 'AVAILABLE') {
          return slot;
        }
      }
    }
    return null;
  });

  protected readonly drawnDateIso = computed<string>(() => {
    const avail = this.availability();
    if (avail && isIsoDate(avail.date)) {
      return avail.date;
    }
    return this.selectedDate() || this.todayIso();
  });

  protected readonly drawnDateLongLabel = computed<string>(() =>
    formatIsoDateLong(this.drawnDateIso(), this.locale.lang()),
  );

  protected readonly lastBookableLongLabel = computed<string>(() =>
    formatIsoDateLong(this.effectiveLastBookableDate(), this.locale.lang()),
  );

  protected readonly lastBookableButtonLabel = computed<string>(() =>
    formatIsoDateButton(this.effectiveLastBookableDate(), this.locale.lang()),
  );

  protected readonly nextOpenDate = computed<string | null>(() => {
    const current = this.club();
    const selected = this.selectedDate();
    if (!current || !selected) {
      return null;
    }
    return findNextOpenDate(selected, this.effectiveLastBookableDate(), current.openingHours);
  });

  protected readonly nextSuggestedDay = computed<string | null>(
    () => this.nextFreeDayDate() ?? this.nextOpenDate(),
  );

  private currentSlug = '';
  private clubRequestId = 0;
  private availabilityRequestId = 0;
  private nextFreeDayProbeId = 0;
  private pendingUrlSlot: PendingSlotSelection | null = null;
  private destroyed = false;

  constructor() {
    effect(() => {
      const tpl = this.heroTpl();
      const backTpl = this.backLinkTpl();
      const state = this.clubState();
      if ((state === 'loading' || state === 'success') && tpl) {
        this.layout.setSplitHero(tpl);
        this.layout.setSplitBackLink(backTpl ?? null);
      } else {
        this.layout.setSplitHero(null);
        this.layout.setSplitBackLink(null);
      }
    });

    effect(() => {
      // Track language, state, and club so document title stays in sync.
      this.locale.lang();
      this.clubState();
      this.club();
      this.notFoundTitle();
      this.scheduleDocumentTitle();
    });

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.scheduleDocumentTitle();
      });

    this.transloco
      .selectTranslate('detail.title', {}, 'club')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.scheduleDocumentTitle();
      });

    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const slug = params.get('slug')?.trim() ?? '';
      this.currentSlug = slug;
      const initialQuery = this.readQuery(this.route.snapshot.queryParamMap);
      void this.loadClub(slug, initialQuery);
    });

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.clubRequestId++;
      this.availabilityRequestId++;
      this.nextFreeDayProbeId++;
      this.layout.reset();
    });
  }

  private applyDocumentTitle(): void {
    if (this.destroyed) {
      return;
    }
    const state = this.clubState();
    const current = this.club();
    if (state === 'success' && current) {
      this.title.setTitle(`${current.name} · ${APP_NAME}`);
    } else if (state === 'not-found') {
      const label = this.notFoundTitle();
      this.title.setTitle(label ? `${label} · ${APP_NAME}` : APP_NAME);
    }
  }

  private scheduleDocumentTitle(): void {
    this.applyDocumentTitle();
    queueMicrotask(() => this.applyDocumentTitle());
  }

  protected retryClub(): void {
    const initialQuery = this.readQuery(this.route.snapshot.queryParamMap);
    void this.loadClub(this.currentSlug, initialQuery);
  }

  protected retryAvailability(): void {
    const current = this.club();
    const dateIso = this.selectedDate();
    if (current && dateIso) {
      void this.loadAvailability(current, dateIso);
    }
  }

  protected onDateSelected(dateIso: string): void {
    const current = this.club();
    if (!current || !isIsoDate(dateIso) || dateIso === this.selectedDate()) {
      return;
    }
    this.selectedDate.set(dateIso);
    this.selectedSlotKey.set(null);
    this.pendingUrlSlot = null;
    this.nextFreeDayDate.set(null);
    this.syncUrl(null);
    void this.loadAvailability(current, dateIso);
  }

  protected onSportSelected(sport: Sport | null): void {
    if (!sport || sport === this.activeSport()) {
      return;
    }
    const available = this.clubSports();
    if (!available.includes(sport)) {
      return;
    }
    this.activeSport.set(sport);
    this.selectedSlotKey.set(null);
    this.pendingUrlSlot = null;
    this.nextFreeDayDate.set(null);
    this.syncUrl(null);

    const current = this.club();
    const day = this.availability();
    if (
      current &&
      day &&
      day.open &&
      !this.isOutsideWindow() &&
      !dayHasAvailableSportSlot(day, sport)
    ) {
      void this.probeNextFreeDay(current, this.selectedDate(), sport);
    } else {
      this.nextFreeDayProbeId++;
    }
  }

  protected toggleSlot(slot: ClubSlotCell): void {
    if (slot.status !== 'AVAILABLE') {
      return;
    }
    if (this.selectedSlotKey() === slot.key) {
      this.selectedSlotKey.set(null);
      this.syncUrl(null);
    } else {
      this.selectedSlotKey.set(slot.key);
      this.syncUrl(slot);
    }
  }

  protected proceedToBooking(slot: ClubSlotCell): void {
    const current = this.club();
    if (!current) {
      return;
    }
    void this.router.navigate(['/reservar'], {
      queryParams: {
        club: current.slug,
        dia: this.selectedDate(),
        cancha: slot.courtId,
        hora: slot.timeLabel,
      },
    });
  }

  protected slotButtonState(slot: ClubSlotCell): SlotButtonState {
    if (slot.status === 'AVAILABLE' && this.selectedSlotKey() === slot.key) {
      return 'SELECTED';
    }
    return slot.status;
  }

  protected fullAddress(club: ClubDetail): string {
    const address = club.address.trim();
    const city = club.city.trim();
    if (!city) {
      return address;
    }
    if (address.toLowerCase().includes(city.toLowerCase())) {
      return address;
    }
    return `${address}, ${city}`;
  }

  protected mapsUrl(club: ClubDetail): string {
    const query = encodeURIComponent(this.fullAddress(club));
    return `https://www.google.com/maps/search/?api=1&query=${query}`;
  }

  protected phoneHref(phone: string): string {
    const cleaned = phone.replace(/[^\d+]/g, '');
    return `tel:${cleaned || phone}`;
  }

  protected formatButtonDay(isoDate: string): string {
    return formatIsoDateButton(isoDate, this.locale.lang());
  }

  protected bookingBarDateTime(slot: ClubSlotCell): string {
    const current = this.club();
    const tz = current?.timezone || 'America/Argentina/Cordoba';
    return formatClubTime(slot.startsAt, tz, 'datetime', this.locale.lang());
  }

  protected bookingBarDetailKey(slot: ClubSlotCell): string {
    const balanceCents = Math.max(0, slot.priceCents - slot.depositCents);
    if (slot.depositCents <= 0) {
      return 'club.detail.bookingDetailFullAtClub';
    }
    if (balanceCents <= 0) {
      return 'club.detail.bookingDetailFullNow';
    }
    return 'club.detail.bookingDetail';
  }

  protected bookingBarDetailParams(slot: ClubSlotCell): Record<string, string> {
    const balanceCents = Math.max(0, slot.priceCents - slot.depositCents);
    if (slot.depositCents <= 0 || balanceCents <= 0) {
      return { price: formatMoney(slot.priceCents) };
    }
    return {
      deposit: formatMoney(slot.depositCents),
      balance: formatMoney(balanceCents),
    };
  }

  private readQuery(params: ParamMap): InitialUrlQuery {
    return {
      dia: params.get('dia'),
      deporte: params.get('deporte'),
      cancha: params.get('cancha'),
      hora: params.get('hora'),
    };
  }

  private async loadClub(slug: string, initialQuery: InitialUrlQuery): Promise<void> {
    const reqId = ++this.clubRequestId;
    this.availabilityRequestId++;
    this.nextFreeDayProbeId++;
    this.clubState.set('loading');
    this.club.set(null);
    this.availability.set(null);
    this.selectedSlotKey.set(null);
    this.nextFreeDayDate.set(null);
    this.pendingUrlSlot = null;

    if (!slug) {
      this.clubState.set('not-found');
      return;
    }

    try {
      const clubDetail = await this.api.invoke(getClub, { slug });
      if (reqId !== this.clubRequestId) {
        return;
      }

      const present = new Set<Sport>(clubDetail.courts.map((c) => c.sport));
      const sports = SPORT_ORDER.filter((s) => present.has(s));
      const availableSports: readonly Sport[] = sports.length > 0 ? sports : ['PADEL'];

      const today = todayInTimeZone(clubDetail.timezone, this.clock());
      const resolvedDate =
        isIsoDate(initialQuery.dia) && initialQuery.dia >= today ? initialQuery.dia : today;

      const parsedSport = sportFromQueryParam(initialQuery.deporte);
      const courtSport =
        !parsedSport && initialQuery.cancha
          ? (clubDetail.courts.find((c) => c.id === initialQuery.cancha)?.sport ?? null)
          : null;
      const candidateSport = parsedSport ?? courtSport;
      const resolvedSport =
        candidateSport && availableSports.includes(candidateSport)
          ? candidateSport
          : availableSports[0];

      if (initialQuery.cancha && isTimeParam(initialQuery.hora)) {
        this.pendingUrlSlot = {
          courtId: initialQuery.cancha,
          timeLabel: initialQuery.hora.trim(),
        };
      }

      // Set sport and date BEFORE marking club success so ClubHero mounts directly
      // on the resolved sport with no initial animation.
      this.activeSport.set(resolvedSport);
      this.selectedDate.set(resolvedDate);
      this.club.set(clubDetail);
      this.clubState.set('success');

      void this.loadAvailability(clubDetail, resolvedDate);
    } catch (error: unknown) {
      if (reqId !== this.clubRequestId) {
        return;
      }
      if (
        (isApiError(error) && (error.status === 404 || error.code === 'NOT_FOUND')) ||
        (error instanceof HttpErrorResponse && error.status === 404)
      ) {
        this.clubState.set('not-found');
        return;
      }
      this.clubErrorKey.set(
        isApiError(error) && error.code === 'NETWORK_ERROR'
          ? 'errors.network'
          : 'club.detail.errorClubDescription',
      );
      this.clubState.set('error');
    }
  }

  private async loadAvailability(club: ClubDetail, dateIso: string): Promise<void> {
    const reqId = ++this.availabilityRequestId;
    this.nextFreeDayProbeId++;
    this.nextFreeDayDate.set(null);
    this.availabilityState.set('loading');

    try {
      const day = await this.api.invoke(getAvailability, {
        slug: club.slug,
        date: dateIso,
      });

      if (reqId !== this.availabilityRequestId) {
        return;
      }

      this.availability.set(day);
      this.availabilityState.set('success');

      const pending = this.pendingUrlSlot;
      this.pendingUrlSlot = null;

      const withinWindow = dateIso <= this.effectiveLastBookableDate();
      if (pending && withinWindow && day.open) {
        const rows = buildHourRows(day, this.activeSport(), club.timezone);
        const match = findMatchingAvailableSlot(rows, pending.courtId, pending.timeLabel);
        this.selectedSlotKey.set(match?.key ?? null);
      } else {
        this.selectedSlotKey.set(null);
      }

      if (withinWindow && day.open && !dayHasAvailableSportSlot(day, this.activeSport())) {
        void this.probeNextFreeDay(club, dateIso, this.activeSport());
      }
    } catch (error: unknown) {
      if (reqId !== this.availabilityRequestId) {
        return;
      }
      this.availabilityErrorKey.set(
        isApiError(error) && error.code === 'NETWORK_ERROR'
          ? 'errors.network'
          : 'club.detail.errorSlotsDescription',
      );
      this.availabilityState.set('error');
    }
  }

  private async probeNextFreeDay(club: ClubDetail, afterIso: string, sport: Sport): Promise<void> {
    const probeId = ++this.nextFreeDayProbeId;
    const candidates = listCandidateOpenDates(
      afterIso,
      this.effectiveLastBookableDate(),
      club.openingHours,
      7,
    );

    for (const candidate of candidates) {
      if (probeId !== this.nextFreeDayProbeId) {
        return;
      }
      try {
        const day = await this.api.invoke(getAvailability, {
          slug: club.slug,
          date: candidate,
        });
        if (probeId !== this.nextFreeDayProbeId) {
          return;
        }
        if (day.date !== candidate) {
          return;
        }
        if (dayHasAvailableSportSlot(day, sport)) {
          this.nextFreeDayDate.set(candidate);
          return;
        }
      } catch {
        return;
      }
    }
  }

  private syncUrl(slot: ClubSlotCell | null): void {
    const queryParams: Record<string, string | null> = {
      dia: this.selectedDate() || null,
      deporte: sportToQueryParam(this.activeSport()),
      cancha: slot?.courtId ?? null,
      hora: slot?.timeLabel ?? null,
    };

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      replaceUrl: true,
    });
  }
}
