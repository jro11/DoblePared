package com.courtbooking.booking.internal;

import static com.courtbooking.booking.internal.BookingScenario.body;
import static com.courtbooking.booking.internal.BookingScenario.bookingRequest;
import static com.courtbooking.booking.internal.BookingScenario.tomorrowAt;
import static com.courtbooking.booking.internal.BookingScenario.withCsrf;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.payment.internal.fake.FakeCheckout;
import com.courtbooking.payment.internal.fake.FakeGateway;
import com.courtbooking.testing.IntegrationTest;
import java.io.UnsupportedEncodingException;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** Booking with the real payment module and its fake provider, with no double in between. */
@Import(BookingWithPaymentsTest.Events.class)
@TestPropertySource(properties = "app.payments.jobs.enabled=false")
class BookingWithPaymentsTest extends IntegrationTest {

    @TestConfiguration(proxyBeanMethods = false)
    static class Events {

        @Bean
        BookingScenario.RecordedEvents recordedEvents() {
            return new BookingScenario.RecordedEvents();
        }
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private FakeGateway provider;

    @Autowired
    private FakeCheckout checkoutPage;

    @Autowired
    private BookingScenario.RecordedEvents events;

    @Autowired
    private BookingRateLimiter bookingRateLimiter;

    @Autowired
    private ApplicationContext context;

    private UUID court;

    @BeforeEach
    void openTheClub() {
        provider.reset();
        checkoutPage.reset();
        bookingRateLimiter.clear();
        events.all.clear();
        UUID club = data.club().slug(BookingScenario.SLUG).insert();
        court = data.court(club).insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(BookingScenario.PRICE).insert();
    }

    @Test
    void aPaidAndCancelledBookingIsRefundedOnceWhateverIsRepeated() {
        BookingScenario.Answer created = send(bookingRequest(UUID.randomUUID(),
                body(court, tomorrowAt("18:00"), "Ana Pérez", "ana@example.com")));
        assertThat(created.status()).isEqualTo(201);
        String order = jdbc.sql("SELECT provider_order_id FROM payment").query(String.class).single();

        checkoutPage.sendCopies(3);
        checkoutPage.resolve(order, true);

        assertThat(column("booking", "status")).isEqualTo("CONFIRMED");
        assertThat(column("payment", "status")).isEqualTo("PAID");
        assertThat(events.of(BookingConfirmed.class)).hasSize(1);

        MockHttpServletRequestBuilder cancel = withCsrf(post("/api/v1/bookings/{reference}/cancel",
                created.<String>read("$.reference"))).header("X-Manage-Token", created.<String>read("$.manageToken"));
        assertThat(send(cancel).status()).isEqualTo(200);
        assertThat(send(cancel).status()).isEqualTo(200);
        sendRefunds();
        checkoutPage.resolve(order, true);
        sendRefunds();

        assertThat(provider.calls(FakeGateway.Operation.REFUND)).isOne();
        assertThat(provider.timesRefunded(order)).isOne();
        assertThat(count("refund")).isOne();
        assertThat(column("refund", "status")).isEqualTo("SUCCEEDED");
        assertThat(column("refund", "reason")).isEqualTo("CUSTOMER_CANCELLED");
        assertThat(column("payment", "status")).isEqualTo("REFUNDED");
        assertThat(column("booking", "status")).isEqualTo("CANCELLED");
        assertThat(events.of(BookingCancelled.class)).hasSize(1);

        BookingScenario.Answer fetched = send(get("/api/v1/bookings/{reference}",
                created.<String>read("$.reference")).header("X-Manage-Token", created.<String>read("$.manageToken")));
        assertThat(fetched.status()).isEqualTo(200);
        assertThat(fetched.<String>read("$.refund.status")).isEqualTo("SUCCEEDED");
        assertThat(fetched.<String>read("$.refund.completedAt")).isNotNull();
    }

    @Test
    void aFailedRefundHasNoCompletionDateInGetBooking() {
        BookingScenario.Answer created = send(bookingRequest(UUID.randomUUID(),
                body(court, tomorrowAt("18:00"), "Ana Pérez", "ana@example.com")));
        assertThat(created.status()).isEqualTo(201);
        String reference = created.read("$.reference");
        String token = created.read("$.manageToken");
        String order = jdbc.sql("SELECT provider_order_id FROM payment").query(String.class).single();

        checkoutPage.resolve(order, true);
        assertThat(send(withCsrf(post("/api/v1/bookings/{reference}/cancel", reference))
                .header("X-Manage-Token", token)).status()).isEqualTo(200);

        provider.failNext(FakeGateway.Operation.REFUND, 100);
        sendRefunds();
        for (Duration wait : List.of(Duration.ofMinutes(1), Duration.ofMinutes(5), Duration.ofMinutes(30),
                Duration.ofHours(2), Duration.ofHours(12))) {
            clock.advance(wait);
            sendRefunds();
        }

        BookingScenario.Answer fetched = send(get("/api/v1/bookings/{reference}", reference)
                .header("X-Manage-Token", token));
        assertThat(fetched.status()).isEqualTo(200);
        assertThat(fetched.<String>read("$.refund.status")).isEqualTo("FAILED");
        assertThat(fetched.<Object>read("$.refund.completedAt")).isNull();
    }

