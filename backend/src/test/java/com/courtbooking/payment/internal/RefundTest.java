package com.courtbooking.payment.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.api.model.RefundStatus;
import com.courtbooking.payment.PaymentChargedBack;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.RefundFailed;
import com.courtbooking.payment.RefundReason;
import com.courtbooking.payment.RefundSucceeded;
import com.courtbooking.payment.RefundView;
import com.courtbooking.payment.internal.fake.FakeGateway.Operation;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.IllegalTransactionStateException;

class RefundTest extends PaymentTest {

    private static final List<Duration> BACKOFF = List.of(Duration.ofMinutes(1), Duration.ofMinutes(5),
            Duration.ofMinutes(30), Duration.ofHours(2), Duration.ofHours(12));

    @Test
    void aRefundBelongsToTheTransactionOfItsReason() {
        Held held = paid();

        assertThatThrownBy(() -> payments.requestFullRefund(held.bookingId(), RefundReason.CLUB_CANCELLED))
                .isInstanceOf(IllegalTransactionStateException.class);
        transaction.executeWithoutResult(status -> {
            payments.requestFullRefund(held.bookingId(), RefundReason.CLUB_CANCELLED);
            status.setRollbackOnly();
        });

        assertThat(count("refund")).isZero();
    }

    @Test
    void nothingIsRefundedWhenNothingWasPaid() {
        Held held = checkedOut();

        request(held);
        refunds.run();

        assertThat(count("refund")).isZero();
        assertThat(provider.calls(Operation.REFUND)).isZero();
    }

