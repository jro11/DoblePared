package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.BookingExpired;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.shared.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** Acceptance tests for Spec 11 booking limits (AC-11-05, AC-11-08, AC-11-09, AC-11-10). */
@Timeout(30)
@ExtendWith(OutputCaptureExtension.class)
class BookingLimitsTest extends BookingScenario {

    private static final Instant SIX_PM = tomorrowAt("18:00");

    @Autowired
    private OnlineBookings onlineBookings;

    @Test
    void ac_11_05_thirdLiveHoldForSameEmailIsRejectedAcrossClubsAndCourts() {
        UUID secondCourt = data.court(club).name("Cancha 2").insert();
        String otherSlug = "club-norte";
        UUID otherClub = openClub(otherSlug, "Club Norte");
        UUID otherCourt = data.court(otherClub).name("Cancha Norte 1").insert();

        UUID firstKey = UUID.randomUUID();
        Answer first = send(bookingRequestFrom("198.51.100.1", SLUG, firstKey,
                body(court, SIX_PM, "Ana Pérez", "Ana@Example.com")));
        Answer second = send(bookingRequestFrom("198.51.100.2", otherSlug, UUID.randomUUID(),
                body(otherCourt, SIX_PM, "Ana Pérez", "ana@example.com")));
        assertThat(first.status()).isEqualTo(201);
        assertThat(second.status()).isEqualTo(201);

        // Third live hold for the same email (different casing, different IP, different court) is rejected.
        Answer third = send(bookingRequestFrom("198.51.100.3", SLUG, UUID.randomUUID(),
                body(secondCourt, tomorrowAt("19:30"), "Ana Pérez", "ANA@EXAMPLE.COM")));
        assertThat(third.status()).isEqualTo(429);
        assertThat(third.code()).isEqualTo("RATE_LIMITED");
        // Whitespace around the email is stripped before comparing live holds too.
        assertThatThrownBy(() -> withRemoteAddr("198.51.100.8", () -> onlineBookings.create(
                new OnlineBookings.Request(SLUG, UUID.randomUUID(), secondCourt, tomorrowAt("19:30"),
                        "Ana Pérez", "  Ana@Example.com  ", "+54 351 555 0000", "es"))))
                .isInstanceOf(ApiException.class)
                .extracting(ex -> ((ApiException) ex).code())
                .isEqualTo(ErrorCode.RATE_LIMITED);
        assertThat(count("booking")).isEqualTo(2);
        assertThat(payments.allOpened()).hasSize(2);
        assertThat(payments.checkouts).hasSize(2);

        // A repeated Idempotency-Key still gets its first answer even while the email is over its limit.
        Answer repeated = send(bookingRequestFrom("198.51.100.1", SLUG, firstKey,
                body(court, SIX_PM, "Ana Pérez", "Ana@Example.com")));
        assertThat(repeated).isEqualTo(first);

        // Once the hold runs out on the clock, it stops counting immediately even before the job expires it.
        clock.advance(Duration.ofMinutes(10));
        assertThat(jdbc.sql("SELECT count(*) FROM booking WHERE status = 'PENDING_PAYMENT'")
                .query(Long.class).single()).isEqualTo(2);

        Answer afterExpiry = send(bookingRequestFrom("198.51.100.4", SLUG, UUID.randomUUID(),
                body(secondCourt, tomorrowAt("19:30"), "Ana Pérez", "ana@example.com")));
        assertThat(afterExpiry.status()).isEqualTo(201);

        // Paying a live hold frees an email slot immediately.
        Answer secondNew = send(bookingRequestFrom("198.51.100.5", otherSlug, UUID.randomUUID(),
                body(otherCourt, tomorrowAt("19:30"), "Ana Pérez", "ana@example.com")));
        assertThat(secondNew.status()).isEqualTo(201);
        assertThat(send(bookingRequestFrom("198.51.100.6", SLUG, UUID.randomUUID(),
                body(secondCourt, tomorrowAt("21:00"), "Ana Pérez", "ana@example.com"))).code())
                .isEqualTo("RATE_LIMITED");

        approve(bookingId(afterExpiry));
        assertThat(send(bookingRequestFrom("198.51.100.7", SLUG, UUID.randomUUID(),
                body(secondCourt, tomorrowAt("21:00"), "Ana Pérez", "ana@example.com"))).status())
                .isEqualTo(201);
    }

