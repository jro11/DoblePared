package com.courtbooking.booking.internal;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.shared.ApiException;
import com.courtbooking.shared.RateLimitBuckets;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** Rate limits for {@code resendBookingLink} (spec 03, Guest access). */
@Component
class BookingLinkRateLimiter {

    private static final Duration WINDOW = Duration.ofHours(1);

    private final RateLimitBuckets byIp;
    private final RateLimitBuckets byBooking;

    BookingLinkRateLimiter(Clock clock, BookingLimitProperties properties) {
        this.byIp = new RateLimitBuckets(clock, properties.link().perIpPerHour(), WINDOW);
        this.byBooking = new RateLimitBuckets(clock, properties.link().perBookingPerHour(), WINDOW);
    }

    void consumeIp(String ip) {
        if (!byIp.tryConsume(ip)) {
            throw new ApiException(ErrorCode.RATE_LIMITED);
        }
    }

    boolean tryConsumeBooking(UUID bookingId) {
        return byBooking.tryConsume(bookingId.toString());
    }

    /** Clears in-memory buckets between integration tests. */
    void clear() {
        byIp.clear();
        byBooking.clear();
    }
}
