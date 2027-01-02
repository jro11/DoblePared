import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { LocaleService } from '../../../core/i18n/locale.service';
import { AGENDA_CLOCK } from './admin-agenda.clock';
import { AgendaBlockKind, AgendaPlacedBooking, formatHoldRemaining } from './admin-agenda.utils';

export interface AgendaBlockLabels {
  readonly kinds: Readonly<Record<AgendaBlockKind, string>>;
  readonly statuses: Readonly<Record<string, string>>;
  readonly outsideHours: string;
  readonly defaultBlockTitle: string;
}

@Component({
  selector: 'app-admin-agenda-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block h-full w-full min-w-0',
  },
  template: `
    <button
      type="button"
      data-testid="agenda-block"
      [attr.data-kind]="item().kind"
      [attr.data-status]="item().kind === 'BLOCK' ? null : item().booking.status"
      [attr.data-focus-surface]="styles().isDark ? 'dark' : null"
      [class]="styles().button"
      (click)="selected.emit(item())"
    >
      @if (mode() === 'grid') {
        <span class="sr-only">{{ item().booking.court.name }}, </span>
      }
      @if (mode() === 'list') {
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div class="flex min-w-0 items-center gap-2">
            <span class="text-small font-extrabold tabular-nums">
              {{ item().timeRangeLabel }}
            </span>
            <span
              class="rounded-[var(--radius-ui)] px-1.5 py-0.5 text-small font-bold"
              [class]="styles().courtBadge"
            >
              {{ item().booking.court.name }}
            </span>
          </div>

          @if (item().kind !== 'BLOCK') {
            <span
              class="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 break-words text-small font-bold"
              [class]="styles().statusText"
            >
              @switch (item().booking.status) {
                @case ('PENDING_PAYMENT') {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.75" />
                    <path d="M8 4.5V8L10.5 9.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                  @if (holdRemaining(); as rem) {
                    <span class="tabular-nums" data-testid="hold-countdown">· {{ rem }}</span>
                  }
                }
                @case ('COMPLETED') {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.75" />
                    <path d="M5.25 8.25L7.1 10.1L11 6.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                }
                @case ('NO_SHOW') {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.75" />
                    <path d="M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                }
                @default {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <path d="M3.25 8.25L6.5 11.5L13 5" stroke="currentColor" stroke-width="2" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                }
              }
            </span>
          }
        </div>

        <p class="mt-1 break-words text-body font-bold leading-snug">
          {{ item().displayName || labels().defaultBlockTitle }}
        </p>

        <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-small" [class]="styles().metaText">
          <span class="inline-flex items-center gap-1 font-semibold">
            @switch (item().kind) {
              @case ('ONLINE') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5" />
                  <path d="M2.5 8H13.5M8 2C9.6 3.7 10.5 5.8 10.5 8C10.5 10.2 9.6 12.3 8 14C6.4 12.3 5.5 10.2 5.5 8C5.5 5.8 6.4 3.7 8 2Z" stroke="currentColor" stroke-width="1.3" />
                </svg>
              }
              @case ('MANUAL') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <circle cx="6.5" cy="5.5" r="2.5" stroke="currentColor" stroke-width="1.5" />
                  <path d="M2.5 13C2.5 10.8 4.3 9.5 6.5 9.5C8.7 9.5 10.5 10.8 10.5 13" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M12.5 4.5V8.5M10.5 6.5H14.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                </svg>
              }
              @case ('RECURRING') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <path d="M3 6.5C3.6 4.2 5.6 2.75 8 2.75C10.2 2.75 12 4.1 12.75 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M13 3.5V6.25H10.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M13 9.5C12.4 11.8 10.4 13.25 8 13.25C5.8 13.25 4 11.9 3.25 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M3 12.5V9.75H5.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                </svg>
              }
              @case ('BLOCK') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <rect x="3" y="7" width="10" height="6.5" stroke="currentColor" stroke-width="1.6" />
                  <path d="M5.5 7V5.25C5.5 3.87 6.62 2.75 8 2.75C9.38 2.75 10.5 3.87 10.5 5.25V7" stroke="currentColor" stroke-width="1.6" />
                </svg>
              }
            }
            <span>{{ labels().kinds[item().kind] }}</span>
          </span>

          @if (item().isOutsideHours) {
            <span class="font-semibold">· {{ labels().outsideHours }}</span>
          }
        </div>
      } @else if (item().isCompact) {
        <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 leading-tight">
          <span class="text-small font-extrabold tabular-nums">
            {{ item().timeRangeLabel }}
          </span>
          <span class="min-w-0 truncate text-small font-bold">
            {{ item().displayName || labels().defaultBlockTitle }}
          </span>
          <span class="inline-flex items-center gap-1 text-small font-bold" [class]="styles().statusText">
            {{ labels().kinds[item().kind] }}
            @if (item().kind !== 'BLOCK') {
              · {{ statusLabel() }}
            }
            @if (holdRemaining(); as rem) {
              <span class="tabular-nums" data-testid="hold-countdown">{{ rem }}</span>
            }
          </span>
        </div>
      } @else {
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <span class="text-small font-extrabold tabular-nums leading-tight">
            {{ item().timeRangeLabel }}
          </span>

          @if (item().kind !== 'BLOCK') {
            <span
              class="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 break-words text-small font-bold leading-tight"
              [class]="styles().statusText"
            >
              @switch (item().booking.status) {
                @case ('PENDING_PAYMENT') {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.75" />
                    <path d="M8 4.5V8L10.5 9.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                  @if (holdRemaining(); as rem) {
                    <span class="tabular-nums" data-testid="hold-countdown">· {{ rem }}</span>
                  }
                }
                @case ('COMPLETED') {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.75" />
                    <path d="M5.25 8.25L7.1 10.1L11 6.2" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                }
                @case ('NO_SHOW') {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.75" />
                    <path d="M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                }
                @default {
                  <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                    <path d="M3.25 8.25L6.5 11.5L13 5" stroke="currentColor" stroke-width="2" stroke-linecap="square" />
                  </svg>
                  <span>{{ statusLabel() }}</span>
                }
              }
            </span>
          }
        </div>

        <p class="mt-0.5 break-words text-body font-bold leading-snug">
          {{ item().displayName || labels().defaultBlockTitle }}
        </p>

        <div class="mt-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-small" [class]="styles().metaText">
          <span class="inline-flex items-center gap-1 font-semibold leading-tight">
            @switch (item().kind) {
              @case ('ONLINE') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5" />
                  <path d="M2.5 8H13.5M8 2C9.6 3.7 10.5 5.8 10.5 8C10.5 10.2 9.6 12.3 8 14C6.4 12.3 5.5 10.2 5.5 8C5.5 5.8 6.4 3.7 8 2Z" stroke="currentColor" stroke-width="1.3" />
                </svg>
              }
              @case ('MANUAL') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <circle cx="6.5" cy="5.5" r="2.5" stroke="currentColor" stroke-width="1.5" />
                  <path d="M2.5 13C2.5 10.8 4.3 9.5 6.5 9.5C8.7 9.5 10.5 10.8 10.5 13" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M12.5 4.5V8.5M10.5 6.5H14.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                </svg>
              }
              @case ('RECURRING') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <path d="M3 6.5C3.6 4.2 5.6 2.75 8 2.75C10.2 2.75 12 4.1 12.75 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M13 3.5V6.25H10.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M13 9.5C12.4 11.8 10.4 13.25 8 13.25C5.8 13.25 4 11.9 3.25 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                  <path d="M3 12.5V9.75H5.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                </svg>
              }
              @case ('BLOCK') {
                <svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
                  <rect x="3" y="7" width="10" height="6.5" stroke="currentColor" stroke-width="1.6" />
                  <path d="M5.5 7V5.25C5.5 3.87 6.62 2.75 8 2.75C9.38 2.75 10.5 3.87 10.5 5.25V7" stroke="currentColor" stroke-width="1.6" />
                </svg>
              }
            }
            <span>{{ labels().kinds[item().kind] }}</span>
          </span>

          @if (item().isOutsideHours) {
            <span class="font-semibold leading-tight">
              · {{ labels().outsideHours }}
            </span>
          }
        </div>
      }
    </button>
  `,
})
export class AdminAgendaBlockComponent {
  private readonly clock = inject(AGENDA_CLOCK);
  private readonly locale = inject(LocaleService);

