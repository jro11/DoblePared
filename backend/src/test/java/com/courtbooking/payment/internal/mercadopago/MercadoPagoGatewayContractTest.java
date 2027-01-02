package com.courtbooking.payment.internal.mercadopago;

import com.courtbooking.payment.internal.PaymentGateway;
import com.courtbooking.payment.internal.PaymentGatewayContractTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;

@DisplayName("AC-04-10 Mercado Pago against WireMock passes the contract of the fake")
class MercadoPagoGatewayContractTest extends PaymentGatewayContractTest {

    private final StubbedSandbox sandbox = new StubbedSandbox();
    private final MercadoPagoGateway gateway = new MercadoPagoGateway(
            club -> "invented-token", sandbox.url(), "https://doblepared.example");

    @Override
    protected PaymentGateway gateway() {
        return gateway;
    }

    @Override
    protected void payerPays(String providerOrderId) {
        sandbox.payerPays(providerOrderId);
    }

    @Override
    protected void payerIsRejected(String providerOrderId) {
        sandbox.payerIsRejected(providerOrderId);
    }

    @AfterEach
    void stop() {
        sandbox.close();
    }
}
