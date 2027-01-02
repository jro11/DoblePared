package com.courtbooking.club;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.UUID;

public interface SlotCatalog {

    boolean isOpen(UUID clubId, LocalDate date);

    /** Opening hours of the club for the given local date, or empty when closed. */
    Optional<OpeningWindow> openingHours(UUID clubId, LocalDate date);

    /** Slots of the active courts. Slots without a price are left out. */
    List<PricedSlot> slots(UUID clubId, LocalDate date);

    /** The sum of the slots covered. */
    OptionalLong price(UUID courtId, Instant startsAt, Instant endsAt);

    /** Deposit rounded up to a whole peso (100 cents), never above the price. */
    long deposit(long priceCents, int depositPercent);

    /** Total open minutes of all active courts on the given local club date. */
    long openMinutes(UUID clubId, LocalDate date);
}
