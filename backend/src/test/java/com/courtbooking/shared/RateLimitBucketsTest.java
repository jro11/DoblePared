package com.courtbooking.shared;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.testing.MutableClock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class RateLimitBucketsTest {

    @Test
    void enforcesCapacityPerKeyAndRefillsAfterWindow() {
        MutableClock clock = new MutableClock();
        RateLimitBuckets buckets = new RateLimitBuckets(clock, 3, Duration.ofHours(1));

        assertThat(buckets.tryConsume("a")).isTrue();
        assertThat(buckets.tryConsume("a")).isTrue();
        assertThat(buckets.tryConsume("a")).isTrue();
        assertThat(buckets.tryConsume("a")).isFalse();
        assertThat(buckets.tryConsume("b")).isTrue();

        clock.advance(Duration.ofMinutes(59));
        assertThat(buckets.tryConsume("a")).isFalse();

        clock.advance(Duration.ofMinutes(1));
        assertThat(buckets.tryConsume("a")).isTrue();
    }

    @Test
    void enforcesCapacityUnderParallelRequests() throws Exception {
        MutableClock clock = new MutableClock();
        RateLimitBuckets buckets = new RateLimitBuckets(clock, 5, Duration.ofHours(1));
        int threads = 20;
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Boolean>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return buckets.tryConsume("same-key");
                }));
            }
            ready.await();
            start.countDown();
            long allowed = 0;
            for (Future<Boolean> future : futures) {
                if (future.get(10, TimeUnit.SECONDS)) {
                    allowed++;
                }
            }
            assertThat(allowed).isEqualTo(5);
        }
    }
}