    @RepeatedTest(20)
    void ac_11_05_parallelRequestsForSameEmailAcrossDifferentClubsAndCourtsAllowAtMostTwoLiveHolds() {
        String otherSlug = "club-norte";
        UUID otherClub = openClub(otherSlug, "Club Norte");
        List<SlotTarget> targets = List.of(
                new SlotTarget(SLUG, court, tomorrowAt("09:00")),
                new SlotTarget(SLUG, court, tomorrowAt("10:30")),
                new SlotTarget(SLUG, data.court(club).name("Cancha 2").insert(), tomorrowAt("09:00")),
                new SlotTarget(SLUG, data.court(club).name("Cancha 3").insert(), tomorrowAt("09:00")),
                new SlotTarget(SLUG, data.court(club).name("Cancha 4").insert(), tomorrowAt("09:00")),
                new SlotTarget(otherSlug, data.court(otherClub).name("Norte 1").insert(), tomorrowAt("09:00")),
                new SlotTarget(otherSlug, data.court(otherClub).name("Norte 2").insert(), tomorrowAt("09:00")),
                new SlotTarget(otherSlug, data.court(otherClub).name("Norte 3").insert(), tomorrowAt("09:00")),
                new SlotTarget(otherSlug, data.court(otherClub).name("Norte 4").insert(), tomorrowAt("09:00")),
                new SlotTarget(otherSlug, data.court(otherClub).name("Norte 5").insert(), tomorrowAt("09:00")));

        List<Answer> answers = inParallel(targets.size(), i -> {
            SlotTarget target = targets.get(i);
            String email = (i % 2 == 0) ? "Ana@Example.com" : "ana@example.com";
            return send(bookingRequestFrom("198.51.100." + (10 + i), target.slug(), UUID.randomUUID(),
                    body(target.courtId(), target.startsAt(), "Ana " + i, email)));
        });

        assertThat(answers).filteredOn(answer -> answer.status() == 201).hasSize(2);
        assertThat(answers).filteredOn(answer -> answer.status() == 429).hasSize(8)
                .allSatisfy(answer -> assertThat(answer.code()).isEqualTo("RATE_LIMITED"));
        assertThat(count("booking")).isEqualTo(2);
        assertThat(payments.allOpened()).hasSize(2);
        assertThat(payments.checkouts).hasSize(2);
    }

