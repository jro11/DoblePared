package com.courtbooking.payment.internal.mercadopago;

import java.util.List;

/** The body of {@code POST /v1/orders} (spec 04). */
record CreateOrder(String type, String processingMode, String externalReference, String totalAmount,
                   List<Item> items, Payer payer, String expirationTime, Config config) {

    record Item(String title, int quantity, String unitPrice) {
    }

    record Payer(String email) {

        @Override
        public String toString() {
            return "Payer[***]";
        }
    }

    record Config(Online online, PaymentMethod paymentMethod) {
    }

    record Online(String successUrl, String failureUrl, String pendingUrl, String autoReturn) {
    }

    record PaymentMethod(List<String> notAllowedTypes) {
    }
}
