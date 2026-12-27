import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Params, RouterLink } from '@angular/router';

export interface ParsedInternalLink {
  readonly path: string;
  readonly queryParams: Params | null;
  readonly fragment: string | undefined;
}

const PLACEHOLDER_ORIGIN = 'https://doblepared.invalid';

/**
 * Splits a sanitized internal URL (e.g. `/c/club-demo?dia=2027-01-10#hora-19`) into
 * `routerLink`, `queryParams`, and `fragment` so `<a>` keeps a clean native `href`.
 */
export function parseInternalLink(rawUrl: string): ParsedInternalLink {
  try {
    const parsed = new URL(rawUrl, PLACEHOLDER_ORIGIN);
    const query: Record<string, string | string[]> = {};
    let hasQuery = false;
    for (const key of new Set(parsed.searchParams.keys())) {
      const values = parsed.searchParams.getAll(key);
      query[key] = values.length > 1 ? values : (values[0] ?? '');
      hasQuery = true;
    }
    const hash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash;
    return {
      path: parsed.pathname || '/',
      queryParams: hasQuery ? query : null,
      fragment: hash.length > 0 ? hash : undefined,
    };
  } catch {
    return { path: '/', queryParams: null, fragment: undefined };
  }
}

export type BackLinkSurface = 'light' | 'hero';

/**
 * Shared top-left "Going back" link (spec 07): a real link to a fixed destination,
 * never browser history. The icon is decorative so the accessible name is exactly `label`.
 */
@Component({
  selector: 'app-back-link',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block min-w-0 max-w-full',
  },
  template: `
    <a
      [routerLink]="to()"
      [queryParams]="queryParams()"
      [fragment]="fragment()"
      [replaceUrl]="replaceUrl()"
      class="group inline-flex min-h-[2.75rem] max-w-full items-center gap-2 py-2 text-small font-bold break-words text-ink no-underline transition-colors duration-[var(--motion-fast)]"
      [class.hover:text-court]="surface() === 'light'"
      [class.border-2]="surface() === 'hero'"
      [class.border-ink]="surface() === 'hero'"
      [class.bg-surface]="surface() === 'hero'"
      [class.px-3]="surface() === 'hero'"
      [class.hover:bg-taken]="surface() === 'hero'"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        class="h-4 w-4 shrink-0 transition-transform duration-[var(--motion-fast)] group-hover:-translate-x-0.5"
      >
        <path
          d="M10.5 3L5.5 8L10.5 13"
          stroke="currentColor"
          stroke-width="2.25"
          stroke-linecap="square"
          stroke-linejoin="miter"
        />
      </svg>
      <span class="min-w-0 [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">
        {{ label() }}
      </span>
    </a>
  `,
})
export class BackLinkComponent {
  readonly label = input.required<string>();
  readonly to = input.required<string | readonly string[]>();
  readonly queryParams = input<Params | null | undefined>(null);
  readonly fragment = input<string | undefined>(undefined);
  readonly replaceUrl = input(false);
  readonly surface = input<BackLinkSurface>('light');
}
