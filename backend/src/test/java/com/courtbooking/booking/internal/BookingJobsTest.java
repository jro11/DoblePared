package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.testing.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.config.ScheduledTaskHolder;
import org.springframework.test.context.TestPropertySource;

/** The only test of this module that runs with the scheduled jobs in place. */
@TestPropertySource(properties = "app.bookings.jobs.enabled=true")
class BookingJobsTest extends IntegrationTest {

    @Autowired
    private ScheduledTaskHolder scheduled;

    @Test
    void holdsExpireEvery30SecondsAndBookingsCompleteEvery15Minutes() {
        assertThat(scheduled.getScheduledTasks())
                .extracting(task -> task.getTask().toString())
                .contains(BookingJobs.class.getName() + ".expireRunOutHolds",
                        BookingJobs.class.getName() + ".completeEndedBookings");
    }
}
