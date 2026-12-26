import { inject, Injectable } from '@angular/core';
import { BOOKING_UUID_GENERATOR } from './booking-tokens';

export interface BookingCustomerDraft {
  readonly name: string;
  readonly email: string;
  readonly phone: string;
}

export interface BookingAttemptFingerprint {
  readonly clubSlug: string;
  readonly courtId: string;
  readonly startsAt: string;
  readonly name: string;
  readonly email: string;
  readonly phone: string;
}

interface ActiveAttempt {
  readonly key: string;
  readonly fingerprint: string;
}

/**
 * Keeps player form details and the active Idempotency-Key strictly in memory.
 * Never persists PII (name, email, phone) to browser storage or URLs.
 */
@Injectable({ providedIn: 'root' })
export class BookingDraftService {
  private readonly generateUuid = inject(BOOKING_UUID_GENERATOR);

  private draft: BookingCustomerDraft | null = null;
  private activeAttempt: ActiveAttempt | null = null;

  getDraft(): BookingCustomerDraft | null {
    return this.draft;
  }

  saveDraft(draft: BookingCustomerDraft): void {
    this.draft = {
      name: draft.name,
      email: draft.email,
      phone: draft.phone,
    };
  }

  clearDraft(): void {
    this.draft = null;
  }

  /**
   * Returns the Idempotency-Key for this booking attempt.
   * Reuses the same key across retries after network errors, double-clicks, or language changes.
   * Rotates to a fresh UUID whenever the slot or customer details change.
   */
  getOrCreateKey(attempt: BookingAttemptFingerprint): string {
    const fingerprint = this.serialize(attempt);
    if (this.activeAttempt && this.activeAttempt.fingerprint === fingerprint) {
      return this.activeAttempt.key;
    }
    const key = this.generateUuid();
    this.activeAttempt = { key, fingerprint };
    return key;
  }

  /**
   * Ends the current attempt so the next submission uses a new Idempotency-Key.
   * Must be called after PAYMENT_PROVIDER_UNAVAILABLE, CONFLICT, or a successful checkout creation.
   */
  resetKey(): void {
    this.activeAttempt = null;
  }

  private serialize(attempt: BookingAttemptFingerprint): string {
    return JSON.stringify([
      attempt.clubSlug,
      attempt.courtId,
      attempt.startsAt,
      attempt.name.trim(),
      attempt.email.trim(),
      attempt.phone.trim(),
    ]);
  }
}
