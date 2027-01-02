import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { email as emailRule, form, FormField, FormRoot, required } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Api } from '../../../api/api';
import { adminAddMember } from '../../../api/fn/admin-club/admin-add-member';
import { adminListMembers } from '../../../api/fn/admin-club/admin-list-members';
import { adminRemoveMember } from '../../../api/fn/admin-club/admin-remove-member';
import { ClubRole } from '../../../api/models/club-role';
import { Member } from '../../../api/models/member';
import { LocaleService } from '../../../core/i18n/locale.service';
import { SessionService } from '../../../core/session/session.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  ButtonComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  InputDirective,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  StatusTagComponent,
} from '../../../shared/ui';
import { AdminSettingsLeaveDialogComponent } from './admin-settings-leave-dialog.component';
import { UnsavedChangesGuardTarget } from './admin-settings-unsaved.guard';
import {
  focusAfterRender,
  focusFirstInvalidControl,
  observeClubId,
  resolveSettingsErrorMessage,
  SettingsServerError,
  toSettingsServerError,
} from './admin-settings.utils';

type LoadState = 'loading' | 'success' | 'error';

interface AddMemberFormModel {
  readonly email: string;
}

@Component({
  selector: 'app-admin-settings-team-page',
  imports: [
    FormField,
    FormRoot,
    TranslocoPipe,
    ButtonComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldComponent,
    InputDirective,
    SelectComponent,
    SkeletonComponent,
    StatusTagComponent,
    AdminSettingsLeaveDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-1 flex-col',
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  template: `
    <div class="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
      <section class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6">
        <div class="flex flex-col gap-1">
          <h1 class="text-title break-words text-ink">
            {{ 'admin-settings.team.heading' | transloco }}
          </h1>
          <p class="text-small break-words text-muted">
            {{ 'admin-settings.team.subtitle' | transloco }}
          </p>
        </div>
      </section>

      @if (state() === 'loading') {
        <section
          class="flex flex-col gap-4 rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          [attr.aria-label]="'a11y.loading' | transloco"
          aria-busy="true"
        >
          <app-skeleton height="1.5rem" width="12rem" />
          <app-skeleton height="3.5rem" />
          <app-skeleton height="3.5rem" />
        </section>
      } @else if (state() === 'error') {
        <app-error-state
          [title]="'admin-settings.team.errorTitle' | transloco"
          [message]="loadErrorMessage()"
          (retry)="reload()"
        />
      } @else {
        <section
          #addMemberSection
          class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          data-testid="team-add-panel"
        >
          <h2 class="text-lead text-ink">
            {{ 'admin-settings.team.addHeading' | transloco }}
          </h2>

          @if (addBannerMessage()) {
            <div
              role="alert"
              class="mt-4 rounded-[var(--radius-ui)] border-2 border-danger bg-surface px-4 py-3 text-small font-semibold text-danger"
              data-testid="team-add-error"
            >
              {{ addBannerMessage() }}
            </div>
          }

          <form [formRoot]="addForm" novalidate class="mt-4 grid grid-cols-1 gap-4 md:grid-cols-12">
            <div class="md:col-span-6">
              <app-field
                [label]="'admin-settings.team.fields.email' | transloco"
                [required]="true"
                [error]="emailError()"
                [help]="'admin-settings.team.fields.emailHelp' | transloco"
              >
                <input
                  appInput
                  type="email"
                  inputmode="email"
                  autocomplete="off"
                  [placeholder]="'admin-settings.team.fields.emailPlaceholder' | transloco"
                  [formField]="addForm.email"
                  (input)="clearEmailServerError()"
                  data-testid="team-email-input"
                />
              </app-field>
            </div>

            <div class="md:col-span-3">
              <app-field
                [label]="'admin-settings.team.fields.role' | transloco"
                [required]="true"
              >
                <app-select
                  [options]="roleOptions()"
                  [value]="selectedRole()"
                  (valueChange)="onRoleChange($event)"
                  data-testid="team-role-select"
                />
              </app-field>
            </div>

            <div class="flex items-start md:col-span-3 md:pt-6">
              <app-button
                variant="primary"
                type="submit"
                [fullWidth]="true"
                [busy]="adding()"
                data-testid="team-add-btn"
              >
                {{
                  (adding()
                    ? 'admin-settings.team.adding'
                    : 'admin-settings.team.addSubmit'
                  ) | transloco
                }}
              </app-button>
            </div>
          </form>
        </section>

        <section
          class="rounded-[var(--radius-ui)] border border-line bg-surface p-4 sm:p-6"
          data-testid="team-list-panel"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2 pb-4">
            <h2 class="text-lead text-ink">
              {{ 'admin-settings.team.listHeading' | transloco }}
            </h2>
            <span class="text-small text-muted tabular-nums">
              @if (members().length === 1) {
                {{ 'admin-settings.team.countOne' | transloco }}
              } @else {
                {{ 'admin-settings.team.count' | transloco: { count: members().length } }}
              }
            </span>
          </div>

          @if (members().length === 0) {
            <app-empty-state
              [showPlan]="false"
              [headingLevel]="3"
              [title]="'admin-settings.team.emptyTitle' | transloco"
              [description]="'admin-settings.team.emptyDescription' | transloco"
            />
          } @else {
            <ul class="flex flex-col divide-y divide-line" data-testid="team-list">
              @for (member of members(); track member.userId) {
                <li
                  class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  [attr.data-testid]="'team-member-row-' + member.userId"
                >
                  <div class="min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-body font-bold break-words text-ink">
                        {{ member.fullName }}
                      </span>
                      <app-status-tag
                        [tone]="member.role === 'OWNER' ? 'info' : 'neutral'"
                        [label]="'admin.roles.' + member.role | transloco"
                      />
                    </div>
                    <p class="text-small break-all text-muted">{{ member.email }}</p>
                  </div>

                  <div class="shrink-0">
                    <app-button
                      variant="quiet"
                      size="sm"
                      [attr.data-testid]="'remove-member-' + member.userId"
                      (click)="requestRemove(member)"
                    >
                      {{ 'admin-settings.team.remove' | transloco }}
                    </app-button>
                  </div>
                </li>
              }
            </ul>
          }
        </section>
      }

      <app-dialog
        [open]="removeTarget() !== null"
        (openChange)="onRemoveDialogOpenChange($event)"
        [title]="'admin-settings.team.removeDialog.title' | transloco"
        [description]="'admin-settings.team.removeDialog.description' | transloco"
        size="sm"
      >
        @if (removeTarget(); as target) {
          <div class="space-y-3 text-body text-ink">
            <p>
              {{
                'admin-settings.team.removeDialog.body'
                  | transloco: { name: target.fullName, email: target.email }
              }}
            </p>

            @if (isRemovingSelf()) {
              <div
                role="alert"
                class="rounded-[var(--radius-ui)] border border-warn bg-held px-3 py-2 text-small font-semibold text-warn"
                data-testid="team-remove-self-warning"
              >
                {{ 'admin-settings.team.removeDialog.selfWarning' | transloco }}
              </div>
            }

            @if (removeErrorMessage()) {
              <div
                role="alert"
                class="rounded-[var(--radius-ui)] border-2 border-danger bg-surface px-3 py-2 text-small font-semibold text-danger"
                data-testid="team-remove-error"
              >
                {{ removeErrorMessage() }}
              </div>
            }
          </div>
        }

        <div dialog-footer class="flex flex-wrap justify-end gap-2">
          <app-button variant="secondary" size="sm" (click)="cancelRemove()">
            {{ 'ui.cancel' | transloco }}
          </app-button>
          <app-button
            variant="danger"
            size="sm"
            [busy]="removing()"
            data-testid="confirm-remove-member-btn"
            (click)="confirmRemove()"
          >
            {{
              (removing()
                ? 'admin-settings.team.removeDialog.removing'
                : 'admin-settings.team.removeDialog.confirm'
              ) | transloco
            }}
          </app-button>
        </div>
      </app-dialog>

      <app-admin-settings-leave-dialog #leaveDialog />
    </div>
  `,
})
export class AdminSettingsTeamPageComponent implements UnsavedChangesGuardTarget {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(LocaleService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly addMemberSection = viewChild<ElementRef<HTMLElement>>('addMemberSection');
  private readonly leaveDialog = viewChild.required<AdminSettingsLeaveDialogComponent>('leaveDialog');

  private loadSeq = 0;
  private readonly clubId = signal('');
  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal<SettingsServerError | null>(null);
  protected readonly members = signal<readonly Member[]>([]);

  protected readonly formModel = signal<AddMemberFormModel>({ email: '' });
  protected readonly selectedRole = signal<ClubRole>('STAFF');
  protected readonly attempted = signal(false);
  protected readonly adding = signal(false);
  protected readonly addError = signal<SettingsServerError | null>(null);
  protected readonly emailServerCode = signal<'USER_NOT_FOUND' | 'CONFLICT' | null>(null);

  protected readonly removeTarget = signal<Member | null>(null);
  protected readonly removing = signal(false);
  protected readonly removeError = signal<SettingsServerError | null>(null);

  protected readonly addForm = form(
    this.formModel,
    (path) => {
      required(path.email);
      emailRule(path.email);
    },
    {
      submission: {
        action: async () => {
          await this.submitAdd();
        },
        onInvalid: () => {
          this.attempted.set(true);
          focusFirstInvalidControl(this.addMemberSection()?.nativeElement);
        },
      },
    },
  );

  protected readonly loadErrorMessage = computed(() =>
    resolveSettingsErrorMessage(this.loadError(), this.transloco, this.locale.lang()),
  );

  protected readonly addBannerMessage = computed(() => {
    const err = this.addError();
    if (!err || err.code === 'USER_NOT_FOUND' || err.code === 'CONFLICT') {
      return '';
    }
    return resolveSettingsErrorMessage(err, this.transloco, this.locale.lang());
  });

  protected readonly emailError = computed(() => {
    const lang = this.locale.lang();
    const serverCode = this.emailServerCode();
    if (serverCode === 'USER_NOT_FOUND') {
      return this.transloco.translate('admin-settings.team.validation.userNotFound', {}, lang);
    }
    if (serverCode === 'CONFLICT') {
      return this.transloco.translate('admin-settings.team.validation.alreadyMember', {}, lang);
    }
    const field = this.addForm.email();
    const trimmed = this.formModel().email.trim();
    if (!trimmed) {
      return this.attempted()
        ? this.transloco.translate('admin-settings.team.validation.emailRequired', {}, lang)
        : '';
    }
    if ((field.touched() || this.attempted()) && field.errors().some((e) => e.kind === 'email')) {
      return this.transloco.translate('admin-settings.team.validation.emailInvalid', {}, lang);
    }
    return '';
  });

  protected readonly isRemovingSelf = computed(() => {
    const target = this.removeTarget();
    const currentUser = this.session.user();
    return Boolean(target && currentUser && target.userId === currentUser.id);
  });

  protected readonly removeErrorMessage = computed(() => {
    const err = this.removeError();
    if (!err) {
      return '';
    }
    const lang = this.locale.lang();
    if (err.code === 'LAST_OWNER') {
      return this.transloco.translate('admin-settings.team.removeDialog.lastOwnerError', {}, lang);
    }
    return resolveSettingsErrorMessage(err, this.transloco, lang);
  });

  protected readonly roleOptions = computed<readonly SelectOption<ClubRole>[]>(() => {
    const lang = this.locale.lang();
    return [
      { value: 'STAFF', label: this.transloco.translate('admin.roles.STAFF', {}, lang) },
      { value: 'OWNER', label: this.transloco.translate('admin.roles.OWNER', {}, lang) },
    ];
  });

  constructor() {
    observeClubId(this.route)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((nextClubId) => {
        if (!nextClubId) {
          return;
        }
        const changed = nextClubId !== this.clubId();
        this.clubId.set(nextClubId);
        if (changed) {
          void this.loadMembers(nextClubId);
        }
      });
  }

  hasUnsavedChanges(): boolean {
    return this.formModel().email.trim().length > 0;
  }

  confirmLeave(): Promise<boolean> {
    return this.leaveDialog().confirm();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  protected reload(): void {
    const id = this.clubId();
    if (id) {
      void this.loadMembers(id);
    }
  }

  protected onRoleChange(role: ClubRole | null): void {
    if (role) {
      this.selectedRole.set(role);
    }
  }

  protected clearEmailServerError(): void {
    if (this.emailServerCode() !== null) {
      this.emailServerCode.set(null);
    }
  }

  protected requestRemove(member: Member): void {
    this.removeError.set(null);
    this.removeTarget.set(member);
  }

  protected cancelRemove(): void {
    if (this.removing()) {
      return;
    }
    this.removeTarget.set(null);
    this.removeError.set(null);
  }

  protected onRemoveDialogOpenChange(open: boolean): void {
    if (!open) {
      this.cancelRemove();
    }
  }

  protected async confirmRemove(): Promise<void> {
    const target = this.removeTarget();
    const id = this.clubId();
    if (!target || !id || this.removing()) {
      return;
    }

    const previousList = this.members();
    const removedIdx = previousList.findIndex((m) => m.userId === target.userId);
    const wasSelf = this.isRemovingSelf();

    this.removing.set(true);
    this.removeError.set(null);
    try {
      await this.api.invoke(adminRemoveMember, { clubId: id, userId: target.userId });
      const nextList = previousList.filter((m) => m.userId !== target.userId);
      this.members.set(nextList);
      this.removeTarget.set(null);
      this.toast.success(
        this.transloco.translate('admin-settings.team.toasts.removed', {}, this.locale.lang()),
      );
      if (wasSelf) {
        await this.session.load();
        await this.router.navigate(['/admin']);
        return;
      }
      focusAfterRender(this.injector, () => {
        const nextMember = nextList[Math.min(removedIdx, nextList.length - 1)];
        const focusTarget = nextMember
          ? this.hostEl.nativeElement.querySelector<HTMLButtonElement>(
              `[data-testid="remove-member-${nextMember.userId}"] button`,
            )
          : this.hostEl.nativeElement.querySelector<HTMLInputElement>(
              '[data-testid="team-email-input"]',
            );
        focusTarget?.focus();
      });
    } catch (error: unknown) {
      this.removeError.set(toSettingsServerError(error));
    } finally {
      this.removing.set(false);
    }
  }

  private async loadMembers(clubId: string): Promise<void> {
    const seq = ++this.loadSeq;
    this.state.set('loading');
    this.loadError.set(null);
    try {
      const list = await this.api.invoke(adminListMembers, { clubId });
      if (seq !== this.loadSeq) {
        return;
      }
      this.members.set(list);
      this.state.set('success');
    } catch (error: unknown) {
      if (seq !== this.loadSeq) {
        return;
      }
      this.loadError.set(toSettingsServerError(error));
      this.state.set('error');
    }
  }

  private async submitAdd(): Promise<void> {
    this.attempted.set(true);
    const id = this.clubId();
    if (!id || this.adding()) {
      return;
    }

    const emailValue = this.formModel().email.trim();
    if (!emailValue || this.addForm.email().errors().length > 0) {
      focusFirstInvalidControl(this.addMemberSection()?.nativeElement);
      return;
    }

    this.adding.set(true);
    this.addError.set(null);
    this.emailServerCode.set(null);
    try {
      const added = await this.api.invoke(adminAddMember, {
        clubId: id,
        body: { email: emailValue, role: this.selectedRole() },
      });
      this.members.update((list) => [...list, added]);
      this.addForm().reset({ email: '' });
      this.selectedRole.set('STAFF');
      this.attempted.set(false);
      this.toast.success(
        this.transloco.translate('admin-settings.team.toasts.added', {}, this.locale.lang()),
      );
      focusAfterRender(this.injector, () => {
        this.hostEl.nativeElement
          .querySelector<HTMLInputElement>('[data-testid="team-email-input"]')
          ?.focus();
      });
    } catch (error: unknown) {
      const parsed = toSettingsServerError(error);
      this.addError.set(parsed);
      if (parsed.code === 'USER_NOT_FOUND' || parsed.code === 'CONFLICT') {
        this.emailServerCode.set(parsed.code);
        focusFirstInvalidControl(
          this.addMemberSection()?.nativeElement,
          '[data-testid="team-email-input"]',
        );
      }
    } finally {
      this.adding.set(false);
    }
  }
}