    @Test
    void ac_03_19_latePaymentAfterCancellingUnpaidBookingRefundsInFullAndStaysCancelled() {
        BookingScenario.Answer created = send(bookingRequest(UUID.randomUUID(),
                body(court, tomorrowAt("18:00"), "Ana Pérez", "ana@example.com")));
        assertThat(created.status()).isEqualTo(201);
        String reference = created.read("$.reference");
        String token = created.read("$.manageToken");
        String order = jdbc.sql("SELECT provider_order_id FROM payment").query(String.class).single();

        BookingScenario.Answer cancelled = send(withCsrf(post("/api/v1/bookings/{reference}/cancel", reference))
                .queryParam("unpaidOnly", "true")
                .header("X-Manage-Token", token));
        assertThat(cancelled.status()).isEqualTo(200);
        assertThat(cancelled.<String>read("$.status")).isEqualTo("CANCELLED");
        assertThat(count("refund")).isZero();

        // Money arrives afterwards: refunded in full, booking stays CANCELLED.
        checkoutPage.resolve(order, true);
        assertThat(column("booking", "status")).isEqualTo("CANCELLED");
        assertThat(count("refund")).isOne();
        assertThat(column("refund", "status")).isEqualTo("PENDING");
        assertThat(column("refund", "reason")).isEqualTo("CUSTOMER_CANCELLED");
        assertThat(jdbc.sql("SELECT amount_cents FROM refund").query(Long.class).single())
                .isEqualTo(BookingScenario.DEPOSIT);

        sendRefunds();
        assertThat(column("payment", "status")).isEqualTo("REFUNDED");
        assertThat(column("refund", "status")).isEqualTo("SUCCEEDED");
        assertThat(provider.timesRefunded(order)).isOne();
    }

    @RepeatedTest(20)
    void ac_03_20_parallelUnpaidOnlyCancelAndApprovalNeverLeavesMoneyWithoutBookingOrRefund() {
        BookingScenario.Answer created = send(bookingRequest(UUID.randomUUID(),
                body(court, tomorrowAt("18:00"), "Ana Pérez", "ana@example.com")));
        assertThat(created.status()).isEqualTo(201);
        String reference = created.read("$.reference");
        String token = created.read("$.manageToken");
        String order = jdbc.sql("SELECT provider_order_id FROM payment").query(String.class).single();

        List<BookingScenario.Answer> answers = BookingScenario.inParallel(2, i -> {
            if (i == 0) {
                checkoutPage.resolve(order, true);
                return new BookingScenario.Answer(204, "");
            }
            return send(withCsrf(post("/api/v1/bookings/{reference}/cancel", reference))
                    .queryParam("unpaidOnly", "true")
                    .header("X-Manage-Token", token));
        });

        BookingScenario.Answer cancelAnswer = answers.get(1);
        if (cancelAnswer.status() == 200) {
            assertThat(column("booking", "status")).isEqualTo("CANCELLED");
            assertThat(count("refund")).isOne();
            assertThat(column("refund", "reason")).isEqualTo("CUSTOMER_CANCELLED");
            assertThat(jdbc.sql("SELECT amount_cents FROM refund").query(Long.class).single())
                    .isEqualTo(BookingScenario.DEPOSIT);
            sendRefunds();
            assertThat(column("payment", "status")).isEqualTo("REFUNDED");
            assertThat(column("refund", "status")).isEqualTo("SUCCEEDED");
            assertThat(provider.timesRefunded(order)).isOne();
        } else {
            assertThat(cancelAnswer.status()).isEqualTo(409);
            assertThat(cancelAnswer.code()).isEqualTo("CANCELLATION_NOT_ALLOWED");
            assertThat(column("booking", "status")).isEqualTo("CONFIRMED");
            assertThat(column("payment", "status")).isEqualTo("PAID");
            assertThat(count("refund")).isZero();
            assertThat(provider.timesRefunded(order)).isZero();
        }
    }

    /** The job of the payment module, which is not public. */
    private void sendRefunds() {
        ReflectionTestUtils.invokeMethod(context.getBean("refundSender"), "run");
    }

    /** The one value of a table with one row. */
    private String column(String table, String column) {
        return jdbc.sql("SELECT " + column + " FROM " + table).query(String.class).single();
    }

    private BookingScenario.Answer send(MockHttpServletRequestBuilder request) {
        try {
            MvcResult result = mvc.perform(request).andReturn();
            return new BookingScenario.Answer(result.getResponse().getStatus(),
                    result.getResponse().getContentAsString());
        } catch (UnsupportedEncodingException exception) {
            throw new IllegalStateException(exception);
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }
}
