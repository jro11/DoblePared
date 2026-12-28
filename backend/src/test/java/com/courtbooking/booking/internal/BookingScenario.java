package com.courtbooking.booking.internal;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.BookingCreated;
import com.courtbooking.booking.BookingExpired;
import com.courtbooking.booking.LatePaymentRefunded;
import com.courtbooking.payment.PaymentApproved;
import com.courtbooking.payment.PaymentRejected;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.io.UnsupportedEncodingException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.IntFunction;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * "Club Test" in Córdoba, open every day from 09:00 to midnight, with one 90 minute court
 * at 24,000.00 and a deposit of 30 %. The clock starts on Friday 2027-01-08 at 12:00 there.
 */
@Import(BookingScenario.Doubles.class)
abstract class BookingScenario extends IntegrationTest {

    static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    static final LocalDate TODAY = LocalDate.of(2027, 1, 8);
    static final long PRICE = 2_400_000;
    static final long DEPOSIT = 720_000;
    static final String SLUG = "club-test";

    static class RecordedEvents {
        final List<Object> all = new CopyOnWriteArrayList<>();

        @EventListener({BookingCreated.class, BookingConfirmed.class, BookingCancelled.class,
                BookingExpired.class, LatePaymentRefunded.class})
        void on(Object event) {
            all.add(event);
        }

        <T> List<T> of(Class<T> type) {
            return all.stream().filter(type::isInstance).map(type::cast).toList();
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class Doubles {

        @Bean
        @Primary
        FakePayments fakePayments() {
            return new FakePayments();
        }

        @Bean
        RecordedEvents recordedEvents() {
            return new RecordedEvents();
        }
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    FakePayments payments;

    @Autowired
    BookingLinkRateLimiter linkRateLimiter;

    @Autowired
    BookingRateLimiter bookingRateLimiter;

    @Autowired
    RecordedEvents events;

    @Autowired
    ApplicationEventPublisher publisher;

    @Autowired
    PlatformTransactionManager transactionManager;

    UUID club;
    UUID court;

    @BeforeEach
    void openTheClub() {
        payments.reset();
        linkRateLimiter.clear();
        bookingRateLimiter.clear();
        events.all.clear();
        club = data.club().slug(SLUG).name("Club Test").insert();
        court = data.court(club).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(PRICE).insert();
    }

    static Instant at(LocalDate date, String time) {
        return date.atTime(LocalTime.parse(time)).atZone(CORDOBA).toInstant();
    }

    static Instant tomorrowAt(String time) {
        return at(TODAY.plusDays(1), time);
    }

    static String body(UUID courtId, Instant startsAt, String name, String email) {
        return """
                {"courtId": "%s", "startsAt": "%s", "locale": "es",
                 "customer": {"name": "%s", "email": "%s", "phone": "+54 351 555 0000"}}
                """.formatted(courtId, startsAt, name, email);
    }

    /** A CSRF token as the browser sends it, safe to use from several threads. */
    static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", "test-csrf")).header("X-XSRF-TOKEN", "test-csrf");
    }

    static MockHttpServletRequestBuilder bookingRequest(UUID key, String body) {
        return bookingRequest(SLUG, key, body);
    }

    static MockHttpServletRequestBuilder bookingRequest(String slug, UUID key, String body) {
        return withCsrf(post("/api/v1/clubs/{slug}/bookings", slug))
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body);
    }

    static MockHttpServletRequestBuilder bookingRequestFrom(String remoteAddr, String slug, UUID key, String body) {
        return bookingRequest(slug, key, body).with(request -> {
            request.setRemoteAddr(remoteAddr);
            return request;
        });
    }

    record Answer(int status, String body) {

        <T> T read(String path) {
            return JsonPath.read(body, path);
        }

        String code() {
            return read("$.code");
        }
    }

    Answer send(MockHttpServletRequestBuilder request) {
        try {
            MvcResult result = mvc.perform(request).andReturn();
            return new Answer(result.getResponse().getStatus(), result.getResponse().getContentAsString());
        } catch (UnsupportedEncodingException exception) {
            throw new IllegalStateException(exception);
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }

    Answer book(UUID key, UUID courtId, Instant startsAt) {
        return send(bookingRequest(key, body(courtId, startsAt, "Ana Pérez", "ana@example.com")));
    }

    Answer book(Instant startsAt) {
        return book(UUID.randomUUID(), court, startsAt);
    }

    /** A new booking, held and waiting for its payment. */
    Held hold(Instant startsAt) {
        Answer answer = book(startsAt);
        if (answer.status() != 201) {
            throw new AssertionError(answer.body());
        }
        String reference = answer.read("$.reference");
        UUID id = jdbc.sql("SELECT id FROM booking WHERE reference = :reference")
                .param("reference", reference).query(UUID.class).single();
        return new Held(id, reference, answer.read("$.manageToken"));
    }

    Held confirmed(Instant startsAt) {
        Held held = hold(startsAt);
        approve(held.id());
        return held;
    }

    record Held(UUID id, String reference, String token) {
    }

    Answer view(Held held) {
        return send(get("/api/v1/bookings/{reference}", held.reference()).header("X-Manage-Token", held.token()));
    }

    Answer cancel(Held held) {
        return send(withCsrf(post("/api/v1/bookings/{reference}/cancel", held.reference()))
                .header("X-Manage-Token", held.token()));
    }

    Answer cancel(Held held, boolean unpaidOnly) {
        return send(withCsrf(post("/api/v1/bookings/{reference}/cancel", held.reference()))
                .queryParam("unpaidOnly", String.valueOf(unpaidOnly))
                .header("X-Manage-Token", held.token()));
    }

    /** As the payment module does it: the payment and the booking change in one transaction. */
    void approve(UUID bookingId) {
        inTransaction(() -> {
            payments.markPaid(bookingId);
            publisher.publishEvent(new PaymentApproved(bookingId));
        });
    }

    void reject(UUID bookingId) {
        inTransaction(() -> publisher.publishEvent(new PaymentRejected(bookingId)));
    }

    void inTransaction(Runnable work) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> work.run());
    }

    String status(UUID bookingId) {
        return jdbc.sql("SELECT status FROM booking WHERE id = :id")
                .param("id", bookingId).query(String.class).single();
    }

    long occupying() {
        return jdbc.sql("""
                        SELECT count(*) FROM booking
                        WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW')
                        """).query(Long.class).single();
    }

    /** Starts every task at the same moment and returns what each one answered. */
    static <T> List<T> inParallel(int count, IntFunction<T> task) {
        CountDownLatch ready = new CountDownLatch(count);
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<T>> futures = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                int index = i;
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return task.apply(index);
                }));
            }
            ready.await();
            start.countDown();
            List<T> results = new ArrayList<>();
            for (Future<T> future : futures) {
                results.add(future.get(60, TimeUnit.SECONDS));
            }
            return results;
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }
}
