import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../../api/api';
import { adminCancelBooking } from '../../../api/fn/admin-bookings/admin-cancel-booking';
import { adminUpdateBooking } from '../../../api/fn/admin-bookings/admin-update-booking';
import { AdminBooking } from '../../../api/models/admin-booking';
import { LocaleService } from '../../../core/i18n/locale.service';
import { ClubTimePipe, formatClubTime } from '../../../core/pipes/club-time.pipe';
import { formatMoney, MoneyPipe } from '../../../core/pipes/money.pipe';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
  DrawerComponent,
  FieldComponent,
  InputDirective,
  StatusTagComponent,
} from '../../../shared/ui';
import { AGENDA_CLOCK } from './admin-agenda.clock';
import {
  buildWhatsAppUrl,
  computeBookingActions,
  formatHoldRemaining,
  resolveBlockKind,
} from './admin-agenda.utils';

@Component({
  selector: 'app-admin-booking-detail-drawer',
  imports: [
    TranslocoPipe,
    DrawerComponent,
    ButtonComponent,
    FieldComponent,
    InputDirective,
    StatusTagComponent,
    MoneyPipe,
    ClubTimePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-drawer
      [(open)]="open"
      [title]="
        (isBlock() ? 'admin-agenda.detail.titleBlock' : 'admin-agenda.detail.title') | transloco
      "
      side="right"
    >
      @if (booking(); as current) {
        <div class="flex min-w-0 max-w-full flex-col gap-5" data-testid="booking-detail-drawer">
          <!-- Header summary -->
          <div class="flex min-w-0 flex-col gap-2 border-b border-line pb-4">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <span
                class="max-w-full break-words rounded-[var(--radius-ui)] border border-line bg-bg px-2 py-0.5 text-small font-bold text-ink"
              >
                {{ 'admin-agenda.kinds.' + blockKind() | transloco }}
              </span>

              @if (!isBlock()) {
                <app-status-tag
                  class="max-w-full [&>span]:max-w-full [&>span]:whitespace-normal [&>span]:break-words"
                  [bookingStatus]="current.status"
                />
              }

              @if (holdRemaining(); as rem) {
                <span
                  class="max-w-full break-words rounded-[var(--radius-ui)] border border-warn/40 bg-held px-2 py-0.5 text-small font-bold text-warn tabular-nums"
                >
                  {{ 'admin-agenda.detail.holdExpires' | transloco: { remaining: rem } }}
                </span>
              }
            </div>

            <h3 class="text-lead break-words text-ink">
              @if (isBlock()) {
                {{ current.notes || ('admin-agenda.block.defaultBlockTitle' | transloco) }}
              } @else {
                {{ current.customerName || current.reference }}
              }
            </h3>

            <p class="break-words text-small text-muted tabular-nums">
              {{ 'admin-agenda.detail.reference' | transloco }}:
              <span class="font-bold text-ink">{{ current.reference }}</span>
            </p>
          </div>

          @if (actionError()) {
            <div
              role="alert"
              data-testid="detail-action-error"
              class="min-w-0 break-words rounded-[var(--radius-ui)] border border-danger/50 border-l-4 border-l-danger bg-danger-tint px-3.5 py-2.5 text-small font-semibold text-danger"
            >
              {{ 'admin-agenda.detail.actionError' | transloco }}
            </div>
          }

          <!-- Core metadata -->
          <dl class="grid min-w-0 grid-cols-1 gap-3 text-small">
            <div class="flex min-w-0 flex-col gap-0.5">
              <dt class="font-semibold text-muted">{{ 'admin-agenda.detail.court' | transloco }}</dt>
              <dd class="flex min-w-0 flex-wrap items-center gap-2 text-body font-bold break-words text-ink">
                <span class="break-words">{{ current.court.name }}</span>
                <span class="text-small font-normal text-muted">
                  ({{ 'ui.sports.' + current.court.sport | transloco }})
                </span>
                @if (!courtActive()) {
                  <span
                    class="max-w-full break-words rounded-[var(--radius-ui)] border border-line bg-taken px-1.5 py-0.5 text-small font-semibold text-muted"
                  >
                    {{ 'admin-agenda.grid.inactiveCourt' | transloco }}
                  </span>
                }
              </dd>
            </div>

            <div class="flex min-w-0 flex-col gap-0.5">
              <dt class="font-semibold text-muted">
                {{ 'admin-agenda.detail.dateTime' | transloco }}
              </dt>
              <dd class="min-w-0 break-words text-body font-bold text-ink tabular-nums">
                {{ current.startsAt | clubTime: timeZone() : 'date' }},
                {{ current.startsAt | clubTime: timeZone() : 'time' }}–{{
                  current.endsAt | clubTime: timeZone() : 'time'
                }}
              </dd>
            </div>

            @if (!isBlock()) {
              @if (current.customerPhone) {
                <div class="flex min-w-0 flex-col gap-0.5">
                  <dt class="font-semibold text-muted">
                    {{ 'admin-agenda.detail.phone' | transloco }}
                  </dt>
                  <dd class="min-w-0 break-words text-body text-ink tabular-nums">
                    {{ current.customerPhone }}
                  </dd>
                </div>
              }

              @if (current.customerEmail) {
                <div class="flex min-w-0 flex-col gap-0.5">
                  <dt class="font-semibold text-muted">
                    {{ 'admin-agenda.detail.email' | transloco }}
                  </dt>
                  <dd class="min-w-0 break-all text-body text-ink">{{ current.customerEmail }}</dd>
                </div>
              }
            }
          </dl>

          @if (!isBlock() && (current.registeredPlayer || current.seriesId)) {
            <div class="flex min-w-0 flex-wrap gap-2">
              @if (current.registeredPlayer) {
                <span
                  class="max-w-full break-words rounded-[var(--radius-ui)] border border-line bg-bg px-2 py-0.5 text-small font-semibold text-ink"
                >
                  {{ 'admin-agenda.detail.registeredPlayer' | transloco }}
                </span>
              }
              @if (current.seriesId) {
                <span
                  class="max-w-full break-words rounded-[var(--radius-ui)] border border-court/35 bg-court-tint px-2 py-0.5 text-small font-semibold text-court-strong"
                >
                  {{ 'admin-agenda.detail.recurringSeries' | transloco }}
                </span>
              }
            </div>
          }

          @if (current.cancelledBy) {
            <p class="min-w-0 break-words text-small font-semibold text-danger">
              {{
                (current.cancelledBy === 'CLUB'
                  ? 'admin-agenda.detail.cancelledByClub'
                  : 'admin-agenda.detail.cancelledByCustomer') | transloco
              }}
            </p>
          }

          <!-- Amounts (non-blocks only) -->
          @if (!isBlock()) {
            <section class="min-w-0 max-w-full rounded-[var(--radius-ui)] border border-line bg-bg p-3.5">
              <h4 class="text-small font-bold uppercase break-words text-muted">
                {{ 'admin-agenda.detail.paymentSection' | transloco }}
              </h4>
              <dl class="mt-2.5 flex min-w-0 flex-col gap-1.5 text-small">
                <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <dt class="min-w-0 break-words text-muted">
                    {{ 'admin-agenda.detail.totalPrice' | transloco }}
                  </dt>
                  <dd class="min-w-0 break-words font-bold text-ink tabular-nums">
                    {{ current.priceCents | money }}
                  </dd>
                </div>
                <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <dt class="min-w-0 break-words text-muted">
                    {{ 'admin-agenda.detail.deposit' | transloco }}
                  </dt>
                  <dd class="min-w-0 break-words font-bold text-ink tabular-nums">
                    {{ current.depositCents | money }}
                  </dd>
                </div>
                @if (showBalance()) {
                  <div
                    class="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-line pt-1.5"
                  >
                    <dt class="min-w-0 break-words font-semibold text-ink">
                      {{ 'admin-agenda.detail.balance' | transloco }}
                    </dt>
                    <dd
                      class="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-2 gap-y-1 font-bold text-ink tabular-nums"
                    >
                      <span class="break-words">{{ actions().balanceCents | money }}</span>
                      @if (current.balancePaidAt) {
                        <app-status-tag
                          class="max-w-full [&>span]:max-w-full [&>span]:whitespace-normal [&>span]:break-words"
                          tone="success"
                          [label]="'admin-agenda.detail.balancePaid' | transloco"
                        />
                      } @else if (actions().balanceCents > 0) {
                        <app-status-tag
                          class="max-w-full [&>span]:max-w-full [&>span]:whitespace-normal [&>span]:break-words"
                          tone="neutral"
                          [label]="'admin-agenda.detail.balancePending' | transloco"
                        />
                      }
                    </dd>
                  </div>
                }
              </dl>
              @if (current.refund) {
                <p class="pt-2 break-words text-small font-semibold text-turf tabular-nums">
                  {{
                    'admin-agenda.detail.refundedAmount'
                      | transloco: { amount: (current.refund.amountCents | money) }
                  }}
                </p>
              }
            </section>
          }

          <!-- Status & quick actions -->
          @if (!cancelMode()) {
            @if (hasQuickActions()) {
              <section class="flex min-w-0 flex-col gap-2.5 border-t border-line pt-4">
                <h4
                  data-testid="detail-actions-heading"
                  class="text-small font-bold uppercase break-words text-muted"
                >
                  {{ 'admin-agenda.detail.actionsSection' | transloco }}
                </h4>

                @if (actions().canMarkCompleted || actions().canMarkNoShow) {
                  <div class="flex min-w-0 flex-wrap gap-2">
                    @if (actions().canMarkCompleted) {
                      <app-button
                        variant="secondary"
                        size="sm"
                        data-testid="action-mark-completed"
                        [busy]="busyAction() === 'COMPLETED'"
                        [disabled]="busyAction() !== null && busyAction() !== 'COMPLETED'"
                        (click)="updateStatus('COMPLETED')"
                      >
                        {{ 'admin-agenda.detail.markCompleted' | transloco }}
                      </app-button>
                    }

                    @if (actions().canMarkNoShow) {
                      <app-button
                        variant="secondary"
                        size="sm"
                        data-testid="action-mark-no-show"
                        [busy]="busyAction() === 'NO_SHOW'"
                        [disabled]="busyAction() !== null && busyAction() !== 'NO_SHOW'"
                        (click)="updateStatus('NO_SHOW')"
                      >
                        {{ 'admin-agenda.detail.markNoShow' | transloco }}
                      </app-button>
                    }
                  </div>
                } @else if (actions().statusLockedBeforeStart) {
                  <p class="break-words text-small text-muted" data-testid="status-locked-before-start">
                    {{ 'admin-agenda.detail.statusLockedBeforeStart' | transloco }}
                  </p>
                } @else if (actions().correctionWindowClosed) {
                  <p class="break-words text-small text-muted" data-testid="correction-window-closed">
                    {{ 'admin-agenda.detail.correctionWindowClosed' | transloco }}
                  </p>
                }

                @if (actions().canRecordBalance) {
                  <app-button
                    variant="secondary"
                    size="sm"
                    data-testid="action-toggle-balance"
                    [busy]="busyAction() === 'BALANCE'"
                    [disabled]="busyAction() !== null && busyAction() !== 'BALANCE'"
                    (click)="toggleBalancePaid(!current.balancePaidAt)"
                  >
                    @if (current.balancePaidAt) {
                      {{ 'admin-agenda.detail.undoBalance' | transloco }}
                    } @else {
                      {{
                        'admin-agenda.detail.recordBalance'
                          | transloco: { amount: (actions().balanceCents | money) }
                      }}
                    }
                  </app-button>
                }

                @if (whatsappUrl(); as waHref) {
                  <a
                    [href]="waHref"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="action-whatsapp"
                    class="inline-flex min-h-[2.75rem] max-w-full flex-wrap items-center justify-center gap-2 rounded-[var(--radius-ui)] border-2 border-turf bg-surface px-4 py-2 text-center text-small font-bold break-words text-turf no-underline transition-colors duration-[var(--motion-fast)] hover:bg-turf-tint"
                  >
                    <span>{{ 'admin-agenda.detail.whatsapp' | transloco }}</span>
                  </a>
                }
              </section>
            }

            <!-- Notes editor (reload-safe) -->
            @if (actions().canEditNotes) {
              <section class="flex min-w-0 flex-col gap-2 border-t border-line pt-4">
                <app-field
                  [label]="
                    (isBlock()
                      ? 'admin-agenda.detail.blockReasonLabel'
                      : 'admin-agenda.detail.notesLabel') | transloco
                  "
                  [required]="actions().requiresNonEmptyNotes"
                  [error]="notesError() ? (notesError() | transloco) : ''"
                >
                  <textarea
                    appInput
                    rows="3"
                    maxlength="500"
                    data-testid="detail-notes-input"
                    [value]="notesDraft()"
                    [placeholder]="'admin-agenda.detail.notesPlaceholder' | transloco"
                    (input)="onNotesInput($event)"
                  ></textarea>
                </app-field>

                <div class="flex flex-wrap justify-end">
                  <app-button
                    variant="secondary"
                    size="sm"
                    data-testid="action-save-notes"
                    [busy]="busyAction() === 'NOTES'"
                    [disabled]="busyAction() !== null && busyAction() !== 'NOTES'"
                    (click)="saveNotes()"
                  >
                    {{
                      (isBlock()
                        ? 'admin-agenda.detail.saveReason'
                        : 'admin-agenda.detail.saveNotes') | transloco
                    }}
                  </app-button>
                </div>
              </section>
            }

            <!-- Cancel trigger -->
            @if (actions().canCancel) {
              <div class="border-t border-line pt-4">
                <app-button
                  variant="danger"
                  size="sm"
                  [fullWidth]="true"
                  data-testid="action-open-cancel"
                  [disabled]="busyAction() !== null"
                  (click)="openCancelConfirmation()"
                >
                  {{
                    (isBlock()
                      ? 'admin-agenda.detail.cancelBlock'
                      : 'admin-agenda.detail.cancelBooking') | transloco
                  }}
                </app-button>
              </div>
            }
          } @else {
            <!-- Two-step cancel confirmation showing exact refund before confirming -->
            <section
              class="flex min-w-0 max-w-full flex-col gap-3 rounded-[var(--radius-ui)] border-2 border-danger bg-danger-tint p-4"
              data-testid="cancel-confirmation-panel"
            >
              <h4
                tabindex="-1"
                data-testid="cancel-confirmation-heading"
                class="text-lead break-words text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                {{
                  (isBlock()
                    ? 'admin-agenda.detail.cancelBlockHeading'
                    : 'admin-agenda.detail.cancelHeading') | transloco
                }}
              </h4>

              <p class="break-words text-small font-semibold text-ink" data-testid="cancel-refund-notice">
                {{ refundNoticeText() }}
              </p>

              <app-field [label]="'admin-agenda.detail.cancelReasonLabel' | transloco">
                <textarea
                  appInput
                  rows="2"
                  maxlength="300"
                  data-testid="cancel-reason-input"
                  [value]="cancelReasonDraft()"
                  [placeholder]="'admin-agenda.detail.cancelReasonPlaceholder' | transloco"
                  (input)="onCancelReasonInput($event)"
                ></textarea>
              </app-field>

              <div class="flex flex-wrap justify-end gap-2 pt-1">
                <app-button
                  variant="secondary"
                  size="sm"
                  data-testid="action-cancel-back"
                  [disabled]="busyAction() === 'CANCEL'"
                  (click)="closeCancelConfirmation()"
                >
                  {{ 'admin-agenda.detail.backToDetail' | transloco }}
                </app-button>

                <app-button
                  variant="danger"
                  size="sm"
                  data-testid="action-confirm-cancel"
                  [busy]="busyAction() === 'CANCEL'"
                  (click)="confirmCancel()"
                >
                  {{
                    (isBlock()
                      ? 'admin-agenda.detail.confirmCancelBlock'
                      : 'admin-agenda.detail.confirmCancel') | transloco
                  }}
                </app-button>
              </div>
            </section>
          }
        </div>
      }
    </app-drawer>
  `,
})
export class AdminBookingDetailDrawerComponent {
  private readonly api = inject(Api);
  private readonly clock = inject(AGENDA_CLOCK);
  private readonly locale = inject(LocaleService);
  private readonly transloco = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly i18nEvent = toSignal(this.transloco.events$);

  readonly open = model(false);
  readonly clubId = input.required<string>();
  readonly clubName = input<string>('');
  readonly timeZone = input.required<string>();
  readonly booking = input<AdminBooking | null>(null);
  readonly courtActive = input<boolean>(true);

  readonly updated = output<AdminBooking>();
  readonly cancelled = output<AdminBooking>();

  protected readonly notesDraft = signal('');
  protected readonly cancelReasonDraft = signal('');
  protected readonly cancelMode = signal(false);
  protected readonly notesError = signal('');
  protected readonly actionError = signal(false);
  protected readonly busyAction = signal<
    'COMPLETED' | 'NO_SHOW' | 'BALANCE' | 'NOTES' | 'CANCEL' | null
  >(null);

  private syncedBookingId = '';

  protected readonly blockKind = computed(() => {
    const current = this.booking();
    return current ? resolveBlockKind(current) : 'ONLINE';
  });

  protected readonly isBlock = computed(() => this.blockKind() === 'BLOCK');

  protected readonly showBalance = computed(() => {
    const current = this.booking();
    return Boolean(current && current.status !== 'CANCELLED' && current.status !== 'EXPIRED');
  });

  protected readonly hasQuickActions = computed(() => {
    const a = this.actions();
    return Boolean(
      a.canMarkCompleted ||
        a.canMarkNoShow ||
        a.statusLockedBeforeStart ||
        a.correctionWindowClosed ||
        a.canRecordBalance ||
        this.whatsappUrl(),
    );
  });

  protected readonly actions = computed(() => {
    const current = this.booking();
    if (!current) {
      return {
        isBlock: false,
        canMarkCompleted: false,
        canMarkNoShow: false,
        statusLockedBeforeStart: false,
        correctionWindowClosed: false,
        balanceCents: 0,
        canRecordBalance: false,
        canEditNotes: false,
        requiresNonEmptyNotes: false,
        canCancel: false,
        willRefundDeposit: false,
      };
    }
    return computeBookingActions(current, this.clock.now());
  });

  protected readonly holdRemaining = computed<string | null>(() => {
    const current = this.booking();
    if (!current || current.status !== 'PENDING_PAYMENT' || !current.holdExpiresAt) {
      return null;
    }
    return formatHoldRemaining(current.holdExpiresAt, this.clock.now(), this.locale.lang());
  });

  protected readonly whatsappUrl = computed<string | null>(() => {
    const current = this.booking();
    const lang = this.locale.lang();
    this.i18nEvent();
    if (!current || current.kind === 'BLOCK' || !current.customerPhone) {
      return null;
    }
    const tz = this.timeZone();
    const message = this.transloco.translate('admin-agenda.detail.whatsappMessage', {
      name: current.customerName || current.reference,
      club: this.clubName() || 'Doble Pared',
      court: current.court.name,
      date: formatClubTime(current.startsAt, tz, 'date', lang),
      time: formatClubTime(current.startsAt, tz, 'time', lang),
      reference: current.reference,
    });
    return buildWhatsAppUrl(current.customerPhone, message);
  });

  protected readonly refundNoticeText = computed(() => {
    const current = this.booking();
    this.locale.lang();
    this.i18nEvent();
    if (!current) {
      return '';
    }
    if (current.kind === 'BLOCK') {
      return this.transloco.translate('admin-agenda.detail.cancelBlockNotice');
    }
    const hasEmail = Boolean(current.customerEmail);
    if (this.actions().willRefundDeposit) {
      const amount = formatMoney(current.depositCents);
      return this.transloco.translate(
        hasEmail
          ? 'admin-agenda.detail.cancelRefundFullWithEmail'
          : 'admin-agenda.detail.cancelRefundFull',
        { amount },
      );
    }
    return this.transloco.translate(
      hasEmail ? 'admin-agenda.detail.cancelNoRefundWithEmail' : 'admin-agenda.detail.cancelNoRefund',
    );
  });

  constructor() {
    effect(() => {
      const isOpen = this.open();
      const current = this.booking();
      if (!isOpen) {
        this.syncedBookingId = '';
        this.cancelMode.set(false);
        this.actionError.set(false);
        this.notesError.set('');
        return;
      }

      // Sync drafts ONLY when opening a different booking so parent agenda reloads
      // (such as T-206 SSE updates) never clobber in-progress user edits.
      if (current && current.id !== this.syncedBookingId) {
        this.syncedBookingId = current.id;
        this.notesDraft.set(current.notes ?? '');
        this.cancelReasonDraft.set('');
        this.cancelMode.set(false);
        this.actionError.set(false);
        this.notesError.set('');
      }
    });
  }

  protected onNotesInput(event: Event): void {
    const target = event.target as HTMLTextAreaElement | null;
    this.notesDraft.set(target?.value ?? '');
    this.notesError.set('');
  }

  protected onCancelReasonInput(event: Event): void {
    const target = event.target as HTMLTextAreaElement | null;
    this.cancelReasonDraft.set(target?.value ?? '');
  }

  protected openCancelConfirmation(): void {
    this.actionError.set(false);
    this.cancelMode.set(true);
    afterNextRender(
      () => {
        const target = this.hostEl.nativeElement.querySelector<HTMLElement>(
          '[data-testid="cancel-confirmation-heading"]',
        );
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  protected closeCancelConfirmation(): void {
    this.cancelMode.set(false);
    afterNextRender(
      () => {
        const target = this.hostEl.nativeElement.querySelector<HTMLElement>(
          '[data-testid="action-open-cancel"] button',
        );
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  protected async updateStatus(targetStatus: 'COMPLETED' | 'NO_SHOW'): Promise<void> {
    const current = this.booking();
    if (!current || this.busyAction()) {
      return;
    }
    this.busyAction.set(targetStatus);
    this.actionError.set(false);
    try {
      const next = await this.api.invoke(adminUpdateBooking, {
        clubId: this.clubId(),
        bookingId: current.id,
        body: { status: targetStatus },
      });
      this.toast.success(this.transloco.translate('admin-agenda.detail.statusUpdatedToast'));
      this.updated.emit(next);
    } catch {
      this.actionError.set(true);
    } finally {
      this.busyAction.set(null);
    }
  }

  protected async toggleBalancePaid(balancePaid: boolean): Promise<void> {
    const current = this.booking();
    if (!current || this.busyAction()) {
      return;
    }
    this.busyAction.set('BALANCE');
    this.actionError.set(false);
    try {
      const next = await this.api.invoke(adminUpdateBooking, {
        clubId: this.clubId(),
        bookingId: current.id,
        body: { balancePaid },
      });
      this.toast.success(this.transloco.translate('admin-agenda.detail.balanceUpdatedToast'));
      this.updated.emit(next);
    } catch {
      this.actionError.set(true);
    } finally {
      this.busyAction.set(null);
    }
  }

  protected async saveNotes(): Promise<void> {
    const current = this.booking();
    if (!current || this.busyAction()) {
      return;
    }
    const trimmed = this.notesDraft().trim();
    if (this.actions().requiresNonEmptyNotes && trimmed.length === 0) {
      this.notesError.set('admin-agenda.detail.notesRequiredForBlock');
      return;
    }
    this.busyAction.set('NOTES');
    this.actionError.set(false);
    this.notesError.set('');
    try {
      const next = await this.api.invoke(adminUpdateBooking, {
        clubId: this.clubId(),
        bookingId: current.id,
        body: { notes: trimmed },
      });
      this.notesDraft.set(next.notes ?? '');
      this.toast.success(
        this.transloco.translate(
          this.isBlock()
            ? 'admin-agenda.detail.reasonSavedToast'
            : 'admin-agenda.detail.notesSavedToast',
        ),
      );
      this.updated.emit(next);
    } catch {
      this.actionError.set(true);
    } finally {
      this.busyAction.set(null);
    }
  }

  protected async confirmCancel(): Promise<void> {
    const current = this.booking();
    if (!current || this.busyAction()) {
      return;
    }
    this.busyAction.set('CANCEL');
    this.actionError.set(false);
    try {
      const reason = this.cancelReasonDraft().trim();
      const next = await this.api.invoke(adminCancelBooking, {
        clubId: this.clubId(),
        bookingId: current.id,
        body: reason ? { reason } : {},
      });
      this.cancelMode.set(false);
      this.open.set(false);
      this.toast.success(
        this.transloco.translate(
          current.kind === 'BLOCK'
            ? 'admin-agenda.detail.blockCancelledToast'
            : 'admin-agenda.detail.cancelledToast',
        ),
      );
      this.cancelled.emit(next);
    } catch {
      this.actionError.set(true);
    } finally {
      this.busyAction.set(null);
    }
  }
}
