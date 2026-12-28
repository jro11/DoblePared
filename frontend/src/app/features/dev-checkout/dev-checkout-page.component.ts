import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { Api } from '../../api/api';
import { cancelBooking } from '../../api/fn/bookings/cancel-booking';
import { resolveFakePayment } from '../../api/fn/dev/resolve-fake-payment';
import { isApiError } from '../../core/http/api-error';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  StatusTagComponent,
} from '../../shared/ui';
import { bookingScheduleQueryParams } from '../booking/booking-params.util';
import { ManageTokenStore } from '../booking/manage-token-store.service';

type Outcome = 'approve' | 'reject';
type PendingAction = Outcome | 'cancel';
type ViewState = 'ready' | 'approved' | 'rejected' | 'notFound' | 'conflict' | 'error';

/** The checkout of the fake payment provider: it stands where Mercado Pago would. */
@Component({
  selector: 'app-dev-checkout-page',
  imports: [
    TranslocoPipe,
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    StatusTagComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mx-auto flex w-full max-w-md flex-col items-start gap-4 px-4 py-8">
      <app-status-tag tone="warn" [label]="'dev-checkout.badge' | transloco" />
      <h1 class="text-title text-ink">{{ 'dev-checkout.heading' | transloco }}</h1>
      <p class="text-body text-muted">{{ 'dev-checkout.description' | transloco }}</p>
      <p class="text-small text-muted break-all">
        {{ 'dev-checkout.order' | transloco }}: {{ orderId }}
      </p>

      <div class="w-full">
        @switch (state()) {
          @case ('ready') {
            <div class="flex w-full flex-col gap-3">
              <app-button
                [fullWidth]="true"
                [busy]="pending() === 'approve'"
                [disabled]="pending() !== null"
                (click)="resolve('approve')"
              >
                {{ 'dev-checkout.pay' | transloco }}
              </app-button>
              <app-button
                variant="secondary"
                [fullWidth]="true"
                [busy]="pending() === 'reject'"
                [disabled]="pending() !== null"
                (click)="resolve('reject')"
              >
                {{ 'dev-checkout.reject' | transloco }}
              </app-button>
              @if (canCancelBooking) {
                <app-button
                  variant="quiet"
                  [fullWidth]="true"
                  [busy]="pending() === 'cancel'"
                  [disabled]="pending() !== null"
                  (click)="cancelAndLeave()"
                >
                  {{
                    (pending() === 'cancel'
                      ? 'dev-checkout.cancelling'
                      : 'dev-checkout.cancelAndChooseAnother') | transloco
                  }}
                </app-button>
              }
            </div>
          }

          @case ('approved') {
            <p role="status" class="text-body text-ink">
              {{ 'dev-checkout.approved' | transloco }}
            </p>
          }

          @case ('rejected') {
            <p role="status" class="text-body text-ink">
              {{ 'dev-checkout.rejected' | transloco }}
            </p>
          }

          @case ('notFound') {
            <app-empty-state
              [title]="'dev-checkout.notFoundTitle' | transloco"
              [description]="'dev-checkout.notFoundDescription' | transloco"
            />
          }

          @case ('conflict') {
            <app-empty-state
              [title]="'dev-checkout.conflictTitle' | transloco"
              [description]="'dev-checkout.conflictDescription' | transloco"
            />
          }

          @case ('error') {
            <app-error-state
              [title]="'dev-checkout.errorTitle' | transloco"
              [message]="errorMessageKey() | transloco"
              (retry)="retry()"
            />
          }
        }
      </div>
    </section>
  `,
})
export class DevCheckoutPageComponent {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly tokenStore = inject(ManageTokenStore);

  private readonly route = inject(ActivatedRoute).snapshot;
  protected readonly orderId = this.route.paramMap.get('orderId') ?? '';
  /** The booking to go back to, as the return URL of a real checkout. */
  private readonly reference = this.route.queryParamMap.get('reference');
  protected readonly canCancelBooking = Boolean(this.reference);

  protected readonly state = signal<ViewState>('ready');
  protected readonly pending = signal<PendingAction | null>(null);
  protected readonly errorMessageKey = signal('dev-checkout.errorDescription');

  private lastAction: PendingAction = 'approve';

  protected async resolve(outcome: Outcome): Promise<void> {
    if (this.pending() !== null) {
      return;
    }
    this.lastAction = outcome;
    this.pending.set(outcome);

    try {
      await this.api.invoke(resolveFakePayment, { orderId: this.orderId, outcome });
      if (this.reference) {
        await this.router.navigate(['/reserva', this.reference, 'estado'], { replaceUrl: true });
      }
      this.state.set(outcome === 'approve' ? 'approved' : 'rejected');
    } catch (error: unknown) {
      if (isApiError(error) && error.code === 'NOT_FOUND') {
        this.state.set('notFound');
      } else if (isApiError(error) && error.code === 'CONFLICT') {
        this.state.set('conflict');
      } else {
        this.errorMessageKey.set(
          isApiError(error) && error.code === 'NETWORK_ERROR'
            ? 'errors.network'
            : 'dev-checkout.errorDescription',
        );
        this.state.set('error');
      }
    } finally {
      this.pending.set(null);
    }
  }

  protected async cancelAndLeave(): Promise<void> {
    if (this.pending() !== null || !this.reference) {
      return;
    }
    this.lastAction = 'cancel';
    this.pending.set('cancel');

    const manageToken = this.tokenStore.get(this.reference);
    try {
      const cancelled = await this.api.invoke(cancelBooking, {
        reference: this.reference,
        unpaidOnly: true,
        ...(manageToken ? { 'X-Manage-Token': manageToken } : {}),
      });
      await this.router.navigate(['/c', cancelled.club.slug], {
        queryParams: bookingScheduleQueryParams(cancelled),
        replaceUrl: true,
      });
    } catch (error: unknown) {
      if (isApiError(error) && error.code === 'CANCELLATION_NOT_ALLOWED') {
        await this.router.navigate(['/reserva', this.reference, 'estado'], { replaceUrl: true });
        return;
      }
      if (isApiError(error) && error.code === 'NOT_FOUND') {
        this.state.set('notFound');
        return;
      }
      this.errorMessageKey.set(
        isApiError(error) && error.code === 'NETWORK_ERROR'
          ? 'errors.network'
          : 'dev-checkout.cancelErrorDescription',
      );
      this.state.set('error');
    } finally {
      this.pending.set(null);
    }
  }

  protected retry(): void {
    this.state.set('ready');
    if (this.lastAction === 'cancel') {
      void this.cancelAndLeave();
      return;
    }
    void this.resolve(this.lastAction);
  }
}
