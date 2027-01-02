import { HttpErrorResponse } from '@angular/common/http';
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
import { form, FormField, maxLength, required } from '@angular/forms/signals';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../../api/api';
import { adminCreateBooking } from '../../../api/fn/admin-bookings/admin-create-booking';
import { AdminBooking } from '../../../api/models/admin-booking';
import { AdminCourt } from '../../../api/models/admin-court';
import { ManualBookingRequest } from '../../../api/models/manual-booking-request';
import { isApiError } from '../../../core/http/api-error';
import { LocaleService } from '../../../core/i18n/locale.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
  DialogComponent,
  FieldComponent,
  InputDirective,
  SelectComponent,
  SelectOption,
} from '../../../shared/ui';
import {
  AGENDA_ROW_MINUTES,
  clubLocalMinuteToUtcIso,
  durationChoicesForKind,
  formatMinuteLabel,
  isIsoDate,
  parsePriceToCents,
} from './admin-agenda.utils';

export interface NewBookingPreset {
  readonly courtId: string;
  readonly date: string;
  readonly startMinute: number;
  readonly durationMinutes: number;
}

interface NewBookingFormModel {
  readonly customerName: string;
  readonly customerPhone: string;
  readonly pricePesos: string;
  readonly notes: string;
  readonly date: string;
}

const DEFAULT_FORM_MODEL: NewBookingFormModel = {
  customerName: '',
  customerPhone: '',
  pricePesos: '',
  notes: '',
  date: '',
};

