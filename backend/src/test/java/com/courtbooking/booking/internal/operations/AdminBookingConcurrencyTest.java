package com.courtbooking.booking.internal.operations;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.courtbooking.api.model.Sport;
import com.courtbooking.booking.internal.BookingRateLimiter;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.shared.CourtLock;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.IntFunction;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Concurrent booking operations, court/row lock proofs, and club cancellation vs payment approval races. */
class AdminBookingConcurrencyTest extends IntegrationTest {

    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8);
    private static final LocalDate TOMORROW = LocalDate.of(2027, 1, 9);
    private static final Instant SLOT_START = TOMORROW.atTime(LocalTime.of(18, 0)).atZone(CORDOBA).toInstant();
    private static final Instant SLOT_END = TOMORROW.atTime(LocalTime.of(19, 30)).atZone(CORDOBA).toInstant();
    private static final String SLUG = "club-race";
    private static final long PRICE = 2_400_000L;
    private static final long DEPOSIT = 720_000L;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private BookingRateLimiter bookingRateLimiter;

    @Autowired
    private CourtLock courtLock;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private UUID club;
    private UUID court;
    private UUID staff;

    @BeforeEach
    void setUp() {
        bookingRateLimiter.clear();
        club = data.club().slug(SLUG).name("Club Race").insert();
        court = data.court(club).name("Cancha 1").sport(Sport.PADEL).slotMinutes(90).insert();
        staff = data.user("staff-race@example.com", "Staff Race");
        data.member(club, staff, ClubRole.STAFF);
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(PRICE).insert();
    }

    @RepeatedTest(20)
    void ac_06_01_parallelStaffManualBookingAndPlayerOnlineBookingSellSlotOnce() {
        List<Answer> answers = inParallel(2, i -> {
            if (i == 0) {
                return createManual(SLOT_START, SLOT_END, "Reserva Teléfono");
            }
            return createOnline(SLOT_START, "Ana Online", "ana@example.com");
        });

        assertThat(answers).extracting(Answer::status).containsExactlyInAnyOrder(201, 409);
        assertThat(answers).filteredOn(a -> a.status() == 409).singleElement()
                .extracting(Answer::code).isEqualTo("SLOT_TAKEN");
        assertThat(count("booking")).isOne();
    }

    /** Proves createBooking acquires the court lock (fails immediately if courtLock.acquire is removed). */
    @Test
    void manualBookingCreationWaitsUntilCourtLockIsReleased() throws Exception {
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<Void> holder = CompletableFuture.runAsync(() -> inTransaction(() -> {
            courtLock.acquire(court);
            locked.countDown();
            awaitLatch(release);
        }));
        CompletableFuture<Answer> creation;
        try {
            awaitLatch(locked);
            creation = CompletableFuture.supplyAsync(() -> createManual(SLOT_START, SLOT_END, "Esperando Lock"));
            await().atMost(Duration.ofSeconds(10)).until(() -> waitingForALock() > 0 || creation.isDone());
            assertThat(waitingForALock()).as("createBooking must wait for the court lock").isGreaterThan(0);
            assertThat(creation).isNotDone();
        } finally {
            release.countDown();
        }
        holder.get(10, TimeUnit.SECONDS);
        Answer answer = creation.get(10, TimeUnit.SECONDS);
        assertThat(answer.status()).isEqualTo(201);
    }

    /**
     * Proves BookingStore.lock(id, clubId) acquires FOR NO KEY UPDATE: while another transaction
     * holds the row lock and cancels the booking, a concurrent NO_SHOW update waits for the lock
     * and reads the committed CANCELLED state (409 INVALID_STATUS_TRANSITION, never 500).
     */
    @Test
    void bookingUpdateWaitsForRowLockAndSeesCommittedCancellation() throws Exception {
        Instant startsAt = TODAY.atTime(LocalTime.of(10, 0)).atZone(CORDOBA).toInstant();
        Instant endsAt = TODAY.atTime(LocalTime.of(11, 30)).atZone(CORDOBA).toInstant();
        UUID bookingId = data.booking(club, court).between(startsAt, endsAt).insert();

        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<Void> holder = CompletableFuture.runAsync(() -> inTransaction(() -> {
            jdbc.sql("SELECT id FROM booking WHERE id = :id FOR NO KEY UPDATE")
                    .param("id", bookingId).query(UUID.class).single();
            locked.countDown();
            awaitLatch(release);
            jdbc.sql("UPDATE booking SET status = 'CANCELLED', cancelled_by = 'CLUB' WHERE id = :id")
                    .param("id", bookingId).update();
        }));
        CompletableFuture<Answer> update;
        try {
            awaitLatch(locked);
            update = CompletableFuture.supplyAsync(() -> send(withCsrf(
                    patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId))
                    .with(user(staff.toString()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                            {"status": "NO_SHOW"}
                            """)));
            await().atMost(Duration.ofSeconds(10)).until(() -> waitingForALock() > 0 || update.isDone());
            assertThat(waitingForALock()).as("updateBooking must wait for the booking row lock").isGreaterThan(0);
            assertThat(update).isNotDone();
        } finally {
            release.countDown();
        }
        holder.get(10, TimeUnit.SECONDS);
        Answer answer = update.get(10, TimeUnit.SECONDS);
        assertThat(answer.status()).isEqualTo(409);
        assertThat(answer.code()).isEqualTo("INVALID_STATUS_TRANSITION");
    }

    /** Parallel cancel vs no-show on the same paid confirmed booking after start: one wins, one gets 409. */
    @RepeatedTest(20)
    void parallelClubCancelAndNoShowNeverBothStartFromSameStatus() {
        Instant startsAt = TODAY.atTime(LocalTime.of(15, 0)).atZone(CORDOBA).toInstant();
        UUID bookingId = createPaidOnlineBooking(startsAt, "Marcos", "marcos@example.com");
        clock.set(startsAt);

        List<Answer> answers = inParallel(2, i -> {
            if (i == 0) {
                return send(withCsrf(post("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId + "/cancel"))
                        .with(user(staff.toString()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Lluvia"}
                                """));
            }
            return send(withCsrf(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId))
                    .with(user(staff.toString()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                            {"status": "NO_SHOW"}
                            """));
        });

        Answer cancelAnswer = answers.get(0);
        Answer noShowAnswer = answers.get(1);
        assertThat(answers).extracting(Answer::status).containsExactlyInAnyOrder(200, 409);
        assertThat(answers).filteredOn(a -> a.status() == 409).singleElement()
                .extracting(Answer::code).isEqualTo("INVALID_STATUS_TRANSITION");

        String finalStatus = jdbc.sql("SELECT status FROM booking WHERE id = :id")
                .param("id", bookingId).query(String.class).single();
        if (cancelAnswer.status() == 200) {
            assertThat(noShowAnswer.status()).isEqualTo(409);
            assertThat(finalStatus).isEqualTo("CANCELLED");
            assertThat(count("refund")).isOne();
            assertThat(jdbc.sql("SELECT reason FROM refund").query(String.class).single()).isEqualTo("CLUB_CANCELLED");
        } else {
            assertThat(noShowAnswer.status()).isEqualTo(200);
            assertThat(finalStatus).isEqualTo("NO_SHOW");
            assertThat(count("refund")).isZero();
        }
    }

    /** Club cancels an open hold in parallel with payment approval: always ends CANCELLED with one full refund. */
    @RepeatedTest(20)
    void parallelClubCancelAndPaymentApprovalAlwaysEndsCancelledWithOneFullRefund() {
        Answer created = createOnline(SLOT_START, "Sofía", "sofia@example.com");
        assertThat(created.status()).isEqualTo(201);
        String reference = JsonPath.read(created.body(), "$.reference");
        UUID bookingId = jdbc.sql("SELECT id FROM booking WHERE reference = :ref")
                .param("ref", reference).query(UUID.class).single();
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE booking_id = :id")
                .param("id", bookingId).query(String.class).single();

        List<Answer> answers = inParallel(2, i -> {
            if (i == 0) {
                return send(withCsrf(post("/api/v1/dev/fake-payments/" + orderId + "/approve")));
            }
            return send(withCsrf(post("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId + "/cancel"))
                    .with(user(staff.toString()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                            {"reason": "Corte de luz"}
                            """));
        });

        assertThat(answers.get(0).status()).isEqualTo(204);
        assertThat(answers.get(1).status()).isEqualTo(200);
        assertThat(jdbc.sql("SELECT status FROM booking WHERE id = :id")
                .param("id", bookingId).query(String.class).single()).isEqualTo("CANCELLED");
        assertThat(jdbc.sql("SELECT cancelled_by FROM booking WHERE id = :id")
                .param("id", bookingId).query(String.class).single()).isEqualTo("CLUB");
        assertThat(count("refund")).isOne();
        assertThat(jdbc.sql("SELECT reason FROM refund").query(String.class).single()).isEqualTo("CLUB_CANCELLED");
        assertThat(jdbc.sql("SELECT amount_cents FROM refund").query(Long.class).single()).isEqualTo(DEPOSIT);
    }

    private Answer createManual(Instant startsAt, Instant endsAt, String customerName) {
        return send(withCsrf(post("/api/v1/admin/clubs/" + club + "/bookings"))
                .with(user(staff.toString()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {
                          "kind": "MANUAL",
                          "courtId": "%s",
                          "startsAt": "%s",
                          "endsAt": "%s",
                          "customerName": "%s"
                        }
                        """.formatted(court, startsAt, endsAt, customerName)));
    }

    private Answer createOnline(Instant startsAt, String name, String email) {
        return send(withCsrf(post("/api/v1/clubs/" + SLUG + "/bookings"))
                .header("Idempotency-Key", UUID.randomUUID().toString())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {
                          "courtId": "%s",
                          "startsAt": "%s",
                          "locale": "es",
                          "customer": {"name": "%s", "email": "%s", "phone": "+54 351 555 0000"}
                        }
                        """.formatted(court, startsAt, name, email)));
    }

    private UUID createPaidOnlineBooking(Instant startsAt, String name, String email) {
        Answer created = createOnline(startsAt, name, email);
        assertThat(created.status()).isEqualTo(201);
        String reference = JsonPath.read(created.body(), "$.reference");
        UUID bookingId = jdbc.sql("SELECT id FROM booking WHERE reference = :ref")
                .param("ref", reference).query(UUID.class).single();
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE booking_id = :id")
                .param("id", bookingId).query(String.class).single();
        Answer approved = send(withCsrf(post("/api/v1/dev/fake-payments/" + orderId + "/approve")));
        assertThat(approved.status()).isEqualTo(204);
        return bookingId;
    }

    private long waitingForALock() {
        return jdbc.sql("""
                SELECT count(*) FROM pg_stat_activity
                WHERE wait_event_type = 'Lock' AND datname = current_database()
                """).query(Long.class).single();
    }

    private void inTransaction(Runnable work) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> work.run());
    }

    private record Answer(int status, String body) {
        String code() {
            return JsonPath.read(body, "$.code");
        }
    }

    private Answer send(MockHttpServletRequestBuilder request) {
        try {
            MvcResult result = mvc.perform(request).andReturn();
            return new Answer(result.getResponse().getStatus(), result.getResponse().getContentAsString());
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", "test-csrf")).header("X-XSRF-TOKEN", "test-csrf");
    }

    private static void awaitLatch(CountDownLatch latch) {
        try {
            assertThat(latch.await(60, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            throw new AssertionError(exception);
        }
    }

    private static <T> List<T> inParallel(int count, IntFunction<T> task) {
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
            List<T> results = new ArrayList<>(count);
            for (Future<T> future : futures) {
                results.add(future.get(60, TimeUnit.SECONDS));
            }
            return results;
        } catch (Exception exception) {
            throw new AssertionError(exception);
        }
    }
}
