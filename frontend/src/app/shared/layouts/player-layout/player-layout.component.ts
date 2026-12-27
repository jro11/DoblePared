import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { SessionService } from '../../../core/session/session.service';
import { DrawerComponent } from '../../ui/drawer/drawer.component';
import {
  LanguageToggleComponent,
  LanguageToggleSurface,
} from '../../ui/language-toggle/language-toggle.component';
import { PlayerLayoutService } from './player-layout.service';

@Component({
  selector: 'app-player-layout',
  imports: [
    NgTemplateOutlet,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    TranslocoPipe,
    LanguageToggleComponent,
    DrawerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="min-h-dvh bg-surface text-ink"
      [class.flex]="!isSplit()"
      [class.flex-col]="!isSplit()"
      [class.grid]="isSplit()"
      [class.grid-cols-1]="isSplit()"
      [class.min-[700px]:grid-cols-[40%_minmax(0,1fr)]]="isSplit()"
    >
      <a href="#main-content" class="skip-link" (click)="skipToMain($event)">
        {{ 'a11y.skipToContent' | transloco }}
      </a>

      @if (layout.splitHero(); as heroTemplate) {
        <div
          class="relative grid min-w-0 grid-rows-[auto_auto_1fr] min-[700px]:sticky min-[700px]:top-0 min-[700px]:min-h-dvh min-[700px]:self-start"
        >
          <header class="z-20 col-start-1 row-start-1 min-w-0 self-start px-5 pt-4 text-ink">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                <a
                  routerLink="/"
                  class="inline-flex min-h-[2.75rem] min-w-0 items-center text-brand text-ink no-underline"
                >
                  {{ 'app.name' | transloco }}
                </a>

                <nav
                  [attr.aria-label]="'a11y.mainNavigation' | transloco"
                  class="hidden flex-wrap items-center gap-1 xl:flex"
                >
                  <a
                    routerLink="/clubes"
                    routerLinkActive="bg-ink text-surface"
                    class="inline-flex min-h-[2.75rem] items-center px-3 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-surface/75"
                  >
                    {{ 'nav.clubs' | transloco }}
                  </a>

                  @if (session.loaded()) {
                    @if (session.memberships().length > 0) {
                      <a
                        routerLink="/admin"
                        routerLinkActive="bg-ink text-surface"
                        class="inline-flex min-h-[2.75rem] items-center px-3 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-surface/75"
                      >
                        {{ 'nav.admin' | transloco }}
                      </a>
                    }

                    @if (session.authenticated()) {
                      <a
                        routerLink="/mi-cuenta"
                        routerLinkActive="bg-ink text-surface"
                        class="inline-flex min-h-[2.75rem] items-center px-3 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-surface/75"
                      >
                        {{ 'nav.account' | transloco }}
                      </a>
                    } @else {
                      <a
                        routerLink="/ingresar"
                        routerLinkActive="bg-ink text-surface"
                        class="inline-flex min-h-[2.75rem] items-center px-3 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-surface/75"
                      >
                        {{ 'nav.signIn' | transloco }}
                      </a>
                    }
                  }
                </nav>
              </div>

              <div class="flex max-w-full shrink-0 flex-wrap items-center gap-2">
                <app-language-toggle surface="hero" />

                <button
                  type="button"
                  [attr.aria-label]="'a11y.openMenu' | transloco"
                  [attr.aria-expanded]="mobileMenuOpen()"
                  (click)="mobileMenuOpen.set(true)"
                  class="inline-flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center border-2 border-ink bg-surface text-ink transition-colors duration-[var(--motion-fast)] hover:bg-taken xl:hidden"
                >
                  <svg aria-hidden="true" class="h-5 w-5" viewBox="0 0 20 20" fill="none">
                    <path
                      d="M3 5H17M3 10H17M3 15H17"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="square"
                    />
                  </svg>
                </button>
              </div>
            </div>
          </header>

          @if (layout.splitBackLinkInHero()) {
            @if (layout.splitBackLink(); as backLinkTemplate) {
              <div
                data-testid="split-hero-back-link"
                class="z-20 col-start-1 row-start-2 min-w-0 max-w-full self-start justify-self-start px-5 pt-4"
              >
                <ng-container [ngTemplateOutlet]="backLinkTemplate" />
              </div>
            }
          }

          <div class="col-start-1 row-span-3 row-start-1 min-w-0">
            <ng-container [ngTemplateOutlet]="heroTemplate" />
          </div>
        </div>
      } @else {
        <header
          [attr.data-focus-surface]="isCourtHeader() ? 'dark' : null"
          class="z-30"
          [class.bg-court]="isCourtHeader()"
          [class.text-surface]="isCourtHeader()"
          [class.border-b-[3px]]="!isCourtHeader()"
          [class.border-ink]="!isCourtHeader()"
          [class.bg-surface]="!isCourtHeader()"
          [class.text-ink]="!isCourtHeader()"
        >
          <div
            class="court-container flex min-h-[3.75rem] flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3"
          >
            <div class="flex min-w-0 items-center gap-6">
              <a
                routerLink="/"
                class="inline-flex min-h-[2.75rem] min-w-0 items-center text-brand no-underline"
                [class.text-surface]="isCourtHeader()"
                [class.text-ink]="!isCourtHeader()"
              >
                {{ 'app.name' | transloco }}
              </a>

              <nav
                [attr.aria-label]="'a11y.mainNavigation' | transloco"
                class="hidden items-center gap-1 md:flex"
              >
                <a
                  routerLink="/clubes"
                  routerLinkActive="bg-ink text-surface"
                  [class]="navLinkClass()"
                >
                  {{ 'nav.clubs' | transloco }}
                </a>

                @if (session.loaded()) {
                  @if (session.memberships().length > 0) {
                    <a
                      routerLink="/admin"
                      routerLinkActive="bg-ink text-surface"
                      [class]="navLinkClass()"
                    >
                      {{ 'nav.admin' | transloco }}
                    </a>
                  }

                  @if (session.authenticated()) {
                    <a
                      routerLink="/mi-cuenta"
                      routerLinkActive="bg-ink text-surface"
                      [class]="navLinkClass()"
                    >
                      {{ 'nav.account' | transloco }}
                    </a>
                  } @else {
                    <a
                      routerLink="/ingresar"
                      routerLinkActive="bg-ink text-surface"
                      [class]="navLinkClass()"
                    >
                      {{ 'nav.signIn' | transloco }}
                    </a>
                  }
                }
              </nav>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-2">
              <app-language-toggle [surface]="langToggleSurface()" />

              <button
                type="button"
                [attr.aria-label]="'a11y.openMenu' | transloco"
                [attr.aria-expanded]="mobileMenuOpen()"
                (click)="mobileMenuOpen.set(true)"
                [class]="mobileMenuButtonClass()"
              >
                <svg aria-hidden="true" class="h-5 w-5" viewBox="0 0 20 20" fill="none">
                  <path
                    d="M3 5H17M3 10H17M3 15H17"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="square"
                  />
                </svg>
              </button>
            </div>
          </div>
        </header>
      }

      <div
        [class]="
          isSplit() ? 'flex min-w-0 flex-col bg-surface min-[700px]:min-h-dvh' : 'contents'
        "
      >
        <main
          #mainContent
          id="main-content"
          tabindex="-1"
          class="flex-1 focus:outline-none"
          [class.flex]="isSplit()"
          [class.flex-col]="isSplit()"
        >
          <router-outlet />
        </main>

        <ng-container [ngTemplateOutlet]="footerTpl" />
      </div>

      <ng-template #footerTpl>
        <footer class="border-t-[3px] border-ink bg-surface">
          <div
            class="flex flex-col gap-4 py-6 sm:flex-row sm:items-center sm:justify-between"
            [class.court-container]="!isSplit()"
            [class.px-4]="isSplit()"
          >
            <p class="text-small text-muted">
              {{ 'footer.copyright' | transloco }}
            </p>

            <nav
              [attr.aria-label]="'footer.legalNavigation' | transloco"
              class="flex flex-wrap items-center gap-x-4 gap-y-2"
            >
              <a
                routerLink="/legal/privacidad"
                class="inline-flex min-h-[2.75rem] items-center text-small font-semibold text-muted underline-offset-4 hover:text-court hover:underline"
              >
                {{ 'footer.privacy' | transloco }}
              </a>
              <a
                routerLink="/legal/terminos"
                class="inline-flex min-h-[2.75rem] items-center text-small font-semibold text-muted underline-offset-4 hover:text-court hover:underline"
              >
                {{ 'footer.terms' | transloco }}
              </a>
              <a
                routerLink="/arrepentimiento"
                class="inline-flex min-h-[2.75rem] items-center border-2 border-ink bg-surface px-3.5 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-ink hover:text-surface"
              >
                {{ 'footer.regretButton' | transloco }}
              </a>
            </nav>
          </div>
        </footer>
      </ng-template>

      <app-drawer [(open)]="mobileMenuOpen" [title]="'app.name' | transloco" side="right">
        <nav
          [attr.aria-label]="'a11y.mainNavigation' | transloco"
          class="flex flex-col divide-y divide-line"
        >
          <a
            routerLink="/clubes"
            (click)="mobileMenuOpen.set(false)"
            class="flex min-h-[3rem] items-center text-tab text-ink no-underline hover:text-court"
          >
            {{ 'nav.clubs' | transloco }}
          </a>
          @if (session.loaded()) {
            @if (session.memberships().length > 0) {
              <a
                routerLink="/admin"
                (click)="mobileMenuOpen.set(false)"
                class="flex min-h-[3rem] items-center text-tab text-ink no-underline hover:text-court"
              >
                {{ 'nav.admin' | transloco }}
              </a>
            }
            @if (session.authenticated()) {
              <a
                routerLink="/mi-cuenta"
                (click)="mobileMenuOpen.set(false)"
                class="flex min-h-[3rem] items-center text-tab text-ink no-underline hover:text-court"
              >
                {{ 'nav.account' | transloco }}
              </a>
            } @else {
              <a
                routerLink="/ingresar"
                (click)="mobileMenuOpen.set(false)"
                class="flex min-h-[3rem] items-center text-tab text-ink no-underline hover:text-court"
              >
                {{ 'nav.signIn' | transloco }}
              </a>
            }
          }
        </nav>
      </app-drawer>
    </div>
  `,
})
export class PlayerLayoutComponent {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly session = inject(SessionService);
  protected readonly layout = inject(PlayerLayoutService);
  protected readonly mobileMenuOpen = signal(false);

  private readonly mainContent = viewChild<ElementRef<HTMLElement>>('mainContent');

  constructor() {
    const view = this.document.defaultView;
    if (view && typeof view.matchMedia === 'function') {
      const mql = view.matchMedia('(min-width: 700px)');
      this.layout.setNarrowSplitViewport(!mql.matches);
      const onChange = (event: MediaQueryListEvent) => {
        this.layout.setNarrowSplitViewport(!event.matches);
      };
      mql.addEventListener('change', onChange);
      this.destroyRef.onDestroy(() => {
        mql.removeEventListener('change', onChange);
        this.layout.setNarrowSplitViewport(false);
      });
    } else {
      this.layout.setNarrowSplitViewport(false);
    }
  }

  protected readonly isSplit = computed(() => this.layout.splitHero() !== null);
  protected readonly isCourtHeader = computed(() => this.layout.headerTone() === 'court');
  protected readonly langToggleSurface = computed<LanguageToggleSurface>(() =>
    this.isCourtHeader() ? 'hero' : 'light',
  );

  protected readonly navLinkClass = computed(() =>
    this.isCourtHeader()
      ? 'inline-flex min-h-[2.75rem] items-center px-3.5 text-small font-bold text-surface no-underline transition-colors duration-[var(--motion-fast)] hover:bg-court-strong'
      : 'inline-flex min-h-[2.75rem] items-center px-3.5 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken',
  );

  protected readonly mobileMenuButtonClass = computed(() =>
    this.isCourtHeader()
      ? 'inline-flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center border-2 border-surface bg-court text-surface transition-colors duration-[var(--motion-fast)] hover:bg-court-strong md:hidden'
      : 'inline-flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center border-2 border-ink bg-surface text-ink transition-colors duration-[var(--motion-fast)] hover:bg-taken md:hidden',
  );

  protected skipToMain(event: Event): void {
    event.preventDefault();
    const target = this.mainContent()?.nativeElement;
    if (target) {
      target.focus();
      target.scrollIntoView?.({ block: 'start' });
    }
  }
}
