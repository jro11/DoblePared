package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.courtbooking.booking.BookingCreated;
import com.courtbooking.booking.BookingExpired;
import com.courtbooking.payment.CheckoutDetails;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

// A repeated key waits by the clock of the application, which stands still here: fail, do not hang.
@Timeout(30)
class CreateBookingApiTest extends BookingScenario {

    private static final Instant SIX_PM = tomorrowAt("18:00");

    @Autowired
    private OnlineBookings onlineBookings;

    @Autowired
    private BookingMaintenance maintenance;

    @Test
    void holdsTheSlotAndReturnsTheCheckout() {
        Answer answer = send(bookingRequest(UUID.randomUUID(),
                body(court, SIX_PM, "  Ana Pérez ", "Ana@Example.com")));

        assertThat(answer.status()).isEqualTo(201);
        assertThat(answer.<String>read("$.reference")).matches("[A-HJ-NP-Z2-9]{8}");
        assertThat(answer.<String>read("$.checkoutUrl")).startsWith("/dev/checkout/");
        assertThat(Instant.parse(answer.read("$.holdExpiresAt"))).isEqualTo(clock.instant().plusSeconds(600));
        assertThat(jdbc.sql("""
                        SELECT status || '|' || kind || '|' || customer_name || '|' || customer_email || '|'
                            || price_cents || '|' || deposit_cents FROM booking
                        """).query(String.class).single())
                .isEqualTo("PENDING_PAYMENT|ONLINE|Ana Pérez|ana@example.com|2400000|720000");
        assertThat(payments.allOpened()).singleElement().satisfies(payment -> {
            assertThat(payment.clubId()).isEqualTo(club);
            assertThat(payment.amountCents()).isEqualTo(DEPOSIT);
            assertThat(payment.currency()).isEqualTo("ARS");
        });
        assertThat(payments.checkouts).containsExactly(new CheckoutDetails("Seña Cancha 1, 09/01 18:00",
                "ana@example.com", Duration.ofMinutes(10), answer.read("$.reference")));
        assertThat(events.of(BookingCreated.class)).singleElement().satisfies(event -> {
            assertThat(event.courtId()).isEqualTo(court);
            assertThat(event.localDate()).isEqualTo(TODAY.plusDays(1));
        });
    }

    @Test
    void thePaymentPageSaysInTheLanguageOfTheBookingThatItIsADeposit() {
        send(bookingRequest(UUID.randomUUID(), body(court, SIX_PM, "Ann", "ann@example.com")
                .replace("\"locale\": \"es\"", "\"locale\": \"en\"")));

        assertThat(payments.checkouts).extracting(CheckoutDetails::title)
                .containsExactly("Deposit Cancha 1, 09/01 18:00");
    }

    @Test
    void ac_03_02_backToBackBookingsOnTheSameCourtAreBothAccepted() {
        assertThat(book(SIX_PM).status()).isEqualTo(201);
        assertThat(book(tomorrowAt("19:30")).status()).isEqualTo(201);

        assertThat(occupying()).isEqualTo(2);
    }

    @Test
    void aTakenSlotIsSlotTaken() {
        hold(SIX_PM);

        Answer second = book(SIX_PM);

        assertThat(second.status()).isEqualTo(409);
        assertThat(second.code()).isEqualTo("SLOT_TAKEN");
        assertThat(count("booking")).isOne();
        assertThat(payments.allOpened()).hasSize(1);
    }

    @Test
    void ac_03_04_aHoldThatRanOutDoesNotStopAnotherPlayer() {
        Held first = hold(SIX_PM);
        clock.advance(Duration.ofMinutes(10));
        assertThat(status(first.id())).isEqualTo("PENDING_PAYMENT");

        assertThat(book(SIX_PM).status()).isEqualTo(201);

        assertThat(status(first.id())).isEqualTo("EXPIRED");
        assertThat(occupying()).isOne();
        assertThat(events.of(BookingExpired.class)).extracting(BookingExpired::bookingId).containsExactly(first.id());
    }

