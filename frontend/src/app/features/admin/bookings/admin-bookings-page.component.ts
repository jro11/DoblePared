import {
  afterNextRender,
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
import { adminListBookings } from '../../../api/fn/admin-bookings/admin-list-bookings';
import { adminGetClub } from '../../../api/fn/admin-club/admin-get-club';
import { AdminBooking } from '../../../api/models/admin-booking';
import { AdminBookingPage } from '../../../api/models/admin-booking-page';
import { BookingStatus } from '../../../api/models/booking-status';
import { ClubDetail } from '../../../api/models/club-detail';
import { isApiError } from '../../../core/http/api-error';
import { LocaleService } from '../../../core/i18n/locale.service';
import { ClubTimePipe } from '../../../core/pipes/club-time.pipe';
import { MoneyPipe } from '../../../core/pipes/money.pipe';
import {
  ButtonComponent,
  DataTableColumn,
  DataTableComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  InputDirective,
  PaginationComponent,
  SkeletonComponent,
  StatusTagComponent,
  TableCellDirective,
} from '../../../shared/ui';
import { resolveBlockKind } from '../agenda/admin-agenda.utils';
import { AdminBookingDetailDrawerComponent } from '../agenda/admin-booking-detail-drawer.component';
import {
  BOOKING_STATUS_FILTERS,
  BookingsFilterState,
  DEFAULT_BOOKINGS_PAGE_SIZE,
  hasActiveBookingsFilters,
  isDateRangeValid,
  parseBookingsFilters,
  serializeBookingsFilters,
} from './admin-bookings.utils';

type BookingsLoadState = 'loading' | 'success' | 'error';

const FALLBACK_TIMEZONE = 'America/Argentina/Cordoba';

@Component({
  selector: 'app-admin-bookings-page',
  imports: [
    TranslocoPipe,
    ButtonComponent,
    FieldComponent,
    InputDirective,
    DataTableComponent,
    TableCellDirective,
    PaginationComponent,
    SkeletonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    StatusTagComponent,
    ClubTimePipe,
    MoneyPipe,
    AdminBookingDetailDrawerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-1 flex-col',
  },
  template: `
    <div class="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
      <section
        class="rounded-[var(--radius-ui)] border border-line bg-surface p-4"
        [attr.aria-label]="'admin-bookings.filtersLabel' | transloco"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1
              #pageHeading
              tabindex="-1"
              class="text-title text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              {{ 'admin-bookings.heading' | transloco }}
            </h1>
            @if (state() === 'success' && dateRangeValid()) {
              <span class="text-small font-semibold text-muted tabular-nums" data-testid="bookings-count">
                @if (totalItems() === 0) {
                  {{ 'admin-bookings.resultsCount.empty' | transloco }}
                } @else if (totalItems() === 1) {
                  {{ 'admin-bookings.resultsCount.one' | transloco }}
                } @else {
                  {{ 'admin-bookings.resultsCount.many' | transloco: { count: totalItems() } }}
                }
              </span>
            }
          </div>

          @if (hasFilters()) {
            <app-button
              variant="quiet"
              size="sm"
              data-testid="bookings-clear-filters"
              (click)="clearFilters()"
            >
              {{ 'admin-bookings.clearFilters' | transloco }}
            </app-button>
          }
        </div>

        <form
          class="mt-4 flex flex-col gap-4"
          novalidate
          (submit)="onSearchSubmit($event)"
        >
          <div class="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
            <app-field [label]="'admin-bookings.searchLabel' | transloco">
              <input
                type="search"
                appInput
                maxlength="100"
                data-testid="bookings-search-input"
                [value]="searchDraft()"
                [placeholder]="'admin-bookings.searchPlaceholder' | transloco"
                (input)="onSearchInput($event)"
              />
            </app-field>

            <app-field [label]="'admin-bookings.fromLabel' | transloco">
              <input
                type="date"
                appInput
                data-testid="bookings-from-input"
                class="tabular-nums"
                [value]="filters().from"
                (change)="onDateFilterChange('from', $event)"
              />
            </app-field>

            <app-field
              [label]="'admin-bookings.toLabel' | transloco"
              [error]="!dateRangeValid() ? ('admin-bookings.dateRangeInvalid' | transloco) : ''"
            >
              <input
                type="date"
                appInput
                data-testid="bookings-to-input"
                class="tabular-nums"
                [value]="filters().to"
                (change)="onDateFilterChange('to', $event)"
              />
            </app-field>

            <div class="flex items-start md:pt-[1.625rem]">
              <app-button variant="primary" size="sm" type="submit" data-testid="bookings-search-submit">
                {{ 'admin-bookings.searchAction' | transloco }}
              </app-button>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-small font-semibold text-ink">
              {{ 'admin-bookings.statusLabel' | transloco }}
            </span>
            <div
              role="group"
              [attr.aria-label]="'admin-bookings.statusLabel' | transloco"
              class="flex flex-wrap gap-2"
            >
              @for (status of statusOptions; track status) {
                <button
                  type="button"
                  [attr.data-testid]="'status-filter-' + status"
                  [attr.aria-pressed]="isStatusSelected(status) ? 'true' : 'false'"
                  (click)="toggleStatus(status)"
                  class="min-h-[2.75rem] rounded-[var(--radius-ui)] border-2 px-3 py-1.5 text-small font-bold transition-colors duration-[var(--motion-fast)]"
                  [class.border-ink]="isStatusSelected(status)"
                  [class.bg-ink]="isStatusSelected(status)"
                  [class.text-surface]="isStatusSelected(status)"
                  [class.border-control]="!isStatusSelected(status)"
                  [class.bg-surface]="!isStatusSelected(status)"
                  [class.text-ink]="!isStatusSelected(status)"
                  [class.hover:bg-taken]="!isStatusSelected(status)"
                >
                  {{ 'ui.status.' + status | transloco }}
                </button>
              }
            </div>
          </div>
        </form>
      </section>

      @switch (state()) {
        @case ('loading') {
          <section
            role="status"
            aria-busy="true"
            [attr.aria-label]="'admin-bookings.loading' | transloco"
            class="rounded-[var(--radius-ui)] border border-line bg-surface p-4"
            data-testid="bookings-loading"
          >
            <span class="sr-only">{{ 'admin-bookings.loading' | transloco }}</span>
            <app-skeleton variant="row" [count]="6" />
          </section>
        }

        @case ('error') {
          <app-error-state
            [title]="'admin-bookings.errorTitle' | transloco"
            [message]="errorMessageKey() | transloco"
            (retry)="reload()"
          />
        }

        @case ('success') {
          @if (dateRangeValid()) {
            @if (items().length === 0) {
            <app-empty-state
              [showPlan]="false"
              data-testid="bookings-empty"
              [title]="
                (hasFilters()
                  ? 'admin-bookings.empty.noResultsTitle'
                  : 'admin-bookings.empty.noBookingsTitle') | transloco
              "
              [description]="
                (hasFilters()
                  ? 'admin-bookings.empty.noResultsDescription'
                  : 'admin-bookings.empty.noBookingsDescription') | transloco
              "
            >
              @if (hasFilters()) {
                <app-button variant="secondary" (click)="clearFilters()">
                  {{ 'admin-bookings.clearFilters' | transloco }}
                </app-button>
              }
            </app-empty-state>
          } @else {
            <!-- Desktop & Tablet Table (>= 768px) -->
            <div
              class="hidden overflow-hidden rounded-[var(--radius-ui)] border border-line bg-surface md:block"
              data-testid="bookings-desktop-table"
            >
              <app-data-table
                [columns]="columns()"
                [rows]="items()"
                [caption]="'admin-bookings.table.caption' | transloco"
                [trackByFn]="trackByBookingId"
              >
                <ng-template appTableCell="dateTime" let-row>
                  <div class="flex flex-col tabular-nums">
                    <span class="font-bold text-ink">
                      {{ row.startsAt | clubTime: clubTimeZone() : 'shortDate' }}
                    </span>
                    <span class="text-muted">
                      {{ row.startsAt | clubTime: clubTimeZone() : 'time' }}–{{
                        row.endsAt | clubTime: clubTimeZone() : 'time'
                      }}
                    </span>
                  </div>
                </ng-template>

                <ng-template appTableCell="court" let-row>
                  <div class="flex flex-col">
                    <span class="font-bold text-ink">{{ row.court.name }}</span>
                    <span class="text-muted">{{ 'ui.sports.' + row.court.sport | transloco }}</span>
                  </div>
                </ng-template>

                <ng-template appTableCell="customer" let-row>
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <span class="font-bold text-ink break-words">
                      @if (row.kind === 'BLOCK') {
                        {{ row.notes || ('admin-agenda.block.defaultBlockTitle' | transloco) }}
                      } @else {
                        {{ row.customerName || row.reference }}
                      }
                    </span>
                    <span class="text-muted tabular-nums">
                      {{ row.reference }} ·
                      {{ 'admin-agenda.kinds.' + kindOf(row) | transloco }}
                    </span>
                  </div>
                </ng-template>

                <ng-template appTableCell="status" let-row>
                  @if (row.kind === 'BLOCK') {
                    <span
                      class="inline-flex items-center rounded-[var(--radius-ui)] border border-control bg-taken px-2 py-0.5 text-small font-semibold text-ink"
                    >
                      {{ 'admin-agenda.kinds.BLOCK' | transloco }}
                    </span>
                  } @else {
                    <app-status-tag [bookingStatus]="row.status" />
                  }
                </ng-template>

                <ng-template appTableCell="amount" let-row>
                  @if (row.kind === 'BLOCK') {
                    <span class="text-muted">—</span>
                  } @else {
                    <div class="flex flex-col items-end tabular-nums">
                      <span class="font-bold text-ink">{{ row.priceCents | money }}</span>
                      @if (row.balancePaidAt) {
                        <span class="text-turf font-semibold">
                          {{ 'admin-bookings.table.balancePaid' | transloco }}
                        </span>
                      } @else if (row.depositCents > 0) {
                        <span class="text-muted">
                          {{
                            'admin-bookings.table.depositPaid'
                              | transloco: { amount: (row.depositCents | money) }
                          }}
                        </span>
                      }
                    </div>
                  }
                </ng-template>

                <ng-template appTableCell="action" let-row>
                  <app-button
                    variant="secondary"
                    size="sm"
                    data-testid="booking-row-detail-btn"
                    (click)="openDetail(row)"
                  >
                    {{ 'admin-bookings.table.openDetail' | transloco }}
                  </app-button>
                </ng-template>
              </app-data-table>

              <app-pagination
                [page]="safePage()"
                [pageSize]="safePageSize()"
                [totalItems]="totalItems()"
                (pageChange)="onPageChange($event)"
              />
            </div>

            <!-- Phone List (< 768px) -->
            <div class="flex flex-col gap-3 md:hidden" data-testid="bookings-phone-list">
              <ul class="flex flex-col gap-2.5">
                @for (row of items(); track row.id) {
                  <li>
                    <button
                      type="button"
                      data-testid="booking-card-btn"
                      (click)="openDetail(row)"
                      class="flex w-full min-w-0 flex-col gap-2 rounded-[var(--radius-ui)] border border-line bg-surface p-4 text-left transition-colors duration-[var(--motion-fast)] hover:bg-bg"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="text-small font-extrabold text-ink tabular-nums">
                          {{ row.startsAt | clubTime: clubTimeZone() : 'shortDate' }} ·
                          {{ row.startsAt | clubTime: clubTimeZone() : 'time' }}–{{
                            row.endsAt | clubTime: clubTimeZone() : 'time'
                          }}
                        </span>

                        @if (row.kind === 'BLOCK') {
                          <span
                            class="inline-flex items-center rounded-[var(--radius-ui)] border border-control bg-taken px-2 py-0.5 text-small font-semibold text-ink"
                          >
                            {{ 'admin-agenda.kinds.BLOCK' | transloco }}
                          </span>
                        } @else {
                          <app-status-tag [bookingStatus]="row.status" />
                        }
                      </div>

                      <p class="text-body font-bold break-words text-ink">
                        @if (row.kind === 'BLOCK') {
                          {{ row.notes || ('admin-agenda.block.defaultBlockTitle' | transloco) }}
                        } @else {
                          {{ row.customerName || row.reference }}
                        }
                      </p>

                      <div class="flex flex-wrap items-center justify-between gap-2 text-small text-muted">
                        <span>
                          {{ row.court.name }} · {{ row.reference }} ·
                          {{ 'admin-agenda.kinds.' + kindOf(row) | transloco }}
                        </span>
                        @if (row.kind !== 'BLOCK') {
                          <span class="font-bold text-ink tabular-nums">
                            {{ row.priceCents | money }}
                          </span>
                        }
                      </div>
                    </button>
                  </li>
                }
              </ul>

              <div class="overflow-hidden rounded-[var(--radius-ui)] border border-line bg-surface">
                <app-pagination
                  [page]="safePage()"
                  [pageSize]="safePageSize()"
                  [totalItems]="totalItems()"
                  (pageChange)="onPageChange($event)"
                />
              </div>
            </div>
          }
          }
        }
      }

      <app-admin-booking-detail-drawer
        [(open)]="drawerOpen"
        [clubId]="clubId()"
        [clubName]="club()?.name ?? ''"
        [timeZone]="clubTimeZone()"
        [booking]="selectedBooking()"
        (updated)="onBookingUpdated($event)"
        (cancelled)="onBookingCancelled()"
      />
    </div>
  `,
})
export class AdminBookingsPageComponent {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly i18nEvent = toSignal(this.transloco.events$);

  private readonly pageHeading = viewChild<ElementRef<HTMLElement>>('pageHeading');

  protected readonly statusOptions = BOOKING_STATUS_FILTERS;
  protected readonly pageSize = DEFAULT_BOOKINGS_PAGE_SIZE;

  protected readonly clubId = signal('');
  protected readonly club = signal<ClubDetail | null>(null);
  protected readonly pageData = signal<AdminBookingPage | null>(null);
  private readonly loadState = signal<BookingsLoadState>('loading');
  protected readonly errorMessageKey = signal('admin-bookings.errorDescription');

  protected readonly filters = signal<BookingsFilterState>({
    q: '',
    from: '',
    to: '',
    statuses: [],
    page: 0,
  });
  protected readonly searchDraft = signal('');

  protected readonly drawerOpen = signal(false);
  private readonly selectedBookingId = signal<string | null>(null);
  private readonly selectedBookingFallback = signal<AdminBooking | null>(null);

  private requestSeq = 0;

  protected readonly state = this.loadState.asReadonly();
  protected readonly clubTimeZone = computed(() => this.club()?.timezone || FALLBACK_TIMEZONE);
  protected readonly items = computed(() => this.pageData()?.items ?? []);
  protected readonly totalItems = computed(() =>
    Math.max(this.items().length, this.pageData()?.totalItems ?? 0),
  );
  protected readonly safePage = computed(() => Math.max(0, this.pageData()?.page ?? 0));
  protected readonly safePageSize = computed(() =>
    Math.max(1, this.pageData()?.size ?? this.pageSize),
  );
  protected readonly hasFilters = computed(() => hasActiveBookingsFilters(this.filters()));
  protected readonly dateRangeValid = computed(() =>
    isDateRangeValid(this.filters().from, this.filters().to),
  );

  protected readonly selectedBooking = computed<AdminBooking | null>(() => {
    const id = this.selectedBookingId();
    if (!id) {
      return null;
    }
    return this.items().find((b) => b.id === id) ?? this.selectedBookingFallback();
  });

  protected readonly columns = computed<readonly DataTableColumn<AdminBooking>[]>(() => {
    this.locale.lang();
    this.i18nEvent();
    return [
      { key: 'dateTime', header: this.transloco.translate('admin-bookings.table.dateTime') },
      { key: 'court', header: this.transloco.translate('admin-bookings.table.court') },
      { key: 'customer', header: this.transloco.translate('admin-bookings.table.customer') },
      { key: 'status', header: this.transloco.translate('admin-bookings.table.status') },
      {
        key: 'amount',
        header: this.transloco.translate('admin-bookings.table.amount'),
        align: 'right',
        numeric: true,
      },
      {
        key: 'action',
        header: this.transloco.translate('admin-bookings.table.action'),
        align: 'right',
      },
    ];
  });

  protected readonly trackByBookingId = (_index: number, row: AdminBooking) => row.id;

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
        if (!nextClubId) {
          return;
        }

        const parsed = parseBookingsFilters(queryParams);
        this.filters.set(parsed);
        this.searchDraft.set(parsed.q);

        const clubChanged = nextClubId !== this.clubId();
        if (clubChanged) {
          this.clubId.set(nextClubId);
          this.club.set(null);
          this.pageData.set(null);
          void this.loadClubAndBookings(nextClubId, parsed);
          return;
        }

        if (this.club()) {
          void this.loadBookings(nextClubId, parsed, false);
        }
      });
  }

  reload(): void {
    const id = this.clubId();
    if (!id) {
      return;
    }
    if (!this.club()) {
      void this.loadClubAndBookings(id, this.filters());
      return;
    }
    void this.loadBookings(id, this.filters(), this.loadState() === 'success');
  }

  protected kindOf(row: AdminBooking) {
    return resolveBlockKind(row);
  }

  protected isStatusSelected(status: BookingStatus): boolean {
    return this.filters().statuses.includes(status);
  }

  protected onSearchInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.searchDraft.set(target?.value ?? '');
  }

  protected onSearchSubmit(event: Event): void {
    event.preventDefault();
    this.navigateWithFilters({
      ...this.filters(),
      q: this.searchDraft().trim().slice(0, 100),
      page: 0,
    });
  }

  protected onDateFilterChange(field: 'from' | 'to', event: Event): void {
    const target = event.target as HTMLInputElement | null;
    const value = target?.value ?? '';
    this.navigateWithFilters({
      ...this.filters(),
      [field]: value,
      page: 0,
    });
  }

  protected toggleStatus(status: BookingStatus): void {
    const current = this.filters().statuses;
    const next = current.includes(status)
      ? current.filter((s) => s !== status)
      : [...current, status];
    this.navigateWithFilters({
      ...this.filters(),
      statuses: next,
      page: 0,
    });
  }

  protected clearFilters(): void {
    this.searchDraft.set('');
    this.navigateWithFilters({
      q: '',
      from: '',
      to: '',
      statuses: [],
      page: 0,
    });
  }

  protected onPageChange(nextPage: number): void {
    this.navigateWithFilters({
      ...this.filters(),
      page: nextPage,
    });
  }

  protected openDetail(booking: AdminBooking): void {
    this.selectedBookingId.set(booking.id);
    this.selectedBookingFallback.set(booking);
    this.drawerOpen.set(true);
  }

  protected onBookingUpdated(updated: AdminBooking): void {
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

  private navigateWithFilters(next: BookingsFilterState): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: serializeBookingsFilters(next),
      replaceUrl: true,
    });
  }

  private async loadClubAndBookings(
    clubId: string,
    filters: BookingsFilterState,
  ): Promise<void> {
    const seq = ++this.requestSeq;
    this.loadState.set('loading');

    try {
      const clubDetail = await this.api.invoke(adminGetClub, { clubId });
      if (seq !== this.requestSeq) {
        return;
      }
      this.club.set(clubDetail);
      await this.loadBookingsWithSeq(clubId, filters, seq, false);
    } catch (error) {
      if (seq !== this.requestSeq) {
        return;
      }
      this.handleError(error);
    }
  }

  private async loadBookings(
    clubId: string,
    filters: BookingsFilterState,
    silent: boolean,
  ): Promise<void> {
    if (!isDateRangeValid(filters.from, filters.to)) {
      return;
    }
    const seq = ++this.requestSeq;
    if (!silent) {
      this.loadState.set('loading');
    }
    await this.loadBookingsWithSeq(clubId, filters, seq, silent);
  }

  private async loadBookingsWithSeq(
    clubId: string,
    filters: BookingsFilterState,
    seq: number,
    silent: boolean,
  ): Promise<void> {
    if (!isDateRangeValid(filters.from, filters.to)) {
      this.loadState.set('success');
      return;
    }

    try {
      const response = await this.api.invoke(adminListBookings, {
        clubId,
        ...(filters.q ? { q: filters.q } : {}),
        ...(filters.from ? { from: filters.from } : {}),
        ...(filters.to ? { to: filters.to } : {}),
        ...(filters.statuses.length > 0 ? { status: [...filters.statuses] } : {}),
        page: filters.page,
        size: this.pageSize,
      });
      if (seq !== this.requestSeq) {
        return;
      }
      const effectiveSize = Math.max(1, response.size || this.pageSize);
      if (response.items.length === 0 && response.totalItems > 0 && filters.page > 0) {
        const lastPage = Math.max(0, Math.ceil(response.totalItems / effectiveSize) - 1);
        if (filters.page > lastPage) {
          this.navigateWithFilters({
            ...filters,
            page: lastPage,
          });
          return;
        }
      }
      this.pageData.set(response);
      this.loadState.set('success');
    } catch (error) {
      if (seq !== this.requestSeq) {
        return;
      }
      if (!silent) {
        this.handleError(error);
      }
    }
  }

  private handleError(error: unknown): void {
    if (isApiError(error) && error.code === 'NETWORK_ERROR') {
      this.errorMessageKey.set('errors.network');
    } else {
      this.errorMessageKey.set('admin-bookings.errorDescription');
    }
    this.loadState.set('error');
  }
}
