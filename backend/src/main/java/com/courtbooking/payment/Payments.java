package com.courtbooking.payment;

import java.util.Optional;
import java.util.UUID;

/**
 * What the booking module uses to charge and to refund.
 *
 * <p>The module answers with events: {@link PaymentApproved}, {@link PaymentRejected},
 * {@link RefundSucceeded}, {@link RefundedFromProviderPanel}, {@link RefundFailed} and
 * {@link PaymentChargedBack}. They are published inside the transaction that changes the payment, and a listener has to be
 * part of it: a plain synchronous {@code @EventListener} that lets its exceptions out,
 * so that a failure undoes the change and it is applied again later.
 *
 * <ul>
 * <li>With {@code REQUIRES_NEW} or {@code @Async} the listener does not see the change:
 * {@link #requestFullRefund} finds nothing paid and does nothing.</li>
 * <li>After the commit ({@code AFTER_COMMIT}) a failure no longer undoes the change, so
 * the event is lost, and what the listener writes is not part of any commit of
 * Spring.</li>
 * </ul>
 */
public interface Payments {

    /** Inside the transaction of the caller. The payment starts as {@code CREATED}. */
    UUID open(NewPayment payment);

    /**
     * Returns the checkout of the provider for an open payment, or fails with
     * {@code PAYMENT_PROVIDER_UNAVAILABLE}. Refused inside any transaction, also a
     * read-only one.
     */
    Checkout checkout(UUID paymentId, CheckoutDetails details);

    /**
     * The money of a booking. {@code PAID}, with the amount that was expected, is also what
     * a payment of the wrong amount says while it waits to be refunded: only
     * {@link PaymentApproved} confirms a booking.
     */
    Optional<PaymentView> ofBooking(UUID bookingId);

    /** Inside the transaction of the caller. Does nothing if nothing was paid. */
    void requestFullRefund(UUID bookingId, RefundReason reason);

    /**
     * Asks the provider about an open payment, at most once every 5 seconds. Refused inside
     * any transaction, also a read-only one.
     */
    void checkIfStale(UUID bookingId);
}
