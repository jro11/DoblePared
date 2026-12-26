import { InjectionToken } from '@angular/core';

export interface BookingClock {
  now(): number;
}

export interface BookingNavigation {
  goToExternal(url: string): void;
}

export const BOOKING_CLOCK = new InjectionToken<BookingClock>('BOOKING_CLOCK', {
  providedIn: 'root',
  factory: () => ({
    now: () => Date.now(),
  }),
});

export const BOOKING_NAVIGATION = new InjectionToken<BookingNavigation>('BOOKING_NAVIGATION', {
  providedIn: 'root',
  factory: () => ({
    goToExternal: (url: string) => {
      window.location.assign(url);
    },
  }),
});

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const BOOKING_UUID_GENERATOR = new InjectionToken<() => string>('BOOKING_UUID_GENERATOR', {
  providedIn: 'root',
  factory: () => generateUuidV4,
});
