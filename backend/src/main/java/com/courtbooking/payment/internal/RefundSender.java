package com.courtbooking.payment.internal;

import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.payment.RefundFailed;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Sends the pending refunds (spec 04). A refund is claimed and committed, sent
 * outside any transaction and its answer saved in another one. If the process dies in
 * between, the refund is sent again with the same id, which the provider takes as the
 * same request.
 *
 * <p>Giving a refund up makes the club pay it back by hand, so it only happens when the
 * provider says that the money is still there. While it cannot say, the refund stays
 * pending and is tried at the longest interval.
 */
@Component
class RefundSender {

    /** How long a claimed refund is left to the process that claimed it. */
    static final Duration LEASE = Duration.ofMinutes(5);

    /** The waits after each failed attempt. After the last attempt the refund may be given up. */
    private static final List<Duration> BACKOFF = List.of(Duration.ofMinutes(1), Duration.ofMinutes(5),
            Duration.ofMinutes(30), Duration.ofHours(2), Duration.ofHours(12));
    private static final int BATCH = 100;
    private static final int ERROR_LENGTH = 500;

    private static final Logger log = LoggerFactory.getLogger(RefundSender.class);

    private final PaymentStore store;
    private final Gateways gateways;
    private final PaymentProcessor processor;
    private final TransactionTemplate transaction;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    RefundSender(PaymentStore store, Gateways gateways, PaymentProcessor processor, TransactionTemplate transaction,
            ApplicationEventPublisher events, Clock clock) {
        this.store = store;
        this.gateways = gateways;
        this.processor = processor;
        this.transaction = transaction;
        this.events = events;
        this.clock = clock;
    }

    void run() {
        for (int sent = 0; sent < BATCH; sent++) {
            Instant now = clock.instant();
            Optional<DueRefund> refund = store.claimDueRefund(gateways.provider(), now, now.plus(LEASE));
            if (refund.isEmpty()) {
                return;
            }
            try {
                send(refund.get());
            } catch (RuntimeException failure) {
                // Still pending: it is sent again, with the same id, when the claim runs out.
                log.error("Refund {} could not be saved", refund.get().id(), failure);
            }
        }
    }

    private void send(DueRefund refund) {
        if (refund.paymentStatus() != PaymentStatus.PAID) {
            log.warn("Refund {} is not sent: its payment is {}", refund.id(), refund.paymentStatus());
            store.closeRefund(refund.paymentId(), "Not sent: the payment is " + refund.paymentStatus());
            return;
        }
        try {
            gateways.active().refund(new RefundRequest(new ClubId(refund.clubId()), refund.providerOrderId(),
                    refund.id(), refund.amountCents()));
        } catch (RuntimeException failure) {
            failed(refund, failure);
            return;
        }
        transaction.executeWithoutResult(status ->
                store.lock(refund.paymentId()).ifPresent(processor::refundCompleted));
    }

    private void failed(DueRefund refund, RuntimeException failure) {
        String error = failure.getClass().getSimpleName() + ": " + failure.getMessage();
        String stored = error.substring(0, Math.min(error.length(), ERROR_LENGTH));
        log.warn("Refund {}: attempt {} failed", refund.id(), refund.attempts(), failure);
        if (refund.attempts() <= BACKOFF.size()) {
            store.retryRefund(refund, clock.instant().plus(BACKOFF.get(refund.attempts() - 1)), stored);
            return;
        }
        lastAttemptFailed(refund, stored);
    }

    private void lastAttemptFailed(DueRefund refund, String error) {
        Optional<ProviderOrder> order = ask(refund);
        OrderStatus answer = order.map(ProviderOrder::status).orElse(OrderStatus.UNKNOWN);
        switch (answer) {
            case PAID -> giveUp(refund, error);
            // The money went back after all.
            case REFUNDED, CHARGED_BACK -> processor.apply(refund.paymentId(), order.orElseThrow());
            case PENDING, FAILED, EXPIRED, UNKNOWN -> {
                log.error("Refund {}: the provider does not say whether the money went back, so it is kept",
                        refund.id());
                store.retryRefund(refund, clock.instant().plus(BACKOFF.getLast()), error);
            }
        }
    }

    /** The order of the refund, or empty when the provider gives no usable answer. */
    private Optional<ProviderOrder> ask(DueRefund refund) {
        try {
            return Optional.of(gateways.active().getOrder(new ClubId(refund.clubId()), refund.providerOrderId()))
                    .filter(order -> refund.paymentId().toString().equals(order.externalReference()));
        } catch (RuntimeException failure) {
            log.warn("Refund {}: its order could not be asked about", refund.id(), failure);
            return Optional.empty();
        }
    }

    private void giveUp(DueRefund refund, String error) {
        transaction.executeWithoutResult(status -> {
            store.lock(refund.paymentId());
            if (store.failRefund(refund, error)) {
                log.error("Refund {} is given up after {} attempts", refund.id(), refund.attempts());
                events.publishEvent(new RefundFailed(refund.id(), refund.bookingId()));
            }
        });
    }
}
