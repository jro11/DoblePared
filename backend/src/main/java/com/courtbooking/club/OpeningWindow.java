package com.courtbooking.club;

/** Opening hours of a club for one local day, in minutes from local midnight. */
public record OpeningWindow(int opensMinute, int closesMinute) {
}
