import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { AdminBookingsPageComponent } from './admin-bookings-page.component';

export const ADMIN_BOOKINGS_ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslocoScope('admin-bookings'), provideTranslocoScope('admin-agenda')],
    title: 'admin-bookings:title',
    component: AdminBookingsPageComponent,
  },
];
