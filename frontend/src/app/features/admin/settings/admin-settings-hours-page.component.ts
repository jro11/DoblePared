import {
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
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../../api/api';
import { adminGetClub } from '../../../api/fn/admin-club/admin-get-club';
import { adminReplaceOpeningHours } from '../../../api/fn/admin-club/admin-replace-opening-hours';
import { ClubDetail } from '../../../api/models/club-detail';
import { OpeningHours } from '../../../api/models/opening-hours';
import { LocaleService } from '../../../core/i18n/locale.service';
import { SessionService } from '../../../core/session/session.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
  CheckboxComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  StatusTagComponent,
} from '../../../shared/ui';
import { AdminSettingsLeaveDialogComponent } from './admin-settings-leave-dialog.component';
import {
  buildClubMinuteOptions,
  formatClubMinute,
  ISO_WEEKDAYS,
} from './admin-settings-pricing';
import { UnsavedChangesGuardTarget } from './admin-settings-unsaved.guard';
import {
  focusAfterRender,
  focusFirstInvalidControl,
  observeClubId,
  resolveSettingsErrorMessage,
  SettingsServerError,
  toSettingsServerError,
} from './admin-settings.utils';

type LoadState = 'loading' | 'success' | 'empty' | 'error';

export interface OpeningDayRow {
  readonly weekday: number;
  readonly open: boolean;
  readonly opensMinute: number;
  readonly closesMinute: number;
}

function buildRowsFromOpeningHours(hours: readonly OpeningHours[]): readonly OpeningDayRow[] {
  const map = new Map<number, OpeningHours>();
  for (const h of hours) {
    map.set(h.weekday, h);
  }
  return ISO_WEEKDAYS.map((weekday) => {
    const found = map.get(weekday);
    if (!found) {
      return { weekday, open: false, opensMinute: 540, closesMinute: 1440 };
    }
    return {
      weekday,
      open: true,
      opensMinute: found.opensMinute,
      closesMinute: found.closesMinute,
    };
  });
}

function serializeRows(rows: readonly OpeningDayRow[]): string {
  return rows
    .map((r) => (r.open ? `${r.weekday}:${r.opensMinute}-${r.closesMinute}` : `${r.weekday}:closed`))
    .join('|');
}

