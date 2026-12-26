package com.courtbooking.booking.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.LatePaymentRefunded;
import com.courtbooking.payment.RefundReason;
import com.courtbooking.shared.CourtLock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/** Requests and events that really run at the same time, on the real database. */
class BookingConcurrencyTest extends BookingScenario {

    private static final Instant SIX_PM = tomorrowAt("18:00");

    @Autowired
    private BookingMaintenance maintenance;

    @Autowired
    private CourtLock courtLock;

    @RepeatedTest(10)
    void ac_03_01_fiftyRequestsForOneSlotSellItOnce() {
        List<Answer> answers = inParallel(50, i -> send(bookingRequestFrom("198.51.100." + (i + 1), SLUG,
                UUID.randomUUID(), body(court, SIX_PM, "Player " + i, "player" + i + "@example.com"))));

        assertThat(answers).filteredOn(answer -> answer.status() == 201).hasSize(1);
        assertThat(answers).filteredOn(answer -> answer.status() == 409).hasSize(49)
                .allSatisfy(answer -> assertThat(answer.code()).isEqualTo("SLOT_TAKEN"));
        assertThat(count("booking")).isOne();
        assertThat(payments.checkouts).hasSize(1);
        assertThat(payments.allOpened()).hasSize(1);
    }

    @RepeatedTest(5)
    void ac_03_07_theSameKeyAtTheSameTimeGivesOneBookingAndEqualAnswers() {
        UUID key = UUID.randomUUID();
        // The provider answers only when the other requests are already waiting for it.
        payments.onCheckout = details -> await().atMost(Duration.ofSeconds(20))
                .until(() -> payments.lookups.get() >= 19);

        List<Answer> answers = inParallel(20, i -> book(key, court, SIX_PM));

        assertThat(answers).containsOnly(answers.getFirst());
        assertThat(answers.getFirst().status()).isEqualTo(201);
        assertThat(count("booking")).isOne();
        assertThat(payments.checkouts).hasSize(1);
    }