    @Test
    void ac_03_07_theSameKeyTwiceGivesOneBookingAndTwoEqualAnswers() {
        UUID key = UUID.randomUUID();
        Answer first = book(key, court, SIX_PM);

        Answer again = book(key, court, SIX_PM);
        // Also when the slot could not be booked any more, and the booking has moved on.
        approve(jdbc.sql("SELECT id FROM booking").query(UUID.class).single());
        clock.advance(Duration.ofDays(3));
        Answer muchLater = book(key, court, SIX_PM);

        assertThat(List.of(again, muchLater)).containsOnly(first);
        assertThat(first.status()).isEqualTo(201);
        assertThat(count("booking")).isOne();
        assertThat(payments.checkouts).hasSize(1);
    }

    /** A real clock is finer than the database: the repeated answer must not differ in the last digits. */
    @Test
    void ac_03_07_theRepeatedAnswerIsEqualWithAClockFinerThanTheDatabase() {
        clock.advance(Duration.ofNanos(123_456_789));
        UUID key = UUID.randomUUID();

        assertThat(book(key, court, SIX_PM)).isEqualTo(book(key, court, SIX_PM));
    }

    @Test
    void ac_03_07_aRepeatedKeyNeverSendsThePlayerToPayForAnExpiredBooking() {
        payments.providerIsDown();
        UUID key = UUID.randomUUID();
        book(key, court, SIX_PM);
        payments.findsTheCheckoutLater(jdbc.sql("SELECT id FROM booking").query(UUID.class).single());

        Answer again = book(key, court, SIX_PM);

        assertThat(again.status()).isEqualTo(502);
        assertThat(again.code()).isEqualTo("PAYMENT_PROVIDER_UNAVAILABLE");
    }

    @Test
    void ac_03_07_aRepeatedKeyGetsTheCheckoutOfAPendingBookingOnlyWhileItsHoldIsValid() {
        class ProcessDied extends Error {
        }
        payments.onCheckout = details -> {
            throw new ProcessDied();
        };
        UUID key = UUID.randomUUID();
        assertThatThrownBy(() -> withRemoteAddr("198.51.100.1", () -> onlineBookings.create(
                new OnlineBookings.Request(SLUG, key, court, SIX_PM,
                        "Ana Pérez", "ana@example.com", "+54 351 555 0000", "es"))))
                .isInstanceOf(ProcessDied.class);
        payments.findsTheCheckoutLater(jdbc.sql("SELECT id FROM booking").query(UUID.class).single());

        clock.advance(Duration.ofMinutes(10).minusSeconds(1));
        Answer held = book(key, court, SIX_PM);
        clock.advance(Duration.ofSeconds(1));
        Answer ranOut = book(key, court, SIX_PM);

        assertThat(held.status()).isEqualTo(201);
        assertThat(held.<String>read("$.checkoutUrl")).startsWith("/dev/checkout/");
        assertThat(ranOut.status()).isEqualTo(502);
        assertThat(ranOut.code()).isEqualTo("PAYMENT_PROVIDER_UNAVAILABLE");
        // Nothing expired it yet: the answer comes from the end of the hold, not from the status.
        assertThat(jdbc.sql("SELECT status FROM booking").query(String.class).single()).isEqualTo("PENDING_PAYMENT");
    }

    @Test
    void aStartOutsideAnyCalendarIsNotBookable() {
        String body = body(court, SIX_PM, "Ana", "ana@example.com")
                .replace(SIX_PM.toString(), "+999999-01-01T18:00:00Z");

        Answer answer = send(bookingRequest(UUID.randomUUID(), body));

        assertThat(answer.status()).isEqualTo(422);
        assertThat(answer.code()).isEqualTo("SLOT_NOT_BOOKABLE");
    }

