package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.shared.ApiException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.RepeatedTest;

/** Direct concurrency unit test for {@link BookingRateLimiter}'s per-IP live-hold cap. */
class BookingRateLimiterTest {

    private static final Instant NOW = Instant.parse("2027-01-08T15:00:00Z");
    private static final int MAX_LIVE_HOLDS_PER_IP = 10;
    private static final int THREADS = 32;
    private static final int ROUNDS_PER_RUN = 50;

    @RepeatedTest(10)
    void parallelAcquireHoldEnforcesMaxLiveHoldsPerIpEveryTime() throws Exception {
        Clock fixedClock = Clock.fixed(NOW, ZoneOffset.UTC);
        BookingRateLimiter limiter = new BookingRateLimiter(fixedClock,
                new BookingLimitProperties(2, MAX_LIVE_HOLDS_PER_IP, 10, new BookingLimitProperties.Link(3, 20)));
        Instant expiresAt = NOW.plus(Duration.ofMinutes(10));

        try (ExecutorService executor = Executors.newFixedThreadPool(THREADS)) {
            for (int round = 0; round < ROUNDS_PER_RUN; round++) {
                String ip = "198.51.100." + round;
                CyclicBarrier gate = new CyclicBarrier(THREADS);
                AtomicInteger acquired = new AtomicInteger();
                AtomicInteger rateLimited = new AtomicInteger();
                List<UUID> acquiredIds = new CopyOnWriteArrayList<>();
                List<Throwable> unexpected = new CopyOnWriteArrayList<>();
                List<Future<?>> futures = new ArrayList<>(THREADS);

                for (int i = 0; i < THREADS; i++) {
                    futures.add(executor.submit(() -> {
                        UUID bookingId = UUID.randomUUID();
                        try {
                            gate.await(10, TimeUnit.SECONDS);
                            limiter.acquireHold(ip, bookingId, expiresAt);
                            acquiredIds.add(bookingId);
                            acquired.incrementAndGet();
                        } catch (ApiException exception) {
                            if (exception.code() == ErrorCode.RATE_LIMITED) {
                                rateLimited.incrementAndGet();
                            } else {
                                unexpected.add(exception);
                            }
                        } catch (Throwable failure) {
                            unexpected.add(failure);
                        }
                    }));
                }

                for (Future<?> future : futures) {
                    future.get(15, TimeUnit.SECONDS);
                }

                assertThat(unexpected).as("round %d unexpected errors", round).isEmpty();
                assertThat(acquired.get()).as("round %d acquired holds", round).isEqualTo(MAX_LIVE_HOLDS_PER_IP);
                assertThat(rateLimited.get()).as("round %d rejected holds", round)
                        .isEqualTo(THREADS - MAX_LIVE_HOLDS_PER_IP);
                assertThat(acquiredIds).hasSize(MAX_LIVE_HOLDS_PER_IP);

                // Releasing all acquired holds frees the IP cleanly.
                acquiredIds.forEach(limiter::releaseHold);
                UUID extra = UUID.randomUUID();
                limiter.acquireHold(ip, extra, expiresAt);
                limiter.releaseHold(extra);
            }
        }
    }
}
