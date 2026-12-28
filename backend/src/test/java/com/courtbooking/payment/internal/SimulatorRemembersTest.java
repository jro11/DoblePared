package com.courtbooking.payment.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.payment.NewPayment;
import com.courtbooking.payment.Payments;
import com.courtbooking.payment.internal.fake.FakeCheckout;
import com.courtbooking.payment.internal.fake.FakeGateway;
import com.courtbooking.payment.internal.fake.FakeGateway.Operation;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The fake provider remembers its orders after losing memory (T-114, spec 04).
 * Runs with the real booking module so confirmation, expiry, late payments and refunds
 * follow the full application flow.
 */
@TestPropertySource(properties = "app.payments.jobs.enabled=false")
class SimulatorRemembersTest extends IntegrationTest {

    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8);
    private static final long PRICE = 2_400_000;
    private static final long DEPOSIT = 720_000;
    private static final String SLUG = "club-remember";
    private static final AtomicInteger NEXT_CLIENT = new AtomicInteger(1);

    @Autowired
    private MockMvc mvc;
    @Autowired
    private FakeGateway provider;
    @Autowired
    private FakeCheckout checkoutPage;
    @Autowired
    private Reconciliation reconciliation;
    @Autowired
    private PaymentProcessor processor;
    @Autowired
    private RefundSender refunds;
    @Autowired
    private Payments payments;
    @Autowired
    private TransactionTemplate transaction;

    private UUID club;
    private UUID court;

    @BeforeEach
    void openClub() {
        provider.reset();
        checkoutPage.reset();
        club = data.club().slug(SLUG).name("Club Remember").insert();
        court = data.court(club).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(PRICE).insert();
    }

    @Test
    void ac_04_12_approvingAnOpenPaymentAfterMemoryLossConfirmsTheBooking() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());

        assertThat(bookingStatus(booked.bookingId())).isEqualTo("CONFIRMED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.PAID);
    }

    @Test
    void ac_04_12_rejectingAnOpenPaymentAfterMemoryLossFreesTheSlot() throws Exception {
        Instant startsAt = slot(2, "18:00");
        Booked booked = book(startsAt);
        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/reject", booked.orderId())))
                .andExpect(status().isNoContent());

        assertThat(bookingStatus(booked.bookingId())).isEqualTo("EXPIRED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.FAILED);

        Booked rebooked = book(startsAt);
        assertThat(bookingStatus(rebooked.bookingId())).isEqualTo("PENDING_PAYMENT");
    }

    @Test
    void ac_04_12_lateApprovalAfterExpiredHoldAndMemoryLossConfirmsWhenSlotIsFree() throws Exception {
        Booked booked = book(slot(3, "18:00"));
        clock.advance(Duration.ofHours(24));
        reconciliation.run();
        assertThat(bookingStatus(booked.bookingId())).isEqualTo("EXPIRED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.EXPIRED);

        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());

        assertThat(bookingStatus(booked.bookingId())).isEqualTo("CONFIRMED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.PAID);
        assertThat(count("refund")).isZero();
    }

    @Test
    void ac_04_12_lateApprovalAfterExpiredHoldAndMemoryLossRefundsWhenSlotIsTaken() throws Exception {
        Instant startsAt = slot(3, "18:00");
        Booked first = book(startsAt);
        clock.advance(Duration.ofMinutes(15));
        Booked replacement = book(startsAt);
        assertThat(bookingStatus(first.bookingId())).isEqualTo("EXPIRED");
        assertThat(bookingStatus(replacement.bookingId())).isEqualTo("PENDING_PAYMENT");

        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", first.orderId())))
                .andExpect(status().isNoContent());
        refunds.run();

        assertThat(bookingStatus(first.bookingId())).isEqualTo("EXPIRED");
        assertThat(paymentStatus(first.paymentId())).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(refundColumn(first.paymentId(), "reason")).isEqualTo("LATE_PAYMENT");
        assertThat(refundColumn(first.paymentId(), "status")).isEqualTo("SUCCEEDED");
    }

    @Test
    void ac_04_13_cancellingABookingPaidBeforeMemoryLossRefundsIt() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.PAID);

        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/bookings/{reference}/cancel", booked.reference()))
                        .header("X-Manage-Token", booked.manageToken()))
                .andExpect(status().isOk());
        refunds.run();

        assertThat(bookingStatus(booked.bookingId())).isEqualTo("CANCELLED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(refundColumn(booked.paymentId(), "status")).isEqualTo("SUCCEEDED");
        assertThat(provider.timesRefunded(booked.orderId())).isEqualTo(1);
    }

    @Test
    void ac_04_13_pendingRefundWithFailedAttemptsFinishesOnNextAttemptAfterMemoryLoss() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        mvc.perform(withCsrf(post("/api/v1/bookings/{reference}/cancel", booked.reference()))
                        .header("X-Manage-Token", booked.manageToken()))
                .andExpect(status().isOk());

        provider.failNext(Operation.REFUND, 1);
        refunds.run();
        assertThat(refundColumn(booked.paymentId(), "status")).isEqualTo("PENDING");
        assertThat(refundColumn(booked.paymentId(), "attempts")).isEqualTo("1");

        provider.reset();
        clock.advance(Duration.ofMinutes(1));
        refunds.run();

        assertThat(refundColumn(booked.paymentId(), "status")).isEqualTo("SUCCEEDED");
        assertThat(refundColumn(booked.paymentId(), "attempts")).isEqualTo("2");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(provider.timesRefunded(booked.orderId())).isEqualTo(1);
    }

    @Test
    void ac_04_14_oppositeOutcomeOnPaidOrderAfterMemoryLossReturnsConflictAndChangesNothing() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/reject", booked.orderId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        assertThat(bookingStatus(booked.bookingId())).isEqualTo("CONFIRMED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.PAID);
        assertThat(count("payment_webhook_event")).isEqualTo(1);
    }

    @Test
    void ac_04_14_oppositeOutcomeOnFailedOrderAfterMemoryLossReturnsConflictAndChangesNothing() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/reject", booked.orderId())))
                .andExpect(status().isNoContent());
        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        assertThat(bookingStatus(booked.bookingId())).isEqualTo("EXPIRED");
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.FAILED);
        assertThat(count("payment_webhook_event")).isEqualTo(1);
    }

    @Test
    void ac_04_14_alreadyRefundedOrderAfterMemoryLossIsNotRefundedAgain() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        mvc.perform(withCsrf(post("/api/v1/bookings/{reference}/cancel", booked.reference()))
                        .header("X-Manage-Token", booked.manageToken()))
                .andExpect(status().isOk());
        refunds.run();
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.REFUNDED);

        provider.reset();

        ProviderRefund answer = provider.refund(
                new RefundRequest(new ClubId(club), booked.orderId(), UUID.randomUUID(), DEPOSIT));
        assertThat(answer.providerOrderId()).isEqualTo(booked.orderId());
        assertThat(provider.timesRefunded(booked.orderId())).isZero();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/reject", booked.orderId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));
    }

    @Test
    void ac_04_14_chargedBackOrderAfterMemoryLossStaysChargedBackAndCannotBeRefundedOrResolved() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        provider.change(booked.orderId(), OrderStatus.CHARGED_BACK);
        processor.process(booked.orderId());
        assertThat(paymentStatus(booked.paymentId())).isEqualTo(PaymentStatus.CHARGED_BACK);

        provider.reset();

        assertThat(provider.getOrder(new ClubId(club), booked.orderId()).status())
                .isEqualTo(OrderStatus.CHARGED_BACK);
        assertThatThrownBy(() -> provider.refund(
                new RefundRequest(new ClubId(club), booked.orderId(), UUID.randomUUID(), DEPOSIT)))
                .isInstanceOf(PaymentGatewayException.class)
                .isNotInstanceOf(OrderNotFoundException.class);
        assertThat(provider.timesRefunded(booked.orderId())).isZero();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/reject", booked.orderId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));
    }

    @Test
    void ac_04_14_unknownOrderIsStillNotFound() throws Exception {
        provider.reset();

        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", "no-such-order")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
        assertThatThrownBy(() -> provider.getOrder(new ClubId(club), "no-such-order"))
                .isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> provider.refund(
                new RefundRequest(new ClubId(club), "no-such-order", UUID.randomUUID(), DEPOSIT)))
                .isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void getOrderRebuildsPersistedFakeOrderAndIgnoresOtherProviders() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        UUID mpBooking = data.booking(club, court).between(slot(4, "18:00"), slot(4, "19:30")).insert();
        jdbc.sql("""
                        INSERT INTO payment (id, booking_id, club_id, provider, provider_order_id, status,
                            amount_cents, currency, checkout_url)
                        VALUES (:id, :bookingId, :clubId, 'MERCADO_PAGO', 'mp-order-1', 'CREATED',
                            :amount, 'ARS', 'https://mp.example/checkout')
                        """)
                .param("id", UUID.randomUUID())
                .param("bookingId", mpBooking)
                .param("clubId", club)
                .param("amount", DEPOSIT)
                .update();

        provider.reset();

        ProviderOrder rebuilt = provider.getOrder(new ClubId(club), booked.orderId());
        assertThat(rebuilt.id()).isEqualTo(booked.orderId());
        assertThat(rebuilt.status()).isEqualTo(OrderStatus.PENDING);
        assertThat(rebuilt.amountCents()).isEqualTo(DEPOSIT);
        assertThat(rebuilt.currency()).isEqualTo("ARS");
        assertThat(rebuilt.externalReference()).isEqualTo(booked.paymentId().toString());
        assertThat(rebuilt.checkoutUrl()).isEqualTo(booked.checkoutUrl());

        assertThatThrownBy(() -> provider.getOrder(new ClubId(club), "mp-order-1"))
                .isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void findOrderRebuildsPersistedFakeOrderAndIgnoresPaymentsWithoutOrder() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        UUID openBooking = data.booking(club, court).between(slot(4, "18:00"), slot(4, "19:30")).insert();
        UUID withoutOrder = transaction.execute(tx -> payments.open(new NewPayment(openBooking, club, DEPOSIT, "ARS")));

        provider.reset();

        assertThat(provider.findOrder(new ClubId(club), booked.paymentId().toString(), clock.instant()))
                .hasValueSatisfying(order -> {
                    assertThat(order.id()).isEqualTo(booked.orderId());
                    assertThat(order.status()).isEqualTo(OrderStatus.PENDING);
                    assertThat(order.checkoutUrl()).isEqualTo(booked.checkoutUrl());
                });
        assertThat(provider.findOrder(new ClubId(club), withoutOrder.toString(), clock.instant())).isEmpty();
        assertThat(provider.findOrder(new ClubId(club), "not-a-uuid", clock.instant())).isEmpty();
    }

    @Test
    void createCheckoutAfterMemoryLossReturnsExistingOrderForPayment() throws Exception {
        Booked booked = book(slot(2, "18:00"));
        provider.reset();

        CheckoutSession session = provider.createCheckout(new CheckoutRequest(
                new ClubId(club), booked.paymentId(), DEPOSIT, "ARS",
                "Seña Cancha 1", "ana@example.com", Duration.ofMinutes(10), booked.reference()));

        assertThat(session.providerOrderId()).isEqualTo(booked.orderId());
        assertThat(session.url()).isEqualTo(booked.checkoutUrl());
    }

    private Booked book(Instant startsAt) throws Exception {
        String ip = "198.51.100." + NEXT_CLIENT.getAndIncrement();
        String body = """
                {"courtId": "%s", "startsAt": "%s", "locale": "es",
                 "customer": {"name": "Ana Pérez", "email": "ana@example.com", "phone": "+54 351 555 0000"}}
                """.formatted(court, startsAt);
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
        String json = result.getResponse().getContentAsString();
        String reference = JsonPath.read(json, "$.reference");
        String manageToken = JsonPath.read(json, "$.manageToken");
        String checkoutUrl = JsonPath.read(json, "$.checkoutUrl");
        UUID bookingId = jdbc.sql("SELECT id FROM booking WHERE reference = :ref")
                .param("ref", reference).query(UUID.class).single();
        UUID paymentId = jdbc.sql("SELECT id FROM payment WHERE booking_id = :id")
                .param("id", bookingId).query(UUID.class).single();
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE id = :id")
                .param("id", paymentId).query(String.class).single();
        return new Booked(bookingId, paymentId, reference, manageToken, orderId, checkoutUrl);
    }

    private static Instant slot(int daysAhead, String time) {
        return TODAY.plusDays(daysAhead).atTime(LocalTime.parse(time)).atZone(CORDOBA).toInstant();
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", "test-csrf")).header("X-XSRF-TOKEN", "test-csrf");
    }

    private String bookingStatus(UUID bookingId) {
        return jdbc.sql("SELECT status FROM booking WHERE id = :id").param("id", bookingId)
                .query(String.class).single();
    }

    private PaymentStatus paymentStatus(UUID paymentId) {
        return PaymentStatus.valueOf(jdbc.sql("SELECT status FROM payment WHERE id = :id").param("id", paymentId)
                .query(String.class).single());
    }

    private String refundColumn(UUID paymentId, String column) {
        return jdbc.sql("SELECT " + column + "::text FROM refund WHERE payment_id = :id")
                .param("id", paymentId).query(String.class).single();
    }

    private record Booked(UUID bookingId, UUID paymentId, String reference, String manageToken,
                          String orderId, String checkoutUrl) {
    }
}
