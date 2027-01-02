import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { map } from 'rxjs';
import { SessionService } from '../../../core/session/session.service';
import { DrawerComponent } from '../../ui/drawer/drawer.component';
import { LanguageToggleComponent } from '../../ui/language-toggle/language-toggle.component';
import { StatusTagComponent } from '../../ui/status-tag/status-tag.component';

interface AdminNavLink {
  readonly labelKey: string;
  readonly path: string;
  readonly ownerOnly?: boolean;
}

@Component({
  selector: 'app-admin-layout',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    TranslocoPipe,
    LanguageToggleComponent,
    DrawerComponent,
    StatusTagComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div data-theme="admin" class="flex min-h-dvh flex-col bg-bg text-ink">
      <a href="#admin-main" class="skip-link" (click)="skipToMain($event)">
        {{ 'a11y.skipToContent' | transloco }}
      </a>

      <header
        data-focus-surface="dark"
        class="sticky top-0 z-30 border-b border-ink bg-ink text-surface"
      >
        <div
          class="flex min-h-[3.75rem] w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2"
        >
          <div class="flex min-w-0 items-center gap-3">
            <button
              type="button"
              [attr.aria-label]="'a11y.openMenu' | transloco"
              [attr.aria-expanded]="mobileNavOpen()"
              (click)="mobileNavOpen.set(true)"
              class="inline-flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center rounded-[var(--radius-ui)] border border-surface/35 text-surface transition-colors duration-[var(--motion-fast)] hover:bg-court-strong lg:hidden"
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

            <a
              [routerLink]="['/admin', clubId(), 'agenda']"
              class="inline-flex min-h-[2.75rem] min-w-0 items-center gap-2.5 text-surface no-underline"
            >
              <span class="truncate text-brand leading-none text-surface">
                {{ membership()?.clubName ?? ('admin.panelTitle' | transloco) }}
              </span>
            </a>

            @if (membership(); as current) {
              <span
                class="hidden rounded-[var(--radius-ui)] border border-surface/35 px-2 py-0.5 text-small font-semibold text-surface sm:inline-block"
              >
                {{ 'admin.roles.' + current.role | transloco }}
              </span>
            }
          </div>

          <div class="flex shrink-0 flex-wrap items-center gap-2">
            @if (session.memberships().length > 1) {
              <a
                routerLink="/admin"
                class="hidden min-h-[2.75rem] items-center rounded-[var(--radius-ui)] px-3 text-small font-semibold text-surface no-underline hover:bg-court-strong sm:inline-flex"
              >
                {{ 'admin.switchClub' | transloco }}
              </a>
            }

            @if (membership(); as current) {
              <a
                [routerLink]="['/c', current.clubSlug]"
                class="hidden min-h-[2.75rem] items-center rounded-[var(--radius-ui)] px-3 text-small font-semibold text-surface no-underline hover:bg-court-strong md:inline-flex"
              >
                {{ 'admin.viewPublicPage' | transloco }}
              </a>
            }

            <app-language-toggle surface="dark" />
          </div>
        </div>
      </header>

      <div class="flex flex-1">
        <aside
          class="hidden w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex"
          [attr.aria-label]="'a11y.adminNavigation' | transloco"
        >
          <nav class="flex flex-1 flex-col gap-6 p-3">
            <div class="flex flex-col gap-1">
              @for (item of visiblePrimaryLinks(); track item.path) {
                <a
                  [routerLink]="linkCommands(item.path)"
                  routerLinkActive="bg-ink text-surface"
                  class="flex min-h-[2.75rem] items-center rounded-[var(--radius-ui)] px-3 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                >
                  {{ item.labelKey | transloco }}
                </a>
              }
            </div>

            <div class="flex flex-col gap-1 border-t border-line pt-4">
              <div class="flex flex-wrap items-center justify-between gap-2 px-3 pb-1">
                <span class="text-small font-bold text-muted uppercase">
                  {{ 'admin.nav.settings' | transloco }}
                </span>
                @if (!isOwner()) {
                  <app-status-tag tone="neutral" [label]="'admin.readOnly' | transloco" />
                }
              </div>

              @for (item of visibleSettingsLinks(); track item.path) {
                <a
                  [routerLink]="linkCommands(item.path)"
                  routerLinkActive="bg-ink text-surface"
                  class="flex min-h-[2.75rem] items-center rounded-[var(--radius-ui)] px-3 text-small font-bold text-ink no-underline transition-colors duration-[var(--motion-fast)] hover:bg-taken"
                >
                  {{ item.labelKey | transloco }}
                </a>
              }
            </div>
          </nav>
        </aside>

        <main #adminMain id="admin-main" tabindex="-1" class="min-w-0 flex-1 bg-bg focus:outline-none">
          <router-outlet />
        </main>
      </div>

      <app-drawer
        [(open)]="mobileNavOpen"
        [title]="membership()?.clubName ?? ('admin.panelTitle' | transloco)"
        side="left"
      >
        <nav [attr.aria-label]="'a11y.adminNavigation' | transloco" class="flex flex-col gap-6">
          <div class="flex flex-col gap-1">
            @for (item of visiblePrimaryLinks(); track item.path) {
              <a
                [routerLink]="linkCommands(item.path)"
                routerLinkActive="bg-ink text-surface"
                (click)="mobileNavOpen.set(false)"
                class="flex min-h-[2.75rem] items-center rounded-[var(--radius-ui)] px-3 text-body font-bold text-ink no-underline hover:bg-taken"
              >
                {{ item.labelKey | transloco }}
              </a>
            }
          </div>

          <div class="flex flex-col gap-1 border-t border-line pt-4">
            <div class="flex flex-wrap items-center justify-between gap-2 px-3 pb-1">
              <span class="text-small font-bold text-muted uppercase">
                {{ 'admin.nav.settings' | transloco }}
              </span>
              @if (!isOwner()) {
                <app-status-tag tone="neutral" [label]="'admin.readOnly' | transloco" />
              }
            </div>

            @for (item of visibleSettingsLinks(); track item.path) {
              <a
                [routerLink]="linkCommands(item.path)"
                routerLinkActive="bg-ink text-surface"
                (click)="mobileNavOpen.set(false)"
                class="flex min-h-[2.75rem] items-center rounded-[var(--radius-ui)] px-3 text-body font-bold text-ink no-underline hover:bg-taken"
              >
                {{ item.labelKey | transloco }}
              </a>
            }
          </div>

          <div class="flex flex-col gap-1 border-t border-line pt-4">
            @if (session.memberships().length > 1) {
              <a
                routerLink="/admin"
                (click)="mobileNavOpen.set(false)"
                class="flex min-h-[2.75rem] items-center px-3 text-small font-bold text-court underline underline-offset-4"
              >
                {{ 'admin.switchClub' | transloco }}
              </a>
            }
            @if (membership(); as current) {
              <a
                [routerLink]="['/c', current.clubSlug]"
                (click)="mobileNavOpen.set(false)"
                class="flex min-h-[2.75rem] items-center px-3 text-small font-bold text-court underline underline-offset-4"
              >
                {{ 'admin.viewPublicPage' | transloco }}
              </a>
            }
          </div>
        </nav>
      </app-drawer>
    </div>
  `,
})
export class AdminLayoutComponent {
  private readonly route = inject(ActivatedRoute);
  protected readonly session = inject(SessionService);

  protected readonly mobileNavOpen = signal(false);
  private readonly adminMain = viewChild<ElementRef<HTMLElement>>('adminMain');

  protected readonly clubId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('clubId') ?? '')),
    { initialValue: this.route.snapshot.paramMap.get('clubId') ?? '' },
  );

  protected readonly membership = computed(() => this.session.membershipFor(this.clubId()));
  protected readonly isOwner = computed(() => this.session.isOwner(this.clubId()));

  private readonly primaryLinks: readonly AdminNavLink[] = [
    { labelKey: 'admin.nav.agenda', path: 'agenda' },
    { labelKey: 'admin.nav.bookings', path: 'reservas' },
    { labelKey: 'admin.nav.series', path: 'turnos-fijos' },
    { labelKey: 'admin.nav.stats', path: 'estadisticas', ownerOnly: true },
  ];

  private readonly settingsLinks: readonly AdminNavLink[] = [
    { labelKey: 'admin.nav.settingsClub', path: 'configuracion/club' },
    { labelKey: 'admin.nav.settingsCourts', path: 'configuracion/canchas' },
    { labelKey: 'admin.nav.settingsHours', path: 'configuracion/horarios' },
    { labelKey: 'admin.nav.settingsPrices', path: 'configuracion/precios' },
    { labelKey: 'admin.nav.settingsTeam', path: 'configuracion/equipo', ownerOnly: true },
  ];

  protected readonly visiblePrimaryLinks = computed(() =>
    this.primaryLinks.filter((item) => !item.ownerOnly || this.isOwner()),
  );

  protected readonly visibleSettingsLinks = computed(() =>
    this.settingsLinks.filter((item) => !item.ownerOnly || this.isOwner()),
  );

  protected linkCommands(path: string): readonly string[] {
    return ['/admin', this.clubId(), ...path.split('/')];
  }

  protected skipToMain(event: Event): void {
    event.preventDefault();
    const target = this.adminMain()?.nativeElement;
    if (target) {
      target.focus();
      target.scrollIntoView?.({ block: 'start' });
    }
  }
}
