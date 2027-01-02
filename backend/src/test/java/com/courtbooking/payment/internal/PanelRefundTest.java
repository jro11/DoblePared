package com.courtbooking.payment.internal;

import static com.courtbooking.payment.internal.PaymentTest.atOnce;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.api.model.RefundStatus;
import com.courtbooking.payment.PaymentRejected;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import com.courtbooking.payment.RefundFailed;
import com.courtbooking.payment.RefundSucceeded;
import com.courtbooking.payment.RefundView;
import com.courtbooking.payment.RefundedFromProviderPanel;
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
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The refund made from the provider's panel (spec 04). It runs with the real booking
 * module: what the provider answers is the only thing that changes here, as when the
 * club returns the money without us.
 */
@Import(PanelRefundTest.Listeners.class)
@TestPropertySource(properties = "app.payments.jobs.enabled=false")
class PanelRefundTest extends IntegrationTest {

    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8);
    private static final long PRICE = 2_400_000;
    private static final long DEPOSIT = 720_000;
    private static final String SLUG = "club-panel";
    private static final AtomicInteger NEXT_CLIENT = new AtomicInteger(1);

    @Autowired
    private MockMvc mvc;
    @Autowired
    private FakeGateway provider;
    @Autowired
    private FakeCheckout checkoutPage;
    @Autowired
    private PaymentNotifications notifications;
    @Autowired
    private RefundSender refunds;
    @Autowired
    private Payments payments;
    @Autowired
    private Events events;

    private UUID club;
    private UUID court;

    @BeforeEach
    void openClub() {
        provider.reset();
        checkoutPage.reset();
        events.clear();
        club = data.club().slug(SLUG).name("Club Panel").insert();
        court = data.court(club).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(PRICE).insert();
    }

    @Test
    void ac_04_11_aDepositReturnedFromThePanelIsRecordedOnceAndTheBookingStaysConfirmed() throws Exception {
        Booked booked = paid();

        returnedFromThePanel(booked);
        for (int copy = 0; copy < 5; copy++) {
            notifyRefunded(booked);
        }

        assertRecordedAsReturnedFromThePanel(booked);
    }

    @RepeatedTest(20)
    void ac_04_11_parallelNotificationsRecordAndTellOnce() throws Exception {
        Booked booked = paid();
        returnedFromThePanel(booked);

        atOnce(5, () -> {
            notifyRefunded(booked);
            return null;
        });

        assertRecordedAsReturnedFromThePanel(booked);
    }

    @Test
    void ac_04_11_aLaterCancellationSendsNoSecondRefund() throws Exception {
        Booked booked = paid();
        returnedFromThePanel(booked);
        notifyRefunded(booked);

        cancel(booked);
        refunds.run();
        notifyRefunded(booked);

        assertThat(bookingStatus(booked)).isEqualTo("CANCELLED");
        assertThat(provider.calls(Operation.REFUND)).isZero();
        assertThat(count("refund")).isEqualTo(1);
        assertThat(refundColumn(booked, "reason")).isEqualTo("PROVIDER_PANEL");
        assertThat(events.of(RefundedFromProviderPanel.class)).hasSize(1);
        assertThat(events.of(RefundSucceeded.class)).isEmpty();
    }

    @RepeatedTest(20)
    void ac_04_11_aCancellationAtTheSameTimeAsTheNotificationLeavesOneRefundAndSendsNone() throws Exception {
        Booked booked = paid();
        returnedFromThePanel(booked);
        AtomicInteger turn = new AtomicInteger();

        atOnce(2, () -> {
            if (turn.getAndIncrement() == 0) {
                cancel(booked);
            } else {
                notifyRefunded(booked);
            }
            return null;
        });
        refunds.run();

        assertThat(bookingStatus(booked)).isEqualTo("CANCELLED");
        assertThat(paymentStatus(booked)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(provider.calls(Operation.REFUND)).isZero();
        assertThat(count("refund")).isEqualTo(1);
        assertThat(refundColumn(booked, "status")).isEqualTo("SUCCEEDED");
        // Whoever got the lock first decides whose refund it is: one event, never both.
        assertThat(events.of(RefundSucceeded.class).size() + events.of(RefundedFromProviderPanel.class).size())
                .isEqualTo(1);
    }

    @Test
    void ac_04_11_ourRefundWhoseAnswerGotLostIsNotTakenForOneOfThePanel() throws Exception {
        Booked booked = paid();
        cancel(booked);
        provider.loseNextAnswer(Operation.REFUND);
        refunds.run();
        assertThat(refundColumn(booked, "status")).isEqualTo("PENDING");

        for (int copy = 0; copy < 3; copy++) {
            notifyRefunded(booked);
        }

        assertOurs(booked);
    }

    @RepeatedTest(20)
    void ac_04_11_ourRefundAndItsNotificationsInParallelStayOurs() throws Exception {
        Booked booked = paid();
        cancel(booked);
        // The notifications arrive when the money is already back and the sender has not saved it yet.
        provider.afterCall(Operation.REFUND, () -> atOnce(3, () -> {
            notifyRefunded(booked);
            return null;
        }));

        refunds.run();

        assertOurs(booked);
    }

    @Test
    void ac_04_11_aGivenUpRefundPaidFromThePanelIsStillOurs() throws Exception {
        Booked booked = paid();
        cancel(booked);
        provider.failNext(Operation.REFUND, 6);
        for (int attempt = 0; attempt < 6; attempt++) {
            refunds.run();
            clock.advance(Duration.ofHours(13));
        }
        assertThat(refundColumn(booked, "status")).isEqualTo("FAILED");
        assertThat(events.of(RefundFailed.class)).hasSize(1);

        returnedFromThePanel(booked);
        notifyRefunded(booked);

        assertOurs(booked);
    }

    /** As before: nothing was paid as far as we know, so there is no refund to record. */
    @Test
    void anOrderRefundedBeforeWeSawItPaidRejectsTheBookingWithoutARefundRow() throws Exception {
        Booked booked = book();
        provider.change(booked.orderId(), OrderStatus.REFUNDED);

        notifyRefunded(booked);

        assertThat(paymentStatus(booked)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(count("refund")).isZero();
        assertThat(events.of(PaymentRejected.class)).hasSize(1);
        assertThat(events.of(RefundedFromProviderPanel.class)).isEmpty();
    }

    private void assertRecordedAsReturnedFromThePanel(Booked booked) {
        assertThat(paymentStatus(booked)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
        assertThat(count("refund")).isEqualTo(1);
        assertThat(refundColumn(booked, "reason")).isEqualTo("PROVIDER_PANEL");
        RefundView refund = payments.ofBooking(booked.bookingId()).flatMap(PaymentView::refund).orElseThrow();
        assertThat(refund.status()).isEqualTo(RefundStatus.SUCCEEDED);
        assertThat(refund.amountCents()).isEqualTo(DEPOSIT);
        assertThat(refund.completedAt()).contains(clock.instant());
        UUID refundId = UUID.fromString(refundColumn(booked, "id"));
        assertThat(events.of(RefundedFromProviderPanel.class))
                .containsExactly(new RefundedFromProviderPanel(refundId, booked.bookingId(), DEPOSIT));
        assertThat(events.of(RefundSucceeded.class)).isEmpty();
        assertThat(provider.calls(Operation.REFUND)).isZero();
    }

    private void assertOurs(Booked booked) {
        assertThat(paymentStatus(booked)).isEqualTo(PaymentStatus.REFUNDED);
        assertThat(count("refund")).isEqualTo(1);
        assertThat(refundColumn(booked, "reason")).isEqualTo("CUSTOMER_CANCELLED");
        assertThat(refundColumn(booked, "status")).isEqualTo("SUCCEEDED");
        assertThat(events.of(RefundSucceeded.class))
                .containsExactly(new RefundSucceeded(UUID.fromString(refundColumn(booked, "id")), booked.bookingId()));
        assertThat(events.of(RefundedFromProviderPanel.class)).isEmpty();
    }

    /** What the panel does: the order says refunded and we never asked for it. */
    private void returnedFromThePanel(Booked booked) {
        provider.change(booked.orderId(), OrderStatus.REFUNDED);
    }

    private void notifyRefunded(Booked booked) {
        notifications.receive(booked.orderId(), "order.refunded", "{}");
    }

    private Booked paid() throws Exception {
        Booked booked = book();
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        assertThat(bookingStatus(booked)).isEqualTo("CONFIRMED");
        events.clear();
        return booked;
    }

    private Booked book() throws Exception {
        String ip = "203.0.113." + NEXT_CLIENT.getAndIncrement() % 250;
        Instant startsAt = TODAY.plusDays(2).atTime(LocalTime.parse("18:00")).atZone(CORDOBA).toInstant();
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
        UUID bookingId = jdbc.sql("SELECT id FROM booking WHERE reference = :ref")
                .param("ref", reference).query(UUID.class).single();
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE booking_id = :id")
                .param("id", bookingId).query(String.class).single();
        return new Booked(bookingId, reference, JsonPath.read(json, "$.manageToken"), orderId);
    }

    private void cancel(Booked booked) {
        try {
            mvc.perform(withCsrf(post("/api/v1/bookings/{reference}/cancel", booked.reference()))
                            .header("X-Manage-Token", booked.manageToken()))
                    .andExpect(status().isOk());
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", "test-csrf")).header("X-XSRF-TOKEN", "test-csrf");
    }

    private String bookingStatus(Booked booked) {
        return jdbc.sql("SELECT status FROM booking WHERE id = :id").param("id", booked.bookingId())
                .query(String.class).single();
    }

    private PaymentStatus paymentStatus(Booked booked) {
        return PaymentStatus.valueOf(jdbc.sql("SELECT status FROM payment WHERE booking_id = :id")
                .param("id", booked.bookingId()).query(String.class).single());
    }

    private String refundColumn(Booked booked, String column) {
        return jdbc.sql("SELECT r." + column + "::text FROM refund r JOIN payment p ON p.id = r.payment_id "
                        + "WHERE p.booking_id = :id")
                .param("id", booked.bookingId()).query(String.class).single();
    }

    private record Booked(UUID bookingId, String reference, String manageToken, String orderId) {
    }

    /** What {@code notification} will hear, and only inside the transaction of the change. */
    static class Events {

        private final List<Object> received = new CopyOnWriteArrayList<>();

        void clear() {
            received.clear();
        }

        <T> List<T> of(Class<T> type) {
            return received.stream().filter(type::isInstance).map(type::cast).toList();
        }

        @EventListener({RefundedFromProviderPanel.class, RefundSucceeded.class, RefundFailed.class,
                PaymentRejected.class})
        void record(Object event) {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            received.add(event);
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class Listeners {

        @Bean
        Events panelEvents() {
            return new Events();
        }
    }
}
