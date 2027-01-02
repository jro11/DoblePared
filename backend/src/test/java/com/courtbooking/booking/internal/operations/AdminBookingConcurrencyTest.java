package com.courtbooking.booking.internal.operations;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.courtbooking.api.model.Sport;
import com.courtbooking.booking.internal.BookingRateLimiter;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.IntFunction;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.RepeatedTest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** Concurrent clash between staff manual booking and a player booking the same slot. */
class AdminBookingConcurrencyTest extends IntegrationTest {

    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TOMORROW = LocalDate.of(2027, 1, 9);
    private static final Instant SLOT_START = TOMORROW.atTime(LocalTime.of(18, 0)).atZone(CORDOBA).toInstant();
    private static final Instant SLOT_END = TOMORROW.atTime(LocalTime.of(19, 30)).atZone(CORDOBA).toInstant();
    private static final String SLUG = "club-race";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private BookingRateLimiter bookingRateLimiter;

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
        data.priceRule(club).price(2_400_000L).insert();
    }

    @RepeatedTest(20)
    void ac_06_01_parallelStaffManualBookingAndPlayerOnlineBookingSellSlotOnce() {
        List<Answer> answers = inParallel(2, i -> {
            if (i == 0) {
                return send(withCsrf(post("/api/v1/admin/clubs/" + club + "/bookings"))
                        .with(user(staff.toString()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "kind": "MANUAL",
                                  "courtId": "%s",
                                  "startsAt": "%s",
                                  "endsAt": "%s",
                                  "customerName": "Reserva Teléfono"
                                }
                                """.formatted(court, SLOT_START, SLOT_END)));
            }
            return send(withCsrf(post("/api/v1/clubs/" + SLUG + "/bookings"))
                    .header("Idempotency-Key", UUID.randomUUID().toString())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                            {
                              "courtId": "%s",
                              "startsAt": "%s",
                              "locale": "es",
                              "customer": {"name": "Ana Online", "email": "ana@example.com", "phone": "+54 351 555 0000"}
                            }
                            """.formatted(court, SLOT_START)));
        });

        assertThat(answers).extracting(Answer::status).containsExactlyInAnyOrder(201, 409);
        assertThat(answers).filteredOn(a -> a.status() == 409).singleElement()
                .extracting(Answer::code).isEqualTo("SLOT_TAKEN");
        assertThat(count("booking")).isOne();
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
