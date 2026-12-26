package com.courtbooking.payment.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.courtbooking.testing.MutableClock;
import java.time.Clock;
import java.time.Duration;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * What every adapter of {@link PaymentGateway} has to do (spec 04, AC-04-10). An
 * adapter extends it and says how its provider is driven; with a stubbed provider,
 * the hooks are where the stubs change.
 */
public abstract class PaymentGatewayContractTest {

    private static final long AMOUNT = 960_000;

    private final ClubId club = new ClubId(UUID.randomUUID());
    private final UUID paymentId = UUID.randomUUID();
    private final Clock clock = Clock.fixed(MutableClock.START, ZoneOffset.UTC);

    protected abstract PaymentGateway gateway();

    protected Clock clock() {
        return clock;
    }

    /** The payer pays the order in full. */
    protected abstract void payerPays(String providerOrderId);

    protected abstract void payerIsRejected(String providerOrderId);

    @Test
    void createsAnOrderWithACheckoutUrl() {
        CheckoutSession session = create();

        assertThat(session.providerOrderId()).isNotBlank();
        assertThat(session.url()).isNotBlank();
    }

    @Test
    void anOrderCarriesTheAmountTheCurrencyAndOurReference() {
        CheckoutSession session = create();

        ProviderOrder order = gateway().getOrder(club, session.providerOrderId());

        assertThat(order.id()).isEqualTo(session.providerOrderId());
        assertThat(order.status()).isEqualTo(OrderStatus.PENDING);
        assertThat(order.amountCents()).isEqualTo(AMOUNT);
        assertThat(order.currency()).isEqualTo("ARS");
        assertThat(order.externalReference()).isEqualTo(paymentId.toString());
    }

    @Test
    void creatingTwiceForOnePaymentNeverMakesASecondOrder() {
        CheckoutSession first = create();

        try {
            assertThat(create().providerOrderId()).isEqualTo(first.providerOrderId());
        } catch (PaymentGatewayException alreadyUsed) {
            assertThat(gateway().findOrder(club, paymentId.toString(), clock().instant()))
                    .map(ProviderOrder::id).contains(first.providerOrderId());
        }
    }

    @Test
    void findsAnOrderByOurReference() {
        CheckoutSession session = create();

        assertThat(gateway().findOrder(club, paymentId.toString(), clock().instant()))
                .map(ProviderOrder::id).contains(session.providerOrderId());
        assertThat(gateway().findOrder(club, UUID.randomUUID().toString(), clock().instant())).isEmpty();
    }

    @Test
    void anUnknownOrderIsNotFound() {
        assertThatThrownBy(() -> gateway().getOrder(club, "no-such-order"))
                .isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void reportsAPaidOrder() {
        String orderId = create().providerOrderId();

        payerPays(orderId);

        assertThat(gateway().getOrder(club, orderId).status()).isEqualTo(OrderStatus.PAID);
    }

    @Test
    void reportsARejectedOrder() {
        String orderId = create().providerOrderId();

        payerIsRejected(orderId);

        assertThat(gateway().getOrder(club, orderId).status()).isEqualTo(OrderStatus.FAILED);
    }

    @Test
    void refundsAPaidOrderAndAskingAgainIsASuccess() {
        String orderId = create().providerOrderId();
        payerPays(orderId);
        RefundRequest refund = new RefundRequest(club, orderId, UUID.randomUUID(), AMOUNT);

        gateway().refund(refund);
        gateway().refund(refund);
        // Already refunded, asked with another key: also a success (spec 04).
        gateway().refund(new RefundRequest(club, orderId, UUID.randomUUID(), AMOUNT));

        assertThat(gateway().getOrder(club, orderId).status()).isEqualTo(OrderStatus.REFUNDED);
    }

    @Test
    void anOrderThatWasNotPaidCannotBeRefunded() {
        String orderId = create().providerOrderId();

        assertThatThrownBy(() -> gateway().refund(new RefundRequest(club, orderId, UUID.randomUUID(), AMOUNT)))
                .isInstanceOf(PaymentGatewayException.class);
    }

    private CheckoutSession create() {
        return gateway().createCheckout(new CheckoutRequest(club, paymentId, AMOUNT, "ARS", "Seña Cancha 1",
                "ana@example.com", Duration.ofMinutes(10), "K7M2QX9P"));
    }
}
