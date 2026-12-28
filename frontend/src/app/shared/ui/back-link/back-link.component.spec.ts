import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BackLinkComponent, parseInternalLink } from './back-link.component';

@Component({
  imports: [BackLinkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-back-link
      label="Horarios"
      [to]="['/c', 'club-demo']"
      [queryParams]="{ dia: '2027-01-10', deporte: 'padel' }"
    />
  `,
})
class BackLinkHostComponent {}

@Component({ template: 'club stub' })
class ClubStubComponent {}

describe('BackLinkComponent', () => {
  it('renders a real native link with accessible name equal to label, decorative arrow, and preserves query params', async () => {
    await TestBed.configureTestingModule({
      imports: [BackLinkHostComponent],
      providers: [provideRouter([{ path: 'c/:slug', component: ClubStubComponent }])],
    }).compileComponents();

    const fixture = TestBed.createComponent(BackLinkHostComponent);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.textContent?.trim()).toBe('Horarios');
    expect(link.getAttribute('href')).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(link.className).toContain('min-h-[2.75rem]');
    expect(link.className).toContain('max-w-full');

    link.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/c/club-demo?dia=2027-01-10&deporte=padel');
  });

  it('parseInternalLink preserves path, query params, and fragment cleanly', () => {
    expect(parseInternalLink('/c/club-demo?dia=2027-01-10&deporte=futbol5#hora-19')).toEqual({
      path: '/c/club-demo',
      queryParams: { dia: '2027-01-10', deporte: 'futbol5' },
      fragment: 'hora-19',
    });
    expect(parseInternalLink('/')).toEqual({
      path: '/',
      queryParams: null,
      fragment: undefined,
    });
  });
});
