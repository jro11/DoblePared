import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { AdminAgendaPageComponent } from './admin-agenda-page.component';

export const ADMIN_AGENDA_ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslocoScope('admin-agenda')],
    title: 'admin-agenda:title',
    component: AdminAgendaPageComponent,
  },
];
