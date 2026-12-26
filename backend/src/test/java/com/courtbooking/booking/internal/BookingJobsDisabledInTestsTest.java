package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.DobleParedApplication;
import com.courtbooking.testing.IntegrationTest;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.scheduling.config.ScheduledTaskHolder;

/** Verifies the booking jobs switch: off in tests, on by default in the real application. */
class BookingJobsDisabledInTestsTest extends IntegrationTest {

    @Autowired
    private ApplicationContext context;

    @Autowired
    private ScheduledTaskHolder scheduled;

    @Test
    void bookingJobsAreOffInTestsByDefault() {
        assertThat(context.getBeansOfType(BookingJobs.class)).isEmpty();
        assertThat(scheduled.getScheduledTasks())
                .extracting(task -> task.getTask().toString())
                .doesNotContain(BookingJobs.class.getName() + ".expireRunOutHolds",
                        BookingJobs.class.getName() + ".completeEndedBookings");
    }

    @Test
    void outsideTestsBothBookingJobsAreOnByDefault() {
        try (ConfigurableApplicationContext app = startWithoutTestProfile()) {
            assertThat(app.getBeansOfType(BookingJobs.class)).hasSize(1);
            assertThat(app.getBean(ScheduledTaskHolder.class).getScheduledTasks())
                    .extracting(task -> task.getTask().toString())
                    .contains(BookingJobs.class.getName() + ".expireRunOutHolds",
                            BookingJobs.class.getName() + ".completeEndedBookings");
        }
    }

    private static ConfigurableApplicationContext startWithoutTestProfile() {
        Map<String, String> variables = new LinkedHashMap<>();
        variables.put("spring.profiles.active", "prod");
        variables.put("spring.datasource.url", POSTGRES.getJdbcUrl());
        variables.put("spring.datasource.username", POSTGRES.getUsername());
        variables.put("spring.datasource.password", POSTGRES.getPassword());
        variables.put("APP_BASE_URL", "https://doblepared.example");
        variables.put("APP_MANAGE_TOKEN_SECRET", "a-secret-of-at-least-32-characters");
        variables.put("APP_PAYMENTS_PROVIDER", "fake");
        variables.put("APP_DEMO_ENABLED", "true");
        variables.put("APP_MAIL_FROM", "no-reply@doblepared.example");
        variables.put("spring.mail.host", "localhost");
        variables.put("BACKEND_PORT", "0");
        variables.put("app.payments.jobs.enabled", "false");

        SpringApplication application = new SpringApplication(DobleParedApplication.class);
        StandardEnvironment environment = new StandardEnvironment();
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        application.setEnvironment(environment);
        return application.run(variables.entrySet().stream()
                .map(entry -> "--" + entry.getKey() + "=" + entry.getValue())
                .toArray(String[]::new));
    }
}
