import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { ChangeDetectionStrategy, Component, Injectable, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import {
  provideTransloco,
  provideTranslocoScope,
  Translation,
  TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { firstValueFrom, Observable, of } from 'rxjs';
import adminSettingsEs from '../../../../../public/i18n/admin-settings/es.json';
import commonEs from '../../../../../public/i18n/common/es.json';
import { AdminSettingsLeaveDialogComponent } from './admin-settings-leave-dialog.component';
import {
  adminSettingsUnsavedGuard,
  UnsavedChangesGuardTarget,
} from './admin-settings-unsaved.guard';

@Injectable()
class GuardI18nLoader implements TranslocoLoader {
  getTranslation(path: string): Observable<Translation> {
    if (path === 'admin-settings/es') {
      return of(adminSettingsEs as unknown as Translation);
    }
    return of(commonEs as unknown as Translation);
  }
}

@Component({
  imports: [AdminSettingsLeaveDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p>Form route</p>
    <app-admin-settings-leave-dialog #leaveDialog />
  `,
})
class DirtyFormHostComponent implements UnsavedChangesGuardTarget {
  readonly dirty = signal(false);
  private readonly leaveDialog = viewChild.required<AdminSettingsLeaveDialogComponent>('leaveDialog');

  hasUnsavedChanges(): boolean {
    return this.dirty();
  }

  confirmLeave(): Promise<boolean> {
    return this.leaveDialog().confirm();
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Other route</p>`,
})
class OtherRouteComponent {}

@Component({
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<router-outlet />`,
})
class ShellComponent {}

describe('AC-08-06 adminSettingsUnsavedGuard', () => {
  it('AC-08-06 asks before leaving via navigation or back when dirty, stays on cancel, leaves on confirm, and skips when clean', async () => {
    await TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [
        provideLocationMocks(),
        provideRouter([
          { path: 'other', component: OtherRouteComponent },
          {
            path: 'form',
            component: DirtyFormHostComponent,
            canDeactivate: [adminSettingsUnsavedGuard],
          },
        ]),
        provideTransloco({
          config: {
            availableLangs: ['es'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
            scopes: { keepCasing: true },
          },
          loader: GuardI18nLoader,
        }),
        provideTranslocoScope('admin-settings'),
      ],
    }).compileComponents();

    const transloco = TestBed.inject(TranslocoService);
    await firstValueFrom(transloco.load('es'));
    await firstValueFrom(transloco.load('admin-settings/es'));

    const router = TestBed.inject(Router);
    const location = TestBed.inject(Location);
    const fixture = TestBed.createComponent(ShellComponent);
    router.initialNavigation();

    await router.navigateByUrl('/other');
    await router.navigateByUrl('/form');
    await fixture.whenStable();
    fixture.detectChanges();

    const formComp = fixture.debugElement.query(By.directive(DirtyFormHostComponent))
      .componentInstance as DirtyFormHostComponent;

    // 1. Clean: navigates away without asking
    expect(await router.navigateByUrl('/other')).toBe(true);
    expect(router.url).toBe('/other');

    // Return to /form and make dirty
    await router.navigateByUrl('/form');
    await fixture.whenStable();
    fixture.detectChanges();
    const dirtyComp = fixture.debugElement.query(By.directive(DirtyFormHostComponent))
      .componentInstance as DirtyFormHostComponent;
    dirtyComp.dirty.set(true);

    // 2. Menu navigation when dirty -> dialog opens, clicking Stay keeps /form
    const navPromise = router.navigateByUrl('/other');
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();

    const stayBtn = fixture.nativeElement.querySelector(
      '[data-testid="unsaved-stay-btn"] button',
    ) as HTMLButtonElement | null;
    expect(stayBtn).not.toBeNull();
    stayBtn!.click();
    fixture.detectChanges();

    expect(await navPromise).toBe(false);
    expect(router.url).toBe('/form');

    // 3. Browser back when dirty -> dialog opens, clicking Leave navigates back to /other
    location.back();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();

    const leaveBtn = fixture.nativeElement.querySelector(
      '[data-testid="unsaved-leave-btn"] button',
    ) as HTMLButtonElement | null;
    expect(leaveBtn).not.toBeNull();
    leaveBtn!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe('/other');
    expect(formComp).toBeTruthy();
  });
});