@Component({
  selector: 'app-admin-settings-hours-page',
  imports: [
    TranslocoPipe,
    ButtonComponent,
    CheckboxComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldComponent,
    SelectComponent,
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
              {{ 'admin-settings.hours.heading' | transloco }}
            </h1>
            @if (!isOwner()) {
              <app-status-tag tone="neutral" [label]="'admin.readOnly' | transloco" />
            }
          </div>
          <p class="text-small break-words text-muted">
            {{ 'admin-settings.hours.subtitle' | transloco }}
          </p>
        </div>
      </section>

      @if (state() === 'loading') {
        <section
          class="flex flex-col gap-3 rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          [attr.aria-label]="'a11y.loading' | transloco"
          aria-busy="true"
        >
          @for (day of weekdays; track day) {
            <app-skeleton height="3.5rem" />
          }
        </section>
      } @else if (state() === 'error') {
        <app-error-state
          [title]="'admin-settings.hours.errorTitle' | transloco"
          [message]="loadErrorMessage()"
          (retry)="reload()"
        />
      } @else if (state() === 'empty') {
        <app-empty-state
          [showPlan]="false"
          [title]="'admin-settings.hours.emptyTitle' | transloco"
          [description]="'admin-settings.hours.emptyDescription' | transloco"
        />
      } @else {
        @if (isOwner()) {
          <form #hoursFormEl (submit)="onSubmit($event)" novalidate class="flex flex-col gap-4">
            @if (saveErrorMessage()) {
              <div
                role="alert"
                class="rounded-[var(--radius-ui)] border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
                data-testid="hours-save-error"
              >
                {{ saveErrorMessage() }}
              </div>
            }

            <section
              class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
              data-testid="hours-editor-panel"
            >
              <ul class="flex flex-col divide-y divide-line">
                @for (row of rows(); track row.weekday) {
                  <li
                    class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0"
                    [attr.data-testid]="'hours-row-' + row.weekday"
                  >
                    <div class="flex min-w-0 flex-wrap items-center justify-between gap-3">
                      <span class="text-body font-bold text-ink">
                        {{ 'admin-settings.weekdays.full.' + row.weekday | transloco }}
                      </span>
                      <app-checkbox
                        [label]="
                          (row.open
                            ? 'admin-settings.hours.openDay'
                            : 'admin-settings.hours.closed'
                          ) | transloco
                        "
                        [checked]="row.open"
                        (checkedChange)="toggleDay(row.weekday, $event)"
                        [attr.data-testid]="'hours-open-toggle-' + row.weekday"
                      />
                    </div>

                    @if (row.open) {
                      <div class="grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                        <div class="min-w-0">
                          <app-field [label]="'admin-settings.hours.from' | transloco">
                            <app-select
                              [options]="openTimeOptions(row.opensMinute)"
                              [value]="row.opensMinute"
                              (valueChange)="updateOpensMinute(row.weekday, $event)"
                              [attr.data-testid]="'hours-from-' + row.weekday"
                            />
                          </app-field>
                        </div>

                        <div class="min-w-0">
                          <app-field
                            [label]="'admin-settings.hours.to' | transloco"
                            [error]="dayRangeError(row)"
                          >
                            <app-select
                              [options]="closeTimeOptions(row.closesMinute)"
                              [value]="row.closesMinute"
                              (valueChange)="updateClosesMinute(row.weekday, $event)"
                              [attr.data-testid]="'hours-to-' + row.weekday"
                            />
                          </app-field>
                        </div>

                        <div class="min-w-0 max-w-full xl:pt-6">
                          <app-button
                            variant="secondary"
                            size="sm"
                            [attr.data-testid]="'hours-copy-all-' + row.weekday"
                            (click)="copyToAllDays(row)"
                          >
                            {{ 'admin-settings.hours.copyToAll' | transloco }}
                          </app-button>
                        </div>
                      </div>
                    } @else {
                      <div class="flex flex-1 items-center py-2 text-small text-muted">
                        {{ 'admin-settings.hours.closed' | transloco }}
                      </div>
                    }
                  </li>
                }
              </ul>
            </section>

            <div class="flex flex-wrap items-center justify-end gap-3 rounded-[var(--radius-ui)] border border-line bg-surface p-4">
              <app-button
                variant="secondary"
                type="button"
                [disabled]="saving() || !isDirty()"
                (click)="resetForm()"
                data-testid="hours-discard-btn"
              >
                {{ 'admin-settings.common.discardChanges' | transloco }}
              </app-button>
              <app-button
                variant="primary"
                type="submit"
                [busy]="saving()"
                data-testid="hours-save-btn"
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
          <section
            class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
            data-testid="hours-readonly-view"
          >
            <dl class="flex flex-col divide-y divide-line">
              @for (row of rows(); track row.weekday) {
                <div class="flex flex-wrap items-baseline justify-between gap-2 py-3 first:pt-0 last:pb-0">
                  <dt class="text-body font-bold text-ink">
                    {{ 'admin-settings.weekdays.full.' + row.weekday | transloco }}
                  </dt>
                  <dd class="text-body tabular-nums text-ink">
                    @if (row.open) {
                      {{ formatRange(row.opensMinute, row.closesMinute) }}
                    } @else {
                      <span class="text-muted">{{ 'admin-settings.hours.closed' | transloco }}</span>
                    }
                  </dd>
                </div>
              }
            </dl>
          </section>
        }
      }

      <app-admin-settings-leave-dialog #leaveDialog />
    </div>
  `,
})
export class AdminSettingsHoursPageComponent implements UnsavedChangesGuardTarget {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly hoursFormEl = viewChild<ElementRef<HTMLFormElement>>('hoursFormEl');
  private readonly leaveDialog = viewChild.required<AdminSettingsLeaveDialogComponent>('leaveDialog');

  protected readonly weekdays = ISO_WEEKDAYS;

  private loadSeq = 0;
  private readonly clubId = signal('');
  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal<SettingsServerError | null>(null);
  protected readonly club = signal<ClubDetail | null>(null);

  protected readonly rows = signal<readonly OpeningDayRow[]>(buildRowsFromOpeningHours([]));
  private readonly savedSnapshot = signal<string>(serializeRows(buildRowsFromOpeningHours([])));
  protected readonly saving = signal(false);
  protected readonly saveError = signal<SettingsServerError | null>(null);

  protected readonly isOwner = computed(() => this.session.isOwner(this.clubId()));

  protected readonly isDirty = computed(
    () => this.isOwner() && serializeRows(this.rows()) !== this.savedSnapshot(),
  );

  protected readonly loadErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.loadError(), this.transloco, this.locale.lang()),
  );

  protected readonly saveErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.saveError(), this.transloco, this.locale.lang()),
  );

  private readonly baseOpenMinutes = buildClubMinuteOptions(0, 1410, 30).map((o) => o.minute);
  private readonly baseCloseMinutes = buildClubMinuteOptions(30, 1800, 30).map((o) => o.minute);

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

  protected toggleDay(weekday: number, open: boolean): void {
    this.rows.update((list) =>
      list.map((row) => (row.weekday === weekday ? { ...row, open } : row)),
    );
  }

  protected updateOpensMinute(weekday: number, value: number | null): void {
    if (value === null) {
      return;
    }
    this.rows.update((list) =>
      list.map((row) => (row.weekday === weekday ? { ...row, opensMinute: value } : row)),
    );
  }

  protected updateClosesMinute(weekday: number, value: number | null): void {
    if (value === null) {
      return;
    }
    this.rows.update((list) =>
      list.map((row) => (row.weekday === weekday ? { ...row, closesMinute: value } : row)),
    );
  }

  protected copyToAllDays(source: OpeningDayRow): void {
    this.rows.update((list) =>
      list.map((row) => ({
        ...row,
        open: source.open,
        opensMinute: source.opensMinute,
        closesMinute: source.closesMinute,
      })),
    );
    this.toast.info(
      this.transloco.translate('admin-settings.hours.toasts.copied', {}, this.locale.lang()),
    );
  }

  protected resetForm(): void {
    const current = this.club();
    if (!current) {
      return;
    }
    const nextRows = buildRowsFromOpeningHours(current.openingHours);
    this.rows.set(nextRows);
    this.savedSnapshot.set(serializeRows(nextRows));
    this.saveError.set(null);
  }

  protected dayRangeError(row: OpeningDayRow): string {
    if (!row.open || row.closesMinute > row.opensMinute) {
      return '';
    }
    return this.transloco.translate(
      'admin-settings.hours.validation.endAfterStart',
      {},
      this.locale.lang(),
    );
  }

  protected openTimeOptions(current: number): readonly SelectOption<number>[] {
    const set = new Set(this.baseOpenMinutes);
    if (current >= 0 && current <= 1439) {
      set.add(current);
    }
    return [...set]
      .sort((a, b) => a - b)
      .map((minute) => ({ value: minute, label: formatClubMinute(minute) }));
  }

  protected closeTimeOptions(current: number): readonly SelectOption<number>[] {
    const lang = this.locale.lang();
    const nextDaySuffix = ` ${this.transloco.translate('admin-settings.common.nextDaySuffix', {}, lang)}`;
    const set = new Set(this.baseCloseMinutes);
    if (current >= 1 && current <= 1800) {
      set.add(current);
    }
    return [...set]
      .sort((a, b) => a - b)
      .map((minute) => ({
        value: minute,
        label: formatClubMinute(minute, nextDaySuffix),
      }));
  }

  protected formatRange(opensMinute: number, closesMinute: number): string {
    const lang = this.locale.lang();
    const nextDaySuffix = ` ${this.transloco.translate('admin-settings.common.nextDaySuffix', {}, lang)}`;
    return `${formatClubMinute(opensMinute)}–${formatClubMinute(closesMinute, nextDaySuffix)}`;
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    const id = this.clubId();
    if (!id || this.saving()) {
      return;
    }

    const currentRows = this.rows();
    const hasInvalid = currentRows.some((r) => r.open && r.closesMinute <= r.opensMinute);
    if (hasInvalid) {
      focusFirstInvalidControl(this.hoursFormEl()?.nativeElement);
      return;
    }

    const body: OpeningHours[] = currentRows
      .filter((r) => r.open)
      .map((r) => ({
        weekday: r.weekday,
        opensMinute: r.opensMinute,
        closesMinute: r.closesMinute,
      }));

    this.saving.set(true);
    this.saveError.set(null);
    try {
      const saved = await this.api.invoke(adminReplaceOpeningHours, { clubId: id, body });
      const nextRows = buildRowsFromOpeningHours(saved);
      this.rows.set(nextRows);
      this.savedSnapshot.set(serializeRows(nextRows));
      this.club.update((prev) => (prev ? { ...prev, openingHours: saved } : prev));
      this.toast.success(
        this.transloco.translate('admin-settings.hours.toasts.saved', {}, this.locale.lang()),
      );
      focusAfterRender(this.injector, () => {
        this.hostEl.nativeElement
          .querySelector<HTMLButtonElement>('[data-testid="hours-save-btn"] button')
          ?.focus();
      });
    } catch (error: unknown) {
      this.saveError.set(toSettingsServerError(error));
    } finally {
      this.saving.set(false);
    }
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
      const nextRows = buildRowsFromOpeningHours(loaded.openingHours);
      this.rows.set(nextRows);
      this.savedSnapshot.set(serializeRows(nextRows));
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
}
