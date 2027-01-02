package com.courtbooking.payment.internal.mercadopago;

import static com.courtbooking.payment.internal.mercadopago.Signatures.header;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.payment.RefundFailed;
import com.courtbooking.payment.RefundSucceeded;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.util.ReflectionTestUtils;

/** The webhook and the adapter inside the application, against a stub of the sandbox. */
@ExtendWith(OutputCaptureExtension.class)
@RecordApplicationEvents
@TestPropertySource(properties = {
        "app.payments.provider=mercadopago",
        "app.payments.mercadopago.access-token=" + MercadoPagoWebhookTest.TOKEN,
        "app.payments.mercadopago.webhook-secret=" + MercadoPagoWebhookTest.SECRET,
        "app.payments.jobs.enabled=false",
        "logging.level.com.courtbooking=DEBUG",
        "logging.level.org.springframework.web.client=TRACE",
        "logging.level.org.springframework.http.client=TRACE"})
class MercadoPagoWebhookTest extends IntegrationTest {

    static final String TOKEN = "invented-access-token-123";
    static final String SECRET = "invented-webhook-secret-456";

    private static final StubbedSandbox SANDBOX = new StubbedSandbox();
    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8);
    private static final String SLUG = "club-webhook";
    private static final String PAYER = "payer-of-the-webhook-test@example.com";
    private static final AtomicInteger NEXT_CLIENT = new AtomicInteger(1);

    @Autowired
    private MockMvc mvc;
    @Autowired
    private ApplicationContext context;
    @Autowired
    private ApplicationEvents events;

    private UUID court;

    @DynamicPropertySource
    static void sandbox(DynamicPropertyRegistry registry) {
        registry.add("app.payments.mercadopago.base-url", SANDBOX::url);
    }

    @AfterAll
    static void stopSandbox() {
        SANDBOX.close();
    }

    @BeforeEach
    void openClub() {
        SANDBOX.reset();
        UUID club = data.club().slug(SLUG).name("Club Webhook").insert();
        court = data.court(club).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(2_400_000).insert();
    }

    @Test
    void aSignedNotificationConfirmsTheBookingWithWhatTheProviderSays() throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());

        notify(booked.orderId()).andExpect(status().isOk());

        awaitProcessed(1);
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
        assertThat(jdbc.sql("SELECT provider || ' ' || action FROM payment_webhook_event")
                .query(String.class).single()).isEqualTo("MERCADO_PAGO order.processed");
    }

    @ParameterizedTest
    @CsvSource({"another secret", "another order", "another time", "not a signature"})
    void ac_04_02_anInvalidSignatureIs401AndNothingChanges(String wrong) throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());
        SANDBOX.server().resetRequests();
        String signature = switch (wrong) {
            case "another secret" -> header("not-the-secret", booked.orderId(), "request-1", "1742505638683");
            case "another order" -> header(SECRET, "ORDTST01OTHER", "request-1", "1742505638683");
            case "another time" -> header(SECRET, booked.orderId(), "request-1", "1742505638683")
                    .replace("ts=1742505638683", "ts=1742505638684");
            default -> "ts=1742505638683";
        };

        send(booked.orderId(), signature, "request-1", body(booked.orderId()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));

        assertThat(count("payment_webhook_event")).isZero();
        assertThat(bookingStatus(booked)).isEqualTo("PENDING_PAYMENT");
        assertThat(SANDBOX.server().getAllServeEvents()).isEmpty();
    }

    @Test
    void ac_04_03_aBodyThatSaysProcessedDoesNotConfirmAnOrderThatIsCreated() throws Exception {
        Booked booked = book();

        notify(booked.orderId()).andExpect(status().isOk());

        awaitProcessed(1);
        assertThat(bookingStatus(booked)).isEqualTo("PENDING_PAYMENT");
    }

    @Test
    void ac_04_11_aRefundFromThePanelNotifiedManyTimesIsRecordedOnce() throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());
        notify(booked.orderId()).andExpect(status().isOk());
        awaitProcessed(1);

        SANDBOX.refundFromThePanel(booked.orderId());
        for (int copy = 0; copy < 3; copy++) {
            notify(booked.orderId()).andExpect(status().isOk());
        }

        awaitProcessed(4);
        assertThat(jdbc.sql("SELECT reason || ' ' || status FROM refund").query(String.class).list())
                .containsExactly("PROVIDER_PANEL SUCCEEDED");
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
    }

    @Test
    void ac_03_05_aLatePaymentOfAnOrderThatRanOutOfTimeConfirmsTheBookingIfTheSlotIsFree() throws Exception {
        Booked booked = book();
        expire(booked);

        SANDBOX.payerPays(booked.orderId());
        notify(booked.orderId()).andExpect(status().isOk());

        awaitProcessed(2);
        assertThat(paymentStatus(booked)).isEqualTo("PAID");
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
    }

    @Test
    void ac_03_06_aLatePaymentOfAnOrderThatRanOutOfTimeIsRefundedIfTheSlotWasTaken() throws Exception {
        Booked late = book();
        expire(late);
        Booked other = book();

        SANDBOX.payerPays(late.orderId());
        notify(late.orderId()).andExpect(status().isOk());

        awaitProcessed(2);
        assertThat(bookingStatus(late)).isEqualTo("EXPIRED");
        assertThat(jdbc.sql("SELECT reason FROM refund").query(String.class).list()).containsExactly("LATE_PAYMENT");
        assertThat(bookingStatus(other)).isEqualTo("PENDING_PAYMENT");
    }

    /** The provider ends the order for running out of time, and says so. */
    private void expire(Booked booked) throws Exception {
        SANDBOX.orderExpires(booked.orderId());
        notify(booked.orderId()).andExpect(status().isOk());
        awaitProcessed(1);
        assertThat(paymentStatus(booked)).isEqualTo("EXPIRED");
        assertThat(bookingStatus(booked)).isEqualTo("EXPIRED");
    }

    @Test
    void anUnknownOrderIsAnsweredWith200AndNotAskedAgain() throws Exception {
        notify("ORDTST01NOBODY").andExpect(status().isOk());

        awaitProcessed(1);
    }

    @Test
    void aProviderThatDoesNotAnswerLeavesTheNotificationForTheReconciliation() throws Exception {
        Booked booked = book();
        SANDBOX.goDown();

        notify(booked.orderId()).andExpect(status().isOk());

        await().until(() -> jdbc.sql("SELECT count(*) FROM payment_webhook_event WHERE error IS NOT NULL")
                .query(Long.class).single() == 1);
        assertThat(jdbc.sql("SELECT count(*) FROM payment_webhook_event WHERE processed_at IS NULL")
                .query(Long.class).single()).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"x-signature", "x-request-id"})
    void ac_04_02_aNotificationWithoutWhatSignsItIs401(String missing) throws Exception {
        MockHttpServletRequestBuilder request = post("/api/v1/webhooks/mercado-pago")
                .queryParam("data.id", "ORDTST01NOBODY")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}");
        String other = missing.equals("x-signature") ? "x-request-id" : "x-signature";

        mvc.perform(request.header(other, "ts=1,v1=00"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));

        assertThat(count("payment_webhook_event")).isZero();
    }

    /** Only the id of the query is signed, so only that one is used. */
    @Test
    void ac_04_02_theOrderOfTheBodyIsNotBelieved() throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());

        send(booked.orderId(), header(SECRET, booked.orderId(), "request-2", "1742505638683"), "request-2",
                body("ORDTST01SOMEONEELSE")).andExpect(status().isOk());

        awaitProcessed(1);
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
        assertThat(jdbc.sql("SELECT provider_order_id FROM payment_webhook_event").query(String.class).single())
                .isEqualTo(booked.orderId());
    }

    /** The address is public: a wrong secret has to be seen, and a flood must not fill the log. */
    @Test
    void aRefusedSignatureIsWarnedAboutOnceAMinute(CapturedOutput output) throws Exception {
        clock.advance(Duration.ofHours(1));
        String signature = "ts=1742505638683,v1=" + "cd".repeat(32);

        for (int attempt = 0; attempt < 3; attempt++) {
            send("ORDTST01NOBODY", signature, "request-3", "{}").andExpect(status().isUnauthorized());
        }
        assertThat(warnings(output)).singleElement().asString()
                .contains("WARN")
                .doesNotContain("cdcd", SECRET, "ORDTST01NOBODY", "request-3");

        clock.advance(Duration.ofMinutes(1));
        send("ORDTST01NOBODY", signature, "request-3", "{}").andExpect(status().isUnauthorized());

        assertThat(warnings(output)).hasSize(2);
    }

    @Test
    void aPaidOrderThatCannotBeReadChangesNothingAndIsAskedAgain() throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());
        SANDBOX.omit("total_paid_amount");

        notify(booked.orderId()).andExpect(status().isOk());

        await().until(() -> jdbc.sql("SELECT count(*) FROM payment_webhook_event WHERE error IS NOT NULL")
                .query(Long.class).single() == 1);
        assertThat(jdbc.sql("SELECT count(*) FROM payment_webhook_event WHERE processed_at IS NULL")
                .query(Long.class).single()).isEqualTo(1);
        assertThat(paymentStatus(booked)).isEqualTo("CREATED");
        assertThat(bookingStatus(booked)).isEqualTo("PENDING_PAYMENT");
        assertThat(count("refund")).isZero();
    }

    @Test
    void aDepositPartlyReturnedBeforeWeSawItPaidConfirmsAndACancellationReturnsTheRest() throws Exception {
        Booked booked = partlyReturned();

        cancel(booked);
        runRefunds();

        assertThat(refundStatus()).isEqualTo("SUCCEEDED");
        assertThat(paymentStatus(booked)).isEqualTo("REFUNDED");
        assertThat(events.stream(RefundSucceeded.class)).hasSize(1);
    }

    @Test
    void aRefundOfTheRestThatIsAlwaysRefusedEndsFailedAndTold() throws Exception {
        Booked booked = partlyReturned();
        SANDBOX.refundsAreRefused();

        cancel(booked);
        for (int attempt = 0; attempt < 6; attempt++) {
            runRefunds();
            clock.advance(Duration.ofHours(13));
        }

        assertThat(refundStatus()).isEqualTo("FAILED");
        assertThat(paymentStatus(booked)).isEqualTo("PAID");
        assertThat(events.stream(RefundFailed.class)).hasSize(1);
    }

    @Test
    void anAcceptedRefundStaysPendingUntilTheMoneyMoves() throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());
        notify(booked.orderId()).andExpect(status().isOk());
        awaitProcessed(1);
        SANDBOX.refundsStayInProcess();

        cancel(booked);
        for (int attempt = 0; attempt < 8; attempt++) {
            runRefunds();
            clock.advance(Duration.ofHours(13));
        }
        notify(booked.orderId()).andExpect(status().isOk());
        awaitProcessed(2);

        assertThat(refundStatus()).isEqualTo("PENDING");
        assertThat(paymentStatus(booked)).isEqualTo("PAID");
        assertThat(events.stream(RefundSucceeded.class)).isEmpty();
        assertThat(events.stream(RefundFailed.class)).isEmpty();

        SANDBOX.refundsFinish();
        clock.advance(Duration.ofHours(13));
        runRefunds();

        assertThat(refundStatus()).isEqualTo("SUCCEEDED");
        assertThat(paymentStatus(booked)).isEqualTo("REFUNDED");
        assertThat(events.stream(RefundSucceeded.class)).hasSize(1);
    }

    @Test
    void ac_04_09_theLogsNeverHoldTheTokenTheSecretTheSignatureThePayerOrCardData(CapturedOutput output)
            throws Exception {
        Booked booked = book();
        String signature = header(SECRET, booked.orderId(), "request-9", "1742505638683");
        String forged = "ab".repeat(32);
        String card = "5031755734530604";
        String body = "{\"action\": \"order.processed\", \"card\": {\"number\": \"" + card + "\"}}";

        clock.advance(Duration.ofHours(2));
        send(booked.orderId(), "ts=1742505638683,v1=" + forged, "request-9", body)
                .andExpect(status().isUnauthorized());
        send(booked.orderId(), signature, "request-9", body).andExpect(status().isOk());
        awaitProcessed(1);
        SANDBOX.goDown();
        send(booked.orderId(), signature, "request-9", body).andExpect(status().isOk());
        await().until(() -> output.getAll().contains("could not be processed now"));

        assertThat(output.getAll())
                // The capture sees what the adapter, its client and the webhook log.
                .contains("refused to read the order", "signature is not valid")
                .doesNotContain(TOKEN, SECRET, PAYER, card, forged, booked.manageToken(),
                        signature.substring(signature.indexOf("v1=") + 3));
    }

    private ResultActions notify(String orderId) throws Exception {
        String requestId = UUID.randomUUID().toString();
        return send(orderId, header(SECRET, orderId, requestId, "1742505638683"), requestId, body(orderId));
    }

    private static String body(String orderId) {
        return """
                {"action": "order.processed", "type": "order", "data": {"id": "%s", "status": "processed"}}
                """.formatted(orderId);
    }

    private ResultActions send(String orderId, String signature, String requestId, String body) throws Exception {
        return mvc.perform(post("/api/v1/webhooks/mercado-pago")
                .queryParam("data.id", orderId)
                .queryParam("type", "order")
                .header("x-signature", signature)
                .header("x-request-id", requestId)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private void awaitProcessed(long notifications) {
        await().until(() -> jdbc.sql("SELECT count(*) FROM payment_webhook_event WHERE processed_at IS NOT NULL")
                .query(Long.class).single() == notifications);
    }

    private Booked book() throws Exception {
        String ip = "198.51.100." + NEXT_CLIENT.getAndIncrement() % 250;
        Instant startsAt = TODAY.plusDays(2).atTime(LocalTime.parse("18:00")).atZone(CORDOBA).toInstant();
        String body = """
                {"courtId": "%s", "startsAt": "%s", "locale": "es",
                 "customer": {"name": "Ana Pérez", "email": "%s", "phone": "+54 351 555 0000"}}
                """.formatted(court, startsAt, PAYER);
        MvcResult result = mvc.perform(withCsrf(post("/api/v1/clubs/{slug}/bookings", SLUG))
                        .header("Idempotency-Key", UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(request -> {
                            request.setRemoteAddr(ip);
                            return request;
                        }))
                .andExpect(status().isCreated())
                .andReturn();
        String reference = JsonPath.read(result.getResponse().getContentAsString(), "$.reference");
        UUID bookingId = jdbc.sql("SELECT id FROM booking WHERE reference = :ref")
                .param("ref", reference).query(UUID.class).single();
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE booking_id = :id")
                .param("id", bookingId).query(String.class).single();
        return new Booked(bookingId, orderId, reference,
                JsonPath.read(result.getResponse().getContentAsString(), "$.manageToken"));
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", "test-csrf")).header("X-XSRF-TOKEN", "test-csrf");
    }

    private String bookingStatus(Booked booked) {
        return jdbc.sql("SELECT status FROM booking WHERE id = :id").param("id", booked.bookingId())
                .query(String.class).single();
    }

    private Booked partlyReturned() throws Exception {
        Booked booked = book();
        SANDBOX.payerPays(booked.orderId());
        SANDBOX.returnPartFromThePanel(booked.orderId());
        notify(booked.orderId()).andExpect(status().isOk());
        awaitProcessed(1);
        assertThat(paymentStatus(booked)).isEqualTo("PAID");
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
        return booked;
    }

    private void cancel(Booked booked) throws Exception {
        mvc.perform(withCsrf(post("/api/v1/bookings/{reference}/cancel", booked.reference()))
                        .header("X-Manage-Token", booked.manageToken()))
                .andExpect(status().isOk());
    }

    /** One turn of the job that sends refunds, which lives in the parent package. */
    private void runRefunds() {
        ReflectionTestUtils.invokeMethod(context.getBean("refundSender"), "run");
    }

    private String refundStatus() {
        return jdbc.sql("SELECT status FROM refund").query(String.class).single();
    }

    private static List<String> warnings(CapturedOutput output) {
        return output.getAll().lines().filter(line -> line.contains("signature is not valid")).toList();
    }

    private String paymentStatus(Booked booked) {
        return jdbc.sql("SELECT status FROM payment WHERE booking_id = :id").param("id", booked.bookingId())
                .query(String.class).single();
    }

    private record Booked(UUID bookingId, String orderId, String reference, String manageToken) {
    }
}
