import { CanDeactivateFn } from '@angular/router';

export interface UnsavedChangesGuardTarget {
  hasUnsavedChanges(): boolean;
  confirmLeave(): Promise<boolean>;
}

/** AC-08-06: prompts before discarding unsaved form changes when navigating away. */
export const adminSettingsUnsavedGuard: CanDeactivateFn<UnsavedChangesGuardTarget> = (
  component,
) => {
  if (!component || typeof component.hasUnsavedChanges !== 'function') {
    return true;
  }
  if (!component.hasUnsavedChanges()) {
    return true;
  }
  return component.confirmLeave();
};
