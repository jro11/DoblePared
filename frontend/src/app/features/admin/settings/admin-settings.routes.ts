import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { clubOwnerGuard } from '../../../core/guards/club-owner.guard';
import { AdminSettingsClubPageComponent } from './admin-settings-club-page.component';
import { AdminSettingsCourtsPageComponent } from './admin-settings-courts-page.component';
import { AdminSettingsHoursPageComponent } from './admin-settings-hours-page.component';
import { AdminSettingsPricesPageComponent } from './admin-settings-prices-page.component';
import { AdminSettingsTeamPageComponent } from './admin-settings-team-page.component';
import { adminSettingsUnsavedGuard } from './admin-settings-unsaved.guard';

export const ADMIN_SETTINGS_ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslocoScope('admin-settings')],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'club',
      },
      {
        path: 'club',
        title: 'admin-settings:club.title',
        component: AdminSettingsClubPageComponent,
        canDeactivate: [adminSettingsUnsavedGuard],
      },
      {
        path: 'canchas',
        title: 'admin-settings:courts.title',
        component: AdminSettingsCourtsPageComponent,
        canDeactivate: [adminSettingsUnsavedGuard],
      },
      {
        path: 'horarios',
        title: 'admin-settings:hours.title',
        component: AdminSettingsHoursPageComponent,
        canDeactivate: [adminSettingsUnsavedGuard],
      },
      {
        path: 'precios',
        title: 'admin-settings:prices.title',
        component: AdminSettingsPricesPageComponent,
        canDeactivate: [adminSettingsUnsavedGuard],
      },
      {
        path: 'equipo',
        canActivate: [clubOwnerGuard],
        title: 'admin-settings:team.title',
        component: AdminSettingsTeamPageComponent,
        canDeactivate: [adminSettingsUnsavedGuard],
      },
    ],
  },
];