    @Test
    void theSameKeyWithAnotherBodyIsAConflict() {
        UUID key = UUID.randomUUID();
        UUID otherCourt = data.court(club).insert();
        book(key, court, SIX_PM);

        List<Answer> others = List.of(
                book(key, otherCourt, SIX_PM),
                book(key, court, tomorrowAt("19:30")),
                send(bookingRequest(key, body(court, SIX_PM, "Ana Pérez", "other@example.com"))),
                send(bookingRequest(key, body(court, SIX_PM, "Another Name", "ana@example.com"))),
                send(bookingRequest(key, body(court, SIX_PM, "Ana Pérez", "ana@example.com")
                        .replace("555 0000", "555 0001"))),
                send(bookingRequest(key, body(court, SIX_PM, "Ana Pérez", "ana@example.com")
                        .replace("\"locale\": \"es\"", "\"locale\": \"en\""))));

        assertThat(others).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(409);
            assertThat(answer.code()).isEqualTo("CONFLICT");
        });
        assertThat(count("booking")).isOne();
        assertThat(payments.checkouts).hasSize(1);
    }

    @Test
    void ac_03_08_aProviderThatIsDownFreesTheSlotAtOnce() {
        payments.providerIsDown();
        UUID key = UUID.randomUUID();

        Answer failed = book(key, court, SIX_PM);
        Answer repeated = book(key, court, SIX_PM);

        assertThat(List.of(failed, repeated)).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(502);
            assertThat(answer.code()).isEqualTo("PAYMENT_PROVIDER_UNAVAILABLE");
        });
        assertThat(payments.checkouts).hasSize(1);
        assertThat(jdbc.sql("SELECT status FROM booking").query(String.class).single()).isEqualTo("EXPIRED");
        assertThat(events.of(BookingExpired.class)).hasSize(1);
        assertThat(slotStatus(SIX_PM)).isEqualTo("AVAILABLE");

        payments.reset();
        assertThat(book(SIX_PM).status()).isEqualTo(201);
    }

    @Test
    void ac_03_08_anUnexpectedFailureOfThePaymentAlsoFreesTheSlot() {
        payments.onCheckout = details -> {
            throw new IllegalStateException("broken adapter");
        };

        Answer answer = book(SIX_PM);

        assertThat(answer.status()).isEqualTo(502);
        assertThat(occupying()).isZero();
    }

    /** An Error stands for a process that dies: nothing after the failing call runs. */
    @Test
    void aProcessThatDiesAfterHoldingTheSlotLetsTheHoldRunOut() {
        class ProcessDied extends Error {
        }
        payments.onCheckout = details -> {
            throw new ProcessDied();
        };
        OnlineBookings.Request request = new OnlineBookings.Request(SLUG, UUID.randomUUID(), court, SIX_PM,
                "Ana Pérez", "ana@example.com", "+54 351 555 0000", "es");

        assertThatThrownBy(() -> withRemoteAddr("198.51.100.1", () -> onlineBookings.create(request)))
                .isInstanceOf(ProcessDied.class);

        assertThat(slotStatus(SIX_PM)).isEqualTo("HELD");
        clock.advance(Duration.ofMinutes(10));
        // A retry with the same key: there will never be a checkout for that booking.
        assertThatThrownBy(() -> withRemoteAddr("198.51.100.1", () -> onlineBookings.create(request)))
                .hasMessage("PAYMENT_PROVIDER_UNAVAILABLE");
        // The repeated request never releases what the first one holds: only the job does.
        assertThat(jdbc.sql("SELECT status FROM booking").query(String.class).single()).isEqualTo("PENDING_PAYMENT");
        maintenance.expireRunOutHolds();
        assertThat(slotStatus(SIX_PM)).isEqualTo("AVAILABLE");
        assertThat(count("booking")).isOne();
    }

    @Test
    void ac_03_09_theWindowDependsOnWhoIsBooking() {
        Instant daySeven = at(TODAY.plusDays(7), "18:00");
        Instant dayEight = at(TODAY.plusDays(8), "18:00");
        Instant dayFourteen = at(TODAY.plusDays(14), "18:00");
        Instant dayFifteen = at(TODAY.plusDays(15), "18:00");
        UUID player = data.user("player@example.com");

        assertThat(book(daySeven).status()).isEqualTo(201);
        Answer guest = book(dayEight);
        assertThat(guest.status()).isEqualTo(422);
        assertThat(guest.code()).isEqualTo("OUTSIDE_BOOKING_WINDOW");

        for (Instant day : List.of(dayEight, dayFourteen)) {
            Answer registered = send(bookingRequest(UUID.randomUUID(),
                    body(court, day, "Pablo", "player@example.com")).with(user(player.toString())));
            assertThat(registered.status()).isEqualTo(201);
        }
        assertThat(send(bookingRequest(UUID.randomUUID(), body(court, dayFifteen, "Pablo", "player@example.com"))
                .with(user(player.toString()))).code()).isEqualTo("OUTSIDE_BOOKING_WINDOW");
        assertThat(jdbc.sql("SELECT count(*) FROM booking WHERE user_id = :id").param("id", player)
                .query(Long.class).single()).isEqualTo(2);
    }

    @Test
    void ac_03_10_aStartThatIsNotASlotStartIsNotBookable() {
        List<Instant> notBookable = List.of(
                tomorrowAt("18:15"),                // inside a slot
                tomorrowAt("08:00"),                // before opening
                SIX_PM.plusNanos(1_000_000),
                at(TODAY, "10:30"),                 // already started
                at(TODAY, "12:00"),                 // starts now
                at(TODAY.minusDays(1), "18:00"));

        assertThat(notBookable).allSatisfy(startsAt -> {
            Answer answer = book(startsAt);
            assertThat(answer.status()).isEqualTo(422);
            assertThat(answer.code()).isEqualTo("SLOT_NOT_BOOKABLE");
        });
        assertThat(count("booking")).isZero();
    }

    @Test
    void ac_03_10_aSlotWithoutAPriceIsNotBookable() {
        jdbc.sql("UPDATE price_rule SET starts_minute = 1080").update();

        assertThat(book(tomorrowAt("16:30")).code()).isEqualTo("SLOT_NOT_BOOKABLE");
        assertThat(book(SIX_PM).status()).isEqualTo(201);
    }

    @Test
    void aSlotAfterMidnightBelongsToThePreviousClubDay() {
        jdbc.sql("UPDATE opening_hours SET closes_minute = 1530").update();
        // 00:00 of the calendar day 8 ahead is still the club day 7, the last one of a guest.
        Instant afterMidnight = at(TODAY.plusDays(8), "00:00");

        Answer answer = book(afterMidnight);

        assertThat(answer.status()).isEqualTo(201);
        assertThat(events.of(BookingCreated.class)).singleElement()
                .extracting(BookingCreated::localDate).isEqualTo(TODAY.plusDays(7));
    }

    @Test
    void anUnknownOrInactiveCourtOrClubIsNotFound() {
        UUID inactive = data.court(club).inactive().insert();
        UUID otherClub = data.club().insert();
        UUID otherCourt = data.court(otherClub).insert();

        for (UUID courtId : List.of(inactive, otherCourt, UUID.randomUUID())) {
            Answer answer = book(UUID.randomUUID(), courtId, SIX_PM);
            assertThat(answer.status()).isEqualTo(404);
            assertThat(answer.code()).isEqualTo("NOT_FOUND");
        }
        jdbc.sql("UPDATE club SET active = false WHERE id = :id").param("id", club).update();
        assertThat(book(SIX_PM).status()).isEqualTo(404);
    }

    @Test
    void aCustomerThatTheDatabaseCannotHoldIsRejected() {
        for (String name : List.of(" A ", "Ana\\u0000")) {
            Answer answer = send(bookingRequest(UUID.randomUUID(), body(court, SIX_PM, name, "ana@example.com")));
            assertThat(answer.status()).isEqualTo(400);
            assertThat(answer.code()).isEqualTo("VALIDATION_FAILED");
        }
        assertThat(count("booking")).isZero();
    }

    @Test
    void ac_02_04_aPriceChangeDoesNotTouchEarlierBookings() {
        Held before = hold(SIX_PM);

        jdbc.sql("UPDATE price_rule SET price_cents = 3000000").update();
        jdbc.sql("UPDATE club SET deposit_percent = 50").update();
        Held after = hold(tomorrowAt("19:30"));

        assertThat(view(before).<Integer>read("$.priceCents")).isEqualTo(2_400_000);
        assertThat(view(before).<Integer>read("$.depositCents")).isEqualTo(720_000);
        assertThat(view(after).<Integer>read("$.priceCents")).isEqualTo(3_000_000);
        assertThat(view(after).<Integer>read("$.depositCents")).isEqualTo(1_500_000);
    }

    private String slotStatus(Instant startsAt) {
        Answer day = send(get("/api/v1/clubs/{slug}/availability", SLUG)
                .param("date", TODAY.plusDays(1).toString()));
        List<String> statuses = day.read("$.courts[0].slots[?(@.startsAt == '" + startsAt + "')].status");
        return statuses.getFirst();
    }

    private static void withRemoteAddr(String remoteAddr, Runnable action) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr(remoteAddr);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try {
            action.run();
        } finally {
            RequestContextHolder.resetRequestAttributes();
        }
    }
}
