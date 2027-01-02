import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import {
  ApplicationInitStatus,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  Injectable,
  provideAppInitializer,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
  RouterOutlet,
} from '@angular/router';
import { provideTransloco, Translation, TranslocoLoader } from '@jsverse/transloco';
import { BehaviorSubject, Observable, of } from 'rxjs';
import commonEs from '../../../../public/i18n/common/es.json';
import { provideApiConfiguration } from '../../api/api-configuration';
import { LocaleService } from '../../core/i18n/locale.service';
import { SessionService } from '../../core/session/session.service';
import { AdminLayoutComponent } from './admin-layout/admin-layout.component';
import { PlayerLayoutComponent } from './player-layout/player-layout.component';
import { PlayerLayoutService } from './player-layout/player-layout.service';

@Component({
  imports: [PlayerLayoutComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #heroTpl>
      <section data-testid="split-hero-content"><h1>Club Demo</h1></section>
    </ng-template>
    <ng-template #backLinkTpl>
      <a href="/clubes" data-testid="club-back-link">Clubes</a>
    </ng-template>
    <app-player-layout />
  `,
})
class SplitLayoutHostComponent {
  readonly heroTpl = viewChild.required<TemplateRef<unknown>>('heroTpl');
  readonly backLinkTpl = viewChild.required<TemplateRef<unknown>>('backLinkTpl');
}

const routedLifecycle = {
  created: 0,
  destroyed: 0,
  instances: [] as RoutedSplitClubComponent[],
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #heroTpl>
      <section data-testid="routed-split-hero"><h1>Routed Club</h1></section>
    </ng-template>
    <p data-testid="routed-club-body">Schedule body</p>
  `,
})
class RoutedSplitClubComponent {
  private readonly layout = inject(PlayerLayoutService);
  private readonly destroyRef = inject(DestroyRef);
  readonly heroTpl = viewChild<TemplateRef<unknown>>('heroTpl');

  constructor() {
    routedLifecycle.created++;
    routedLifecycle.instances.push(this);

    effect(() => {
      const tpl = this.heroTpl();
      if (tpl) {
        this.layout.setSplitHero(tpl);
      }
    });

    this.destroyRef.onDestroy(() => {
      routedLifecycle.destroyed++;
      this.layout.reset();
    });
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p data-testid="other-page-body">Other page</p>`,
})
class RoutedOtherPageComponent {}

@Component({
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<router-outlet />`,
})
class AppShellTestComponent {}

@Injectable()
class CommonEsLoader implements TranslocoLoader {
  getTranslation(): Observable<Translation> {
    return of(commonEs as unknown as Translation);
  }
}

describe('PlayerLayoutComponent and AdminLayoutComponent', () => {
  it('PlayerLayout renders LanguageToggle, footer legal links, and skip link moves focus without losing the route', async () => {
    await TestBed.configureTestingModule({
      imports: [PlayerLayoutComponent],
      providers: [
        provideHttpClient(),
        provideRouter([
          { path: 'mi-cuenta/perfil', children: [] },
          { path: 'clubes', children: [] },
        ]),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: CommonEsLoader,
        }),
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    await router.navigateByUrl('/mi-cuenta/perfil');

    const fixture = TestBed.createComponent(PlayerLayoutComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('app-language-toggle')).not.toBeNull();
    // /dev/ui is never linked from product navigation
    const allNavHrefs = Array.from(el.querySelectorAll('header a, footer a')).map((a) =>
      a.getAttribute('href'),
    );
    expect(allNavHrefs).not.toContain('/dev/ui');
    const footerLinks = Array.from(el.querySelectorAll('footer a')).map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent?.trim(),
    }));
    expect(footerLinks).toContainEqual({ href: '/legal/privacidad', text: 'Privacidad' });
    expect(footerLinks).toContainEqual({ href: '/legal/terminos', text: 'Términos' });
    expect(footerLinks).toContainEqual({
      href: '/arrepentimiento',
      text: 'Botón de arrepentimiento',
    });

    // Skip link prevents default navigation to /#main-content and focuses <main> while preserving URL
    const skipLink = el.querySelector('a.skip-link') as HTMLAnchorElement;
    const main = el.querySelector('main#main-content') as HTMLElement;
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    skipLink.dispatchEvent(clickEvent);

    expect(clickEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(main);
    expect(router.url).toBe('/mi-cuenta/perfil');
  });

  it('renders immediately while /auth/session is pending and does not flash Ingresar before session loads', async () => {
    await TestBed.configureTestingModule({
      imports: [PlayerLayoutComponent],
      providers: [
        provideRouter([]),
        provideApiConfiguration('/api/v1'),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: CommonEsLoader,
        }),
        provideAppInitializer(async () => {
          const locale = inject(LocaleService);
          const session = inject(SessionService);
          await locale.init();
          void session.load().then((loaded) => locale.applySessionLocale(loaded));
        }),
      ],
    }).compileComponents();

    const httpMock = TestBed.inject(HttpTestingController);
    const initStatus = TestBed.inject(ApplicationInitStatus);

    // Startup initializer completes immediately without waiting for /api/v1/auth/session
    await initStatus.donePromise;
    expect(initStatus.done).toBe(true);

    const pendingReq = httpMock.expectOne('/api/v1/auth/session');

    const fixture = TestBed.createComponent(PlayerLayoutComponent);
    await fixture.whenStable();
    const header = (fixture.nativeElement as HTMLElement).querySelector('header') as HTMLElement;
    expect(header.textContent).toContain('Clubes');
    expect(header.textContent).not.toContain('Ingresar');
    expect(header.textContent).not.toContain('Mi cuenta');

    // Once session resolves as authenticated, header shows Mi cuenta directly (never flashed Ingresar)
    pendingReq.flush({
      authenticated: true,
      demo: false,
      user: {
        id: 'u-1',
        email: 'ana@example.com',
        fullName: 'Ana Pérez',
        phone: null,
        locale: 'es',
        emailVerified: true,
      },
      memberships: [],
    });
    await TestBed.inject(SessionService).ensureLoaded();
    await fixture.whenStable();

    expect(header.textContent).toContain('Mi cuenta');
    expect(header.textContent).not.toContain('Ingresar');
    httpMock.verify();
  });

  it('AC-08-03: AdminLayout hides Statistics/Team for STAFF, shows all for OWNER, and skip link keeps URL', async () => {
    const paramMap$ = new BehaviorSubject(convertToParamMap({ clubId: 'club-1' }));

    await TestBed.configureTestingModule({
      imports: [AdminLayoutComponent],
      providers: [
        provideHttpClient(),
        provideRouter([{ path: 'admin/:clubId/agenda', children: [] }]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: paramMap$.value },
          },
        },
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: CommonEsLoader,
        }),
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    await router.navigateByUrl('/admin/club-1/agenda');

    const session = TestBed.inject(SessionService);
    session.setSession({
      authenticated: true,
      demo: false,
      user: {
        id: 'u-1',
        email: 'staff@example.com',
        fullName: 'Sam Staff',
        phone: null,
        locale: 'es',
        emailVerified: true,
      },
      memberships: [
        { clubId: 'club-1', clubSlug: 'club-demo', clubName: 'Club Demo', role: 'STAFF' },
      ],
    });

    const fixture = TestBed.createComponent(AdminLayoutComponent);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const aside = el.querySelector('aside') as HTMLElement;
    expect(aside.textContent).toContain('Agenda');
    expect(aside.textContent).toContain('Reservas');
    expect(aside.textContent).toContain('Turnos fijos');
    expect(aside.textContent).toContain('Solo lectura');
    expect(aside.textContent).not.toContain('Estadísticas');
    expect(aside.textContent).not.toContain('Equipo');

    // Admin skip link focuses <main#admin-main> and preserves URL
    const skipLink = el.querySelector('a.skip-link') as HTMLAnchorElement;
    const main = el.querySelector('main#admin-main') as HTMLElement;
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    skipLink.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(main);
    expect(router.url).toBe('/admin/club-1/agenda');

    session.setSession({
      authenticated: true,
      demo: false,
      user: {
        id: 'u-2',
        email: 'owner@example.com',
        fullName: 'Olivia Owner',
        phone: null,
        locale: 'es',
        emailVerified: true,
      },
      memberships: [
        { clubId: 'club-1', clubSlug: 'club-demo', clubName: 'Club Demo', role: 'OWNER' },
      ],
    });
    await fixture.whenStable();

    expect(aside.textContent).toContain('Estadísticas');
    expect(aside.textContent).toContain('Equipo');
    expect(aside.textContent).not.toContain('Solo lectura');
  });

  it('PlayerLayout supports split club page mode with hero on left and main + footer on right', async () => {
    await TestBed.configureTestingModule({
      imports: [SplitLayoutHostComponent],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: CommonEsLoader,
        }),
      ],
    }).compileComponents();

    const layout = TestBed.inject(PlayerLayoutService);
    const fixture = TestBed.createComponent(SplitLayoutHostComponent);
    await fixture.whenStable();

    layout.setSplitHero(fixture.componentInstance.heroTpl());
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="split-hero-content"]')).not.toBeNull();
    const main = el.querySelector('main#main-content') as HTMLElement;
    const footer = el.querySelector('footer') as HTMLElement;
    expect(main).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(main.parentElement).toBe(footer.parentElement);

    layout.reset();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="split-hero-content"]')).toBeNull();
  });

  it('keeps a single routed component instance alive when splitHero is set, cleared, and restored across routes', async () => {
    routedLifecycle.created = 0;
    routedLifecycle.destroyed = 0;
    routedLifecycle.instances = [];

    await TestBed.configureTestingModule({
      imports: [AppShellTestComponent],
      providers: [
        provideHttpClient(),
        provideRouter([
          {
            path: '',
            component: PlayerLayoutComponent,
            children: [
              { path: 'c/:slug', component: RoutedSplitClubComponent },
              { path: 'other', component: RoutedOtherPageComponent },
            ],
          },
        ]),
        provideTransloco({
          config: {
            availableLangs: ['es', 'en'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: CommonEsLoader,
        }),
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const layout = TestBed.inject(PlayerLayoutService);
    const fixture = TestBed.createComponent(AppShellTestComponent);

    await router.navigateByUrl('/c/club-demo');
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(routedLifecycle.created).toBe(1);
    expect(routedLifecycle.destroyed).toBe(0);
    const firstInstance = routedLifecycle.instances[0];
    expect(el.querySelector('[data-testid="routed-split-hero"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="routed-club-body"]')).not.toBeNull();

    // DOM order stays header -> main -> footer in split mode
    const header = el.querySelector('header') as HTMLElement;
    const main = el.querySelector('main#main-content') as HTMLElement;
    const footer = el.querySelector('footer') as HTMLElement;
    expect(Boolean(header.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );
    expect(Boolean(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );

    // Skip link focuses <main> in split mode
    const skipLink = el.querySelector('a.skip-link') as HTMLAnchorElement;
    skipLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(main);

    // Clearing and re-setting splitHero keeps the exact same routed instance alive
    layout.setSplitHero(null);
    await fixture.whenStable();
    expect(routedLifecycle.created).toBe(1);
    expect(routedLifecycle.destroyed).toBe(0);
    expect(el.querySelector('[data-testid="routed-split-hero"]')).toBeNull();
    expect(el.querySelector('[data-testid="routed-club-body"]')).not.toBeNull();

    layout.setSplitHero(firstInstance.heroTpl() ?? null);
    await fixture.whenStable();
    expect(routedLifecycle.created).toBe(1);
    expect(routedLifecycle.destroyed).toBe(0);
    expect(el.querySelector('[data-testid="routed-split-hero"]')).not.toBeNull();

    // Navigating away restores normal header; returning creates a clean second instance
    await router.navigateByUrl('/other');
    await fixture.whenStable();
    expect(routedLifecycle.destroyed).toBe(1);
    expect(layout.splitHero()).toBeNull();
    expect(el.querySelector('[data-testid="other-page-body"]')).not.toBeNull();

    await router.navigateByUrl('/c/club-demo');
    await fixture.whenStable();
    expect(routedLifecycle.created).toBe(2);
    expect(routedLifecycle.destroyed).toBe(1);
    expect(el.querySelector('[data-testid="routed-split-hero"]')).not.toBeNull();
  });

  it('AC-07-12: renders split back-link in hero overlay below 700px and removes it from hero at 700px+', async () => {
    let matchesDesktop = false;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes('700px') ? matchesDesktop : false,
        media: query,
        addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
          listeners.add(cb);
        },
        removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
          listeners.delete(cb);
        },
      }) as unknown as MediaQueryList) as typeof window.matchMedia;

    try {
      await TestBed.configureTestingModule({
        imports: [SplitLayoutHostComponent],
        providers: [
          provideHttpClient(),
          provideRouter([]),
          provideTransloco({
            config: {
              availableLangs: ['es', 'en'],
              defaultLang: 'es',
              reRenderOnLangChange: true,
            },
            loader: CommonEsLoader,
          }),
        ],
      }).compileComponents();

      const layout = TestBed.inject(PlayerLayoutService);
      const fixture = TestBed.createComponent(SplitLayoutHostComponent);
      await fixture.whenStable();

      layout.setSplitHero(fixture.componentInstance.heroTpl());
      layout.setSplitBackLink(fixture.componentInstance.backLinkTpl());
      await fixture.whenStable();

      const el = fixture.nativeElement as HTMLElement;
      expect(layout.splitBackLinkInHero()).toBe(true);
      expect(el.querySelectorAll('[data-testid="club-back-link"]')).toHaveLength(1);
      expect(el.querySelector('[data-testid="split-hero-back-link"] [data-testid="club-back-link"]')).not.toBeNull();

      // Switch to >= 700px: overlay disappears immediately so only <main>'s link exists
      matchesDesktop = true;
      for (const listener of listeners) {
        listener({ matches: true } as MediaQueryListEvent);
      }
      await fixture.whenStable();

      expect(layout.splitBackLinkInHero()).toBe(false);
      expect(el.querySelector('[data-testid="split-hero-back-link"]')).toBeNull();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('AC-07-12: places the mobile split back-link inside a landmark after the menu button', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList) as typeof window.matchMedia;

    try {
      await TestBed.configureTestingModule({
        imports: [SplitLayoutHostComponent],
        providers: [
          provideHttpClient(),
          provideRouter([]),
          provideTransloco({
            config: {
              availableLangs: ['es', 'en'],
              defaultLang: 'es',
              reRenderOnLangChange: true,
            },
            loader: CommonEsLoader,
          }),
        ],
      }).compileComponents();

      const layout = TestBed.inject(PlayerLayoutService);
      const fixture = TestBed.createComponent(SplitLayoutHostComponent);
      await fixture.whenStable();

      layout.setSplitHero(fixture.componentInstance.heroTpl());
      layout.setSplitBackLink(fixture.componentInstance.backLinkTpl());
      await fixture.whenStable();

      const el = fixture.nativeElement as HTMLElement;
      const backLink = el.querySelector('[data-testid="club-back-link"]') as HTMLElement | null;
      expect(backLink).not.toBeNull();
      expect(
        backLink?.closest(
          'header, nav, main, footer, aside, [role="banner"], [role="navigation"], [role="main"], [role="contentinfo"], [role="complementary"], [role="region"]',
        ),
      ).not.toBeNull();

      const menuButton = el.querySelector('header button[aria-expanded]') as HTMLElement;
      expect(menuButton).not.toBeNull();
      expect(
        Boolean(menuButton.compareDocumentPosition(backLink!) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it.each([
    {
      role: 'OWNER' as const,
      expectedPaths: [
        '/admin/club-1/agenda',
        '/admin/club-1/reservas',
        '/admin/club-1/turnos-fijos',
        '/admin/club-1/estadisticas',
        '/admin/club-1/configuracion/club',
        '/admin/club-1/configuracion/canchas',
        '/admin/club-1/configuracion/horarios',
        '/admin/club-1/configuracion/precios',
        '/admin/club-1/configuracion/equipo',
      ],
    },
    {
      role: 'STAFF' as const,
      expectedPaths: [
        '/admin/club-1/agenda',
        '/admin/club-1/reservas',
        '/admin/club-1/turnos-fijos',
        '/admin/club-1/configuracion/club',
        '/admin/club-1/configuracion/canchas',
        '/admin/club-1/configuracion/horarios',
        '/admin/club-1/configuracion/precios',
      ],
    },
  ])(
    'AdminLayout desktop and phone menu links navigate to real routes and mark the active link for $role',
    async ({ role, expectedPaths }) => {
      await TestBed.configureTestingModule({
        imports: [AppShellTestComponent],
        providers: [
          provideHttpClient(),
          provideRouter([
            {
              path: 'admin/:clubId',
              component: AdminLayoutComponent,
              children: [
                { path: 'agenda', component: RoutedOtherPageComponent },
                { path: 'reservas', component: RoutedOtherPageComponent },
                { path: 'turnos-fijos', component: RoutedOtherPageComponent },
                { path: 'estadisticas', component: RoutedOtherPageComponent },
                {
                  path: 'configuracion',
                  children: [
                    { path: 'club', component: RoutedOtherPageComponent },
                    { path: 'canchas', component: RoutedOtherPageComponent },
                    { path: 'horarios', component: RoutedOtherPageComponent },
                    { path: 'precios', component: RoutedOtherPageComponent },
                    { path: 'equipo', component: RoutedOtherPageComponent },
                  ],
                },
              ],
            },
            { path: '**', component: RoutedOtherPageComponent },
          ]),
          provideTransloco({
            config: {
              availableLangs: ['es', 'en'],
              defaultLang: 'es',
              reRenderOnLangChange: true,
            },
            loader: CommonEsLoader,
          }),
        ],
      }).compileComponents();

      const session = TestBed.inject(SessionService);
      session.setSession({
        authenticated: true,
        demo: false,
        user: {
          id: 'u-1',
          email: role === 'OWNER' ? 'owner@example.com' : 'staff@example.com',
          fullName: 'Admin User',
          phone: null,
          locale: 'es',
          emailVerified: true,
        },
        memberships: [
          { clubId: 'club-1', clubSlug: 'club-demo', clubName: 'Club Demo', role },
        ],
      });

      const router = TestBed.inject(Router);
      const fixture = TestBed.createComponent(AppShellTestComponent);
      await router.navigateByUrl('/admin/club-1/agenda');
      await fixture.whenStable();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;

      // Desktop sidebar links
      const desktopLinks = Array.from(el.querySelectorAll('aside nav a')) as HTMLAnchorElement[];
      expect(desktopLinks).toHaveLength(expectedPaths.length);

      for (let i = 0; i < expectedPaths.length; i += 1) {
        const link = desktopLinks[i];
        link.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(router.url).toBe(expectedPaths[i]);
        expect(link.classList.contains('bg-ink')).toBe(true);
        expect(link.classList.contains('text-surface')).toBe(true);
      }

      // Phone drawer links
      const menuBtn = el.querySelector('header button[aria-expanded]') as HTMLButtonElement;
      for (let i = 0; i < expectedPaths.length; i += 1) {
        menuBtn.click();
        await fixture.whenStable();
        fixture.detectChanges();

        const drawerLinks = Array.from(
          el.querySelectorAll('app-drawer nav a[href^="/admin/club-1/"]'),
        ) as HTMLAnchorElement[];
        expect(drawerLinks).toHaveLength(expectedPaths.length);

        drawerLinks[i].click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(router.url).toBe(expectedPaths[i]);

        // Reopen to confirm active state on the drawer link too
        menuBtn.click();
        await fixture.whenStable();
        fixture.detectChanges();
        const reopenedDrawerLinks = Array.from(
          el.querySelectorAll('app-drawer nav a[href^="/admin/club-1/"]'),
        ) as HTMLAnchorElement[];
        expect(reopenedDrawerLinks[i].classList.contains('bg-ink')).toBe(true);
        expect(reopenedDrawerLinks[i].classList.contains('text-surface')).toBe(true);

        // Close drawer via close button
        const closeBtn = el.querySelector('app-drawer button[aria-label]') as HTMLButtonElement;
        closeBtn.click();
        await fixture.whenStable();
        fixture.detectChanges();
      }
    },
  );
});
