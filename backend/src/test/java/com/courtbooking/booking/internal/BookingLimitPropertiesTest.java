package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.context.ConfigurationPropertiesAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.validation.autoconfigure.ValidationAutoConfiguration;
import org.springframework.context.annotation.Configuration;

class BookingLimitPropertiesTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(
                    ConfigurationPropertiesAutoConfiguration.class,
                    ValidationAutoConfiguration.class))
            .withUserConfiguration(Config.class);

    @Test
    void defaultsMatchSpec03() {
        runner.run(context -> {
            assertThat(context).hasSingleBean(BookingLimitProperties.class);
            BookingLimitProperties properties = context.getBean(BookingLimitProperties.class);
            assertThat(properties.link().perBookingPerHour()).isEqualTo(3);
            assertThat(properties.link().perIpPerHour()).isEqualTo(20);
        });
    }

    @Test
    void rejectsNonPositiveLimits() {
        runner.withPropertyValues("app.bookings.limits.link.per-booking-per-hour=0")
                .run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues("app.bookings.limits.link.per-ip-per-hour=-1")
                .run(context -> assertThat(context).hasFailed());
    }

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties(BookingLimitProperties.class)
    static class Config {
    }
}
