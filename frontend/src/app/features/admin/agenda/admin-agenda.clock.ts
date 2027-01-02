import { DestroyRef, inject, InjectionToken, Signal, signal } from '@angular/core';

export interface AgendaClock {
  readonly now: Signal<Date>;
}

const LIVE_TICK_INTERVAL_MS = 1_000;

function createLiveAgendaClock(): AgendaClock {
  const current = signal(new Date());
  const destroyRef = inject(DestroyRef);

  if (typeof globalThis.setInterval === 'function') {
    const timer = globalThis.setInterval(() => {
      current.set(new Date());
    }, LIVE_TICK_INTERVAL_MS);

    destroyRef.onDestroy(() => {
      globalThis.clearInterval(timer);
    });
  }

  return {
    now: current.asReadonly(),
  };
}

/**
 * Reactive clock source for the admin agenda ("now" line and hold countdowns).
 * Tests override this token with a controllable signal so time moves synchronously without waits.
 */
export const AGENDA_CLOCK = new InjectionToken<AgendaClock>('AGENDA_CLOCK', {
  providedIn: 'root',
  factory: createLiveAgendaClock,
});
