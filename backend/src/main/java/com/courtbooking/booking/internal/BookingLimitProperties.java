package com.courtbooking.booking.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * Validated rate limits for the booking module. Defaults match the specs; only the
 * {@code dev} profile raises per-IP limits on a development machine.
 */
@Validated
@ConfigurationProperties("app.bookings.limits")
record BookingLimitProperties(
        @Min(1) @DefaultValue("2") int liveHoldsPerEmail,
        @Min(1) @DefaultValue("10") int liveHoldsPerIp,
        @Min(1) @DefaultValue("10") int attemptsPerIpPerTenMinutes,
        @Valid @DefaultValue Link link) {

    record Link(
            @Min(1) @DefaultValue("3") int perBookingPerHour,
            @Min(1) @DefaultValue("20") int perIpPerHour) {
    }
}