    @Test
    void ac_03_07_requestsWaitingForTheSameKeyShareItsFailure() {
        UUID key = UUID.randomUUID();
        payments.onCheckout = details -> {
            await().atMost(Duration.ofSeconds(20)).until(() -> payments.lookups.get() >= 9);
            payments.providerIsDown();
            payments.onCheckout.accept(details);
        };

        List<Answer> answers = inParallel(10, i -> book(key, court, SIX_PM));

        assertThat(answers).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(502);
            assertThat(answer.code()).isEqualTo("PAYMENT_PROVIDER_UNAVAILABLE");
        });
        assertThat(count("booking")).isOne();
        assertThat(occupying()).isZero();
    }

    /** More requests wait than the pool has connections, and the application keeps working. */
    @Test
    void aRepeatedKeyHoldsNoDatabaseConnectionWhileItWaits() throws Exception {
        UUID key = UUID.randomUUID();
        UUID otherCourt = data.court(club).insert();
        CountDownLatch providerAnswers = new CountDownLatch(1);
        payments.onCheckout = details -> {
            if (details.title().startsWith("Seña Cancha 1,")) {
                awaitLatch(providerAnswers);
            }
        };
        CompletableFuture<List<Answer>> repeated =
                CompletableFuture.supplyAsync(() -> inParallel(30, i -> book(key, court, SIX_PM)));
        try {
            await().atMost(Duration.ofSeconds(20)).until(() -> payments.lookups.get() >= 29);

            Answer unrelated = CompletableFuture.supplyAsync(() -> book(UUID.randomUUID(), otherCourt, SIX_PM))
                    .get(10, TimeUnit.SECONDS);

            assertThat(unrelated.status()).isEqualTo(201);
        } finally {
            providerAnswers.countDown();
        }
        assertThat(repeated.get(30, TimeUnit.SECONDS)).allSatisfy(answer -> assertThat(answer.status())
                .isEqualTo(201));
    }

    /** The clock stands still until the test moves it, so no real time has to pass. */
    @Test
    void ac_03_07_aRepeatedKeyStopsWaitingForTheCheckoutAfterThirtySeconds() throws Exception {
        UUID key = UUID.randomUUID();
        CountDownLatch providerAnswers = new CountDownLatch(1);
        payments.onCheckout = details -> awaitLatch(providerAnswers);
        CompletableFuture<Answer> first = CompletableFuture.supplyAsync(() -> book(key, court, SIX_PM));
        try {
            await().atMost(Duration.ofSeconds(10)).until(() -> !payments.checkouts.isEmpty());
            CompletableFuture<Answer> repeated = CompletableFuture.supplyAsync(() -> book(key, court, SIX_PM));
            await().atMost(Duration.ofSeconds(10)).until(() -> payments.lookups.get() > 0);

            clock.advance(Duration.ofSeconds(29));
            int looks = payments.lookups.get();
            await().atMost(Duration.ofSeconds(10)).until(() -> payments.lookups.get() > looks + 1);
            assertThat(repeated).isNotDone();
            clock.advance(Duration.ofSeconds(1));

            Answer gaveUp = repeated.get(10, TimeUnit.SECONDS);
            assertThat(gaveUp.status()).isEqualTo(502);
            assertThat(gaveUp.code()).isEqualTo("PAYMENT_PROVIDER_UNAVAILABLE");
        } finally {
            providerAnswers.countDown();
        }
        assertThat(first.get(10, TimeUnit.SECONDS).status()).isEqualTo(201);
    }

    /**
     * A rival has inserted its booking and not committed yet. Without the court lock the
     * late payment would not see it, fail on booking_no_overlap and be rolled back.
     */
    @Test
    void ac_03_06_aLatePaymentWaitsForWhoeverHoldsTheCourt() throws Exception {
        Held late = hold(SIX_PM);
        clock.advance(Duration.ofMinutes(11));
        maintenance.expireRunOutHolds();
        CountDownLatch inserted = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        CompletableFuture<Void> rival = CompletableFuture.runAsync(() -> inTransaction(() -> {
            courtLock.acquire(court);
            data.booking(club, court).between(SIX_PM, SIX_PM.plus(Duration.ofMinutes(90))).insert();
            inserted.countDown();
            awaitLatch(commit);
        }));
        CompletableFuture<Void> approval;
        try {
            awaitLatch(inserted);
            approval = CompletableFuture.runAsync(() -> approve(late.id()));
            await().atMost(Duration.ofSeconds(10)).until(() -> waitingForALock() > 0);
        } finally {
            commit.countDown();
        }
        rival.get(10, TimeUnit.SECONDS);
        approval.get(10, TimeUnit.SECONDS);

        assertThat(status(late.id())).isEqualTo("EXPIRED");
        assertThat(payments.refunds)
                .containsExactly(new FakePayments.Refund(late.id(), RefundReason.LATE_PAYMENT));
    }

    private long waitingForALock() {
        return jdbc.sql("""
                SELECT count(*) FROM pg_stat_activity
                WHERE wait_event_type = 'Lock' AND datname = current_database()
                """).query(Long.class).single();
    }

    @RepeatedTest(5)
    void theSameKeyForTwoCourtsAtTheSameTimeIsAConflictForOne() {
        UUID key = UUID.randomUUID();
        List<UUID> courts = List.of(court, data.court(club).insert());

        List<Answer> answers = inParallel(2, i -> book(key, courts.get(i), SIX_PM));

        assertThat(answers).extracting(Answer::status).containsExactlyInAnyOrder(201, 409);
        assertThat(answers).filteredOn(answer -> answer.status() == 409).singleElement()
                .extracting(Answer::code).isEqualTo("CONFLICT");
        assertThat(count("booking")).isOne();
    }

    @RepeatedTest(20)
    void aLatePaymentAgainstANewBookingSellsTheSlotOnce() {
        Held late = hold(SIX_PM);
        clock.advance(Duration.ofMinutes(11));
        maintenance.expireRunOutHolds();

        List<Integer> answers = inParallel(2, i -> {
            if (i == 0) {
                approve(late.id());
                return 0;
            }
            return book(UUID.randomUUID(), court, SIX_PM).status();
        });

        assertThat(occupying()).isOne();
        if (status(late.id()).equals("CONFIRMED")) {
            assertThat(answers.get(1)).isEqualTo(409);
            assertThat(payments.refunds).isEmpty();
        } else {
            assertThat(answers.get(1)).isEqualTo(201);
            assertThat(payments.refunds).extracting(FakePayments.Refund::bookingId).containsExactly(late.id());
        }
    }

    @RepeatedTest(20)
    void aPaymentAgainstTheJobThatExpiresHoldsConfirms() {
        Held held = hold(SIX_PM);
        clock.advance(Duration.ofMinutes(10));

        inParallel(2, i -> {
            if (i == 0) {
                approve(held.id());
            } else {
                maintenance.expireRunOutHolds();
            }
            return 0;
        });

        assertThat(status(held.id())).isEqualTo("CONFIRMED");
        assertThat(payments.refunds).isEmpty();
    }

    @RepeatedTest(5)
    void theSameApprovalManyTimesAtOnceConfirmsOnce() {
        Held held = hold(SIX_PM);

        inParallel(8, i -> {
            approve(held.id());
            return 0;
        });

        assertThat(status(held.id())).isEqualTo("CONFIRMED");
        assertThat(events.of(BookingConfirmed.class)).hasSize(1);
    }

    @RepeatedTest(5)
    void theSameLateApprovalManyTimesAtOnceRefundsOnce() {
        Held late = hold(SIX_PM);
        clock.advance(Duration.ofMinutes(11));
        hold(SIX_PM);
        inTransaction(() -> payments.markPaid(late.id()));

        inParallel(8, i -> {
            approve(late.id());
            return 0;
        });

        assertThat(payments.refunds).hasSize(1);
        assertThat(events.of(LatePaymentRefunded.class)).hasSize(1);
    }

    @RepeatedTest(20)
    void cancellingWhileThePaymentArrivesNeverLosesTheDeposit() {
        Held held = hold(at(TODAY.plusDays(3), "18:00"));

        List<Integer> answers = inParallel(2, i -> {
            if (i == 0) {
                approve(held.id());
                return 200;
            }
            return cancel(held).status();
        });

        // Either it was still pending and could not be cancelled, or it was cancelled and refunded.
        if (answers.get(1) == 200) {
            assertThat(status(held.id())).isEqualTo("CANCELLED");
            assertThat(payments.refunds).hasSize(1);
        } else {
            assertThat(answers.get(1)).isEqualTo(409);
            assertThat(status(held.id())).isEqualTo("CONFIRMED");
            assertThat(payments.refunds).isEmpty();
        }
    }

    @RepeatedTest(10)
    void cancellingAtTheSameTimeRefundsOnce() {
        Held held = confirmed(at(TODAY.plusDays(3), "18:00"));

        List<Integer> answers = inParallel(6, i -> {
            if (i == 0) {
                approve(held.id());
                return 200;
            }
            return cancel(held).status();
        });

        assertThat(answers).containsOnly(200);
        assertThat(status(held.id())).isEqualTo("CANCELLED");
        assertThat(payments.refunds).hasSize(1);
        assertThat(events.of(BookingCancelled.class)).hasSize(1);
    }

    private static void awaitLatch(CountDownLatch latch) {
        try {
            assertThat(latch.await(60, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            throw new AssertionError(exception);
        }
    }
}