    @Test
    void ac_11_08_eleventhAttemptFromOneIpWithinTenMinutesIsRejected(CapturedOutput output) {
        String ip = "198.51.100.20";
        UUID firstKey = UUID.randomUUID();
        Answer first = send(bookingRequestFrom(ip, SLUG, firstKey,
                body(court, SIX_PM, "Player 1", "p1@example.com")));
        assertThat(first.status()).isEqualTo(201);

        // Attempts 2..10 hit SLOT_TAKEN and still count as attempts without leaking live holds.
        for (int i = 2; i <= 10; i++) {
            Answer taken = send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                    body(court, SIX_PM, "Player " + i, "p" + i + "@example.com")));
            assertThat(taken.status()).isEqualTo(409);
            assertThat(taken.code()).isEqualTo("SLOT_TAKEN");
        }

        // Eleventh attempt within 10 minutes on a free slot is rejected with RATE_LIMITED.
        Answer eleventh = send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                body(court, tomorrowAt("19:30"), "Player 11", "p11@example.com")));
        assertThat(eleventh.status()).isEqualTo(429);
        assertThat(eleventh.code()).isEqualTo("RATE_LIMITED");
        assertThat(count("booking")).isOne();
        assertThat(payments.allOpened()).hasSize(1);
        assertThat(payments.checkouts).hasSize(1);

        // Repeated Idempotency-Key still gets its first answer even while the IP is over its limit.
        Answer repeated = send(bookingRequestFrom(ip, SLUG, firstKey,
                body(court, SIX_PM, "Player 1", "p1@example.com")));
        assertThat(repeated).isEqualTo(first);

        // Another IP can still book.
        Answer otherIp = send(bookingRequestFrom("198.51.100.21", SLUG, UUID.randomUUID(),
                body(court, tomorrowAt("19:30"), "Other", "other@example.com")));
        assertThat(otherIp.status()).isEqualTo(201);

        // Just before 10 minutes pass, the first IP is still blocked.
        clock.advance(Duration.ofMinutes(10).minusSeconds(1));
        assertThat(send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                body(court, tomorrowAt("21:00"), "Player 12", "p12@example.com"))).code())
                .isEqualTo("RATE_LIMITED");

        // When 10 minutes pass, the first IP can book again.
        clock.advance(Duration.ofSeconds(1));
        Answer afterWindow = send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                body(court, tomorrowAt("21:00"), "Player 12", "p12@example.com")));
        assertThat(afterWindow.status()).isEqualTo(201);

        // The IP is never logged.
        assertThat(output).doesNotContain(ip);
    }

    @RepeatedTest(20)
    void ac_11_08_parallelAttemptsFromSameIpAllowAtMostTen() {
        String ip = "198.51.100.30";

        List<Answer> answers = inParallel(20, i -> send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                body(court, SIX_PM, "Player " + i, "p" + i + "@example.com"))));

        assertThat(answers).filteredOn(answer -> answer.status() == 201).hasSize(1);
        assertThat(answers).filteredOn(answer -> answer.status() == 409 && "SLOT_TAKEN".equals(answer.code()))
                .hasSize(9);
        assertThat(answers).filteredOn(answer -> answer.status() == 429 && "RATE_LIMITED".equals(answer.code()))
                .hasSize(10);
        assertThat(count("booking")).isOne();
        assertThat(payments.allOpened()).hasSize(1);
        assertThat(payments.checkouts).hasSize(1);
    }

    /**
     * Uses the default limits (10 attempts / 10 min, 10 live holds / IP) with a 20-minute hold so
     * advancing the test clock by 10 minutes refills the attempt window while keeping all 10 holds live.
     */
    @Test
    void ac_11_09_eleventhLiveHoldFromSameIpIsRejectedAndAllowsRepeatedKey() {
        String ip = "198.51.100.40";
        TenHolds setup = fillTenLiveHolds(ip);

        SlotTarget eleventhSlot = setup.slots().get(10);
        Answer eleventh = bookSlot(ip, eleventhSlot, UUID.randomUUID(), "h10@example.com");
        assertThat(eleventh.status()).isEqualTo(429);
        assertThat(eleventh.code()).isEqualTo("RATE_LIMITED");
        assertThat(count("booking")).isEqualTo(10);
        assertThat(payments.allOpened()).hasSize(10);
        assertThat(payments.checkouts).hasSize(10);

        // Repeated Idempotency-Key still gets its first answer while the IP is at 10 live holds.
        Answer repeated = bookSlot(ip, setup.slots().get(0), setup.firstKey(), "h0@example.com");
        assertThat(repeated).isEqualTo(setup.firstAnswer());

        // Another IP can still book.
        assertThat(bookSlot("198.51.100.41", setup.slots().get(11), UUID.randomUUID(), "other@example.com").status())
                .isEqualTo(201);

        // A rolled-back confirmation/expiration/cancellation must NOT free an IP hold place.
        assertThatThrownBy(() -> inTransaction(() -> {
            publisher.publishEvent(new BookingConfirmed(setup.holdIds().get(0), club, court, TODAY.plusDays(1)));
            publisher.publishEvent(new BookingExpired(setup.holdIds().get(1), club, court, TODAY.plusDays(1)));
            publisher.publishEvent(new BookingCancelled(setup.holdIds().get(2), club, court, TODAY.plusDays(1),
                    CancelledBy.CUSTOMER, false));
            throw new IllegalStateException("rollback");
        })).hasMessage("rollback");
        assertThat(bookSlot(ip, eleventhSlot, UUID.randomUUID(), "h10@example.com").code())
                .isEqualTo("RATE_LIMITED");
    }

    @Test
    void ac_11_09_payingALiveHoldFreesOneIpHoldPlaceWithoutDoubleFree() {
        String ip = "198.51.100.41";
        TenHolds setup = fillTenLiveHolds(ip);
        assertThat(bookSlot(ip, setup.slots().get(10), UUID.randomUUID(), "h10@example.com").code())
                .isEqualTo("RATE_LIMITED");

        // Paying one hold alone frees one IP hold place.
        approve(setup.holdIds().get(0));
        assertThat(bookSlot(ip, setup.slots().get(10), UUID.randomUUID(), "h10@example.com").status())
                .isEqualTo(201);
        assertThat(bookSlot(ip, setup.slots().get(11), UUID.randomUUID(), "h11@example.com").code())
                .isEqualTo("RATE_LIMITED");

        // A second release event for that same already-paid booking must not free another place.
        inTransaction(() -> publisher.publishEvent(new BookingCancelled(setup.holdIds().get(0), club, court,
                TODAY.plusDays(1), CancelledBy.CUSTOMER, true)));
        assertThat(bookSlot(ip, setup.slots().get(11), UUID.randomUUID(), "h11@example.com").code())
                .isEqualTo("RATE_LIMITED");
    }

    @Test
    void ac_11_09_rejectingPaymentFreesOneIpHoldPlace() {
        String ip = "198.51.100.42";
        TenHolds setup = fillTenLiveHolds(ip);
        assertThat(bookSlot(ip, setup.slots().get(10), UUID.randomUUID(), "h10@example.com").code())
                .isEqualTo("RATE_LIMITED");

        reject(setup.holdIds().get(0));
        assertThat(bookSlot(ip, setup.slots().get(10), UUID.randomUUID(), "h10@example.com").status())
                .isEqualTo(201);
        assertThat(bookSlot(ip, setup.slots().get(11), UUID.randomUUID(), "h11@example.com").code())
                .isEqualTo("RATE_LIMITED");
    }

    @Test
    void ac_11_09_cancellingALiveHoldFreesOneIpHoldPlace() {
        String ip = "198.51.100.43";
        TenHolds setup = fillTenLiveHolds(ip);
        assertThat(bookSlot(ip, setup.slots().get(10), UUID.randomUUID(), "h10@example.com").code())
                .isEqualTo("RATE_LIMITED");

        inTransaction(() -> publisher.publishEvent(new BookingCancelled(setup.holdIds().get(0), club, court,
                TODAY.plusDays(1), CancelledBy.CLUB, false)));
        assertThat(bookSlot(ip, setup.slots().get(10), UUID.randomUUID(), "h10@example.com").status())
                .isEqualTo(201);
        assertThat(bookSlot(ip, setup.slots().get(11), UUID.randomUUID(), "h11@example.com").code())
                .isEqualTo("RATE_LIMITED");
    }

    /**
     * Proves a hold stops counting at {@code hold_expires_at} by the clock alone, with no job and
     * no payment/cancel event. Hold 0 expires at t+20m while holds 1..9 expire at t+21m; the
     * 10-minute attempt window refills at t+10m (and t+20m), so attempts never cause the rejection.
     */
    @Test
    void ac_11_09_holdExpiringByClockAloneBeforeJobRunsFreesIpHoldPlace() {
        String ip = "198.51.100.44";
        String otherSlug = "club-norte";
        UUID otherClub = openClub(otherSlug, "Club Norte");
        jdbc.sql("UPDATE club SET hold_minutes = 20").update();
        List<SlotTarget> slots = freeSlots(13, otherSlug, otherClub);

        // t = 0m: hold 0 (expires at t + 20m).
        assertThat(bookSlot(ip, slots.get(0), UUID.randomUUID(), "h0@example.com").status()).isEqualTo(201);
        // t = 1m: holds 1..9 (expire at t + 21m).
        clock.advance(Duration.ofMinutes(1));
        for (int i = 1; i < 10; i++) {
            assertThat(bookSlot(ip, slots.get(i), UUID.randomUUID(), "h" + i + "@example.com").status())
                    .isEqualTo(201);
        }

        // t = 19m59s: attempt bucket refilled at t = 10m (10 attempts free), all 10 holds still live.
        clock.advance(Duration.ofMinutes(19).minusSeconds(1));
        assertThat(bookSlot(ip, slots.get(10), UUID.randomUUID(), "h10@example.com").code())
                .isEqualTo("RATE_LIMITED");

        // t = 20m00s: hold 0 ran out by the clock alone; all 10 rows in DB are still PENDING_PAYMENT.
        clock.advance(Duration.ofSeconds(1));
        assertThat(jdbc.sql("SELECT count(*) FROM booking WHERE status = 'PENDING_PAYMENT'")
                .query(Long.class).single()).isEqualTo(10);

        // Exactly one place freed (hold 0); holds 1..9 plus this new one fill the 10-hold cap again.
        assertThat(bookSlot(ip, slots.get(10), UUID.randomUUID(), "h10@example.com").status()).isEqualTo(201);
        assertThat(bookSlot(ip, slots.get(11), UUID.randomUUID(), "h11@example.com").code())
                .isEqualTo("RATE_LIMITED");
    }

    private TenHolds fillTenLiveHolds(String ip) {
        String otherSlug = "club-norte";
        UUID otherClub = openClub(otherSlug, "Club Norte");
        jdbc.sql("UPDATE club SET hold_minutes = 20").update();

        List<SlotTarget> slots = freeSlots(15, otherSlug, otherClub);
        List<UUID> holdIds = new ArrayList<>();
        UUID firstKey = UUID.randomUUID();
        Answer firstAnswer = null;
        for (int i = 0; i < 10; i++) {
            UUID key = (i == 0) ? firstKey : UUID.randomUUID();
            Answer answer = bookSlot(ip, slots.get(i), key, "h" + i + "@example.com");
            assertThat(answer.status()).isEqualTo(201);
            if (i == 0) {
                firstAnswer = answer;
            }
            holdIds.add(bookingId(answer));
        }
        // Advance 10 minutes: attempt bucket refills completely, all 10 holds still have 10 minutes left.
        clock.advance(Duration.ofMinutes(10));
        return new TenHolds(slots, holdIds, firstKey, firstAnswer);
    }

    private Answer bookSlot(String ip, SlotTarget slot, UUID key, String email) {
        return send(bookingRequestFrom(ip, slot.slug(), key,
                body(slot.courtId(), slot.startsAt(), "Player", email)));
    }

    private record TenHolds(List<SlotTarget> slots, List<UUID> holdIds, UUID firstKey, Answer firstAnswer) {
    }

    @Test
    void ac_11_09_providerFailureAndSlotTakenNeverLeakIpHoldPlaces() {
        String ip = "198.51.100.45";
        String otherSlug = "club-norte";
        UUID otherClub = openClub(otherSlug, "Club Norte");
        jdbc.sql("UPDATE club SET hold_minutes = 20").update();
        List<SlotTarget> slots = freeSlots(15, otherSlug, otherClub);

        // Fill 9 live holds from ip.
        for (int i = 0; i < 9; i++) {
            SlotTarget slot = slots.get(i);
            assertThat(send(bookingRequestFrom(ip, slot.slug(), UUID.randomUUID(),
                    body(slot.courtId(), slot.startsAt(), "Player " + i, "e" + i + "@example.com"))).status())
                    .isEqualTo(201);
        }

        // Advance 10 minutes so the attempt bucket is completely full again while 9 holds stay live.
        clock.advance(Duration.ofMinutes(10));

        // 1) SLOT_TAKEN rolls back Transaction A and must NOT consume the 10th IP hold slot.
        SlotTarget takenSlot = slots.get(0);
        assertThat(send(bookingRequestFrom(ip, takenSlot.slug(), UUID.randomUUID(),
                body(takenSlot.courtId(), takenSlot.startsAt(), "Rival", "rival@example.com"))).code())
                .isEqualTo("SLOT_TAKEN");

        // 2) Provider failure expires the booking in Transaction B and must NOT leave the 10th IP hold slot taken.
        payments.providerIsDown();
        SlotTarget providerFailSlot = slots.get(9);
        assertThat(send(bookingRequestFrom(ip, providerFailSlot.slug(), UUID.randomUUID(),
                body(providerFailSlot.courtId(), providerFailSlot.startsAt(), "Fail", "fail@example.com"))).code())
                .isEqualTo("PAYMENT_PROVIDER_UNAVAILABLE");
        payments.reset();

        // 3) The 10th IP hold slot is still free and accepts a booking; the 11th is rejected.
        SlotTarget tenthSlot = slots.get(10);
        assertThat(send(bookingRequestFrom(ip, tenthSlot.slug(), UUID.randomUUID(),
                body(tenthSlot.courtId(), tenthSlot.startsAt(), "Tenth", "tenth@example.com"))).status())
                .isEqualTo(201);
        SlotTarget eleventhSlot = slots.get(11);
        assertThat(send(bookingRequestFrom(ip, eleventhSlot.slug(), UUID.randomUUID(),
                body(eleventhSlot.courtId(), eleventhSlot.startsAt(), "Eleventh", "eleventh@example.com"))).code())
                .isEqualTo("RATE_LIMITED");
    }

    /**
     * Seeds 6 live holds with a 20-minute hold, advances 10 minutes to refill the attempt window
     * to 10, then sends 8 parallel requests from the same IP with 8 distinct emails across 2 clubs:
     * only the IP live-hold limit (4 places left) can reject the extra 4 requests.
     */
    @RepeatedTest(20)
    void ac_11_09_parallelLiveHoldsFromSameIpAcrossClubsAllowAtMostTen() {
        String ip = "198.51.100.48";
        String otherSlug = "club-norte";
        UUID otherClub = openClub(otherSlug, "Club Norte");
        jdbc.sql("UPDATE club SET hold_minutes = 20").update();
        List<SlotTarget> slots = freeSlots(14, otherSlug, otherClub);

        for (int i = 0; i < 6; i++) {
            SlotTarget slot = slots.get(i);
            assertThat(send(bookingRequestFrom(ip, slot.slug(), UUID.randomUUID(),
                    body(slot.courtId(), slot.startsAt(), "Seed " + i, "seed" + i + "@example.com"))).status())
                    .isEqualTo(201);
        }
        clock.advance(Duration.ofMinutes(10));

        List<Answer> parallel = inParallel(8, i -> {
            SlotTarget slot = slots.get(6 + i);
            return send(bookingRequestFrom(ip, slot.slug(), UUID.randomUUID(),
                    body(slot.courtId(), slot.startsAt(), "Burst " + i, "burst" + i + "@example.com")));
        });

        assertThat(parallel).filteredOn(answer -> answer.status() == 201).hasSize(4);
        assertThat(parallel).filteredOn(answer -> answer.status() == 429).hasSize(4)
                .allSatisfy(answer -> assertThat(answer.code()).isEqualTo("RATE_LIMITED"));
        assertThat(count("booking")).isEqualTo(10);
        assertThat(payments.allOpened()).hasSize(10);
        assertThat(payments.checkouts).hasSize(10);
    }

    @Test
    void ac_11_10_changingForwardedHeadersDirectlyCountsAsSameIp() {
        String ip = "198.51.100.50";

        for (int i = 1; i <= 10; i++) {
            Answer answer = send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                    body(court, SIX_PM, "Spoof " + i, "spoof" + i + "@example.com"))
                    .header("X-Forwarded-For", "203.0.113." + i)
                    .header("Forwarded", "for=203.0.113." + i));
            assertThat(answer.status()).isIn(201, 409);
        }

        Answer eleventh = send(bookingRequestFrom(ip, SLUG, UUID.randomUUID(),
                body(court, tomorrowAt("19:30"), "Spoof 11", "spoof11@example.com"))
                .header("X-Forwarded-For", "203.0.113.99")
                .header("Forwarded", "for=203.0.113.99"));
        assertThat(eleventh.status()).isEqualTo(429);
        assertThat(eleventh.code()).isEqualTo("RATE_LIMITED");
    }

    private UUID openClub(String slug, String name) {
        UUID otherClub = data.club().slug(slug).name(name).insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(otherClub, weekday, 540, 1440);
        }
        data.priceRule(otherClub).price(PRICE).insert();
        return otherClub;
    }

    private List<SlotTarget> freeSlots(int needed, String otherSlug, UUID otherClub) {
        UUID court2 = data.court(club).name("Cancha 2").insert();
        UUID otherCourt1 = data.court(otherClub).name("Norte 1").insert();
        UUID otherCourt2 = data.court(otherClub).name("Norte 2").insert();
        List<SlotTarget> targets = new ArrayList<>();
        List<String> times = List.of("09:00", "10:30", "12:00", "13:30", "15:00", "16:30", "18:00", "19:30");
        for (String time : times) {
            Instant startsAt = tomorrowAt(time);
            targets.add(new SlotTarget(SLUG, court, startsAt));
            targets.add(new SlotTarget(SLUG, court2, startsAt));
            targets.add(new SlotTarget(otherSlug, otherCourt1, startsAt));
            targets.add(new SlotTarget(otherSlug, otherCourt2, startsAt));
            if (targets.size() >= needed) {
                break;
            }
        }
        return targets.subList(0, needed);
    }

    private UUID bookingId(Answer answer) {
        String reference = answer.read("$.reference");
        return jdbc.sql("SELECT id FROM booking WHERE reference = :reference")
                .param("reference", reference)
                .query(UUID.class)
                .single();
    }

    private record SlotTarget(String slug, UUID courtId, Instant startsAt) {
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
