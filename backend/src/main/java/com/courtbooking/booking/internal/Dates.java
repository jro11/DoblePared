package com.courtbooking.booking.internal;

import java.time.LocalDate;

/** Dates that can be computed with and stored; anything else is nonsense input, not a day. */
public final class Dates {

    private Dates() {
    }

    public static boolean holds(int year) {
        return year >= 1 && year <= 9999;
    }

    public static boolean holds(LocalDate date) {
        return holds(date.getYear());
    }
}
