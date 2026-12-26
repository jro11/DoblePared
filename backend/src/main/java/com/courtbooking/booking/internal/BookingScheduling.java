package com.courtbooking.booking.internal;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Apart from the jobs, so turning those off does not turn off every scheduled method. */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
class BookingScheduling {
}