  readonly item = input.required<AgendaPlacedBooking>();
  readonly labels = input.required<AgendaBlockLabels>();
  readonly mode = input<'grid' | 'list'>('grid');
  readonly selected = output<AgendaPlacedBooking>();

  protected readonly statusLabel = computed(
    () => this.labels().statuses[this.item().booking.status] ?? this.item().booking.status,
  );

  protected readonly holdRemaining = computed<string | null>(() => {
    const booking = this.item().booking;
    if (booking.status !== 'PENDING_PAYMENT' || !booking.holdExpiresAt) {
      return null;
    }
    return formatHoldRemaining(booking.holdExpiresAt, this.clock.now(), this.locale.lang());
  });

  protected readonly styles = computed(() => {
    const current = this.item();
    const isList = this.mode() === 'list';
    const isDark = current.kind !== 'BLOCK' && current.booking.status === 'CONFIRMED';

    const layout = isList
      ? 'flex w-full min-w-0 max-w-full min-h-[4.25rem] flex-col justify-between overflow-hidden rounded-[var(--radius-ui)] px-3.5 py-2.5 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--motion-ease)]'
      : 'flex h-full w-full min-w-0 max-w-full min-h-[2.75rem] flex-col overflow-hidden rounded-[var(--radius-ui)] px-2.5 py-1.5 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--motion-ease)]';

    let button: string;
    let statusText: string;

    if (current.kind === 'BLOCK') {
      button = `${layout} border border-control border-l-4 border-l-ink bg-taken text-ink hover:bg-line`;
      statusText = 'text-muted';
    } else {
      switch (current.booking.status) {
        case 'PENDING_PAYMENT':
          button = `${layout} border border-dashed border-warn border-l-4 border-l-warn bg-held text-ink hover:bg-taken`;
          statusText = 'text-warn';
          break;
        case 'COMPLETED':
          button = `${layout} border border-turf/45 border-l-4 border-l-turf bg-turf-tint text-ink hover:bg-taken`;
          statusText = 'text-turf';
          break;
        case 'NO_SHOW':
          button = `${layout} border border-danger/45 border-l-4 border-l-danger bg-danger-tint text-ink hover:bg-taken`;
          statusText = 'text-danger';
          break;
        case 'CANCELLED':
        case 'EXPIRED':
          button = `${layout} border border-control border-l-4 border-l-muted bg-taken text-ink hover:bg-line`;
          statusText = 'text-muted';
          break;
        default: {
          const kindEdge =
            current.kind === 'MANUAL'
              ? 'border-l-4 border-l-ink'
              : current.kind === 'RECURRING'
                ? 'border-l-4 border-l-surface'
                : '';
          button = `${layout} border border-court-strong ${kindEdge} bg-court text-surface hover:bg-court-strong`;
          statusText = 'text-surface';
        }
      }
    }

    return {
      isDark,
      button,
      statusText,
      metaText: isDark ? 'text-surface' : 'text-muted',
      courtBadge: isDark
        ? 'border border-surface/45 bg-court-strong text-surface'
        : 'border border-line bg-surface text-ink',
    };
  });
}
