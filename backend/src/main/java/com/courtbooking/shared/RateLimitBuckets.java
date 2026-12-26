package com.courtbooking.shared;

import io.github.bucket4j.Bucket;
import io.github.bucket4j.TimeMeter;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory per-key fixed-window rate limiter backed by Bucket4j and the injected {@link Clock}.
 * Safe under parallel requests and bounded by pruning refilled buckets when the map grows large.
 */
public final class RateLimitBuckets {

    private static final int MAX_ENTRIES_BEFORE_PRUNE = 10_000;

    private final TimeMeter timeMeter;
    private final long capacity;
    private final Duration window;
    private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();

    public RateLimitBuckets(Clock clock, long capacity, Duration window) {
        Objects.requireNonNull(clock, "clock");
        if (capacity <= 0) {
            throw new IllegalArgumentException("capacity must be positive");
        }
        if (window == null || window.isNegative() || window.isZero()) {
            throw new IllegalArgumentException("window must be positive");
        }
        this.timeMeter = new ClockTimeMeter(clock);
        this.capacity = capacity;
        this.window = window;
    }

    public boolean tryConsume(String key) {
        Objects.requireNonNull(key, "key");
        if (buckets.size() >= MAX_ENTRIES_BEFORE_PRUNE && !buckets.containsKey(key)) {
            buckets.entrySet().removeIf(entry -> entry.getValue().getAvailableTokens() >= capacity);
        }
        Bucket bucket = buckets.computeIfAbsent(key, ignored -> Bucket.builder()
                .withCustomTimePrecision(timeMeter)
                .addLimit(limit -> limit.capacity(capacity).refillIntervally(capacity, window))
                .build());
        return bucket.tryConsume(1);
    }

    public void clear() {
        buckets.clear();
    }

    private static final class ClockTimeMeter implements TimeMeter {

        private final Clock clock;

        ClockTimeMeter(Clock clock) {
            this.clock = clock;
        }

        @Override
        public long currentTimeNanos() {
            Instant now = clock.instant();
            return now.getEpochSecond() * 1_000_000_000L + now.getNano();
        }

        @Override
        public boolean isWallClockBased() {
            return false;
        }
    }
}
