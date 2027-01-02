import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ButtonComponent, DialogComponent } from '../../../shared/ui';

@Component({
  selector: 'app-admin-settings-leave-dialog',
  imports: [TranslocoPipe, ButtonComponent, DialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-dialog
      [open]="open()"
      (openChange)="onOpenChange($event)"
      [title]="'admin-settings.unsaved.title' | transloco"
      [description]="'admin-settings.unsaved.description' | transloco"
      size="sm"
    >
      <p class="text-body text-ink">
        {{ 'admin-settings.unsaved.body' | transloco }}
      </p>

      <div dialog-footer class="flex flex-wrap justify-end gap-2">
        <app-button
          variant="secondary"
          size="sm"
          data-testid="unsaved-stay-btn"
          (click)="resolveChoice(false)"
        >
          {{ 'admin-settings.unsaved.stay' | transloco }}
        </app-button>
        <app-button
          variant="danger"
          size="sm"
          data-testid="unsaved-leave-btn"
          (click)="resolveChoice(true)"
        >
          {{ 'admin-settings.unsaved.leave' | transloco }}
        </app-button>
      </div>
    </app-dialog>
  `,
})
export class AdminSettingsLeaveDialogComponent {
  protected readonly open = signal(false);
  private pendingResolve: ((leave: boolean) => void) | null = null;

  confirm(): Promise<boolean> {
    if (this.pendingResolve) {
      this.pendingResolve(false);
      this.pendingResolve = null;
    }
    this.open.set(true);
    return new Promise<boolean>((resolve) => {
      this.pendingResolve = resolve;
    });
  }

  protected onOpenChange(nextOpen: boolean): void {
    if (!nextOpen) {
      this.resolveChoice(false);
    }
  }

  protected resolveChoice(leave: boolean): void {
    this.open.set(false);
    const resolve = this.pendingResolve;
    this.pendingResolve = null;
    resolve?.(leave);
  }
}
