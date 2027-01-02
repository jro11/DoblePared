package com.courtbooking.club.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.api.model.Sport;
import com.courtbooking.club.OpeningWindow;
import com.courtbooking.club.PricedSlot;
import com.courtbooking.club.SlotCatalog;
import com.courtbooking.testing.IntegrationTest;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class SlotCatalogTest extends IntegrationTest {

    // 2027-01-08 is a Friday (ISO weekday 5); 2027-01-09 is Saturday (6).
    private static final LocalDate FRIDAY = LocalDate.of(2027, 1, 8);
    private static final LocalDate SATURDAY = LocalDate.of(2027, 1, 9);
    private static final LocalDate SUNDAY = LocalDate.of(2027, 1, 10);

    @Autowired
    private SlotCatalog catalog;

    @Test
    void reportsOpenStateAndOpenMinutesAcrossActiveCourts() {
        UUID club = data.club().insert();
        data.court(club).displayOrder(1).insert();
        data.court(club).displayOrder(2).insert();
        data.court(club).inactive().displayOrder(3).insert();
        data.openingHours(club, 5, 540, 1440); // 900 minutes

        assertThat(catalog.isOpen(club, FRIDAY)).isTrue();
        assertThat(catalog.isOpen(club, SATURDAY)).isFalse();
        assertThat(catalog.openMinutes(club, FRIDAY)).isEqualTo(1800L);
        assertThat(catalog.openMinutes(club, SATURDAY)).isZero();
    }

    @Test
    void listsOnlyActiveCourtsAndOmitsSlotsWithoutAMatchingPriceRule() {
        UUID club = data.club().insert();
        UUID active = data.court(club).slotMinutes(90).displayOrder(1).insert();
        data.court(club).slotMinutes(90).inactive().displayOrder(2).insert();
        data.openingHours(club, 5, 540, 810); // 09:00-10:30, 10:30-12:00, 12:00-13:30
        // Price covers only 10:30..13:30 (minutes 630..810).
        data.priceRule(club).weekdays(5).between(630, 810).price(2_400_000).insert();

        List<PricedSlot> slots = catalog.slots(club, FRIDAY);

        assertThat(slots).containsExactly(
                new PricedSlot(active, Instant.parse("2027-01-08T13:30:00Z"),
                        Instant.parse("2027-01-08T15:00:00Z"), 2_400_000),
                new PricedSlot(active, Instant.parse("2027-01-08T15:00:00Z"),
                        Instant.parse("2027-01-08T16:30:00Z"), 2_400_000));
    }

    @Test
    void ac_02_01_and_ac_02_02_appliesPriorityAndCourtSpecificityThroughCatalog() {
        UUID club = data.club().insert();
        UUID courtA = data.court(club).name("Cancha 1").slotMinutes(90).displayOrder(1).insert();
        UUID courtB = data.court(club).name("Cancha 2").slotMinutes(90).displayOrder(2).insert();
        data.openingHours(club, 5, 1080, 1260); // 18:00-19:30, 19:30-21:00
        // General priority 0
        data.priceRule(club).weekdays(1, 2, 3, 4, 5, 6, 7).between(540, 1800).price(2_400_000).insert();
        // Court A priority 0 -> wins over general at 18:00
        data.priceRule(club).court(courtA).weekdays(5).between(1080, 1260).price(2_800_000).insert();
        // Higher priority general rule from 19:30 -> wins over court A's lower-priority rule at 19:30
        jdbc.sql("""
                        INSERT INTO price_rule (id, club_id, court_id, name, weekdays, starts_minute, ends_minute,
                            price_cents, priority)
                        VALUES (gen_random_uuid(), :clubId, NULL, 'Friday peak', ARRAY[5]::smallint[], 1170, 1800,
                            3600000, 10)
                        """)
                .param("clubId", club)
                .update();

        // 18:00 Cordoba = 21:00Z, 19:30 Cordoba = 22:30Z, 21:00 Cordoba = 00:00Z next day
        Instant slot1Start = Instant.parse("2027-01-08T21:00:00Z");
        Instant slot1End = Instant.parse("2027-01-08T22:30:00Z");
        Instant slot2Start = Instant.parse("2027-01-08T22:30:00Z");
        Instant slot2End = Instant.parse("2027-01-09T00:00:00Z");

        assertThat(catalog.price(courtA, slot1Start, slot1End)).hasValue(2_800_000);
        assertThat(catalog.price(courtB, slot1Start, slot1End)).hasValue(2_400_000);
        assertThat(catalog.price(courtA, slot2Start, slot2End)).hasValue(3_600_000);
        assertThat(catalog.price(courtA, slot1Start, slot2End)).hasValue(6_400_000);
    }

    @Test
    void ac_02_03_calculatesDeposit() {
        assertThat(catalog.deposit(3_205_000, 30)).isEqualTo(961_500);
        assertThat(catalog.deposit(3_205_100, 30)).isEqualTo(961_600);
    }

    @Test
    void ac_02_08_afterMidnightSlotUsesPreviousDayPriceInSlotsAndPriceLookup() {
        UUID club = data.club().insert();
        UUID court = data.court(club).sport(Sport.PADEL).slotMinutes(90).insert();
        // Friday 22:30 to Saturday 01:30 (1350..1530)
        data.openingHours(club, 5, 1350, 1530);
        // Saturday 09:00 to 12:00
        data.openingHours(club, 6, 540, 720);
        data.priceRule(club).weekdays(5).between(1080, 1800).price(3_600_000).insert();
        data.priceRule(club).weekdays(6).between(0, 1800).price(2_000_000).insert();

        // Saturday 00:00-01:30 in Cordoba (-03:00) = 2027-01-09T03:00:00Z .. 04:30:00Z
        Instant afterMidnightStart = Instant.parse("2027-01-09T03:00:00Z");
        Instant afterMidnightEnd = Instant.parse("2027-01-09T04:30:00Z");

        assertThat(catalog.slots(club, FRIDAY))
                .contains(new PricedSlot(court, afterMidnightStart, afterMidnightEnd, 3_600_000));
        assertThat(catalog.price(court, afterMidnightStart, afterMidnightEnd)).hasValue(3_600_000);
        assertThat(catalog.slots(club, SUNDAY)).isEmpty();
    }

    @Test
    void priceReturnsEmptyForInactiveCourtOrMisalignedRange() {
        UUID club = data.club().insert();
        UUID inactive = data.court(club).inactive().slotMinutes(90).insert();
        UUID active = data.court(club).slotMinutes(90).insert();
        data.openingHours(club, 5, 540, 720);
        data.priceRule(club).weekdays(5).between(540, 720).price(2_400_000).insert();

        Instant start = Instant.parse("2027-01-08T12:00:00Z");
        Instant end = Instant.parse("2027-01-08T13:30:00Z");

        assertThat(catalog.price(inactive, start, end)).isEmpty();
        assertThat(catalog.price(UUID.randomUUID(), start, end)).isEmpty();
        assertThat(catalog.price(active, start.plusSeconds(300), end)).isEmpty();
        assertThat(catalog.price(active, start, end)).hasValue(2_400_000);
    }

    @Test
    void priceSumsPricedSlotsCompletelyInsideManualBookingRanges() {
        UUID club = data.club().insert();
        UUID court = data.court(club).slotMinutes(90).insert();
        // Friday 18:00-22:30 (1080..1350); rule only covers 18:00-21:00 (1080..1260) at 3,000,000.
        data.openingHours(club, 5, 1080, 1350);
        data.priceRule(club).weekdays(5).between(1080, 1260).price(3_000_000).insert();

        // Cordoba is UTC-3: 17:30 -> 20:30Z, 18:00 -> 21:00Z, 18:30 -> 21:30Z,
        // 19:30 -> 22:30Z, 20:00 -> 23:00Z, 22:30 -> 01:30Z next day.
        Instant at1730 = Instant.parse("2027-01-08T20:30:00Z");
        Instant at1800 = Instant.parse("2027-01-08T21:00:00Z");
        Instant at1830 = Instant.parse("2027-01-08T21:30:00Z");
        Instant at1930 = Instant.parse("2027-01-08T22:30:00Z");
        Instant at2000 = Instant.parse("2027-01-08T23:00:00Z");
        Instant at2230 = Instant.parse("2027-01-09T01:30:00Z");

        assertThat(catalog.price(court, at1800, at2000)).hasValue(3_000_000);
        assertThat(catalog.price(court, at1800, at2230)).hasValue(6_000_000);
        assertThat(catalog.price(court, at1730, at1930)).hasValue(3_000_000);
        assertThat(catalog.price(court, at1830, at2000)).isEmpty();
    }

    @Test
    void openingHoursReturnsWindowForOpenDayAfterMidnightAndEmptyForClosedDay() {
        UUID club = data.club().insert();
        // Friday 09:00-24:00, Saturday 09:00-01:30 (1530), Sunday closed.
        data.openingHours(club, 5, 540, 1440);
        data.openingHours(club, 6, 540, 1530);

        assertThat(catalog.openingHours(club, FRIDAY)).contains(new OpeningWindow(540, 1440));
        assertThat(catalog.openingHours(club, SATURDAY)).contains(new OpeningWindow(540, 1530));
        assertThat(catalog.openingHours(club, SUNDAY)).isEmpty();
    }
}
