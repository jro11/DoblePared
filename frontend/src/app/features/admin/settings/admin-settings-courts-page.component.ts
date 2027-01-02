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
import { form, FormField, FormRoot, maxLength, required } from '@angular/forms/signals';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../../api/api';
import { adminListBookings } from '../../../api/fn/admin-bookings/admin-list-bookings';
import { adminCreateCourt } from '../../../api/fn/admin-club/admin-create-court';
import { adminGetClub } from '../../../api/fn/admin-club/admin-get-club';
import { adminListCourts } from '../../../api/fn/admin-club/admin-list-courts';
import { adminUpdateCourt } from '../../../api/fn/admin-club/admin-update-court';
import { AdminCourt } from '../../../api/models/admin-court';
import { ClubDetail } from '../../../api/models/club-detail';
import { CourtInput } from '../../../api/models/court-input';
import { Sport } from '../../../api/models/sport';
import { LocaleService } from '../../../core/i18n/locale.service';
import { SessionService } from '../../../core/session/session.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
  CheckboxComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  InputDirective,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  StatusTagComponent,
} from '../../../shared/ui';
import { AdminSettingsLeaveDialogComponent } from './admin-settings-leave-dialog.component';
import { UnsavedChangesGuardTarget } from './admin-settings-unsaved.guard';
import {
  ADMIN_SETTINGS_CLOCK,
  focusAfterRender,
  focusFirstInvalidControl,
  isoDateInTimeZone,
  observeClubId,
  parseStrictInt,
  resolveSettingsErrorMessage,
  SettingsServerError,
  toSettingsServerError,
} from './admin-settings.utils';

type LoadState = 'loading' | 'success' | 'error';
type BookingCheckState = 'idle' | 'loading' | 'ready' | 'error';

interface CourtFormModel {
  readonly name: string;
  readonly displayOrderText: string;
}

interface CourtEditorSnapshot {
  readonly name: string;
  readonly displayOrderText: string;
  readonly sport: Sport;
  readonly slotMinutes: 60 | 90 | 120;
  readonly indoor: boolean;
}

const DEFAULT_COURT_MODEL: CourtFormModel = {
  name: '',
  displayOrderText: '0',
};

