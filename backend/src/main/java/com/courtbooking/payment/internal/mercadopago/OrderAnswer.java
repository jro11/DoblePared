package com.courtbooking.payment.internal.mercadopago;

import java.util.List;
import org.jspecify.annotations.Nullable;

/** The fields of an order that the adapter reads. Amounts are text with up to two decimals. */
record OrderAnswer(@Nullable String id, @Nullable String status, @Nullable String statusDetail,
                   @Nullable String externalReference, @Nullable String totalAmount,
                   @Nullable String totalPaidAmount, @Nullable String currency, @Nullable String checkoutUrl) {

    /** The answer of a search. */
    record Page(@Nullable List<OrderAnswer> data) {
    }
}
