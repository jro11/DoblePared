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
import { adminCreatePriceRule } from '../../../api/fn/admin-club/admin-create-price-rule';
import { adminDeletePriceRule } from '../../../api/fn/admin-club/admin-delete-price-rule';
import { adminGetClub } from '../../../api/fn/admin-club/admin-get-club';
import { adminListCourts } from '../../../api/fn/admin-club/admin-list-courts';
import { adminListPriceRules } from '../../../api/fn/admin-club/admin-list-price-rules';
import { adminUpdatePriceRule } from '../../../api/fn/admin-club/admin-update-price-rule';
import { AdminCourt } from '../../../api/models/admin-court';
import { ClubDetail } from '../../../api/models/club-detail';
import { PriceRule } from '../../../api/models/price-rule';
import { PriceRuleInput } from '../../../api/models/price-rule-input';
import { LocaleService } from '../../../core/i18n/locale.service';
import { formatMoney, MoneyPipe } from '../../../core/pipes/money.pipe';
import { SessionService } from '../../../core/session/session.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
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
import {
  buildClubMinuteOptions,
  buildWeeklyPreview,
  computeDepositCents,
  DRAFT_RULE_ID,
  DraftRuleOverlay,
  formatCentsForInput,
  formatClubMinute,
  ISO_WEEKDAYS,
  parseMoneyToCents,
  PreviewDay,
} from './admin-settings-pricing';
import { UnsavedChangesGuardTarget } from './admin-settings-unsaved.guard';
import {
  ADMIN_SETTINGS_CLOCK,
  focusAfterRender,
  focusFirstInvalidControl,
  isoWeekdayInTimeZone,
  observeClubId,
  parseStrictInt,
  resolveSettingsErrorMessage,
  SettingsServerError,
  toSettingsServerError,
} from './admin-settings.utils';

type LoadState = 'loading' | 'success' | 'error';

const ALL_COURTS_VALUE = '__all__';

interface PriceRuleFormModel {
  readonly name: string;
  readonly priceText: string;
  readonly priorityText: string;
}

interface EditorSnapshot {
  readonly name: string;
  readonly priceText: string;
  readonly priorityText: string;
  readonly courtSelection: string;
  readonly weekdays: string;
  readonly startsMinute: number;
  readonly endsMinute: number;
}

const DEFAULT_FORM_MODEL: PriceRuleFormModel = {
  name: '',
  priceText: '',
  priorityText: '0',
};

