package com.courtbooking.payment.internal.mercadopago;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.equalToJson;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.courtbooking.payment.internal.CheckoutRequest;
import com.courtbooking.payment.internal.CheckoutSession;
import com.courtbooking.payment.internal.ClubId;
import com.courtbooking.payment.internal.OrderNotFoundException;
import com.courtbooking.payment.internal.OrderStatus;
import com.courtbooking.payment.internal.PaymentGatewayException;
import com.courtbooking.payment.internal.ProviderOrder;
import com.courtbooking.payment.internal.ProviderRefund;
import com.courtbooking.payment.internal.RefundRequest;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.ResponseDefinitionBuilder;
import com.github.tomakehurst.wiremock.http.Fault;
import com.github.tomakehurst.wiremock.stubbing.Scenario;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** What the adapter sends and how it reads what comes back (spec 04). */
class MercadoPagoGatewayTest {

    private static final String TOKEN = "invented-access-token-5521";
    private static final String EMAIL = "jugadora.inventada@example.com";
    private static final ClubId CLUB = new ClubId(UUID.randomUUID());
    private static final UUID PAYMENT = UUID.fromString("0197f000-0000-7000-8000-00000000000a");

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final WireMockServer server = new WireMockServer(options().dynamicPort());
    private MercadoPagoGateway gateway;

    @BeforeEach
    void start() {
        server.start();
        gateway = new MercadoPagoGateway(club -> TOKEN, server.baseUrl(), "https://doblepared.example/");
    }

    @AfterEach
    void stop() {
        server.stop();
    }

    @Test
    void createsAnOrderWithTheFieldsOfTheSpec() {
        server.stubFor(post("/v1/orders").willReturn(json(201, created("created"))));

        CheckoutSession session = gateway.createCheckout(checkout(Duration.ofMinutes(10).minusMillis(2_500)));

        assertThat(session.providerOrderId()).isEqualTo("ORD1");
        assertThat(session.url()).isEqualTo("https://www.mercadopago.com.ar/checkout/v1/redirect?order_id=ORD1");
        server.verify(postRequestedFor(urlEqualTo("/v1/orders"))
                .withHeader("Authorization", equalTo("Bearer " + TOKEN))
                .withHeader("X-Idempotency-Key", equalTo(PAYMENT.toString()))
                .withHeader("Content-Type", equalTo("application/json"))
                .withRequestBody(equalToJson("""
                        {"type": "online", "processing_mode": "manual", "external_reference": "%s",
                         "total_amount": "9600.00",
                         "items": [{"title": "Seña Cancha 1, 10/01 19:30", "quantity": 1, "unit_price": "9600.00"}],
                         "payer": {"email": "%s"}, "expiration_time": "PT9M57S",
                         "config": {
                           "online": {"success_url": "https://doblepared.example/reserva/K7M2QX9P/estado",
                                      "failure_url": "https://doblepared.example/reserva/K7M2QX9P/estado",
                                      "pending_url": "https://doblepared.example/reserva/K7M2QX9P/estado",
                                      "auto_return": "all"},
                           "payment_method": {"not_allowed_types": ["ticket", "atm"]}}}
                        """.formatted(PAYMENT, EMAIL), false, false)));
    }

    @ParameterizedTest
    @CsvSource(textBlock = """
            created,         created,            PENDING
            action_required, waiting_capture,    PENDING
            processing,      in_process,         PENDING
            processed,       accredited,         PAID
            processed,       partially_refunded, PAID
            processed,       refunded,           REFUNDED
            failed,          rejected_by_issuer, FAILED
            canceled,        canceled,           FAILED
            # How the sandbox ends an order that ran out of time.
            canceled,        expired,            EXPIRED
            expired,         expired,            EXPIRED
            refunded,        refunded,           REFUNDED
            charged_back,    in_process,         CHARGED_BACK
            something_new,   something,          UNKNOWN
            """)
    void readsTheStateOfAnOrder(String status, String detail, OrderStatus expected) {
        server.stubFor(get("/v1/orders/ORD1").willReturn(json(200, finished(status, detail, "9600.00", "9600.00"))));

        ProviderOrder order = gateway.getOrder(CLUB, "ORD1");

        assertThat(order.status()).isEqualTo(expected);
        assertThat(order.providerStatus()).isEqualTo(status + "/" + detail);
        assertThat(order.externalReference()).isEqualTo(PAYMENT.toString());
        assertThat(order.currency()).isEqualTo("ARS");
    }