@Component({
  selector: 'app-admin-new-booking-dialog',
  imports: [
    FormField,
    TranslocoPipe,
    DialogComponent,
    FieldComponent,
    InputDirective,
    SelectComponent,
    ButtonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-dialog
      [(open)]="open"
      [title]="
        (kind() === 'BLOCK' ? 'admin-agenda.newBooking.titleBlock' : 'admin-agenda.newBooking.title')
          | transloco
      "
      size="md"
    >
      <form
        id="admin-new-booking-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="onSubmit($event)"
      >
        @if (clashError()) {
          <div
            role="alert"
            data-testid="new-booking-clash-error"
            class="rounded-[var(--radius-ui)] border border-danger/50 border-l-4 border-l-danger bg-danger-tint px-3.5 py-3 text-small font-semibold text-danger"
          >
            {{ 'admin-agenda.newBooking.clashError' | transloco }}
          </div>
        } @else if (genericError()) {
          <div
            role="alert"
            data-testid="new-booking-generic-error"
            class="rounded-[var(--radius-ui)] border border-danger/50 border-l-4 border-l-danger bg-danger-tint px-3.5 py-3 text-small font-semibold text-danger"
          >
            {{ 'admin-agenda.newBooking.genericError' | transloco }}
          </div>
        }

        <!-- Booking vs Block selector -->
        <fieldset class="flex flex-col gap-1.5 border-0 p-0">
          <legend class="text-small font-semibold text-ink">
            {{ 'admin-agenda.newBooking.kindLabel' | transloco }}
          </legend>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="new-booking-kind-manual"
              [attr.aria-pressed]="kind() === 'MANUAL' ? 'true' : 'false'"
              (click)="setKind('MANUAL')"
              class="min-h-[2.75rem] rounded-[var(--radius-ui)] border-2 px-3 py-2 text-small font-bold transition-colors duration-[var(--motion-fast)]"
              [class.border-ink]="kind() === 'MANUAL'"
              [class.bg-ink]="kind() === 'MANUAL'"
              [class.text-surface]="kind() === 'MANUAL'"
              [class.border-control]="kind() !== 'MANUAL'"
              [class.bg-surface]="kind() !== 'MANUAL'"
              [class.text-ink]="kind() !== 'MANUAL'"
            >
              {{ 'admin-agenda.newBooking.kindManual' | transloco }}
            </button>
            <button
              type="button"
              data-testid="new-booking-kind-block"
              [attr.aria-pressed]="kind() === 'BLOCK' ? 'true' : 'false'"
              (click)="setKind('BLOCK')"
              class="min-h-[2.75rem] rounded-[var(--radius-ui)] border-2 px-3 py-2 text-small font-bold transition-colors duration-[var(--motion-fast)]"
              [class.border-ink]="kind() === 'BLOCK'"
              [class.bg-ink]="kind() === 'BLOCK'"
              [class.text-surface]="kind() === 'BLOCK'"
              [class.border-control]="kind() !== 'BLOCK'"
              [class.bg-surface]="kind() !== 'BLOCK'"
              [class.text-ink]="kind() !== 'BLOCK'"
            >
              {{ 'admin-agenda.newBooking.kindBlock' | transloco }}
            </button>
          </div>
        </fieldset>

        <!-- Primary field right near the top for fast counter entry (AC-08-01) -->
        @if (kind() === 'MANUAL') {
          <app-field
            [label]="'admin-agenda.newBooking.customerNameLabel' | transloco"
            [required]="true"
            [error]="nameErrorKey() ? (nameErrorKey() | transloco) : ''"
          >
            <input
              type="text"
              appInput
              data-testid="new-booking-name"
              autocomplete="off"
              [formField]="bookingForm.customerName"
              [placeholder]="'admin-agenda.newBooking.customerNamePlaceholder' | transloco"
            />
          </app-field>
        } @else {
          <app-field
            [label]="'admin-agenda.newBooking.blockReasonLabel' | transloco"
            [required]="true"
            [error]="reasonErrorKey() ? (reasonErrorKey() | transloco) : ''"
          >
            <input
              type="text"
              appInput
              data-testid="new-booking-block-reason"
              [formField]="bookingForm.notes"
              [placeholder]="'admin-agenda.newBooking.blockReasonPlaceholder' | transloco"
            />
          </app-field>
        }

        <!-- Court & Date -->
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <app-field
            [label]="'admin-agenda.newBooking.courtLabel' | transloco"
            [required]="true"
            [error]="courtErrorKey() ? (courtErrorKey() | transloco) : ''"
          >
            <app-select
              data-testid="new-booking-court"
              [options]="courtOptions()"
              [value]="courtId()"
              (valueChange)="onCourtSelected($event)"
            />
          </app-field>

          <app-field
            [label]="'admin-agenda.newBooking.dateLabel' | transloco"
            [required]="true"
            [error]="dateErrorKey() ? (dateErrorKey() | transloco) : ''"
          >
            <input
              type="date"
              appInput
              data-testid="new-booking-date"
              class="tabular-nums"
              [formField]="bookingForm.date"
            />
          </app-field>
        </div>

        <!-- Start time & Duration -->
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <app-field [label]="'admin-agenda.newBooking.startLabel' | transloco" [required]="true">
            <app-select
              data-testid="new-booking-start"
              [options]="startMinuteOptions()"
              [value]="startMinute()"
              (valueChange)="onStartSelected($event)"
            />
          </app-field>

          <app-field
            [label]="'admin-agenda.newBooking.durationLabel' | transloco"
            [required]="true"
            [help]="endTimePreview()"
          >
            <app-select
              data-testid="new-booking-duration"
              [options]="durationOptions()"
              [value]="durationMinutes()"
              (valueChange)="onDurationSelected($event)"
            />
          </app-field>
        </div>

        <!-- Optional details for manual bookings -->
        @if (kind() === 'MANUAL') {
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <app-field [label]="'admin-agenda.newBooking.customerPhoneLabel' | transloco">
              <input
                type="tel"
                appInput
                data-testid="new-booking-phone"
                autocomplete="off"
                [formField]="bookingForm.customerPhone"
                [placeholder]="'admin-agenda.newBooking.customerPhonePlaceholder' | transloco"
              />
            </app-field>

            <app-field
              [label]="'admin-agenda.newBooking.priceLabel' | transloco"
              [help]="'admin-agenda.newBooking.priceHelp' | transloco"
              [error]="priceErrorKey() ? (priceErrorKey() | transloco) : ''"
            >
              <input
                type="text"
                inputmode="decimal"
                appInput
                data-testid="new-booking-price"
                class="tabular-nums"
                [formField]="bookingForm.pricePesos"
              />
            </app-field>
          </div>

          <app-field [label]="'admin-agenda.newBooking.notesLabel' | transloco">
            <textarea
              appInput
              rows="2"
              data-testid="new-booking-notes"
              [formField]="bookingForm.notes"
            ></textarea>
          </app-field>
        }
        <button type="submit" class="sr-only" tabindex="-1" aria-hidden="true">
          {{ 'admin-agenda.newBooking.submitManual' | transloco }}
        </button>
      </form>

      <ng-container dialog-footer>
        <app-button
          variant="secondary"
          [disabled]="submitting()"
          (click)="open.set(false)"
        >
          {{ 'ui.cancel' | transloco }}
        </app-button>

        <app-button
          variant="primary"
          type="button"
          data-testid="new-booking-submit"
          [busy]="submitting()"
          (click)="submitCurrent()"
        >
          {{
            (kind() === 'BLOCK'
              ? 'admin-agenda.newBooking.submitBlock'
              : 'admin-agenda.newBooking.submitManual') | transloco
          }}
        </app-button>
      </ng-container>
    </app-dialog>
  `,
})
export class AdminNewBookingDialogComponent {
  private readonly api = inject(Api);
  private readonly locale = inject(LocaleService);
  private readonly transloco = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly i18nEvent = toSignal(this.transloco.events$);

  readonly open = model(false);
  readonly clubId = input.required<string>();
  readonly timeZone = input.required<string>();
  readonly activeCourts = input.required<readonly AdminCourt[]>();
  readonly preset = input<NewBookingPreset | null>(null);

  readonly created = output<AdminBooking>();
  readonly slotClash = output<void>();

  protected readonly kind = signal<'MANUAL' | 'BLOCK'>('MANUAL');
  protected readonly courtId = signal<string>('');
  protected readonly startMinute = signal<number>(540);
  protected readonly durationMinutes = signal<number>(90);
  protected readonly submitting = signal(false);
  protected readonly submitted = signal(false);
  protected readonly clashError = signal(false);
  protected readonly genericError = signal(false);

  private readonly formModel = signal<NewBookingFormModel>({ ...DEFAULT_FORM_MODEL });
  protected readonly bookingForm = form(this.formModel, (path) => {
    required(path.date);
    maxLength(path.customerName, 120);
    maxLength(path.customerPhone, 30);
    maxLength(path.notes, 500);
  });

  private wasOpen = false;

  protected readonly courtOptions = computed<readonly SelectOption<string>[]>(() =>
    this.activeCourts().map((court) => ({
      value: court.id,
      label: `${court.name} (${court.slotMinutes} min)`,
    })),
  );

  protected readonly startMinuteOptions = computed<readonly SelectOption<number>[]>(() => {
    this.locale.lang();
    this.i18nEvent();
    const options: SelectOption<number>[] = [];
    for (let m = 0; m < 1800; m += AGENDA_ROW_MINUTES) {
      const label =
        m >= 1440
          ? `${formatMinuteLabel(m)} (${this.transloco.translate('admin-agenda.grid.nextDayTag')})`
          : formatMinuteLabel(m);
      options.push({ value: m, label });
    }
    return options;
  });

  protected readonly durationOptions = computed<readonly SelectOption<number>[]>(() => {
    this.locale.lang();
    this.i18nEvent();
    return durationChoicesForKind(this.kind()).map((minutes) => {
      let label: string;
      if (minutes < 60) {
        label = this.transloco.translate('admin-agenda.newBooking.durationMinutes', { minutes });
      } else if (minutes % 60 === 0) {
        label = this.transloco.translate('admin-agenda.newBooking.durationHours', {
          hours: minutes / 60,
        });
      } else {
        label = this.transloco.translate('admin-agenda.newBooking.durationHoursHalf', {
          hours: Math.floor(minutes / 60),
        });
      }
      return { value: minutes, label };
    });
  });

  protected readonly endTimePreview = computed(() => {
    this.locale.lang();
    this.i18nEvent();
    const endMinute = this.startMinute() + this.durationMinutes();
    const time = formatMinuteLabel(endMinute);
    if (endMinute >= 1440) {
      return this.transloco.translate('admin-agenda.newBooking.endsNextDayPreview', { time });
    }
    return this.transloco.translate('admin-agenda.newBooking.endsAtPreview', { time });
  });

  protected readonly nameErrorKey = computed(() => {
    if (this.kind() !== 'MANUAL' || !this.submitted()) {
      return '';
    }
    return this.formModel().customerName.trim().length === 0
      ? 'admin-agenda.newBooking.validation.nameRequired'
      : '';
  });

  protected readonly reasonErrorKey = computed(() => {
    if (this.kind() !== 'BLOCK' || !this.submitted()) {
      return '';
    }
    return this.formModel().notes.trim().length === 0
      ? 'admin-agenda.newBooking.validation.reasonRequired'
      : '';
  });

  protected readonly courtErrorKey = computed(() => {
    if (!this.submitted()) {
      return '';
    }
    return !this.courtId() ? 'admin-agenda.newBooking.validation.courtRequired' : '';
  });

  protected readonly dateErrorKey = computed(() => {
    if (!this.submitted()) {
      return '';
    }
    return !isIsoDate(this.formModel().date)
      ? 'admin-agenda.newBooking.validation.dateRequired'
      : '';
  });

  protected readonly priceErrorKey = computed(() => {
    if (this.kind() !== 'MANUAL' || !this.submitted()) {
      return '';
    }
    const raw = this.formModel().pricePesos.trim();
    if (!raw) {
      return '';
    }
    return parsePriceToCents(raw) === null
      ? 'admin-agenda.newBooking.validation.priceInvalid'
      : '';
  });

  constructor() {
    effect(() => {
      const isOpen = this.open();
      if (isOpen && !this.wasOpen) {
        this.wasOpen = true;
        this.resetFromPreset();
        this.focusInitialField();
      } else if (!isOpen) {
        this.wasOpen = false;
      }
    });
  }

  protected setKind(nextKind: 'MANUAL' | 'BLOCK'): void {
    if (this.kind() === nextKind) {
      return;
    }
    this.kind.set(nextKind);
    this.clashError.set(false);
    this.genericError.set(false);
    const allowed = durationChoicesForKind(nextKind);
    if (!allowed.includes(this.durationMinutes())) {
      this.durationMinutes.set(allowed[1] ?? allowed[0]);
    }
  }

  protected onCourtSelected(nextCourtId: string | null): void {
    if (!nextCourtId) {
      return;
    }
    this.courtId.set(nextCourtId);
    this.clashError.set(false);
    const court = this.activeCourts().find((c) => c.id === nextCourtId);
    if (court && this.kind() === 'MANUAL') {
      this.durationMinutes.set(court.slotMinutes);
    }
  }

  protected onStartSelected(nextStart: number | null): void {
    if (nextStart !== null) {
      this.startMinute.set(nextStart);
      this.clashError.set(false);
    }
  }

  protected onDurationSelected(nextDuration: number | null): void {
    if (nextDuration !== null) {
      this.durationMinutes.set(nextDuration);
      this.clashError.set(false);
    }
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    void this.submitCurrent();
  }

  protected async submitCurrent(): Promise<void> {
    if (this.submitting()) {
      return;
    }

    this.submitted.set(true);
    this.clashError.set(false);
    this.genericError.set(false);

    const currentKind = this.kind();
    const model = this.formModel();
    const selectedCourtId = this.courtId();

    if (currentKind === 'MANUAL' && model.customerName.trim().length === 0) {
      this.focusField('[data-testid="new-booking-name"]');
      return;
    }
    if (currentKind === 'BLOCK' && model.notes.trim().length === 0) {
      this.focusField('[data-testid="new-booking-block-reason"]');
      return;
    }
    if (!selectedCourtId) {
      this.focusField('[data-testid="new-booking-court"] button');
      return;
    }
    if (!isIsoDate(model.date)) {
      this.focusField('[data-testid="new-booking-date"]');
      return;
    }

    let priceCents: number | undefined;
    if (currentKind === 'MANUAL' && model.pricePesos.trim().length > 0) {
      const parsed = parsePriceToCents(model.pricePesos.trim());
      if (parsed === null) {
        this.focusField('[data-testid="new-booking-price"]');
        return;
      }
      priceCents = parsed;
    }

    const startMin = this.startMinute();
    const endMin = startMin + this.durationMinutes();
    const tz = this.timeZone();

    const body: ManualBookingRequest =
      currentKind === 'MANUAL'
        ? {
            kind: 'MANUAL',
            courtId: selectedCourtId,
            startsAt: clubLocalMinuteToUtcIso(model.date, startMin, tz),
            endsAt: clubLocalMinuteToUtcIso(model.date, endMin, tz),
            customerName: model.customerName.trim(),
            ...(model.customerPhone.trim() ? { customerPhone: model.customerPhone.trim() } : {}),
            ...(model.notes.trim() ? { notes: model.notes.trim() } : {}),
            ...(priceCents !== undefined ? { priceCents } : {}),
          }
        : {
            kind: 'BLOCK',
            courtId: selectedCourtId,
            startsAt: clubLocalMinuteToUtcIso(model.date, startMin, tz),
            endsAt: clubLocalMinuteToUtcIso(model.date, endMin, tz),
            notes: model.notes.trim(),
          };

    this.submitting.set(true);
    try {
      const result = await this.api.invoke(adminCreateBooking, {
        clubId: this.clubId(),
        body,
      });
      this.open.set(false);
      this.toast.success(
        this.transloco.translate(
          currentKind === 'BLOCK'
            ? 'admin-agenda.newBooking.blockCreatedToast'
            : 'admin-agenda.newBooking.createdToast',
        ),
      );
      this.created.emit(result);
    } catch (error) {
      const isClash =
        (isApiError(error) && (error.code === 'SLOT_TAKEN' || error.status === 409)) ||
        (error instanceof HttpErrorResponse &&
          (error.status === 409 ||
            (error.error as { code?: string } | null)?.code === 'SLOT_TAKEN'));
      if (isClash) {
        this.clashError.set(true);
        this.slotClash.emit();
      } else {
        this.genericError.set(true);
      }
    } finally {
      this.submitting.set(false);
    }
  }

  private resetFromPreset(): void {
    const preset = this.preset();
    const courts = this.activeCourts();
    const defaultCourt =
      courts.find((c) => c.id === preset?.courtId) ?? courts[0] ?? null;

    this.kind.set('MANUAL');
    this.courtId.set(defaultCourt?.id ?? '');
    this.startMinute.set(preset?.startMinute ?? 540);
    this.durationMinutes.set(preset?.durationMinutes ?? defaultCourt?.slotMinutes ?? 90);
    this.submitted.set(false);
    this.clashError.set(false);
    this.genericError.set(false);
    this.formModel.set({
      ...DEFAULT_FORM_MODEL,
      date: preset?.date ?? '',
    });
  }

  private focusInitialField(): void {
    const selector =
      this.kind() === 'BLOCK'
        ? '[data-testid="new-booking-block-reason"]'
        : '[data-testid="new-booking-name"]';
    afterNextRender(
      () => {
        this.focusField(selector);
        queueMicrotask(() => {
          if (this.open()) {
            this.focusField(selector);
          }
        });
      },
      { injector: this.injector },
    );
  }

  private focusField(selector: string): void {
    const el = this.hostEl.nativeElement.querySelector<HTMLElement>(selector);
    el?.focus();
  }
}
