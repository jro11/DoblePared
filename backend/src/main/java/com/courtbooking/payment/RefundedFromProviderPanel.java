package com.courtbooking.payment;

import java.util.UUID;

/**
 * The club returned the deposit from the provider's panel without cancelling the booking.
 * Published instead of {@link RefundSucceeded} so the player and the owners get the right
 * message (spec 04 and spec 05). See {@link Payments} for how to listen.
 */
public record RefundedFromProviderPanel(UUID refundId, UUID bookingId, long amountCents) {
}
