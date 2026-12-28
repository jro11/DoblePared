package com.courtbooking.payment.internal;

import java.util.Optional;

/**
 * Read-only lookup of persisted {@code FAKE} payments, so {@code FakeGateway} can
 * rebuild an order that is no longer in memory after a restart (spec 04).
 */
public interface FakeOrderLookup {

    /** For unit and contract tests that instantiate {@code FakeGateway} without a database. */
    FakeOrderLookup NONE = new FakeOrderLookup() {
        @Override
        public Optional<ProviderOrder> findFakeOrder(String providerOrderId) {
            return Optional.empty();
        }

        @Override
        public Optional<ProviderOrder> findFakeOrderByReference(String externalReference) {
            return Optional.empty();
        }
    };

    Optional<ProviderOrder> findFakeOrder(String providerOrderId);

    Optional<ProviderOrder> findFakeOrderByReference(String externalReference);
}
