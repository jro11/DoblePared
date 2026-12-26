import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { BookingCheckoutPageComponent } from './booking-checkout-page.component';
import { BookingDetailPageComponent } from './booking-detail-page.component';
import { BookingStatusPageComponent } from './booking-status-page.component';

export const BOOKING_ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslocoScope('booking')],
    children: [
      {
        path: 'reservar',
        title: 'booking:checkout.title',
        component: BookingCheckoutPageComponent,
      },
      {
        path: 'reserva/:reference/estado',
        title: 'booking:status.title',
        component: BookingStatusPageComponent,
      },
      {
        path: 'reserva/:reference',
        title: 'booking:detail.title',
        component: BookingDetailPageComponent,
      },
    ],
  },
];