@Component({
  selector: 'app-admin-settings-prices-page',
  imports: [
    FormField,
    FormRoot,
    TranslocoPipe,
    MoneyPipe,
    ButtonComponent,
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
                {{ 'admin-settings.prices.heading' | transloco }}
              </h1>
              @if (!isOwner()) {
                <app-status-tag tone="neutral" [label]="'admin.readOnly' | transloco" />
              }
            </div>
            <p class="text-small break-words text-muted">
              {{ 'admin-settings.prices.subtitle' | transloco }}
            </p>
          </div>

          @if (isOwner() && state() === 'success' && !editorOpen()) {
            <div class="shrink-0">
              <app-button
                variant="primary"
                size="sm"
                data-testid="new-price-rule-btn"
                (click)="openCreateForm()"
              >
                {{ 'admin-settings.prices.newRule' | transloco }}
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
        <section
          class="flex flex-col gap-4 rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          aria-hidden="true"
        >
          <app-skeleton height="1.5rem" width="14rem" />
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-7">
            @for (day of weekdays; track day) {
              <app-skeleton height="10rem" />
            }
          </div>
        </section>
      } @else if (state() === 'error') {
        <app-error-state
          [title]="'admin-settings.prices.errorTitle' | transloco"
          [message]="loadErrorMessage()"
          (retry)="reload()"
        />
      } @else {
        @if (editorOpen() && isOwner()) {
          <section
            #editorSection
            class="rounded-[var(--radius-ui)] border-2 border-ink bg-surface p-4 sm:p-6"
            data-testid="price-rule-editor"
          >
            <div class="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
              <div class="min-w-0 space-y-1">
                <h2 class="text-lead break-words text-ink">
                  {{
                    (editingRuleId()
                      ? 'admin-settings.prices.editor.editTitle'
                      : 'admin-settings.prices.editor.createTitle'
                    ) | transloco
                  }}
                </h2>
                <p class="text-small text-muted">
                  {{ 'admin-settings.prices.editor.livePreviewHint' | transloco }}
                </p>
              </div>
              <app-button variant="secondary" size="sm" (click)="closeEditor()">
                {{ 'ui.cancel' | transloco }}
              </app-button>
            </div>

            @if (saveErrorMessage()) {
              <div
                role="alert"
                class="mt-4 rounded-[var(--radius-ui)] border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
                data-testid="price-rule-save-error"
              >
                {{ saveErrorMessage() }}
              </div>
            }

            <form [formRoot]="ruleForm" novalidate class="mt-5 flex flex-col gap-5">
              <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <app-field
                  [label]="'admin-settings.prices.fields.name' | transloco"
                  [required]="true"
                  [error]="nameError()"
                >
                  <input
                    appInput
                    type="text"
                    [placeholder]="'admin-settings.prices.fields.namePlaceholder' | transloco"
                    [formField]="ruleForm.name"
                    data-testid="price-rule-name-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.prices.fields.court' | transloco"
                  [help]="'admin-settings.prices.fields.courtHelp' | transloco"
                >
                  <app-select
                    [options]="courtRuleOptions()"
                    [value]="draftCourtSelection()"
                    (valueChange)="onDraftCourtChange($event)"
                  />
                </app-field>
              </div>

              <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <app-field
                  [label]="'admin-settings.prices.fields.price' | transloco"
                  [required]="true"
                  [error]="priceError()"
                  [help]="priceHelpText()"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="decimal"
                    autocomplete="off"
                    [placeholder]="'admin-settings.prices.fields.pricePlaceholder' | transloco"
                    [formField]="ruleForm.priceText"
                    data-testid="price-rule-amount-input"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.prices.fields.priority' | transloco"
                  [required]="true"
                  [error]="priorityError()"
                  [help]="'admin-settings.prices.fields.priorityHelp' | transloco"
                >
                  <input
                    appInput
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    [formField]="ruleForm.priorityText"
                    data-testid="price-rule-priority-input"
                  />
                </app-field>
              </div>

              <fieldset class="flex flex-col gap-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <legend class="text-small font-semibold text-ink">
                    {{ 'admin-settings.prices.fields.weekdays' | transloco }}
                    <span class="text-danger" aria-hidden="true">*</span>
                  </legend>
                  <div class="flex flex-wrap gap-2">
                    <button
                      type="button"
                      class="min-h-[2.75rem] rounded-[var(--radius-ui)] border border-control bg-surface px-2.5 text-small font-semibold text-ink hover:bg-taken"
                      (click)="setWeekdayPreset([1, 2, 3, 4, 5])"
                    >
                      {{ 'admin-settings.prices.presets.weekdays' | transloco }}
                    </button>
                    <button
                      type="button"
                      class="min-h-[2.75rem] rounded-[var(--radius-ui)] border border-control bg-surface px-2.5 text-small font-semibold text-ink hover:bg-taken"
                      (click)="setWeekdayPreset([6, 7])"
                    >
                      {{ 'admin-settings.prices.presets.weekend' | transloco }}
                    </button>
                    <button
                      type="button"
                      class="min-h-[2.75rem] rounded-[var(--radius-ui)] border border-control bg-surface px-2.5 text-small font-semibold text-ink hover:bg-taken"
                      (click)="setWeekdayPreset([1, 2, 3, 4, 5, 6, 7])"
                    >
                      {{ 'admin-settings.prices.presets.allDays' | transloco }}
                    </button>
                  </div>
                </div>

                <div
                  class="flex flex-wrap gap-2"
                  role="group"
                  [attr.aria-label]="'admin-settings.prices.fields.weekdays' | transloco"
                >
                  @for (day of weekdays; track day) {
                    <button
                      type="button"
                      [attr.aria-pressed]="draftWeekdays().includes(day)"
                      [attr.data-invalid-control]="day === 1 && weekdaysError() ? 'true' : null"
                      [attr.data-testid]="'weekday-toggle-' + day"
                      (click)="toggleWeekday(day)"
                      [class]="
                        draftWeekdays().includes(day)
                          ? 'min-h-[2.75rem] min-w-[3.25rem] rounded-[var(--radius-ui)] border-2 border-ink bg-ink px-3 text-small font-bold text-surface transition-colors duration-[var(--motion-fast)]'
                          : 'min-h-[2.75rem] min-w-[3.25rem] rounded-[var(--radius-ui)] border-2 border-control bg-surface px-3 text-small font-semibold text-ink transition-colors duration-[var(--motion-fast)] hover:bg-taken'
                      "
                    >
                      {{ 'admin-settings.weekdays.short.' + day | transloco }}
                    </button>
                  }
                </div>

                @if (weekdaysError()) {
                  <p role="alert" class="text-small font-medium text-danger">
                    {{ weekdaysError() }}
                  </p>
                }
              </fieldset>

              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <app-field
                  [label]="'admin-settings.prices.fields.startsAt' | transloco"
                  [required]="true"
                >
                  <app-select
                    [options]="startTimeOptions()"
                    [value]="draftStartsMinute()"
                    (valueChange)="onDraftStartMinuteChange($event)"
                  />
                </app-field>

                <app-field
                  [label]="'admin-settings.prices.fields.endsAt' | transloco"
                  [required]="true"
                  [error]="timeRangeError()"
                  [help]="'admin-settings.prices.fields.endsAtHelp' | transloco"
                >
                  <app-select
                    [options]="endTimeOptions()"
                    [value]="draftEndsMinute()"
                    (valueChange)="onDraftEndMinuteChange($event)"
                  />
                </app-field>
              </div>

              <div class="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
                <app-button variant="secondary" type="button" (click)="closeEditor()">
                  {{ 'ui.cancel' | transloco }}
                </app-button>
                <app-button
                  variant="primary"
                  type="submit"
                  [busy]="saving()"
                  data-testid="save-price-rule-btn"
                >
                  {{
                    (saving()
                      ? 'admin-settings.common.saving'
                      : editingRuleId()
                        ? 'admin-settings.prices.editor.saveChanges'
                        : 'admin-settings.prices.editor.createSubmit'
                    ) | transloco
                  }}
                </app-button>
              </div>
            </form>
          </section>
        }

        <section
          class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          data-testid="price-rules-panel"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2 pb-4">
            <h2 class="text-lead text-ink">
              {{ 'admin-settings.prices.rulesHeading' | transloco }}
            </h2>
            <span class="text-small text-muted tabular-nums">
              @if (rules().length === 1) {
                {{ 'admin-settings.prices.rulesCountOne' | transloco }}
              } @else {
                {{ 'admin-settings.prices.rulesCount' | transloco: { count: rules().length } }}
              }
            </span>
          </div>

          @if (rules().length === 0) {
            <app-empty-state
              [showPlan]="false"
              [headingLevel]="3"
              [title]="'admin-settings.prices.emptyTitle' | transloco"
              [description]="'admin-settings.prices.emptyDescription' | transloco"
            >
              @if (isOwner() && !editorOpen()) {
                <app-button variant="primary" size="sm" (click)="openCreateForm()">
                  {{ 'admin-settings.prices.newRule' | transloco }}
                </app-button>
              }
            </app-empty-state>
          } @else {
            <ul class="flex flex-col divide-y divide-line" data-testid="price-rules-list">
              @for (rule of rules(); track rule.id) {
                <li
                  class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 md:flex-row md:items-center md:justify-between"
                  [attr.data-testid]="'price-rule-row-' + rule.id"
                >
                  <div class="min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-body font-bold break-words text-ink">{{ rule.name }}</span>
                      <app-status-tag
                        [tone]="rule.priority > 0 ? 'info' : 'neutral'"
                        [label]="
                          'admin-settings.prices.priorityBadge'
                            | transloco: { priority: rule.priority }
                        "
                      />
                      @if (editingRuleId() === rule.id) {
                        <app-status-tag
                          tone="warn"
                          [label]="'admin-settings.prices.editingBadge' | transloco"
                        />
                      }
                    </div>
                    <div class="flex flex-wrap gap-x-4 gap-y-1 text-small text-muted">
                      <span>{{ courtLabel(rule.courtId) }}</span>
                      <span>{{ formatWeekdays(rule.weekdays) }}</span>
                      <span class="tabular-nums">{{
                        formatTimeRange(rule.startsMinute, rule.endsMinute)
                      }}</span>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-3 md:justify-end">
                    <span class="text-price tabular-nums text-ink">
                      {{ rule.priceCents | money }}
                    </span>

                    @if (isOwner()) {
                      <div class="flex flex-wrap items-center gap-2">
                        <app-button
                          variant="secondary"
                          size="sm"
                          [attr.data-testid]="'edit-rule-' + rule.id"
                          (click)="openEditForm(rule)"
                        >
                          {{ 'admin-settings.common.edit' | transloco }}
                        </app-button>
                        <app-button
                          variant="quiet"
                          size="sm"
                          [attr.data-testid]="'delete-rule-' + rule.id"
                          (click)="requestDelete(rule)"
                        >
                          {{ 'admin-settings.common.delete' | transloco }}
                        </app-button>
                      </div>
                    }
                  </div>
                </li>
              }
            </ul>
          }
        </section>

        <section
          class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          data-testid="weekly-preview-panel"
        >
          <div class="flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-end sm:justify-between">
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-lead break-words text-ink">
                  {{ 'admin-settings.prices.preview.heading' | transloco }}
                </h2>
                @if (activeDraftOverlay()) {
                  <app-status-tag
                    tone="info"
                    [label]="'admin-settings.prices.preview.draftActiveBadge' | transloco"
                  />
                }
              </div>
              <p class="text-small text-muted">
                {{
                  (activeDraftOverlay()
                    ? 'admin-settings.prices.preview.subtitleDraft'
                    : 'admin-settings.prices.preview.subtitle'
                  ) | transloco
                }}
              </p>
            </div>

            @if (previewCourtOptions().length > 0) {
              <div class="w-full sm:w-72">
                <app-field [label]="'admin-settings.prices.preview.courtLabel' | transloco">
                  <app-select
                    [options]="previewCourtOptions()"
                    [value]="selectedPreviewCourtId()"
                    (valueChange)="onPreviewCourtChange($event)"
                    data-testid="preview-court-select"
                  />
                </app-field>
              </div>
            }
          </div>

          @if (!selectedPreviewCourt()) {
            <div class="mt-4">
              <app-empty-state
                [showPlan]="false"
                [headingLevel]="3"
                [title]="'admin-settings.prices.preview.noCourtsTitle' | transloco"
                [description]="'admin-settings.prices.preview.noCourtsDescription' | transloco"
              />
            </div>
          } @else {
            <!-- Phone: one day at a time with keyboard-accessible day tabs -->
            <div class="mt-4 flex flex-col gap-3 sm:hidden" data-testid="weekly-preview-phone">
              <div
                role="tablist"
                [attr.aria-label]="'admin-settings.prices.preview.dayTabsLabel' | transloco"
                class="grid grid-cols-4 gap-1 min-[23rem]:grid-cols-7"
              >
                @for (day of weeklyPreview(); track day.weekday) {
                  <button
                    type="button"
                    role="tab"
                    [id]="'preview-day-tab-' + day.weekday"
                    [attr.data-testid]="'preview-day-tab-' + day.weekday"
                    [attr.aria-selected]="selectedPreviewWeekday() === day.weekday"
                    [attr.aria-controls]="'preview-day-panel-' + day.weekday"
                    [attr.tabindex]="selectedPreviewWeekday() === day.weekday ? 0 : -1"
                    (click)="selectPreviewWeekday(day.weekday)"
                    (keydown)="onPreviewTabKeydown($event, day.weekday)"
                    [class]="
                      selectedPreviewWeekday() === day.weekday
                        ? 'min-h-[2.75rem] min-w-0 rounded-[var(--radius-ui)] border-2 border-ink bg-ink px-1 text-small font-bold text-surface'
                        : 'min-h-[2.75rem] min-w-0 rounded-[var(--radius-ui)] border border-control bg-surface px-1 text-small font-semibold text-ink hover:bg-taken'
                    "
                  >
                    {{ 'admin-settings.weekdays.short.' + day.weekday | transloco }}
                  </button>
                }
              </div>

              @if (selectedPhoneDay(); as phoneDay) {
                <div
                  role="tabpanel"
                  [id]="'preview-day-panel-' + phoneDay.weekday"
                  [attr.aria-labelledby]="'preview-day-tab-' + phoneDay.weekday"
                  class="flex min-w-0 flex-col rounded-[var(--radius-ui)] border border-line bg-bg"
                  data-testid="weekly-preview-phone-panel"
                >
                  <div class="border-b border-line bg-surface px-3 py-2.5">
                    <h3 class="text-small font-bold text-ink">
                      {{ 'admin-settings.weekdays.full.' + phoneDay.weekday | transloco }}
                    </h3>
                    @if (phoneDay.closed) {
                      <p class="text-small text-muted">
                        {{ 'admin-settings.prices.preview.closed' | transloco }}
                      </p>
                    } @else if (phoneDay.opensMinute !== null && phoneDay.closesMinute !== null) {
                      <p class="text-small text-muted tabular-nums">
                        {{ formatTimeRange(phoneDay.opensMinute, phoneDay.closesMinute) }}
                      </p>
                    }
                  </div>

                  <div class="flex flex-1 flex-col gap-1.5 p-2">
                    @if (phoneDay.closed) {
                      <p class="px-1 py-2 text-small text-muted">
                        {{ 'admin-settings.prices.preview.closedDayBody' | transloco }}
                      </p>
                    } @else if (phoneDay.slots.length === 0) {
                      <p class="px-1 py-2 text-small text-muted">
                        {{ 'admin-settings.prices.preview.noSlotsForLength' | transloco }}
                      </p>
                    } @else {
                      @for (slot of phoneDay.slots; track slot.startsMinute) {
                        <div
                          class="rounded-[var(--radius-ui)] px-2.5 py-2"
                          [class.border-2]="slot.changedByDraft"
                          [class.border-court]="slot.changedByDraft"
                          [class.bg-surface]="slot.priceCents !== null"
                          [class.border]="!slot.changedByDraft"
                          [class.border-line]="!slot.changedByDraft"
                          [class.bg-taken]="slot.priceCents === null"
                        >
                          <div class="flex flex-wrap items-baseline justify-between gap-1 text-small tabular-nums text-muted">
                            <span>{{ formatSlotTime(slot.startsMinute, slot.endsMinute) }}</span>
                          </div>
                          @if (slot.priceCents !== null) {
                            <div class="mt-0.5 text-small font-bold tabular-nums text-ink">
                              {{ slot.priceCents | money }}
                            </div>
                            @if (slot.changedByDraft) {
                              <div class="mt-0.5 text-small font-semibold text-court">
                                {{ 'admin-settings.prices.preview.unsavedChange' | transloco }}
                              </div>
                            }
                          } @else {
                            <div class="mt-0.5 text-small font-semibold text-muted">
                              {{ 'admin-settings.prices.preview.notBookable' | transloco }}
                            </div>
                          }
                        </div>
                      }
                    }
                  </div>
                </div>
              }
            </div>

            <!-- Tablet and desktop: 7-day grid -->
            <div
              class="mt-4 hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7"
              data-testid="weekly-preview-grid"
            >
              @for (day of weeklyPreview(); track day.weekday) {
                <div
                  class="flex min-w-0 flex-col rounded-[var(--radius-ui)] border border-line bg-bg"
                  [attr.data-testid]="'preview-day-' + day.weekday"
                >
                  <div class="border-b border-line bg-surface px-3 py-2.5">
                    <h3 class="text-small font-bold text-ink">
                      {{ 'admin-settings.weekdays.full.' + day.weekday | transloco }}
                    </h3>
                    @if (day.closed) {
                      <p class="text-small text-muted">
                        {{ 'admin-settings.prices.preview.closed' | transloco }}
                      </p>
                    } @else if (day.opensMinute !== null && day.closesMinute !== null) {
                      <p class="text-small text-muted tabular-nums">
                        {{ formatTimeRange(day.opensMinute, day.closesMinute) }}
                      </p>
                    }
                  </div>

                  <div class="flex flex-1 flex-col gap-1.5 p-2">
                    @if (day.closed) {
                      <p class="px-1 py-2 text-small text-muted">
                        {{ 'admin-settings.prices.preview.closedDayBody' | transloco }}
                      </p>
                    } @else if (day.slots.length === 0) {
                      <p class="px-1 py-2 text-small text-muted">
                        {{ 'admin-settings.prices.preview.noSlotsForLength' | transloco }}
                      </p>
                    } @else {
                      @for (slot of day.slots; track slot.startsMinute) {
                        <div
                          class="rounded-[var(--radius-ui)] px-2.5 py-2"
                          [class.border-2]="slot.changedByDraft"
                          [class.border-court]="slot.changedByDraft"
                          [class.bg-surface]="slot.priceCents !== null"
                          [class.border]="!slot.changedByDraft"
                          [class.border-line]="!slot.changedByDraft"
                          [class.bg-taken]="slot.priceCents === null"
                          [attr.data-testid]="'preview-slot-' + day.weekday + '-' + slot.startsMinute"
                        >
                          <div class="flex flex-wrap items-baseline justify-between gap-1 text-small tabular-nums text-muted">
                            <span>{{ formatSlotTime(slot.startsMinute, slot.endsMinute) }}</span>
                          </div>
                          @if (slot.priceCents !== null) {
                            <div class="mt-0.5 text-small font-bold tabular-nums text-ink">
                              {{ slot.priceCents | money }}
                            </div>
                            @if (slot.changedByDraft) {
                              <div class="mt-0.5 text-small font-semibold text-court">
                                {{ 'admin-settings.prices.preview.unsavedChange' | transloco }}
                              </div>
                            }
                          } @else {
                            <div class="mt-0.5 text-small font-semibold text-muted">
                              {{ 'admin-settings.prices.preview.notBookable' | transloco }}
                            </div>
                          }
                        </div>
                      }
                    }
                  </div>
                </div>
              }
            </div>
          }
        </section>
      }

      <app-dialog
        [open]="deleteTarget() !== null"
        (openChange)="onDeleteDialogOpenChange($event)"
        [title]="'admin-settings.prices.deleteDialog.title' | transloco"
        [description]="'admin-settings.prices.deleteDialog.description' | transloco"
        size="sm"
      >
        @if (deleteTarget(); as target) {
          <div class="space-y-2 text-body text-ink">
            <p class="font-bold">{{ target.name }}</p>
            <p class="text-small text-muted tabular-nums">
              {{ target.priceCents | money }} ·
              {{ formatTimeRange(target.startsMinute, target.endsMinute) }}
            </p>
            <p class="text-small text-muted">
              {{ 'admin-settings.prices.deleteDialog.existingBookingsNote' | transloco }}
            </p>
          </div>
        }

        @if (deleteErrorMessage()) {
          <p role="alert" class="mt-3 text-small font-semibold text-danger">
            {{ deleteErrorMessage() }}
          </p>
        }

        <div dialog-footer class="flex flex-wrap justify-end gap-2">
          <app-button variant="secondary" size="sm" (click)="cancelDelete()">
            {{ 'ui.cancel' | transloco }}
          </app-button>
          <app-button
            variant="danger"
            size="sm"
            [busy]="deleting()"
            data-testid="confirm-delete-rule-btn"
            (click)="confirmDelete()"
          >
            {{
              (deleting()
                ? 'admin-settings.prices.deleteDialog.deleting'
                : 'admin-settings.prices.deleteDialog.confirm'
              ) | transloco
            }}
          </app-button>
        </div>
      </app-dialog>

      <app-admin-settings-leave-dialog #leaveDialog />
    </div>
  `,
})
export class AdminSettingsPricesPageComponent implements UnsavedChangesGuardTarget {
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

  protected readonly weekdays = ISO_WEEKDAYS;

  private loadSeq = 0;
  private editorReturnFocusSelector: string | null = null;
  private readonly clubId = signal('');
  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal<SettingsServerError | null>(null);
  protected readonly club = signal<ClubDetail | null>(null);
  protected readonly courts = signal<readonly AdminCourt[]>([]);
  protected readonly rules = signal<readonly PriceRule[]>([]);

  protected readonly selectedPreviewCourtId = signal<string | null>(null);
  protected readonly selectedPreviewWeekday = signal<number>(1);

  protected readonly editorOpen = signal(false);
  protected readonly editingRuleId = signal<string | null>(null);
  private readonly editorBaseline = signal<EditorSnapshot | null>(null);
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<SettingsServerError | null>(null);

  protected readonly draftCourtSelection = signal<string>(ALL_COURTS_VALUE);
  protected readonly draftWeekdays = signal<readonly number[]>([1, 2, 3, 4, 5]);
  protected readonly draftStartsMinute = signal<number>(540);
  protected readonly draftEndsMinute = signal<number>(1440);

  protected readonly deleteTarget = signal<PriceRule | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<SettingsServerError | null>(null);

  protected readonly formModel = signal<PriceRuleFormModel>(DEFAULT_FORM_MODEL);

  protected readonly ruleForm = form(
    this.formModel,
    (path) => {
      required(path.name);
      maxLength(path.name, 60);
      required(path.priceText);
      required(path.priorityText);
    },
    {
      submission: {
        action: async () => {
          await this.submitRule();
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

  protected readonly saveErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.saveError(), this.transloco, this.locale.lang()),
  );

  protected readonly deleteErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.deleteError(), this.transloco, this.locale.lang()),
  );

  protected readonly parsedPrice = computed(() => parseMoneyToCents(this.formModel().priceText));

  protected readonly parsedPriority = computed(() => parseStrictInt(this.formModel().priorityText));

  protected readonly nameError = computed(() => {
    const lang = this.locale.lang();
    const field = this.ruleForm.name();
    if (!field.touched() && !this.attempted()) {
      return '';
    }
    const trimmed = this.formModel().name.trim();
    if (!trimmed) {
      return this.transloco.translate('admin-settings.prices.validation.nameRequired', {}, lang);
    }
    if (trimmed.length > 60) {
      return this.transloco.translate('admin-settings.prices.validation.nameMaxLength', {}, lang);
    }
    return '';
  });

  protected readonly priceError = computed(() => {
    const lang = this.locale.lang();
    const field = this.ruleForm.priceText();
    if (!field.touched() && !this.attempted()) {
      return '';
    }
    const parsed = this.parsedPrice();
    if (parsed.ok) {
      return '';
    }
    switch (parsed.reason) {
      case 'empty':
        return this.transloco.translate('admin-settings.prices.validation.priceRequired', {}, lang);
      case 'nonPositive':
        return this.transloco.translate('admin-settings.prices.validation.pricePositive', {}, lang);
      case 'tooLarge':
        return this.transloco.translate('admin-settings.prices.validation.priceTooLarge', {}, lang);
      default:
        return this.transloco.translate('admin-settings.prices.validation.priceInvalid', {}, lang);
    }
  });

  protected readonly priceHelpText = computed(() => {
    const lang = this.locale.lang();
    const parsed = this.parsedPrice();
    if (!parsed.ok) {
      return this.transloco.translate('admin-settings.prices.fields.priceHelp', {}, lang);
    }
    const formattedPrice = formatMoney(parsed.cents, 'currency');
    const policy = this.club()?.policy;
    if (!policy) {
      return this.transloco.translate(
        'admin-settings.prices.fields.pricePreviewOnly',
        { price: formattedPrice },
        lang,
      );
    }
    const deposit = formatMoney(
      computeDepositCents(parsed.cents, policy.depositPercent),
      'short',
    );
    return this.transloco.translate(
      'admin-settings.prices.fields.pricePreviewWithDeposit',
      { price: formattedPrice, percent: policy.depositPercent, deposit },
      lang,
    );
  });

  protected readonly priorityError = computed(() => {
    const lang = this.locale.lang();
    const field = this.ruleForm.priorityText();
    if (!field.touched() && !this.attempted()) {
      return '';
    }
    const priority = this.parsedPriority();
    if (priority === null || priority < 0 || priority > 100) {
      return this.transloco.translate('admin-settings.prices.validation.priorityRange', {}, lang);
    }
    return '';
  });

  protected readonly weekdaysError = computed(() => {
    const lang = this.locale.lang();
    if (!this.attempted()) {
      return '';
    }
    if (this.draftWeekdays().length === 0) {
      return this.transloco.translate('admin-settings.prices.validation.weekdaysRequired', {}, lang);
    }
    return '';
  });

  protected readonly timeRangeError = computed(() => {
    const lang = this.locale.lang();
    if (this.draftEndsMinute() <= this.draftStartsMinute()) {
      return this.transloco.translate('admin-settings.prices.validation.endAfterStart', {}, lang);
    }
    return '';
  });

  protected readonly courtRuleOptions = computed<readonly SelectOption<string>[]>(() => {
    const lang = this.locale.lang();
    const allOption: SelectOption<string> = {
      value: ALL_COURTS_VALUE,
      label: this.transloco.translate('admin-settings.prices.allCourts', {}, lang),
    };
    const courtOptions: SelectOption<string>[] = this.courts().map((court) => ({
      value: court.id,
      label: court.active
        ? court.name
        : this.transloco.translate(
            'admin-settings.prices.inactiveCourtOption',
            { name: court.name },
            lang,
          ),
    }));
    return [allOption, ...courtOptions];
  });

  protected readonly previewCourtOptions = computed<readonly SelectOption<string>[]>(() => {
    const lang = this.locale.lang();
    return this.courts().map((court) => {
      const sport = this.transloco.translate(`ui.sports.${court.sport}`, {}, lang);
      const base = `${court.name} · ${sport} · ${court.slotMinutes} min`;
      return {
        value: court.id,
        label: court.active
          ? base
          : this.transloco.translate(
              'admin-settings.prices.inactiveCourtOption',
              { name: base },
              lang,
            ),
      };
    });
  });

  protected readonly selectedPreviewCourt = computed<AdminCourt | null>(() => {
    const id = this.selectedPreviewCourtId();
    const list = this.courts();
    if (list.length === 0) {
      return null;
    }
    return list.find((c) => c.id === id) ?? list.find((c) => c.active) ?? list[0];
  });

  protected readonly startTimeOptions = computed<readonly SelectOption<number>[]>(() => {
    const current = this.draftStartsMinute();
    const base = buildClubMinuteOptions(0, 1410, 30).map((o) => o.minute);
    const set = new Set(base);
    if (current >= 0 && current <= 1439) {
      set.add(current);
    }
    return [...set]
      .sort((a, b) => a - b)
      .map((minute) => ({
        value: minute,
        label: formatClubMinute(minute),
      }));
  });

  protected readonly endTimeOptions = computed<readonly SelectOption<number>[]>(() => {
    const lang = this.locale.lang();
    const nextDaySuffix = ` ${this.transloco.translate('admin-settings.common.nextDaySuffix', {}, lang)}`;
    const current = this.draftEndsMinute();
    const base = buildClubMinuteOptions(30, 1800, 30).map((o) => o.minute);
    const set = new Set(base);
    if (current >= 1 && current <= 1800) {
      set.add(current);
    }
    return [...set]
      .sort((a, b) => a - b)
      .map((minute) => ({
        value: minute,
        label: formatClubMinute(minute, nextDaySuffix),
      }));
  });

  protected readonly activeDraftOverlay = computed<DraftRuleOverlay | null>(() => {
    if (!this.editorOpen() || !this.isOwner()) {
      return null;
    }
    const parsedPrice = this.parsedPrice();
    const priority = this.parsedPriority();
    const weekdays = this.draftWeekdays();
    const startsMinute = this.draftStartsMinute();
    const endsMinute = this.draftEndsMinute();
    if (
      !parsedPrice.ok ||
      priority === null ||
      priority < 0 ||
      priority > 100 ||
      weekdays.length === 0 ||
      endsMinute <= startsMinute
    ) {
      return null;
    }
    const courtSel = this.draftCourtSelection();
    const editingId = this.editingRuleId();
    return {
      editingRuleId: editingId,
      rule: {
        id: editingId ?? DRAFT_RULE_ID,
        courtId: courtSel === ALL_COURTS_VALUE ? null : courtSel,
        weekdays: [...weekdays].sort((a, b) => a - b),
        startsMinute,
        endsMinute,
        priceCents: parsedPrice.cents,
        priority,
      },
    };
  });

  protected readonly weeklyPreview = computed(() => {
    const court = this.selectedPreviewCourt();
    const currentClub = this.club();
    if (!court || !currentClub) {
      return [];
    }
    return buildWeeklyPreview(
      { id: court.id, slotMinutes: court.slotMinutes },
      currentClub.openingHours,
      this.rules(),
      this.activeDraftOverlay(),
    );
  });

  protected readonly selectedPhoneDay = computed<PreviewDay | null>(() => {
    const days = this.weeklyPreview();
    if (days.length === 0) {
      return null;
    }
    return days.find((d) => d.weekday === this.selectedPreviewWeekday()) ?? days[0];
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
      current.priceText !== baseline.priceText ||
      current.priorityText !== baseline.priorityText ||
      current.courtSelection !== baseline.courtSelection ||
      current.weekdays !== baseline.weekdays ||
      current.startsMinute !== baseline.startsMinute ||
      current.endsMinute !== baseline.endsMinute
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

  protected selectPreviewWeekday(weekday: number): void {
    this.selectedPreviewWeekday.set(weekday);
  }

  protected onPreviewTabKeydown(event: KeyboardEvent, currentWeekday: number): void {
    let nextWeekday: number | null = null;
    if (event.key === 'ArrowRight') {
      nextWeekday = currentWeekday === 7 ? 1 : currentWeekday + 1;
    } else if (event.key === 'ArrowLeft') {
      nextWeekday = currentWeekday === 1 ? 7 : currentWeekday - 1;
    } else if (event.key === 'Home') {
      nextWeekday = 1;
    } else if (event.key === 'End') {
      nextWeekday = 7;
    }
    if (nextWeekday !== null) {
      event.preventDefault();
      this.selectedPreviewWeekday.set(nextWeekday);
      queueMicrotask(() => {
        this.hostEl.nativeElement
          .querySelector<HTMLButtonElement>(`[data-testid="preview-day-tab-${nextWeekday}"]`)
          ?.focus();
      });
    }
  }

  protected async openCreateForm(): Promise<void> {
    if (this.hasUnsavedChanges()) {
      const leave = await this.confirmLeave();
      if (!leave) {
        return;
      }
    }
    this.editorReturnFocusSelector = '[data-testid="new-price-rule-btn"] button';
    this.editingRuleId.set(null);
    this.attempted.set(false);
    this.saveError.set(null);
    this.formModel.set(DEFAULT_FORM_MODEL);
    this.draftCourtSelection.set(ALL_COURTS_VALUE);
    this.draftWeekdays.set([1, 2, 3, 4, 5]);
    this.draftStartsMinute.set(540);
    this.draftEndsMinute.set(1440);
    this.editorBaseline.set(this.snapshotEditor());
    this.editorOpen.set(true);
    this.focusEditorStart();
  }

  protected async openEditForm(rule: PriceRule): Promise<void> {
    if (this.editingRuleId() === rule.id && this.editorOpen()) {
      this.focusEditorStart();
      return;
    }
    if (this.hasUnsavedChanges()) {
      const leave = await this.confirmLeave();
      if (!leave) {
        return;
      }
    }
    this.editorReturnFocusSelector = `[data-testid="edit-rule-${rule.id}"] button`;
    this.editingRuleId.set(rule.id);
    this.attempted.set(false);
    this.saveError.set(null);
    this.formModel.set({
      name: rule.name,
      priceText: formatCentsForInput(rule.priceCents),
      priorityText: String(rule.priority),
    });
    this.draftCourtSelection.set(rule.courtId ?? ALL_COURTS_VALUE);
    this.draftWeekdays.set([...rule.weekdays]);
    this.draftStartsMinute.set(rule.startsMinute);
    this.draftEndsMinute.set(rule.endsMinute);
    this.editorBaseline.set(this.snapshotEditor());
    if (rule.courtId) {
      this.selectedPreviewCourtId.set(rule.courtId);
    }
    this.editorOpen.set(true);
    this.focusEditorStart();
  }

  protected closeEditor(focusSelector: string | null = this.editorReturnFocusSelector): void {
    this.editorOpen.set(false);
    this.editingRuleId.set(null);
    this.editorBaseline.set(null);
    this.attempted.set(false);
    this.saveError.set(null);
    this.editorReturnFocusSelector = null;
    if (focusSelector) {
      focusAfterRender(this.injector, () => {
        this.hostEl.nativeElement.querySelector<HTMLElement>(focusSelector)?.focus();
      });
    }
  }

  protected onDraftCourtChange(value: string | null): void {
    const next = value ?? ALL_COURTS_VALUE;
    this.draftCourtSelection.set(next);
    if (next !== ALL_COURTS_VALUE) {
      this.selectedPreviewCourtId.set(next);
    }
  }

  protected onPreviewCourtChange(value: string | null): void {
    if (value) {
      this.selectedPreviewCourtId.set(value);
    }
  }

  protected toggleWeekday(day: number): void {
    this.draftWeekdays.update((current) =>
      current.includes(day)
        ? current.filter((d) => d !== day)
        : [...current, day].sort((a, b) => a - b),
    );
  }

  protected setWeekdayPreset(days: readonly number[]): void {
    this.draftWeekdays.set([...days]);
  }

  protected onDraftStartMinuteChange(value: number | null): void {
    if (value !== null) {
      this.draftStartsMinute.set(value);
    }
  }

  protected onDraftEndMinuteChange(value: number | null): void {
    if (value !== null) {
      this.draftEndsMinute.set(value);
    }
  }

  protected requestDelete(rule: PriceRule): void {
    this.deleteError.set(null);
    this.deleteTarget.set(rule);
  }

  protected cancelDelete(): void {
    if (this.deleting()) {
      return;
    }
    this.deleteTarget.set(null);
    this.deleteError.set(null);
  }

  protected onDeleteDialogOpenChange(open: boolean): void {
    if (!open) {
      this.cancelDelete();
    }
  }

  protected async confirmDelete(): Promise<void> {
    const target = this.deleteTarget();
    const id = this.clubId();
    if (!target || !id || this.deleting()) {
      return;
    }
    const previousList = this.rules();
    const removedIdx = previousList.findIndex((r) => r.id === target.id);

    this.deleting.set(true);
    this.deleteError.set(null);
    try {
      await this.api.invoke(adminDeletePriceRule, { clubId: id, ruleId: target.id });
      const nextList = previousList.filter((r) => r.id !== target.id);
      this.rules.set(nextList);
      if (this.editingRuleId() === target.id) {
        this.closeEditor();
      }
      this.deleteTarget.set(null);
      this.toast.success(
        this.transloco.translate('admin-settings.prices.toasts.deleted', {}, this.locale.lang()),
      );
      queueMicrotask(() => {
        const nextRule = nextList[Math.min(removedIdx, nextList.length - 1)];
        const focusTarget = nextRule
          ? this.hostEl.nativeElement.querySelector<HTMLButtonElement>(
              `[data-testid="edit-rule-${nextRule.id}"] button`,
            )
          : this.hostEl.nativeElement.querySelector<HTMLButtonElement>(
              '[data-testid="new-price-rule-btn"] button',
            );
        focusTarget?.focus();
      });
    } catch (error: unknown) {
      this.deleteError.set(toSettingsServerError(error));
    } finally {
      this.deleting.set(false);
    }
  }

  protected courtLabel(courtId: string | null): string {
    const lang = this.locale.lang();
    if (!courtId) {
      return this.transloco.translate('admin-settings.prices.allCourts', {}, lang);
    }
    return this.courts().find((c) => c.id === courtId)?.name ?? courtId;
  }

  protected formatWeekdays(days: readonly number[]): string {
    const lang = this.locale.lang();
    const sorted = [...days].sort((a, b) => a - b);
    if (sorted.length === 7) {
      return this.transloco.translate('admin-settings.prices.presets.allDays', {}, lang);
    }
    if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) {
      return this.transloco.translate('admin-settings.prices.presets.weekdays', {}, lang);
    }
    if (sorted.length === 2 && sorted[0] === 6 && sorted[1] === 7) {
      return this.transloco.translate('admin-settings.prices.presets.weekend', {}, lang);
    }
    return sorted
      .map((d) => this.transloco.translate(`admin-settings.weekdays.short.${d}`, {}, lang))
      .join(', ');
  }

  protected formatTimeRange(startsMinute: number, endsMinute: number): string {
    const lang = this.locale.lang();
    const nextDaySuffix = ` ${this.transloco.translate('admin-settings.common.nextDaySuffix', {}, lang)}`;
    return `${formatClubMinute(startsMinute)}–${formatClubMinute(endsMinute, nextDaySuffix)}`;
  }

  protected formatSlotTime(startsMinute: number, endsMinute: number): string {
    const lang = this.locale.lang();
    const shortNextDay = ` ${this.transloco.translate('admin-settings.common.nextDayShort', {}, lang)}`;
    const start = formatClubMinute(startsMinute, shortNextDay);
    const end = formatClubMinute(endsMinute, startsMinute >= 1440 ? '' : shortNextDay);
    return `${start}–${end}`;
  }

  private focusEditorStart(): void {
    focusAfterRender(this.injector, () => {
      const focusNow = () => {
        const section = this.editorSection()?.nativeElement;
        section?.scrollIntoView?.({ block: 'start' });
        const input = this.hostEl.nativeElement.querySelector<HTMLInputElement>(
          '[data-testid="price-rule-name-input"]',
        );
        input?.focus();
      };
      focusNow();
      // Run again after OverlayStackService's microtask focus restoration and scroll unlock
      // when opening the editor right after confirming the unsaved-changes dialog.
      setTimeout(focusNow, 0);
    });
  }

  private snapshotEditor(): EditorSnapshot {
    const m = this.formModel();
    return {
      name: m.name,
      priceText: m.priceText,
      priorityText: m.priorityText,
      courtSelection: this.draftCourtSelection(),
      weekdays: [...this.draftWeekdays()].sort((a, b) => a - b).join(','),
      startsMinute: this.draftStartsMinute(),
      endsMinute: this.draftEndsMinute(),
    };
  }

  private async loadData(clubId: string): Promise<void> {
    const seq = ++this.loadSeq;
    this.state.set('loading');
    this.loadError.set(null);
    try {
      const [club, courts, rules] = await Promise.all([
        this.api.invoke(adminGetClub, { clubId }),
        this.api.invoke(adminListCourts, { clubId }),
        this.api.invoke(adminListPriceRules, { clubId }),
      ]);
      if (seq !== this.loadSeq) {
        return;
      }
      this.club.set(club);
      this.courts.set(courts);
      this.rules.set(rules);
      this.selectedPreviewWeekday.set(isoWeekdayInTimeZone(this.clock(), club.timezone));
      const currentSelection = this.selectedPreviewCourtId();
      if (!currentSelection || !courts.some((c) => c.id === currentSelection)) {
        const defaultCourt = courts.find((c) => c.active) ?? courts[0] ?? null;
        this.selectedPreviewCourtId.set(defaultCourt?.id ?? null);
      }
      this.state.set('success');
    } catch (error: unknown) {
      if (seq !== this.loadSeq) {
        return;
      }
      this.loadError.set(toSettingsServerError(error));
      this.state.set('error');
    }
  }

  private async submitRule(): Promise<void> {
    this.attempted.set(true);
    const id = this.clubId();
    if (!id || this.saving()) {
      return;
    }

    const name = this.formModel().name.trim();
    const parsedPrice = this.parsedPrice();
    const priority = this.parsedPriority();
    const weekdays = [...this.draftWeekdays()].sort((a, b) => a - b);
    const startsMinute = this.draftStartsMinute();
    const endsMinute = this.draftEndsMinute();

    if (
      !name ||
      name.length > 60 ||
      !parsedPrice.ok ||
      priority === null ||
      priority < 0 ||
      priority > 100 ||
      weekdays.length === 0 ||
      endsMinute <= startsMinute
    ) {
      focusFirstInvalidControl(this.editorSection()?.nativeElement);
      return;
    }

    const body: PriceRuleInput = {
      name,
      courtId: this.draftCourtSelection() === ALL_COURTS_VALUE ? null : this.draftCourtSelection(),
      weekdays,
      startsMinute,
      endsMinute,
      priceCents: parsedPrice.cents,
      priority,
    };

    this.saving.set(true);
    this.saveError.set(null);

    try {
      const editingId = this.editingRuleId();
      let focusAfterSave: string | null = null;
      if (editingId) {
        const updated = await this.api.invoke(adminUpdatePriceRule, {
          clubId: id,
          ruleId: editingId,
          body,
        });
        this.rules.update((list) =>
          sortPriceRules(list.map((r) => (r.id === editingId ? updated : r))),
        );
        focusAfterSave = `[data-testid="edit-rule-${updated.id}"] button`;
        this.toast.success(
          this.transloco.translate('admin-settings.prices.toasts.updated', {}, this.locale.lang()),
        );
      } else {
        const created = await this.api.invoke(adminCreatePriceRule, {
          clubId: id,
          body,
        });
        this.rules.update((list) => sortPriceRules([...list, created]));
        focusAfterSave = `[data-testid="edit-rule-${created.id}"] button`;
        this.toast.success(
          this.transloco.translate('admin-settings.prices.toasts.created', {}, this.locale.lang()),
        );
      }
      this.closeEditor(focusAfterSave);
    } catch (error: unknown) {
      this.saveError.set(toSettingsServerError(error));
    } finally {
      this.saving.set(false);
    }
  }
}

function sortPriceRules(rules: readonly PriceRule[]): readonly PriceRule[] {
  return [...rules].sort((a, b) => {
    if (a.priority !== b.priority) {
      return b.priority - a.priority;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