    @Test
    void theAmountOfAPaidOrderIsWhatWasPaid() {
        server.stubFor(get("/v1/orders/ORD1")
                .willReturn(json(200, finished("processed", "accredited", "9600.00", "9599.99"))));

        assertThat(gateway.getOrder(CLUB, "ORD1").amountCents()).isEqualTo(959_999);
    }

    @Test
    void anAmountWithoutDecimalsIsRead() {
        server.stubFor(get("/v1/orders/ORD1").willReturn(json(200, finished("failed", "failed", "9600", "0"))));

        assertThat(gateway.getOrder(CLUB, "ORD1").amountCents()).isEqualTo(960_000);
    }

    @Test
    void anOrderTheProviderDoesNotHaveIsNotFound() {
        server.stubFor(get("/v1/orders/ORD9").willReturn(json(404, SandboxAnswers.ORDER_NOT_FOUND)));

        assertThatThrownBy(() -> gateway.getOrder(CLUB, "ORD9")).isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void searchesOneDayBeforeAndAfterThePaymentWasCreated() {
        server.stubFor(get(urlPathEqualTo("/v1/orders"))
                .willReturn(json(200, SandboxAnswers.FOUND.replace("{{id}}", "ORD1")
                        .replace("{{reference}}", PAYMENT.toString()).replace("{{amount}}", "9600.00"))));

        var found = gateway.findOrder(CLUB, PAYMENT.toString(), Instant.parse("2027-01-08T13:40:05.123456Z"));

        assertThat(found).hasValueSatisfying(order -> {
            assertThat(order.id()).isEqualTo("ORD1");
            assertThat(order.checkoutUrl()).isNull();
        });
        server.verify(getRequestedFor(urlPathEqualTo("/v1/orders"))
                .withQueryParam("external_reference", equalTo(PAYMENT.toString()))
                .withQueryParam("begin_date", equalTo("2027-01-07T13:40:05Z"))
                .withQueryParam("end_date", equalTo("2027-01-09T13:40:05Z")));
    }

    @Test
    void refundsWithAnEmptyObjectAndTheIdOfTheRefundAsKey() {
        UUID refund = UUID.randomUUID();
        server.stubFor(post("/v1/orders/ORD1/refund")
                .willReturn(json(201, finished("refunded", "refunded", "9600.00", "9600.00"))));

        gateway.refund(new RefundRequest(CLUB, "ORD1", refund, 960_000));

        server.verify(postRequestedFor(urlEqualTo("/v1/orders/ORD1/refund"))
                .withHeader("X-Idempotency-Key", equalTo(refund.toString()))
                .withHeader("Content-Type", equalTo("application/json")));
        assertThat(server.findAll(postRequestedFor(urlEqualTo("/v1/orders/ORD1/refund"))))
                .singleElement()
                .satisfies(sent -> assertThat(sent.getBodyAsString()).isEqualTo("{}"));
    }

    @ParameterizedTest
    @CsvSource({"refunded, refunded", "processed, refunded"})
    void aRefundIsDoneWhenTheAnswerSaysTheMoneyIsBack(String status, String detail) {
        server.stubFor(post("/v1/orders/ORD1/refund")
                .willReturn(json(201, withRefund(finished(status, detail, "9600.00", "9600.00"), "processed"))));

        assertThat(refund().providerOrderId()).isEqualTo("ORD1");
        server.verify(0, getRequestedFor(urlEqualTo("/v1/orders/ORD1")));
    }

    @ParameterizedTest
    @CsvSource({"refunded, refunded, processing", "processed, accredited, processing", "processed, accredited, failed",
            "refunded, refunded, something_new"})
    void anAcceptedRefundThatIsNotFinishedIsNotDone(String status, String detail, String refundStatus) {
        String order = withRefund(finished(status, detail, "9600.00", "9600.00"), refundStatus);
        server.stubFor(post("/v1/orders/ORD1/refund").willReturn(json(201, order)));
        server.stubFor(get("/v1/orders/ORD1").willReturn(json(200, order)));

        assertThatThrownBy(this::refund).isInstanceOf(PaymentGatewayException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "", "not json", "{\"id\": \"ORD1\"}"})
    void anAnswerThatDoesNotShowTheRefundIsSettledByAskingForTheOrder(String answer) {
        server.stubFor(post("/v1/orders/ORD1/refund").willReturn(json(201, answer)));
        server.stubFor(get("/v1/orders/ORD1").inScenario("asked")
                .willReturn(json(200, finished("processed", "accredited", "9600.00", "9600.00"))));

        assertThatThrownBy(this::refund).isInstanceOf(PaymentGatewayException.class);

        server.stubFor(get("/v1/orders/ORD1").inScenario("asked")
                .willReturn(json(200, finished("refunded", "refunded", "9600.00", "9600.00"))));
        assertThat(refund().providerOrderId()).isEqualTo("ORD1");
    }

    @ParameterizedTest
    @CsvSource({"refunded, refunded", "processed, accredited"})
    void anOrderWithAnUnfinishedRefundIsNeitherPaidNorRefunded(String status, String detail) {
        server.stubFor(get("/v1/orders/ORD1").willReturn(json(200,
                withRefund(finished(status, detail, "9600.00", "9600.00"), "processing"))));

        assertThat(gateway.getOrder(CLUB, "ORD1").status()).isEqualTo(OrderStatus.UNKNOWN);
    }

    @ParameterizedTest
    @ValueSource(strings = {"total_paid_amount", "currency", "external_reference"})
    void aPaidOrderWithoutWhatIsComparedCannotBeRead(String field) {
        server.stubFor(get("/v1/orders/ORD1").willReturn(json(200,
                without(finished("processed", "accredited", "9600.00", "9600.00"), field))));

        assertThatThrownBy(() -> gateway.getOrder(CLUB, "ORD1"))
                .isInstanceOf(PaymentGatewayException.class)
                .hasMessageContaining(field);
    }

    /** The recorded search answer has no paid amount, and all it is for is the id of the order. */
    @Test
    void theSearchFindsAPaidOrderWithoutItsPaidAmount() {
        server.stubFor(get(urlPathEqualTo("/v1/orders")).willReturn(json(200, SandboxAnswers.FOUND
                .replace("{{id}}", "ORD1").replace("{{reference}}", PAYMENT.toString())
                .replace("{{amount}}", "9600.00")
                .replace("\"status\": \"created\"", "\"status\": \"processed\", \"status_detail\": \"accredited\""))));

        assertThat(gateway.findOrder(CLUB, PAYMENT.toString(), Instant.parse("2027-01-08T12:00:00Z")))
                .map(ProviderOrder::id).contains("ORD1");
    }

    @ParameterizedTest
    @ValueSource(strings = {"api.mercadopago.com", "/v1", "ftp://api.mercadopago.com", ""})
    void aBaseUrlThatIsNotAWebAddressSaysSo(String url) {
        assertThatThrownBy(() -> new MercadoPagoGateway(club -> TOKEN, url, "https://doblepared.example"))
                .hasMessageContaining("app.payments.mercadopago.base-url")
                .hasMessageNotContaining("token");
    }

    @Test
    void anOrderThatWasAlreadyRefundedIsASuccess() {
        server.stubFor(post("/v1/orders/ORD1/refund")
                .willReturn(json(409, SandboxAnswers.CANNOT_REFUND.replace("{{status}}", "refunded"))));
        server.stubFor(get("/v1/orders/ORD1")
                .willReturn(json(200, finished("refunded", "refunded", "9600.00", "9600.00"))));

        assertThat(gateway.refund(new RefundRequest(CLUB, "ORD1", UUID.randomUUID(), 960_000)).providerOrderId())
                .isEqualTo("ORD1");
    }

    @Test
    void aRefundThatIsRefusedAndNotDoneFailsWithTheCodeOfTheProvider() {
        server.stubFor(post("/v1/orders/ORD1/refund")
                .willReturn(json(409, SandboxAnswers.CANNOT_REFUND.replace("{{status}}", "created"))));
        server.stubFor(get("/v1/orders/ORD1").willReturn(json(200, created("created"))));

        assertThatThrownBy(() -> gateway.refund(new RefundRequest(CLUB, "ORD1", UUID.randomUUID(), 960_000)))
                .isInstanceOf(PaymentGatewayException.class)
                .hasMessage("Mercado Pago refused to refund the order: HTTP 409 cannot_refund_order");
    }

    @Test
    void aNetworkErrorIsRetriedOnceWithTheSameKey() {
        server.stubFor(post("/v1/orders").inScenario("network").whenScenarioStateIs(Scenario.STARTED)
                .willReturn(aResponse().withFault(Fault.CONNECTION_RESET_BY_PEER)).willSetStateTo("back"));
        server.stubFor(post("/v1/orders").inScenario("network").whenScenarioStateIs("back")
                .willReturn(json(201, created("created"))));

        assertThat(gateway.createCheckout(checkout(Duration.ofMinutes(10))).providerOrderId()).isEqualTo("ORD1");

        server.verify(2, postRequestedFor(urlEqualTo("/v1/orders"))
                .withHeader("X-Idempotency-Key", equalTo(PAYMENT.toString())));
    }

    @Test
    void aSecondNetworkErrorIsNotRetriedAgain() {
        server.stubFor(post("/v1/orders").willReturn(aResponse().withFault(Fault.CONNECTION_RESET_BY_PEER)));

        assertThatThrownBy(() -> gateway.createCheckout(checkout(Duration.ofMinutes(10))))
                .isInstanceOf(PaymentGatewayException.class);

        server.verify(2, postRequestedFor(urlEqualTo("/v1/orders")));
    }

    @Test
    void anAnswerThatTakesTooLongIsANetworkError() {
        gateway = new MercadoPagoGateway(club -> TOKEN, server.baseUrl(), "https://doblepared.example",
                Duration.ofSeconds(1), Duration.ofMillis(200));
        server.stubFor(post("/v1/orders").willReturn(json(201, created("created")).withFixedDelay(1_000)));

        assertThatThrownBy(() -> gateway.createCheckout(checkout(Duration.ofMinutes(10))))
                .isInstanceOf(PaymentGatewayException.class);

        server.verify(2, postRequestedFor(urlEqualTo("/v1/orders")));
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 401, 409, 500, 503})
    void anErrorAnsweredByTheProviderIsNotRetried(int status) {
        server.stubFor(post("/v1/orders").willReturn(json(status, SandboxAnswers.KEY_ALREADY_USED)));

        assertThatThrownBy(() -> gateway.createCheckout(checkout(Duration.ofMinutes(10))))
                .isInstanceOf(PaymentGatewayException.class);

        server.verify(1, postRequestedFor(urlEqualTo("/v1/orders")));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"errors\": [{\"code\": \"%2$s\", \"message\": \"%1$s %2$s\"}], \"message\": \"%1$s\"}",
            "{\"error\": \"%1$s\", \"message\": \"%2$s\"}",
            "<html>%1$s %2$s</html>"})
    void ac_04_09_whatTheProviderAnswersNeverReachesTheException(String answer) {
        server.stubFor(post("/v1/orders").willReturn(json(400, answer.formatted(TOKEN, EMAIL))));

        Throwable failure = catchThrowable(() -> gateway.createCheckout(checkout(Duration.ofMinutes(10))));

        assertThat(stackTrace(failure)).doesNotContain(TOKEN).doesNotContain(EMAIL);
    }

    @Test
    void ac_04_09_aTokenThatCannotBeSentIsNotRevealed() {
        gateway = new MercadoPagoGateway(club -> TOKEN + "\nbroken", server.baseUrl(), "https://doblepared.example");

        Throwable failure = catchThrowable(() -> gateway.getOrder(CLUB, "ORD1"));

        assertThat(failure).isInstanceOf(PaymentGatewayException.class);
        assertThat(stackTrace(failure)).doesNotContain(TOKEN);
    }

    private static CheckoutRequest checkout(Duration expiresIn) {
        return new CheckoutRequest(CLUB, PAYMENT, 960_000, "ARS", "Seña Cancha 1, 10/01 19:30", EMAIL, expiresIn,
                "K7M2QX9P");
    }

    private static String created(String status) {
        return SandboxAnswers.CREATED.replace("{{id}}", "ORD1").replace("{{reference}}", PAYMENT.toString())
                .replace("{{amount}}", "9600.00");
    }

    private static String finished(String status, String detail, String total, String paid) {
        return SandboxAnswers.FINISHED.replace("{{id}}", "ORD1").replace("{{reference}}", PAYMENT.toString())
                .replace("{{amount}}", total).replace("{{paid}}", paid)
                .replace("{{status}}", status).replace("{{detail}}", detail);
    }

    private ProviderRefund refund() {
        return gateway.refund(new RefundRequest(CLUB, "ORD1", UUID.randomUUID(), 960_000));
    }

    private static String withRefund(String order, String refundStatus) {
        ObjectNode changed = (ObjectNode) JSON.readTree(order);
        changed.putObject("transactions").putArray("refunds").addObject().put("status", refundStatus);
        return changed.toString();
    }

    private static String without(String order, String field) {
        ObjectNode changed = (ObjectNode) JSON.readTree(order);
        changed.remove(field);
        return changed.toString();
    }

    private static ResponseDefinitionBuilder json(int status, String body) {
        return aResponse().withStatus(status).withHeader("Content-Type", "application/json").withBody(body);
    }

    private static String stackTrace(Throwable failure) {
        StringWriter trace = new StringWriter();
        failure.printStackTrace(new PrintWriter(trace));
        return trace.toString();
    }
}
