import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { clubOwnerGuard } from '../../../core/guards/club-owner.guard';
import { PlaceholderPageComponent } from '../../../shared/ui/placeholder-page/placeholder-page.component';
import { AdminSettingsClubPageComponent } from './admin-settings-club-page.component';
import { AdminSettingsPricesPageComponent } from './admin-settings-prices-page.component';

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
      },
      {
        path: 'canchas',
        title: 'admin-settings:courts.title',
        component: PlaceholderPageComponent,
        data: { headingKey: 'admin-settings.courts.heading' },
      },
      {
        path: 'horarios',
        title: 'admin-settings:hours.title',
        component: PlaceholderPageComponent,
        data: { headingKey: 'admin-settings.hours.heading' },
      },
      {
        path: 'precios',
        title: 'admin-settings:prices.title',
        component: AdminSettingsPricesPageComponent,
      },
      {
        path: 'equipo',
        canActivate: [clubOwnerGuard],
        title: 'admin-settings:team.title',
        component: PlaceholderPageComponent,
        data: { headingKey: 'admin-settings.team.heading' },
      },
    ],
  },
];