    @Test
    void aPaidBookingIsRefundedInFullOnce() {
        Held held = paid();
        request(held);
        request(held);

        refunds.run();
        request(held);
        refunds.run();

        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
        assertThat(provider.calls(Operation.REFUND)).isEqualTo(1);
        assertThat(status(held)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(booking.received(RefundSucceeded.class))
                .containsExactly(new RefundSucceeded(refundId(held), held.bookingId()));
        RefundView refund = payments.ofBooking(held.bookingId()).flatMap(PaymentView::refund).orElseThrow();
        assertThat(refund.status()).isEqualTo(RefundStatus.SUCCEEDED);
        assertThat(refund.amountCents()).isEqualTo(AMOUNT);
        assertThat(refund.completedAt()).contains(clock.instant());
    }

    @RepeatedTest(10)
    void twoCancellationsAtOnceMakeOneRefund() {
        Held held = paid();

        atOnce(2, () -> {
            request(held);
            return null;
        });

        assertThat(count("refund")).isEqualTo(1);
    }

    @Test
    void ac_04_06_theThirdAttemptSucceedsWithTheSameKey() {
        Held held = paid();
        request(held);
        provider.failNext(Operation.REFUND, 2);

        refunds.run();
        clock.advance(Duration.ofMinutes(1));
        refunds.run();
        assertThat(refundColumn(held, "status")).isEqualTo("PENDING");
        clock.advance(Duration.ofMinutes(5));
        refunds.run();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(refundColumn(held, "attempts")).isEqualTo("3");
        UUID key = refundId(held);
        assertThat(provider.refundKeys()).containsExactly(key, key, key);
        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
        assertThat(booking.received(RefundFailed.class)).isEmpty();
    }

    @Test
    void aRefundWaitsLongerAfterEachFailureAndIsGivenUpAfterTheSixth() {
        Held held = paid();
        request(held);
        provider.failNext(Operation.REFUND, 100);

        refunds.run();
        for (Duration wait : BACKOFF) {
            int calls = provider.calls(Operation.REFUND);
            clock.advance(wait.minusSeconds(1));
            refunds.run();
            assertThat(provider.calls(Operation.REFUND)).as("before %s", wait).isEqualTo(calls);
            clock.advance(Duration.ofSeconds(1));
            refunds.run();
            assertThat(provider.calls(Operation.REFUND)).as("after %s", wait).isEqualTo(calls + 1);
        }
        clock.advance(Duration.ofDays(3));
        refunds.run();

        assertThat(provider.calls(Operation.REFUND)).isEqualTo(6);
        assertThat(refundColumn(held, "status")).isEqualTo("FAILED");
        assertThat(refundColumn(held, "last_error")).contains("Fake failure");
        assertThat(status(held)).isEqualTo(PaymentStatus.PAID);
        assertThat(booking.received(RefundFailed.class))
                .containsExactly(new RefundFailed(refundId(held), held.bookingId()));
        RefundView failed = payments.ofBooking(held.bookingId()).flatMap(PaymentView::refund).orElseThrow();
        assertThat(failed.status()).isEqualTo(RefundStatus.FAILED);
        assertThat(failed.completedAt()).isEmpty();
    }

    @Test
    void aProcessThatDiesBetweenAskingAndSavingDoesNotRefundTwice() {
        Held held = paid();
        request(held);
        provider.afterCall(Operation.REFUND, () -> {
            throw new ProcessDied();
        });
        assertThatThrownBy(refunds::run).isInstanceOf(ProcessDied.class);
        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
        assertThat(refundColumn(held, "status")).isEqualTo("PENDING");
        assertThat(status(held)).isEqualTo(PaymentStatus.PAID);

        // Another process: it leaves the claim alone until it runs out.
        provider.afterCall(Operation.REFUND, () -> { });
        refunds.run();
        assertThat(provider.calls(Operation.REFUND)).isEqualTo(1);
        clock.advance(RefundSender.LEASE);
        refunds.run();

        UUID key = refundId(held);
        assertThat(provider.refundKeys()).containsExactly(key, key);
        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(status(held)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
    }

    @Test
    void aRefundWhoseAnswerIsLostIsNotMadeTwice() {
        Held held = paid();
        request(held);
        provider.loseNextAnswer(Operation.REFUND);

        refunds.run();
        clock.advance(Duration.ofMinutes(1));
        refunds.run();

        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
    }

    @Test
    void aNotificationCompletesARefundWhoseAnswerWasLost() {
        Held held = paid();
        request(held);
        provider.loseNextAnswer(Operation.REFUND);
        refunds.run();

        processor.process(held.orderId());
        clock.advance(Duration.ofDays(1));
        refunds.run();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(status(held)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(provider.calls(Operation.REFUND)).isEqualTo(1);
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
    }

    @RepeatedTest(10)
    void twoProcessesAtOnceSendARefundOnce() {
        Held held = paid();
        request(held);

        atOnce(2, () -> {
            refunds.run();
            return null;
        });

        assertThat(provider.calls(Operation.REFUND)).isEqualTo(1);
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
    }

    @RepeatedTest(10)
    void theJobAndANotificationAtOnceSucceedTheRefundOnce() {
        Held held = paid();
        request(held);
        CyclicBarrier refunded = new CyclicBarrier(2);
        CyclicBarrier read = new CyclicBarrier(2);
        // Both know the money is back before either saves it.
        provider.afterCall(Operation.REFUND, () -> {
            await(refunded);
            await(read);
        });
        provider.afterCall(Operation.GET, () -> await(read));
        Thread job = Thread.ofPlatform().start(refunds::run);
        await(refunded);

        processor.process(held.orderId());
        join(job);

        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(status(held)).isEqualTo(PaymentStatus.REFUNDED);
    }

    @Test
    void aLatePaymentCanBeRefundedByTheListenerOfItsApproval() {
        Held held = checkedOut();
        booking.onApproved(event -> payments.requestFullRefund(event.bookingId(), RefundReason.LATE_PAYMENT));

        checkoutPage.resolve(held.orderId(), true);
        refunds.run();

        assertThat(refundColumn(held, "reason")).isEqualTo("LATE_PAYMENT");
        assertThat(status(held)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
    }

    @Test
    void aRefundTheProviderAlreadyMadeIsNeverGivenUp() {
        Held held = paid();
        request(held);
        booking.onRefunded(event -> {
            throw new IllegalStateException("The listener fails");
        });
        for (int run = 0; run < 7; run++) {
            refunds.run();
            clock.advance(RefundSender.LEASE);
        }
        booking.onRefunded(event -> { });
        provider.failNext(Operation.REFUND, 1);

        refunds.run();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(status(held)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(booking.received(RefundFailed.class)).isEmpty();
        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
    }

    @Test
    void aRefundIsNotGivenUpWhileTheProviderCannotSayWhetherTheMoneyWentBack() {
        Held held = paid();
        request(held);
        failFiveTimes(held);
        provider.failNext(Operation.REFUND, 2);
        provider.failNext(Operation.GET, 1);
        Duration longest = BACKOFF.getLast();
        clock.advance(longest);

        refunds.run();

        assertThat(refundColumn(held, "status")).isEqualTo("PENDING");
        assertThat(booking.received(RefundFailed.class)).isEmpty();

        clock.advance(longest.minusSeconds(1));
        refunds.run();
        assertThat(provider.calls(Operation.REFUND)).isEqualTo(6);
        clock.advance(Duration.ofSeconds(1));
        refunds.run();

        assertThat(provider.calls(Operation.REFUND)).isEqualTo(7);
        assertThat(refundColumn(held, "status")).isEqualTo("FAILED");
        assertThat(booking.received(RefundFailed.class))
                .containsExactly(new RefundFailed(refundId(held), held.bookingId()));
    }

    @Test
    void aSlowLastAttemptDoesNotGiveUpARefundClaimedAgain() {
        Held held = paid();
        request(held);
        failFiveTimes(held);
        clock.advance(BACKOFF.getLast());
        SlowSenders senders = twoSenders();

        provider.failNext(Operation.REFUND, 1);
        senders.answerFirst();

        assertThat(refundColumn(held, "status")).isEqualTo("PENDING");
        assertThat(booking.received(RefundFailed.class)).isEmpty();

        senders.answerSecond();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
        assertThat(booking.received(RefundFailed.class)).isEmpty();
    }

    @Test
    void aSlowSenderThatFailsLeavesTheClaimOfTheSecondAlone() {
        Held held = paid();
        request(held);
        SlowSenders senders = twoSenders();
        String lease = refundColumn(held, "next_attempt_at");

        provider.failNext(Operation.REFUND, 1);
        senders.answerFirst();

        assertThat(refundColumn(held, "next_attempt_at")).isEqualTo(lease);
        assertThat(column("refund", "COALESCE(last_error, 'none')", "payment_id", held.paymentId()))
                .isEqualTo("none");
        assertThat(refundColumn(held, "attempts")).isEqualTo("2");

        senders.answerSecond();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
    }

    @Test
    void aSlowSenderThatSucceedsSettlesTheRefundTheSecondClaimed() {
        Held held = paid();
        request(held);
        SlowSenders senders = twoSenders();

        senders.answerFirst();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");

        provider.failNext(Operation.REFUND, 1);
        senders.answerSecond();

        assertThat(refundColumn(held, "status")).isEqualTo("SUCCEEDED");
        assertThat(column("refund", "COALESCE(last_error, 'none')", "payment_id", held.paymentId()))
                .isEqualTo("none");
        assertThat(booking.received(RefundSucceeded.class)).hasSize(1);
        assertThat(provider.timesRefunded(held.orderId())).isEqualTo(1);
    }

    @Test
    void aPendingRefundIsNotSentAfterAChargeback() {
        Held held = paid();
        request(held);
        provider.change(held.orderId(), OrderStatus.CHARGED_BACK);

        processor.process(held.orderId());
        refunds.run();

        assertThat(provider.calls(Operation.REFUND)).isZero();
        assertThat(refundColumn(held, "status")).isEqualTo("FAILED");
        assertThat(refundColumn(held, "last_error")).contains("CHARGED_BACK");
        assertThat(booking.received(RefundFailed.class)).isEmpty();
        assertThat(booking.received(PaymentChargedBack.class)).hasSize(1);
        RefundView closed = payments.ofBooking(held.bookingId()).flatMap(PaymentView::refund).orElseThrow();
        assertThat(closed.status()).isEqualTo(RefundStatus.FAILED);
        assertThat(closed.completedAt()).isEmpty();
    }

    @Test
    void theJobSendsNoRefundOfAPaymentThatIsNotPaid() {
        Held held = paid();
        request(held);
        jdbc.sql("UPDATE payment SET status = 'CHARGED_BACK' WHERE id = :id").param("id", held.paymentId()).update();

        refunds.run();

        assertThat(provider.calls(Operation.REFUND)).isZero();
        assertThat(refundColumn(held, "status")).isEqualTo("FAILED");
        assertThat(refundColumn(held, "last_error")).contains("CHARGED_BACK");
        assertThat(booking.received(RefundFailed.class)).isEmpty();
    }

    /** Fails up to the attempt before the last one. */
    private void failFiveTimes(Held held) {
        provider.failNext(Operation.REFUND, 5);
        refunds.run();
        for (Duration wait : BACKOFF.subList(0, 4)) {
            clock.advance(wait);
            refunds.run();
        }
        assertThat(refundColumn(held, "attempts")).isEqualTo("5");
    }

    /**
     * Two processes with the same refund: the second claims it when the claim of the
     * first ran out, and both are waiting for the provider.
     */
    private SlowSenders twoSenders() {
        List<CountDownLatch> arrived = List.of(new CountDownLatch(1), new CountDownLatch(1));
        List<CountDownLatch> released = List.of(new CountDownLatch(1), new CountDownLatch(1));
        AtomicInteger next = new AtomicInteger();
        provider.beforeCall(Operation.REFUND, () -> {
            int sender = next.getAndIncrement();
            arrived.get(sender).countDown();
            await(released.get(sender));
        });
        Thread first = Thread.ofPlatform().start(refunds::run);
        await(arrived.get(0));
        clock.advance(RefundSender.LEASE);
        Thread second = Thread.ofPlatform().start(refunds::run);
        await(arrived.get(1));
        return new SlowSenders(released, first, second);
    }

    private record SlowSenders(List<CountDownLatch> released, Thread first, Thread second) {

        void answerFirst() {
            released.get(0).countDown();
            join(first);
        }

        void answerSecond() {
            released.get(1).countDown();
            join(second);
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(20, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            throw new AssertionError(exception);
        }
    }

    private void request(Held held) {
        transaction.executeWithoutResult(status ->
                payments.requestFullRefund(held.bookingId(), RefundReason.CUSTOMER_CANCELLED));
    }

    private UUID refundId(Held held) {
        return UUID.fromString(refundColumn(held, "id"));
    }

    private static void join(Thread thread) {
        try {
            thread.join(Duration.ofSeconds(30));
        } catch (InterruptedException exception) {
            throw new AssertionError(exception);
        }
        assertThat(thread.isAlive()).isFalse();
    }
}
