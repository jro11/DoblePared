import { computed, Injectable, signal, TemplateRef } from '@angular/core';

export type PlayerHeaderTone = 'surface' | 'court';

@Injectable({ providedIn: 'root' })
export class PlayerLayoutService {
  private readonly _headerTone = signal<PlayerHeaderTone>('surface');
  private readonly _splitHero = signal<TemplateRef<unknown> | null>(null);
  private readonly _splitBackLink = signal<TemplateRef<unknown> | null>(null);
  private readonly _narrowSplitViewport = signal(false);

  readonly headerTone = this._headerTone.asReadonly();
  readonly splitHero = this._splitHero.asReadonly();
  readonly splitBackLink = this._splitBackLink.asReadonly();
  readonly splitBackLinkInHero = computed(
    () =>
      this._splitHero() !== null &&
      this._splitBackLink() !== null &&
      this._narrowSplitViewport(),
  );

  setHeaderTone(tone: PlayerHeaderTone): void {
    this._headerTone.set(tone);
  }

  setSplitHero(template: TemplateRef<unknown> | null): void {
    this._splitHero.set(template);
  }

  setSplitBackLink(template: TemplateRef<unknown> | null): void {
    this._splitBackLink.set(template);
  }

  setNarrowSplitViewport(narrow: boolean): void {
    this._narrowSplitViewport.set(narrow);
  }

  reset(): void {
    this._headerTone.set('surface');
    this._splitHero.set(null);
    this._splitBackLink.set(null);
  }
}