@Component({
  selector: 'app-admin-settings-courts-page',
  imports: [
    FormField,
    FormRoot,
    TranslocoPipe,
    ButtonComponent,
    CheckboxComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldComponent,
    InputDirective,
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
        <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="text-title break-words text-ink">
                {{ 'admin-settings.courts.heading' | transloco }}
              </h1>
              @if (!isOwner()) {
                <app-status-tag tone="neutral" [label]="'admin.readOnly' | transloco" />
              }
            </div>
            <p class="text-small break-words text-muted">
              {{ 'admin-settings.courts.subtitle' | transloco }}
            </p>
          </div>

          @if (isOwner() && state() === 'success' && !editorOpen()) {
            <div class="shrink-0">
              <app-button
                variant="primary"
                size="sm"
                data-testid="new-court-btn"
                (click)="openCreateForm()"
              >
                {{ 'admin-settings.courts.newCourt' | transloco }}
              </app-button>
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
          <app-skeleton height="4.5rem" />
          <app-skeleton height="4.5rem" />
        </section>
      } @else if (state() === 'error') {
        <app-error-state
          [title]="'admin-settings.courts.errorTitle' | transloco"
          [message]="loadErrorMessage()"
          (retry)="reload()"
        />
      } @else {
        @if (editorOpen() && isOwner()) {
          <section
            #editorSection
            class="rounded-[var(--radius-ui)] border-2 border-ink bg-surface p-4 sm:p-6"
            data-testid="court-editor"
          >
            <div class="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
              <h2 class="text-lead break-words text-ink">
                {{
                  (editingCourt()
                    ? 'admin-settings.courts.editor.editTitle'
                    : 'admin-settings.courts.editor.createTitle'
                  ) | transloco
                }}
              </h2>
              <app-button variant="secondary" size="sm" (click)="closeEditor()">
                {{ 'ui.cancel' | transloco }}
              </app-button>
            </div>

            @if (saveBannerMessage()) {
              <div
                role="alert"
                class="mt-4 rounded-[var(--radius-ui)] border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
                data-testid="court-save-error"
              >
                {{ saveBannerMessage() }}
              </div>
            }

            <form [formRoot]="courtForm" novalidate class="mt-5 flex flex-col gap-5">
              <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <app-field
                  [label]="'admin-settings.courts.fields.name' | transloco"
                  [required]="true"
                  [error]="nameError()"
                >
                  <input
                    appInput
                    type="text"
                    [placeholder]="'admin-settings.courts.fields.namePlaceholder' | transloco"
                    [formField]="courtForm.name"
                    (input)="clearDuplicateError()"
                    data-testid="court-name-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.courts.fields.sport' | transloco"
                  [required]="true"
                >
                  <app-select
                    [options]="sportOptions()"
                    [value]="draftSport()"
                    (valueChange)="onSportChange($event)"
                    data-testid="court-sport-select"
                  />
                </app-field>
              </div>

              <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <app-field
                  [label]="'admin-settings.courts.fields.slotMinutes' | transloco"
                  [required]="true"
                  [help]="'admin-settings.courts.fields.slotMinutesHelp' | transloco"
                >
                  <app-select
                    [options]="slotDurationOptions()"
                    [value]="draftSlotMinutes()"
                    (valueChange)="onSlotMinutesChange($event)"
                    data-testid="court-slot-select"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.courts.fields.displayOrder' | transloco"
                  [required]="true"
                  [error]="displayOrderError()"
                  [help]="'admin-settings.courts.fields.displayOrderHelp' | transloco"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="courtForm.displayOrderText"
                    data-testid="court-order-input"
                  />
                </app-field>
              </div>

              <app-checkbox
                [label]="'admin-settings.courts.fields.indoor' | transloco"
                [help]="'admin-settings.courts.fields.indoorHelp' | transloco"
                [checked]="draftIndoor()"
                (checkedChange)="draftIndoor.set($event)"
                data-testid="court-indoor-checkbox"
              />

              <div class="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
                <app-button variant="secondary" type="button" (click)="closeEditor()">
                  {{ 'ui.cancel' | transloco }}
                </app-button>
                <app-button
                  variant="primary"
                  type="submit"
                  [busy]="saving()"
                  data-testid="save-court-btn"
                >
                  {{
                    (saving()
                      ? 'admin-settings.common.saving'
                      : editingCourt()
                        ? 'admin-settings.courts.editor.saveChanges'
                        : 'admin-settings.courts.editor.createSubmit'
                    ) | transloco
                  }}
                </app-button>
              </div>
            </form>
          </section>
        }

        <section
          class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          data-testid="courts-list-panel"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2 pb-4">
            <h2 class="text-lead text-ink">
              {{ 'admin-settings.courts.listHeading' | transloco }}
            </h2>
            <span class="text-small text-muted tabular-nums">
              @if (courts().length === 1) {
                {{ 'admin-settings.courts.countOne' | transloco }}
              } @else {
                {{ 'admin-settings.courts.count' | transloco: { count: courts().length } }}
              }
            </span>
          </div>

          @if (courts().length === 0) {
            <app-empty-state
              [showPlan]="false"
              [headingLevel]="3"
              [title]="'admin-settings.courts.emptyTitle' | transloco"
              [description]="'admin-settings.courts.emptyDescription' | transloco"
            >
              @if (isOwner() && !editorOpen()) {
                <app-button variant="primary" size="sm" (click)="openCreateForm()">
                  {{ 'admin-settings.courts.newCourt' | transloco }}
                </app-button>
              }
            </app-empty-state>
          } @else {
            <ul class="flex flex-col divide-y divide-line" data-testid="courts-list">
              @for (court of courts(); track court.id) {
                <li
                  class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 md:flex-row md:items-center md:justify-between"
                  [attr.data-testid]="'court-row-' + court.id"
                >
                  <div class="min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-body font-bold break-words text-ink">{{ court.name }}</span>
                      <app-status-tag
                        [tone]="court.active ? 'success' : 'neutral'"
                        [label]="
                          (court.active
                            ? 'admin-settings.common.active'
                            : 'admin-settings.common.inactive'
                          ) | transloco
                        "
                      />
                    </div>
                    <div class="flex flex-wrap gap-x-4 gap-y-1 text-small text-muted">
                      <span>{{ 'ui.sports.' + court.sport | transloco }}</span>
                      <span>
                        {{
                          (court.indoor
                            ? 'admin-settings.courts.indoor'
                            : 'admin-settings.courts.outdoor'
                          ) | transloco
                        }}
                      </span>
                      <span class="tabular-nums">
                        {{ 'admin-settings.courts.slotMinutes' | transloco: { minutes: court.slotMinutes } }}
                      </span>
                    </div>
                  </div>

                  @if (isOwner()) {
                    <div class="flex flex-wrap items-center gap-2">
                      <app-button
                        variant="secondary"
                        size="sm"
                        [attr.data-testid]="'edit-court-' + court.id"
                        (click)="openEditForm(court)"
                      >
                        {{ 'admin-settings.common.edit' | transloco }}
                      </app-button>
                      @if (court.active) {
                        <app-button
                          variant="quiet"
                          size="sm"
                          [attr.data-testid]="'deactivate-court-' + court.id"
                          (click)="requestDeactivate(court)"
                        >
                          {{ 'admin-settings.courts.deactivate' | transloco }}
                        </app-button>
                      } @else {
                        <app-button
                          variant="secondary"
                          size="sm"
                          [busy]="togglingCourtId() === court.id"
                          [attr.data-testid]="'activate-court-' + court.id"
                          (click)="activateCourt(court)"
                        >
                          {{ 'admin-settings.courts.activate' | transloco }}
                        </app-button>
                      }
                    </div>
                  }
                </li>
              }
            </ul>
          }
        </section>
      }

      <app-dialog
        [open]="deactivateTarget() !== null"
        (openChange)="onDeactivateDialogOpenChange($event)"
        [title]="'admin-settings.courts.deactivateDialog.title' | transloco"
        [description]="'admin-settings.courts.deactivateDialog.description' | transloco"
        size="sm"
      >
        @if (deactivateTarget(); as target) {
          <div class="space-y-3 text-body text-ink" data-testid="deactivate-court-dialog-body">
            <p class="font-bold">{{ target.name }}</p>

            @if (bookingCheckState() === 'loading') {
              <p class="text-small text-muted" aria-busy="true">
                {{ 'admin-settings.courts.deactivateDialog.checking' | transloco }}
              </p>
            } @else if (bookingCheckState() === 'error') {
              <div role="alert" class="space-y-2 rounded-[var(--radius-ui)] border-2 border-danger p-3">
                <p class="text-small font-semibold text-danger">
                  {{ 'admin-settings.courts.deactivateDialog.checkError' | transloco }}
                </p>
                <app-button variant="secondary" size="sm" (click)="checkFutureBookings(target)">
                  {{ 'ui.retry' | transloco }}
                </app-button>
              </div>
            } @else if (bookingCheckState() === 'ready') {
              @if (futureBookingsCount() === 0) {
                <p class="text-small text-muted">
                  {{ 'admin-settings.courts.deactivateDialog.noFutureBookings' | transloco }}
                </p>
              } @else if (futureBookingsCount() === 1) {
                <div
                  role="alert"
                  class="rounded-[var(--radius-ui)] border border-warn bg-held px-3 py-2 text-small font-semibold text-warn"
                  data-testid="deactivate-future-bookings-warning"
                >
                  {{ 'admin-settings.courts.deactivateDialog.futureBookingsOne' | transloco }}
                </div>
              } @else {
                <div
                  role="alert"
                  class="rounded-[var(--radius-ui)] border border-warn bg-held px-3 py-2 text-small font-semibold text-warn"
                  data-testid="deactivate-future-bookings-warning"
                >
                  {{
                    'admin-settings.courts.deactivateDialog.futureBookingsMany'
                      | transloco: { count: futureBookingsCount() }
                  }}
                </div>
              }
            }

            @if (deactivateErrorMessage()) {
              <p role="alert" class="text-small font-semibold text-danger">
                {{ deactivateErrorMessage() }}
              </p>
            }
          </div>
        }

        <div dialog-footer class="flex flex-wrap justify-end gap-2">
          <app-button variant="secondary" size="sm" (click)="cancelDeactivate()">
            {{ 'ui.cancel' | transloco }}
          </app-button>
          <app-button
            variant="danger"
            size="sm"
            [disabled]="bookingCheckState() !== 'ready'"
            [busy]="deactivating()"
            data-testid="confirm-deactivate-court-btn"
            (click)="confirmDeactivate()"
          >
            {{
              (deactivating()
                ? 'admin-settings.courts.deactivateDialog.deactivating'
                : 'admin-settings.courts.deactivateDialog.confirm'
              ) | transloco
            }}
          </app-button>
        </div>
      </app-dialog>

      <app-admin-settings-leave-dialog #leaveDialog />
    </div>
  `,
})
export class AdminSettingsCourtsPageComponent implements UnsavedChangesGuardTarget {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly clock = inject(ADMIN_SETTINGS_CLOCK);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly editorSection = viewChild<ElementRef<HTMLElement>>('editorSection');
  private readonly leaveDialog = viewChild.required<AdminSettingsLeaveDialogComponent>('leaveDialog');

  private loadSeq = 0;
  private checkSeq = 0;
  private editorReturnFocusSelector: string | null = null;
  private readonly clubId = signal('');
  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal<SettingsServerError | null>(null);
  protected readonly club = signal<ClubDetail | null>(null);
  protected readonly courts = signal<readonly AdminCourt[]>([]);

  protected readonly editorOpen = signal(false);
  protected readonly editingCourt = signal<AdminCourt | null>(null);
  private readonly editorBaseline = signal<CourtEditorSnapshot | null>(null);
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<SettingsServerError | null>(null);
  protected readonly duplicateNameConflict = signal(false);

  protected readonly formModel = signal<CourtFormModel>(DEFAULT_COURT_MODEL);
  protected readonly draftSport = signal<Sport>('PADEL');
  protected readonly draftSlotMinutes = signal<60 | 90 | 120>(90);
  protected readonly draftIndoor = signal<boolean>(false);

  protected readonly deactivateTarget = signal<AdminCourt | null>(null);
  protected readonly bookingCheckState = signal<BookingCheckState>('idle');
  protected readonly futureBookingsCount = signal<number>(0);
  protected readonly deactivating = signal(false);
  protected readonly deactivateError = signal<SettingsServerError | null>(null);
  protected readonly togglingCourtId = signal<string | null>(null);

  protected readonly courtForm = form(
    this.formModel,
    (path) => {
      required(path.name);
      maxLength(path.name, 60);
      required(path.displayOrderText);
    },
    {
      submission: {
        action: async () => {
          await this.submitCourt();
        },
        onInvalid: () => {
          this.attempted.set(true);
          focusFirstInvalidControl(this.editorSection()?.nativeElement);
        },
      },
    },
  );

  protected readonly isOwner = computed(() => this.session.isOwner(this.clubId()));

  protected readonly loadErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.loadError(), this.transloco, this.locale.lang()),
  );

  protected readonly saveBannerMessage = computed(() => {
    const err = this.saveError();
    if (!err || err.code === 'CONFLICT') {
      return '';
    }
    return resolveSettingsErrorMessage(err, this.transloco, this.locale.lang());
  });

  protected readonly deactivateErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.deactivateError(), this.transloco, this.locale.lang()),
  );

  protected readonly parsedOrder = computed(() => parseStrictInt(this.formModel().displayOrderText));

  protected readonly nameError = computed(() => {
    const lang = this.locale.lang();
    if (this.duplicateNameConflict()) {
      return this.transloco.translate('admin-settings.courts.validation.nameDuplicate', {}, lang);
    }
    const field = this.courtForm.name();
    if (!field.touched() && !this.attempted()) {
      return '';
    }
    const trimmed = this.formModel().name.trim();
    if (!trimmed) {
      return this.transloco.translate('admin-settings.courts.validation.nameRequired', {}, lang);
    }
    if (trimmed.length > 60) {
      return this.transloco.translate('admin-settings.courts.validation.nameMaxLength', {}, lang);
    }
    return '';
  });

  protected readonly displayOrderError = computed(() => {
    const lang = this.locale.lang();
    const field = this.courtForm.displayOrderText();
    if (!field.touched() && !this.attempted()) {
      return '';
    }
    const order = this.parsedOrder();
    if (order === null || order < 0 || order > 999) {
      return this.transloco.translate(
        'admin-settings.courts.validation.displayOrderRange',
        {},
        lang,
      );
    }
    return '';
  });

  protected readonly sportOptions = computed<readonly SelectOption<Sport>[]>(() => {
    const lang = this.locale.lang();
    return [
      { value: 'PADEL', label: this.transloco.translate('ui.sports.PADEL', {}, lang) },
      { value: 'FOOTBALL_5', label: this.transloco.translate('ui.sports.FOOTBALL_5', {}, lang) },
      { value: 'TENNIS', label: this.transloco.translate('ui.sports.TENNIS', {}, lang) },
    ];
  });

  protected readonly slotDurationOptions = computed<readonly SelectOption<60 | 90 | 120>[]>(() => [
    { value: 60, label: '60 min' },
    { value: 90, label: '90 min' },
    { value: 120, label: '120 min' },
  ]);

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
          this.closeEditor();
          void this.loadData(nextClubId);
        }
      });
  }

  hasUnsavedChanges(): boolean {
    if (!this.isOwner() || !this.editorOpen()) {
      return false;
    }
    const baseline = this.editorBaseline();
    if (!baseline) {
      return false;
    }
    const current = this.snapshotEditor();
    return (
      current.name !== baseline.name ||
      current.displayOrderText !== baseline.displayOrderText ||
      current.sport !== baseline.sport ||
      current.slotMinutes !== baseline.slotMinutes ||
      current.indoor !== baseline.indoor
    );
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
      void this.loadData(id);
    }
  }

  protected async openCreateForm(): Promise<void> {
    if (this.hasUnsavedChanges()) {
      const leave = await this.confirmLeave();
      if (!leave) {
        return;
      }
    }
    this.editorReturnFocusSelector = '[data-testid="new-court-btn"] button';
    this.editingCourt.set(null);
    this.attempted.set(false);
    this.saveError.set(null);
    this.duplicateNameConflict.set(false);
    const nextOrder = this.courts().length;
    this.formModel.set({ name: '', displayOrderText: String(nextOrder) });
    this.draftSport.set('PADEL');
    this.draftSlotMinutes.set(90);
    this.draftIndoor.set(false);
    this.editorBaseline.set(this.snapshotEditor());
    this.editorOpen.set(true);
    this.focusEditorStart();
  }

  protected async openEditForm(court: AdminCourt): Promise<void> {
    if (this.editingCourt()?.id === court.id && this.editorOpen()) {
      this.focusEditorStart();
      return;
    }
    if (this.hasUnsavedChanges()) {
      const leave = await this.confirmLeave();
      if (!leave) {
        return;
      }
    }
    this.editorReturnFocusSelector = `[data-testid="edit-court-${court.id}"] button`;
    this.editingCourt.set(court);
    this.attempted.set(false);
    this.saveError.set(null);
    this.duplicateNameConflict.set(false);
    this.formModel.set({
      name: court.name,
      displayOrderText: String(court.displayOrder),
    });
    this.draftSport.set(court.sport);
    this.draftSlotMinutes.set(court.slotMinutes);
    this.draftIndoor.set(court.indoor);
    this.editorBaseline.set(this.snapshotEditor());
    this.editorOpen.set(true);
    this.focusEditorStart();
  }

  protected closeEditor(focusSelector: string | null = this.editorReturnFocusSelector): void {
    this.editorOpen.set(false);
    this.editingCourt.set(null);
    this.editorBaseline.set(null);
    this.attempted.set(false);
    this.saveError.set(null);
    this.duplicateNameConflict.set(false);
    this.editorReturnFocusSelector = null;
    if (focusSelector) {
      this.focusSelector(focusSelector);
    }
  }

  protected clearDuplicateError(): void {
    if (this.duplicateNameConflict()) {
      this.duplicateNameConflict.set(false);
    }
  }

  protected onSportChange(value: Sport | null): void {
    if (value) {
      this.draftSport.set(value);
    }
  }

  protected onSlotMinutesChange(value: 60 | 90 | 120 | null): void {
    if (value !== null) {
      this.draftSlotMinutes.set(value);
    }
  }

  protected requestDeactivate(court: AdminCourt): void {
    this.deactivateTarget.set(court);
    this.deactivateError.set(null);
    void this.checkFutureBookings(court);
  }

  protected async checkFutureBookings(court: AdminCourt): Promise<void> {
    const id = this.clubId();
    if (!id) {
      return;
    }
    const seq = ++this.checkSeq;
    this.bookingCheckState.set('loading');
    this.futureBookingsCount.set(0);
    const timezone = this.club()?.timezone ?? 'America/Argentina/Cordoba';
    const today = isoDateInTimeZone(this.clock(), timezone);

    try {
      const page = await this.api.invoke(adminListBookings, {
        clubId: id,
        courtId: court.id,
        from: today,
        status: ['CONFIRMED', 'PENDING_PAYMENT'],
        page: 0,
        size: 1,
      });
      if (seq !== this.checkSeq) {
        return;
      }
      this.futureBookingsCount.set(page.totalItems);
      this.bookingCheckState.set('ready');
    } catch {
      if (seq !== this.checkSeq) {
        return;
      }
      this.bookingCheckState.set('error');
    }
  }

  protected cancelDeactivate(): void {
    if (this.deactivating()) {
      return;
    }
    this.checkSeq += 1;
    this.deactivateTarget.set(null);
    this.bookingCheckState.set('idle');
    this.deactivateError.set(null);
  }

  protected onDeactivateDialogOpenChange(open: boolean): void {
    if (!open) {
      this.cancelDeactivate();
    }
  }

  protected async confirmDeactivate(): Promise<void> {
    const target = this.deactivateTarget();
    const id = this.clubId();
    if (!target || !id || this.deactivating() || this.bookingCheckState() !== 'ready') {
      return;
    }

    const body: CourtInput = {
      name: target.name,
      sport: target.sport,
      indoor: target.indoor,
      slotMinutes: target.slotMinutes,
      active: false,
      displayOrder: target.displayOrder,
    };

    this.deactivating.set(true);
    this.deactivateError.set(null);
    try {
      const updated = await this.api.invoke(adminUpdateCourt, {
        clubId: id,
        courtId: target.id,
        body,
      });
      this.courts.update((list) =>
        sortCourts(list.map((c) => (c.id === target.id ? updated : c))),
      );
      if (this.editingCourt()?.id === target.id) {
        this.editingCourt.set(updated);
      }
      this.deactivateTarget.set(null);
      this.bookingCheckState.set('idle');
      this.toast.success(
        this.transloco.translate('admin-settings.courts.toasts.deactivated', {}, this.locale.lang()),
      );
      this.focusSelector(`[data-testid="activate-court-${target.id}"] button`);
    } catch (error: unknown) {
      this.deactivateError.set(toSettingsServerError(error));
    } finally {
      this.deactivating.set(false);
    }
  }

  protected async activateCourt(court: AdminCourt): Promise<void> {
    const id = this.clubId();
    if (!id || this.togglingCourtId() !== null) {
      return;
    }

    const body: CourtInput = {
      name: court.name,
      sport: court.sport,
      indoor: court.indoor,
      slotMinutes: court.slotMinutes,
      active: true,
      displayOrder: court.displayOrder,
    };

    this.togglingCourtId.set(court.id);
    try {
      const updated = await this.api.invoke(adminUpdateCourt, {
        clubId: id,
        courtId: court.id,
        body,
      });
      this.courts.update((list) =>
        sortCourts(list.map((c) => (c.id === court.id ? updated : c))),
      );
      if (this.editingCourt()?.id === court.id) {
        this.editingCourt.set(updated);
      }
      this.toast.success(
        this.transloco.translate('admin-settings.courts.toasts.activated', {}, this.locale.lang()),
      );
      this.focusSelector(`[data-testid="deactivate-court-${court.id}"] button`);
    } catch (error: unknown) {
      this.toast.error(
        resolveSettingsErrorMessage(
          toSettingsServerError(error),
          this.transloco,
          this.locale.lang(),
        ),
      );
    } finally {
      this.togglingCourtId.set(null);
    }
  }

  private focusEditorStart(): void {
    focusAfterRender(this.injector, () => {
      const focusNow = () => {
        const section = this.editorSection()?.nativeElement;
        section?.scrollIntoView?.({ block: 'start' });
        const input = this.hostEl.nativeElement.querySelector<HTMLInputElement>(
          '[data-testid="court-name-input"]',
        );
        input?.focus();
      };
      focusNow();
      // Run again after OverlayStackService's microtask focus restoration and scroll unlock
      // when opening the editor right after confirming the unsaved-changes dialog.
      setTimeout(focusNow, 0);
    });
  }

  private focusSelector(selector: string): void {
    focusAfterRender(this.injector, () => {
      this.hostEl.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    });
  }

  private snapshotEditor(): CourtEditorSnapshot {
    const m = this.formModel();
    return {
      name: m.name,
      displayOrderText: m.displayOrderText,
      sport: this.draftSport(),
      slotMinutes: this.draftSlotMinutes(),
      indoor: this.draftIndoor(),
    };
  }

  private async loadData(clubId: string): Promise<void> {
    const seq = ++this.loadSeq;
    this.state.set('loading');
    this.loadError.set(null);
    try {
      const [club, courts] = await Promise.all([
        this.api.invoke(adminGetClub, { clubId }),
        this.api.invoke(adminListCourts, { clubId }),
      ]);
      if (seq !== this.loadSeq) {
        return;
      }
      this.club.set(club);
      this.courts.set(sortCourts(courts));
      this.state.set('success');
    } catch (error: unknown) {
      if (seq !== this.loadSeq) {
        return;
      }
      this.loadError.set(toSettingsServerError(error));
      this.state.set('error');
    }
  }

  private async submitCourt(): Promise<void> {
    this.attempted.set(true);
    const id = this.clubId();
    if (!id || this.saving()) {
      return;
    }

    const name = this.formModel().name.trim();
    const order = this.parsedOrder();
    if (!name || name.length > 60 || order === null || order < 0 || order > 999) {
      focusFirstInvalidControl(this.editorSection()?.nativeElement);
      return;
    }

    const editing = this.editingCourt();
    const currentCourt = editing
      ? (this.courts().find((c) => c.id === editing.id) ?? editing)
      : null;
    const body: CourtInput = {
      name,
      sport: this.draftSport(),
      indoor: this.draftIndoor(),
      slotMinutes: this.draftSlotMinutes(),
      active: currentCourt ? currentCourt.active : true,
      displayOrder: order,
    };

    this.saving.set(true);
    this.saveError.set(null);
    this.duplicateNameConflict.set(false);
    try {
      let focusAfterSave: string | null = null;
      if (editing) {
        const updated = await this.api.invoke(adminUpdateCourt, {
          clubId: id,
          courtId: editing.id,
          body,
        });
        this.courts.update((list) =>
          sortCourts(list.map((c) => (c.id === editing.id ? updated : c))),
        );
        focusAfterSave = `[data-testid="edit-court-${updated.id}"] button`;
        this.toast.success(
          this.transloco.translate('admin-settings.courts.toasts.updated', {}, this.locale.lang()),
        );
      } else {
        const created = await this.api.invoke(adminCreateCourt, { clubId: id, body });
        this.courts.update((list) => sortCourts([...list, created]));
        focusAfterSave = `[data-testid="edit-court-${created.id}"] button`;
        this.toast.success(
          this.transloco.translate('admin-settings.courts.toasts.created', {}, this.locale.lang()),
        );
      }
      this.closeEditor(focusAfterSave);
    } catch (error: unknown) {
      const parsed = toSettingsServerError(error);
      this.saveError.set(parsed);
      if (parsed.code === 'CONFLICT') {
        this.duplicateNameConflict.set(true);
        focusFirstInvalidControl(
          this.editorSection()?.nativeElement,
          '[data-testid="court-name-input"]',
        );
      }
    } finally {
      this.saving.set(false);
    }
  }
}

function sortCourts(courts: readonly AdminCourt[]): readonly AdminCourt[] {
  return [...courts].sort((a, b) => {
    if (a.displayOrder !== b.displayOrder) {
      return a.displayOrder - b.displayOrder;
    }
    return a.name.localeCompare(b.name);
  });
}
