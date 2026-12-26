package com.courtbooking.booking.internal;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** When the maintenance of bookings runs. Turned off by the tests, which call it themselves. */
@Component
@ConditionalOnProperty(name = "app.bookings.jobs.enabled", havingValue = "true", matchIfMissing = true)
class BookingJobs {

    private final BookingMaintenance maintenance;

    BookingJobs(BookingMaintenance maintenance) {
        this.maintenance = maintenance;
    }

    @Scheduled(fixedDelayString = "PT30S", initialDelayString = "PT30S")
    void expireRunOutHolds() {
        maintenance.expireRunOutHolds();
    }

    @Scheduled(fixedDelayString = "PT15M", initialDelayString = "PT15M")
    void completeEndedBookings() {
        maintenance.completeEndedBookings();
    }
}
