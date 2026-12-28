package com.courtbooking.booking.internal;

import static com.courtbooking.api.model.BookingStatus.CANCELLED;
import static com.courtbooking.api.model.BookingStatus.COMPLETED;
import static com.courtbooking.api.model.BookingStatus.CONFIRMED;
import static com.courtbooking.api.model.BookingStatus.EXPIRED;
import static com.courtbooking.api.model.BookingStatus.NO_SHOW;
import static com.courtbooking.api.model.BookingStatus.PENDING_PAYMENT;
import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.api.model.BookingStatus;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class BookingStatusesTest {

    private static final Set<String> ALLOWED = Set.of(
            change(PENDING_PAYMENT, CONFIRMED),
            change(PENDING_PAYMENT, EXPIRED),
            change(PENDING_PAYMENT, CANCELLED),
            change(EXPIRED, CONFIRMED),
            change(CONFIRMED, CANCELLED),
            change(CONFIRMED, COMPLETED),
            change(CONFIRMED, NO_SHOW),
            change(COMPLETED, NO_SHOW),
            change(NO_SHOW, COMPLETED));

    static Stream<Arguments> everyCombination() {
        return Arrays.stream(BookingStatus.values()).flatMap(from -> Arrays.stream(BookingStatus.values())
                .map(to -> Arguments.of(from, to)));
    }

    @ParameterizedTest
    @MethodSource("everyCombination")
    void allowsOnlyTheKnownChanges(BookingStatus from, BookingStatus to) {
        assertThat(BookingStatuses.allows(from, to)).isEqualTo(ALLOWED.contains(change(from, to)));
    }

    private static String change(BookingStatus from, BookingStatus to) {
        return from + " -> " + to;
    }
}
