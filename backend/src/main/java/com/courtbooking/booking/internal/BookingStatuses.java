package com.courtbooking.booking.internal;

import com.courtbooking.api.model.BookingStatus;
import java.util.Map;
import java.util.Set;

/** The only place that says which changes of status exist. */
public final class BookingStatuses {

    private static final Map<BookingStatus, Set<BookingStatus>> ALLOWED = Map.of(
            // Paid, cancelled before paying, or the hold was given up (ran out, failed, or no checkout).
            BookingStatus.PENDING_PAYMENT, Set.of(BookingStatus.CONFIRMED, BookingStatus.EXPIRED,
                    BookingStatus.CANCELLED),
            // A late payment for a slot that is still free.
            BookingStatus.EXPIRED, Set.of(BookingStatus.CONFIRMED),
            BookingStatus.CONFIRMED,
            Set.of(BookingStatus.CANCELLED, BookingStatus.COMPLETED, BookingStatus.NO_SHOW),
            // The club corrects a mistake (spec 06).
            BookingStatus.COMPLETED, Set.of(BookingStatus.NO_SHOW),
            BookingStatus.NO_SHOW, Set.of(BookingStatus.COMPLETED),
            BookingStatus.CANCELLED, Set.of());

    private BookingStatuses() {
    }

    public static boolean allows(BookingStatus from, BookingStatus to) {
        return ALLOWED.getOrDefault(from, Set.of()).contains(to);
    }
}
