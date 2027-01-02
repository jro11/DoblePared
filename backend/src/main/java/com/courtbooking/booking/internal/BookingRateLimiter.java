package com.courtbooking.booking.internal;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.BookingExpired;
import com.courtbooking.shared.ApiException;
import com.courtbooking.shared.RateLimitBuckets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Rate and live-hold limits for {@code createBooking} (spec 11, Limits on bookings).
 *
 * <p>Client IP addresses live only in memory and are never written to the database or logs.
 * Live holds per IP are indexed by unique {@code bookingId}, so expiration by clock,
 * transaction rollback, confirmation, expiration and cancellation are idempotent and can
 * never leak or double-free a place.
 */
@Component
public class BookingRateLimiter {

    private static final Duration ATTEMPT_WINDOW = Duration.ofMinutes(10);
    private static final int MAX_IP_ENTRIES_BEFORE_PRUNE = 10_000;

    private record TrackedHold(String ip, Instant expiresAt) {
    }

    private final Clock clock;
    private final int maxLiveHoldsPerEmail;
    private final int maxLiveHoldsPerIp;
    private final RateLimitBuckets attemptsByIp;

    private final Object holdsMonitor = new Object();
    private final Map<UUID, TrackedHold> holdsByBooking = new HashMap<>();
    private final Map<String, Set<UUID>> holdsByIp = new HashMap<>();

    BookingRateLimiter(Clock clock, BookingLimitProperties properties) {
        this.clock = clock;
        this.maxLiveHoldsPerEmail = properties.liveHoldsPerEmail();
        this.maxLiveHoldsPerIp = properties.liveHoldsPerIp();
        this.attemptsByIp = new RateLimitBuckets(clock, properties.attemptsPerIpPerTenMinutes(), ATTEMPT_WINDOW);
    }

    int maxLiveHoldsPerEmail() {
        return maxLiveHoldsPerEmail;
    }

    void consumeAttempt(String ip) {
        if (!attemptsByIp.tryConsume(ip)) {
            throw new ApiException(ErrorCode.RATE_LIMITED);
        }
    }

    /**
     * Reserves a live-hold slot for {@code ip} until {@code expiresAt}. Any holds whose
     * {@code expiresAt} has already passed according to the injected {@link Clock} stop
     * counting immediately before the limit is checked.
     */
    void acquireHold(String ip, UUID bookingId, Instant expiresAt) {
        Instant now = clock.instant();
        synchronized (holdsMonitor) {
            pruneIp(ip, now);
            if (holdsByIp.size() >= MAX_IP_ENTRIES_BEFORE_PRUNE && !holdsByIp.containsKey(ip)) {
                pruneAllExpired(now);
            }
            Set<UUID> active = holdsByIp.get(ip);
            if (active != null && active.size() >= maxLiveHoldsPerIp) {
                throw new ApiException(ErrorCode.RATE_LIMITED);
            }
            holdsByBooking.put(bookingId, new TrackedHold(ip, expiresAt));
            holdsByIp.computeIfAbsent(ip, ignored -> new HashSet<>()).add(bookingId);
        }
    }

    /** Idempotently releases a live-hold slot by booking id. Safe to call more than once. */
    void releaseHold(UUID bookingId) {
        synchronized (holdsMonitor) {
            TrackedHold removed = holdsByBooking.remove(bookingId);
            if (removed == null) {
                return;
            }
            Set<UUID> active = holdsByIp.get(removed.ip());
            if (active != null) {
                active.remove(bookingId);
                if (active.isEmpty()) {
                    holdsByIp.remove(removed.ip());
                }
            }
        }
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    void on(BookingConfirmed event) {
        releaseHold(event.bookingId());
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    void on(BookingExpired event) {
        releaseHold(event.bookingId());
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    void on(BookingCancelled event) {
        releaseHold(event.bookingId());
    }

    /** Clears in-memory buckets and tracked holds between integration tests. */
    public void clear() {
        attemptsByIp.clear();
        synchronized (holdsMonitor) {
            holdsByBooking.clear();
            holdsByIp.clear();
        }
    }

    private void pruneIp(String ip, Instant now) {
        Set<UUID> ids = holdsByIp.get(ip);
        if (ids == null) {
            return;
        }
        ids.removeIf(id -> {
            TrackedHold hold = holdsByBooking.get(id);
            if (hold == null || !hold.expiresAt().isAfter(now)) {
                holdsByBooking.remove(id);
                return true;
            }
            return false;
        });
        if (ids.isEmpty()) {
            holdsByIp.remove(ip);
        }
    }

    private void pruneAllExpired(Instant now) {
        Iterator<Map.Entry<UUID, TrackedHold>> iterator = holdsByBooking.entrySet().iterator();
        while (iterator.hasNext()) {
            Map.Entry<UUID, TrackedHold> entry = iterator.next();
            if (!entry.getValue().expiresAt().isAfter(now)) {
                iterator.remove();
                Set<UUID> ids = holdsByIp.get(entry.getValue().ip());
                if (ids != null) {
                    ids.remove(entry.getKey());
                    if (ids.isEmpty()) {
                        holdsByIp.remove(entry.getValue().ip());
                    }
                }
            }
        }
    }
}
