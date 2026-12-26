import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { BOOKING_CLOCK } from './booking-tokens';

const STORAGE_KEY = 'doblepared.booking.manageTokens';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredTokenEntry {
  readonly token: string;
  readonly expiresAt: number;
}

type StoredTokenMap = Record<string, StoredTokenEntry>;

/**
 * Persists only `{ reference -> { token, expiresAt } }` in localStorage for 24 hours so players
 * returning from an external payment provider (possibly in another mobile tab) can access their
 * booking status without the token ever appearing in a query string.
 * Nothing else of the booking is stored.
 */
@Injectable({ providedIn: 'root' })
export class ManageTokenStore {
  private readonly document = inject(DOCUMENT);
  private readonly clock = inject(BOOKING_CLOCK);

  save(reference: string, manageToken: string): void {
    const cleanRef = reference.trim();
    const cleanToken = manageToken.trim();
    if (!cleanRef || !cleanToken) {
      return;
    }

    const now = this.clock.now();
    const map = this.readAndPrune(now);
    map[cleanRef] = {
      token: cleanToken,
      expiresAt: now + TOKEN_TTL_MS,
    };
    this.write(map);
  }

  get(reference: string): string | null {
    const cleanRef = reference.trim();
    if (!cleanRef) {
      return null;
    }

    const now = this.clock.now();
    const map = this.readAndPrune(now);
    const entry = map[cleanRef];
    return entry ? entry.token : null;
  }

  remove(reference: string): void {
    const cleanRef = reference.trim();
    if (!cleanRef) {
      return;
    }
    const map = this.readAndPrune(this.clock.now());
    if (cleanRef in map) {
      delete map[cleanRef];
      this.write(map);
    }
  }

  /**
   * Resolves the manage token from the URL fragment first, falling back to localStorage.
   */
  resolve(reference: string, fragment: string | null | undefined): string | null {
    const fromFragment = this.normalizeFragment(fragment);
    if (fromFragment) {
      return fromFragment;
    }
    return this.get(reference);
  }

  private normalizeFragment(fragment: string | null | undefined): string | null {
    if (!fragment) {
      return null;
    }
    const stripped = fragment.startsWith('#') ? fragment.slice(1) : fragment;
    const trimmed = stripped.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private readAndPrune(now: number): StoredTokenMap {
    const storage = this.storage();
    if (!storage) {
      return {};
    }

    let raw: string | null;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch {
      return {};
    }

    if (!raw) {
      return {};
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.clearStorage(storage);
      return {};
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.clearStorage(storage);
      return {};
    }

    const valid: StoredTokenMap = {};
    let changed = false;

    for (const [ref, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as StoredTokenEntry).token === 'string' &&
        (entry as StoredTokenEntry).token.trim().length > 0 &&
        typeof (entry as StoredTokenEntry).expiresAt === 'number' &&
        (entry as StoredTokenEntry).expiresAt > now
      ) {
        valid[ref] = {
          token: (entry as StoredTokenEntry).token,
          expiresAt: (entry as StoredTokenEntry).expiresAt,
        };
      } else {
        changed = true;
      }
    }

    if (changed) {
      this.write(valid);
    }

    return valid;
  }

  private write(map: StoredTokenMap): void {
    const storage = this.storage();
    if (!storage) {
      return;
    }

    try {
      if (Object.keys(map).length === 0) {
        storage.removeItem(STORAGE_KEY);
      } else {
        storage.setItem(STORAGE_KEY, JSON.stringify(map));
      }
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }

  private clearStorage(storage: Storage): void {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  private storage(): Storage | null {
    try {
      return this.document.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  }
}
