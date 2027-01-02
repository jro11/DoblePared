package com.courtbooking.payment.internal;

import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.payment.PaymentApproved;
import com.courtbooking.payment.PaymentChargedBack;
import com.courtbooking.payment.PaymentRejected;
import com.courtbooking.payment.RefundReason;
import com.courtbooking.payment.RefundSucceeded;
import com.courtbooking.payment.RefundedFromProviderPanel;
import java.time.Clock;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The one place where the state of a payment follows the provider, used by the
 * notifications, the reconciliation job and the return page.
 *
 * <p>The provider is asked first, outside any transaction, and then the payment row
 * is locked. So it does not matter how many notifications arrive, in which order or
 * from how many processes. Events are published inside that transaction: a listener
 * that fails undoes the change, and it is applied again later.
 */
@Component
public class PaymentProcessor {

    private static final Logger log = LoggerFactory.getLogger(PaymentProcessor.class);

    private final PaymentStore store;
    private final Gateways gateways;
    private final TransactionTemplate transaction;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    PaymentProcessor(PaymentStore store, Gateways gateways, TransactionTemplate transaction,
            ApplicationEventPublisher events, Clock clock) {
        this.store = store;
        this.gateways = gateways;
        this.transaction = transaction;
        this.events = events;
        this.clock = clock;
    }

    @Transactional(propagation = Propagation.NEVER)
    public void process(String providerOrderId) {
        Optional<PaymentRow> payment = store.findByOrder(gateways.provider(), providerOrderId);
        if (payment.isEmpty()) {
            log.warn("No payment has the provider order {}", providerOrderId);
            return;
        }
        apply(payment.get().id(), gateways.active().getOrder(payment.get().club(), providerOrderId));
    }

    /** Asks about a payment, also when the id of its order was never saved. */
    void check(PaymentRow payment) {
        PaymentGateway gateway = gateways.active();
        String orderId = payment.providerOrderId();
        if (orderId == null) {
            Optional<ProviderOrder> found = gateway
                    .findOrder(payment.club(), payment.id().toString(), payment.createdAt())
                    .filter(order -> isOurs(payment, order));
            if (found.isEmpty()) {
                return;
            }
            orderId = found.get().id();
            store.saveOrder(payment.id(), orderId, found.get().checkoutUrl(), clock.instant());
        }
        apply(payment.id(), gateway.getOrder(payment.club(), orderId));
    }

    /** Gives up on a payment that is still open. */
    void expire(UUID paymentId) {
        transaction.executeWithoutResult(status -> store.lock(paymentId)
                .filter(payment -> payment.status() == PaymentStatus.CREATED)
                .ifPresent(payment -> close(payment, PaymentStatus.EXPIRED)));
    }

    /** The money is back. Needs the transaction that holds the lock of the payment. */
    void refundCompleted(PaymentRow payment) {
        if (payment.status() == PaymentStatus.PAID) {
            store.setStatus(payment.id(), PaymentStatus.REFUNDED, clock.instant());
        }
        store.succeedRefund(payment.id(), clock.instant())
                .ifPresent(refundId -> events.publishEvent(new RefundSucceeded(refundId, payment.bookingId())));
    }

    /** Moves the payment to what the provider answered about its order. */
    void apply(UUID paymentId, ProviderOrder order) {
        transaction.executeWithoutResult(status ->
                store.lock(paymentId).ifPresent(payment -> transition(payment, order)));
    }

    private void transition(PaymentRow payment, ProviderOrder order) {
        if (!isOurs(payment, order)) {
            return;
        }
        PaymentStatus current = payment.status();
        // A final answer of the provider that did not take the money.
        boolean unpaid = current == PaymentStatus.FAILED || current == PaymentStatus.EXPIRED;
        boolean open = current == PaymentStatus.CREATED;
        switch (order.status()) {
            case PENDING -> {
            }
            case PAID -> {
                // Also after FAILED or EXPIRED: money that arrives late is never ignored.
                if (open || unpaid) {
                    approve(payment, order);
                }
            }
            case FAILED -> {
                if (open) {
                    close(payment, PaymentStatus.FAILED);
                }
            }
            case EXPIRED -> {
                if (open) {
                    close(payment, PaymentStatus.EXPIRED);
                }
            }
            case REFUNDED -> {
                if (current == PaymentStatus.PAID) {
                    // Our job, whose answer got lost, if there is a refund of ours; if not, the panel.
                    if (!refundedFromProviderPanel(payment)) {
                        refundCompleted(payment);
                    }
                } else if (open || unpaid) {
                    store.setStatus(payment.id(), PaymentStatus.REFUNDED, clock.instant());
                    refundCompleted(payment);
                    if (open) {
                        events.publishEvent(new PaymentRejected(payment.bookingId()));
                    }
                }
            }
            case CHARGED_BACK -> {
                if (current != PaymentStatus.CHARGED_BACK) {
                    store.setStatus(payment.id(), PaymentStatus.CHARGED_BACK, clock.instant());
                    // The money already left: a refund still pending would send it twice.
                    store.closeRefund(payment.id(), "Not sent: the payment is CHARGED_BACK");
                    events.publishEvent(new PaymentChargedBack(payment.id(), payment.bookingId()));
                }
            }
            case UNKNOWN -> log.warn("Payment {}: unknown provider status '{}', nothing changes",
                    payment.id(), order.providerStatus());
        }
    }

    /**
     * The money of a paid payment went back and we had not asked for it: the refund is recorded, so
     * nobody pays it again, and the booking is left as it is (spec 04). False when there is a refund
     * of ours. The lock of the payment makes the two cases exclusive, also against a cancellation.
     */
    private boolean refundedFromProviderPanel(PaymentRow payment) {
        Optional<UUID> recorded = store.recordProviderPanelRefund(payment.id(), payment.amountCents(),
                clock.instant());
        recorded.ifPresent(refundId -> {
            store.setStatus(payment.id(), PaymentStatus.REFUNDED, clock.instant());
            events.publishEvent(new RefundedFromProviderPanel(refundId, payment.bookingId(), payment.amountCents()));
        });
        return recorded.isPresent();
    }

    private void approve(PaymentRow payment, ProviderOrder order) {
        boolean matches = order.amountCents() == payment.amountCents()
                && order.currency().equalsIgnoreCase(payment.currency());
        if (matches) {
            store.setStatus(payment.id(), PaymentStatus.PAID, clock.instant());
            events.publishEvent(new PaymentApproved(payment.bookingId()));
            return;
        }
        log.error("Payment {}: approved for {} {} instead of {} {}", payment.id(), order.amountCents(),
                order.currency(), payment.amountCents(), payment.currency());
        if (order.amountCents() <= 0) {
            return;
        }
        // The money did arrive, so the payment is PAID; what was taken goes back in full.
        store.setStatus(payment.id(), PaymentStatus.PAID, clock.instant());
        store.insertRefund(payment.id(), order.amountCents(), RefundReason.AMOUNT_MISMATCH, clock.instant());
        if (payment.status() == PaymentStatus.CREATED) {
            events.publishEvent(new PaymentRejected(payment.bookingId()));
        }
    }

    private void close(PaymentRow payment, PaymentStatus status) {
        store.setStatus(payment.id(), status, clock.instant());
        events.publishEvent(new PaymentRejected(payment.bookingId()));
    }

    private static boolean isOurs(PaymentRow payment, ProviderOrder order) {
        boolean ours = payment.id().toString().equals(order.externalReference());
        if (!ours) {
            log.error("Payment {}: the provider order {} belongs to another reference", payment.id(), order.id());
        }
        return ours;
    }
}
