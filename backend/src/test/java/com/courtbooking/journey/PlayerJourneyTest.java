package com.courtbooking.journey;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.identity.ClubRole;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * Cross-module HTTP journeys against a real server and real PostgreSQL, connecting identity,
 * club, booking, payment (fake checkout + refund sender), and notification (outbox) without
 * test doubles. Reuses the RANDOM_PORT context of AuthSessionHttpTest.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class PlayerJourneyTest extends IntegrationTest {

    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8);

    @LocalServerPort
    private int port;

    @Autowired
    private ApplicationContext context;

    private final HttpClient http = HttpClient.newHttpClient();

    @Test
    void ownerConfiguresClubAndGuestCompletesBookPayConfirmResendCancelAndRefundJourney() {
        String slug = "club-jornada";

        UUID clubId = data.club().slug(slug).name("Club Jornada").city("Córdoba").insert();
        UUID ownerId = insertUserWithPassword("owner-journey@example.com", "Owner Journey", "secret-pass-123");
        data.member(clubId, ownerId, ClubRole.OWNER);

        // 1. Identity: owner obtains CSRF cookie and signs in over real HTTP.
        ClientSession owner = new ClientSession();
        owner.establishCsrf();
        Answer login = owner.postJson("/api/v1/auth/login", """
                {"email": "owner-journey@example.com", "password": "secret-pass-123"}
                """);
        assertThat(login.status()).isEqualTo(200);
        assertThat(login.<Boolean>read("$.authenticated")).isTrue();

        // 2. Club admin: owner configures a court, opening hours, price rule, and booking policy via HTTP.
        Answer courtCreated = owner.postJson("/api/v1/admin/clubs/" + clubId + "/courts", """
                {
                  "name": "Cancha Central",
                  "sport": "PADEL",
                  "indoor": true,
                  "slotMinutes": 90,
                  "active": true,
                  "displayOrder": 1
                }
                """);
        assertThat(courtCreated.status()).isEqualTo(201);
        UUID courtId = UUID.fromString(courtCreated.read("$.id"));

        Answer hoursReplaced = owner.putJson("/api/v1/admin/clubs/" + clubId + "/opening-hours", """
                [
                  {"weekday": 1, "opensMinute": 540, "closesMinute": 1440},
                  {"weekday": 2, "opensMinute": 540, "closesMinute": 1440},
                  {"weekday": 3, "opensMinute": 540, "closesMinute": 1440},
                  {"weekday": 4, "opensMinute": 540, "closesMinute": 1440},
                  {"weekday": 5, "opensMinute": 540, "closesMinute": 1440},
                  {"weekday": 6, "opensMinute": 540, "closesMinute": 1440},
                  {"weekday": 7, "opensMinute": 540, "closesMinute": 1440}
                ]
                """);
        assertThat(hoursReplaced.status()).isEqualTo(200);

        Answer priceCreated = owner.postJson("/api/v1/admin/clubs/" + clubId + "/price-rules", """
                {
                  "name": "Tarifa general",
                  "courtId": "%s",
                  "weekdays": [1, 2, 3, 4, 5, 6, 7],
                  "startsMinute": 540,
                  "endsMinute": 1440,
                  "priceCents": 3000000,
                  "priority": 1
                }
                """.formatted(courtId));
        assertThat(priceCreated.status()).isEqualTo(201);

        Answer policyUpdated = owner.putJson("/api/v1/admin/clubs/" + clubId,
                clubUpdatePayload("Club Jornada", 25, 10, 24, 5, 10));
        assertThat(policyUpdated.status()).isEqualTo(200);

        // 3. Club public + Booking availability: guest sees the configured club, price, and 25% deposit.
        ClientSession guest = new ClientSession();
        guest.establishCsrf();

        Answer clubs = guest.get("/api/v1/clubs?sport=PADEL");
        assertThat(clubs.status()).isEqualTo(200);
        assertThat(clubs.<List<String>>read("$[*].slug")).contains(slug);

        LocalDate targetDay = TODAY.plusDays(2);
        Instant startsAt = atCordoba(targetDay, "18:00");
        Answer availBefore = guest.get("/api/v1/clubs/" + slug + "/availability?date=" + targetDay);
        assertThat(availBefore.status()).isEqualTo(200);
        assertThat(availBefore.<String>read("$.lastBookableDate")).isEqualTo(TODAY.plusDays(5).toString());
        assertThat(slotStatus(availBefore, courtId, startsAt)).isEqualTo("AVAILABLE");
        assertThat(slotNumber(availBefore, courtId, startsAt, "priceCents")).isEqualTo(3_000_000L);
        assertThat(slotNumber(availBefore, courtId, startsAt, "depositCents")).isEqualTo(750_000L);

        // 4. Booking + Payment: guest creates a hold and resolves the fake payment over HTTP.
        Answer created = guest.postJson("/api/v1/clubs/" + slug + "/bookings",
                bookingPayload(courtId, startsAt, "Ana Pérez", "ana-journey@example.com"),
                "Idempotency-Key", UUID.randomUUID().toString());
        assertThat(created.status()).isEqualTo(201);
        String reference = created.read("$.reference");
        String manageToken = created.read("$.manageToken");
        String orderId = extractOrderId(created.read("$.checkoutUrl"));

        Answer availWhileHeld = guest.get("/api/v1/clubs/" + slug + "/availability?date=" + targetDay);
        assertThat(slotStatus(availWhileHeld, courtId, startsAt)).isEqualTo("HELD");

        Answer paid = guest.postEmpty("/api/v1/dev/fake-payments/" + orderId + "/approve");
        assertThat(paid.status()).isEqualTo(204);

        Answer confirmed = guest.get("/api/v1/bookings/" + reference, "X-Manage-Token", manageToken);
        assertThat(confirmed.status()).isEqualTo(200);
        assertThat(confirmed.<String>read("$.status")).isEqualTo("CONFIRMED");
        assertThat(confirmed.<Number>read("$.depositCents").longValue()).isEqualTo(750_000L);
        assertThat(columnForBooking(reference, "payment", "status")).isEqualTo("PAID");

        Answer availConfirmed = guest.get("/api/v1/clubs/" + slug + "/availability?date=" + targetDay);
        assertThat(slotStatus(availConfirmed, courtId, startsAt)).isEqualTo("TAKEN");

        // 5. Notification outbox: resending the guest manage link enqueues a booking-link message.
        Answer resent = guest.postJson("/api/v1/booking-links", """
                {"reference": "%s", "email": "ana-journey@example.com"}
                """.formatted(reference));
        assertThat(resent.status()).isEqualTo(204);
        long linkMessages = jdbc.sql("""
                        SELECT count(*) FROM outbox_message
                        WHERE type = 'booking-link' AND recipient = 'ana-journey@example.com'
                        """)
                .query(Long.class).single();
        assertThat(linkMessages).isEqualTo(1L);

        // 6. Club policy change after booking does not retroactively remove the frozen refund deadline.
        Answer stricterPolicy = owner.putJson("/api/v1/admin/clubs/" + clubId,
                clubUpdatePayload("Club Jornada", 25, 10, 72, 5, 10));
        assertThat(stricterPolicy.status()).isEqualTo(200);

        // 7. Cancel + RefundSender: booking cancels with full refund and slot becomes AVAILABLE immediately.
        Answer cancelled = guest.postEmpty("/api/v1/bookings/" + reference + "/cancel",
                "X-Manage-Token", manageToken);
        assertThat(cancelled.status()).isEqualTo(200);
        assertThat(cancelled.<String>read("$.status")).isEqualTo("CANCELLED");
        assertThat(cancelled.<String>read("$.cancelledBy")).isEqualTo("CUSTOMER");
        assertThat(cancelled.<String>read("$.refund.status")).isEqualTo("PENDING");
        assertThat(cancelled.<Number>read("$.refund.amountCents").longValue()).isEqualTo(750_000L);

        Answer availAfterCancel = guest.get("/api/v1/clubs/" + slug + "/availability?date=" + targetDay);
        assertThat(slotStatus(availAfterCancel, courtId, startsAt)).isEqualTo("AVAILABLE");

        runRefundSender();

        Answer refunded = guest.get("/api/v1/bookings/" + reference, "X-Manage-Token", manageToken);
        assertThat(refunded.status()).isEqualTo(200);
        assertThat(refunded.<String>read("$.refund.status")).isEqualTo("SUCCEEDED");
        assertThat(refunded.<String>read("$.refund.completedAt")).isNotNull();
        assertThat(columnForBooking(reference, "payment", "status")).isEqualTo("REFUNDED");
    }

    @Test
    void registeredPlayerGetsMemberWindowAndRetainsSessionAccessAfterGuestLinkExpires() {
        String slug = "club-socios";
        UUID clubId = data.club().slug(slug).name("Club Socios").insert();
        UUID courtId = data.court(clubId).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(clubId, weekday, 540, 1440);
        }
        data.priceRule(clubId).price(2_400_000L).insert();
        jdbc.sql("""
                        UPDATE club
                        SET guest_booking_window_days = 5, member_booking_window_days = 10
                        WHERE id = :id
                        """)
                .param("id", clubId)
                .update();

        LocalDate dayEight = TODAY.plusDays(8);
        Instant startsAt = atCordoba(dayEight, "19:30");

        // Guest is rejected outside the 5-day guest window.
        ClientSession guest = new ClientSession();
        guest.establishCsrf();
        Answer guestDenied = guest.postJson("/api/v1/clubs/" + slug + "/bookings",
                bookingPayload(courtId, startsAt, "Guest User", "guest-window@example.com"),
                "Idempotency-Key", UUID.randomUUID().toString());
        assertThat(guestDenied.status()).isEqualTo(422);
        assertThat(guestDenied.<String>read("$.code")).isEqualTo("OUTSIDE_BOOKING_WINDOW");

        // Player registers over HTTP and receives a real session cookie.
        ClientSession member = new ClientSession();
        member.establishCsrf();
        Answer registered = member.postJson("/api/v1/auth/register", """
                {
                  "email": "member-journey@example.com",
                  "password": "strong-password-123",
                  "fullName": "Pablo Socio",
                  "phone": "+54 351 555 0190",
                  "locale": "es"
                }
                """);
        assertThat(registered.status()).isEqualTo(201);
        assertThat(registered.<Boolean>read("$.authenticated")).isTrue();

        Answer session = member.get("/api/v1/auth/session");
        assertThat(session.status()).isEqualTo(200);
        assertThat(session.<Boolean>read("$.authenticated")).isTrue();

        // Signed-in player sees the 10-day member window and books + pays day +8.
        Answer memberAvail = member.get("/api/v1/clubs/" + slug + "/availability?date=" + dayEight);
        assertThat(memberAvail.status()).isEqualTo(200);
        assertThat(memberAvail.<String>read("$.lastBookableDate")).isEqualTo(TODAY.plusDays(10).toString());

        Answer created = member.postJson("/api/v1/clubs/" + slug + "/bookings",
                bookingPayload(courtId, startsAt, "Pablo Socio", "member-journey@example.com"),
                "Idempotency-Key", UUID.randomUUID().toString());
        assertThat(created.status()).isEqualTo(201);
        String reference = created.read("$.reference");
        String manageToken = created.read("$.manageToken");
        String orderId = extractOrderId(created.read("$.checkoutUrl"));

        assertThat(member.postEmpty("/api/v1/dev/fake-payments/" + orderId + "/approve").status())
                .isEqualTo(204);

        // Signed-in owner accesses the booking with the session cookie alone (no X-Manage-Token).
        Answer bySession = member.get("/api/v1/bookings/" + reference);
        assertThat(bySession.status()).isEqualTo(200);
        assertThat(bySession.<String>read("$.status")).isEqualTo("CONFIRMED");

        // 31 days after the match ends: guest token stops working, signed-in owner still sees it.
        clock.advance(Duration.ofDays(40));
        Answer expiredToken = guest.get("/api/v1/bookings/" + reference, "X-Manage-Token", manageToken);
        assertThat(expiredToken.status()).isEqualTo(404);
        assertThat(expiredToken.<String>read("$.code")).isEqualTo("NOT_FOUND");

        Answer ownerStillSees = member.get("/api/v1/bookings/" + reference);
        assertThat(ownerStillSees.status()).isEqualTo(200);
        assertThat(ownerStillSees.<String>read("$.reference")).isEqualTo(reference);
    }

    @Test
    void overdueHoldLetsSecondPlayerBookAndLatePaymentTriggersAutomaticFullRefund() {
        String slug = "club-vencimiento";
        UUID clubId = data.club().slug(slug).name("Club Vencimiento").insert();
        UUID courtId = data.court(clubId).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(clubId, weekday, 540, 1440);
        }
        data.priceRule(clubId).price(2_400_000L).insert();

        LocalDate tomorrow = TODAY.plusDays(1);
        Instant startsAt = atCordoba(tomorrow, "18:00");

        // Player A creates a hold and does not pay before hold_minutes (10 min) runs out.
        ClientSession playerA = new ClientSession();
        playerA.establishCsrf();
        Answer createdA = playerA.postJson("/api/v1/clubs/" + slug + "/bookings",
                bookingPayload(courtId, startsAt, "Jugador A", "jugador-a@example.com"),
                "Idempotency-Key", UUID.randomUUID().toString());
        assertThat(createdA.status()).isEqualTo(201);
        String refA = createdA.read("$.reference");
        String tokenA = createdA.read("$.manageToken");
        String orderA = extractOrderId(createdA.read("$.checkoutUrl"));

        // Advance the business clock past the 10-minute hold without running the scheduled job.
        clock.advance(Duration.ofMinutes(11));

        // Availability immediately shows the slot AVAILABLE again.
        ClientSession playerB = new ClientSession();
        playerB.establishCsrf();
        Answer availAfterExpiry = playerB.get("/api/v1/clubs/" + slug + "/availability?date=" + tomorrow);
        assertThat(slotStatus(availAfterExpiry, courtId, startsAt)).isEqualTo("AVAILABLE");

        // Player B books the slot and pays; Player A's overdue hold transitions to EXPIRED.
        Answer createdB = playerB.postJson("/api/v1/clubs/" + slug + "/bookings",
                bookingPayload(courtId, startsAt, "Jugador B", "jugador-b@example.com"),
                "Idempotency-Key", UUID.randomUUID().toString());
        assertThat(createdB.status()).isEqualTo(201);
        String refB = createdB.read("$.reference");
        String tokenB = createdB.read("$.manageToken");
        String orderB = extractOrderId(createdB.read("$.checkoutUrl"));

        assertThat(playerB.postEmpty("/api/v1/dev/fake-payments/" + orderB + "/approve").status())
                .isEqualTo(204);

        // Player A's payment arrives late over HTTP after the slot was already taken by Player B.
        assertThat(playerA.postEmpty("/api/v1/dev/fake-payments/" + orderA + "/approve").status())
                .isEqualTo(204);

        runRefundSender();

        // Player A stays EXPIRED and gets a full automatic refund; Player B remains CONFIRMED + PAID.
        Answer bookingA = playerA.get("/api/v1/bookings/" + refA, "X-Manage-Token", tokenA);
        assertThat(bookingA.status()).isEqualTo(200);
        assertThat(bookingA.<String>read("$.status")).isEqualTo("EXPIRED");
        assertThat(bookingA.<String>read("$.refund.status")).isEqualTo("SUCCEEDED");
        assertThat(bookingA.<Number>read("$.refund.amountCents").longValue()).isEqualTo(720_000L);
        assertThat(columnForBooking(refA, "payment", "status")).isEqualTo("REFUNDED");
        assertThat(jdbc.sql("""
                        SELECT r.reason FROM refund r
                        JOIN payment p ON p.id = r.payment_id
                        JOIN booking b ON b.id = p.booking_id
                        WHERE b.reference = :reference
                        """)
                .param("reference", refA)
                .query(String.class).single()).isEqualTo("LATE_PAYMENT");

        Answer bookingB = playerB.get("/api/v1/bookings/" + refB, "X-Manage-Token", tokenB);
        assertThat(bookingB.status()).isEqualTo(200);
        assertThat(bookingB.<String>read("$.status")).isEqualTo("CONFIRMED");
        assertThat(bookingB.<Object>read("$.refund")).isNull();
        assertThat(columnForBooking(refB, "payment", "status")).isEqualTo("PAID");
    }

    private UUID insertUserWithPassword(String email, String fullName, String rawPassword) {
        UUID id = data.user(email, fullName);
        String hash = new BCryptPasswordEncoder().encode(rawPassword);
        jdbc.sql("UPDATE app_user SET password_hash = :hash WHERE id = :id")
                .param("hash", hash)
                .param("id", id)
                .update();
        return id;
    }

    private void runRefundSender() {
        ReflectionTestUtils.invokeMethod(context.getBean("refundSender"), "run");
    }

    private String columnForBooking(String reference, String table, String column) {
        return jdbc.sql("""
                        SELECT t.%s FROM %s t
                        JOIN booking b ON b.id = t.booking_id
                        WHERE b.reference = :reference
                        """.formatted(column, table))
                .param("reference", reference)
                .query(String.class)
                .single();
    }

    private static Instant atCordoba(LocalDate date, String time) {
        return date.atTime(LocalTime.parse(time)).atZone(CORDOBA).toInstant();
    }

    private static String extractOrderId(String checkoutUrl) {
        String prefix = "/dev/checkout/";
        int start = checkoutUrl.indexOf(prefix);
        assertThat(start).as("fake checkout URL %s", checkoutUrl).isGreaterThanOrEqualTo(0);
        String tail = checkoutUrl.substring(start + prefix.length());
        int query = tail.indexOf('?');
        return query >= 0 ? tail.substring(0, query) : tail;
    }

    private static String clubUpdatePayload(String name, int depositPercent, int holdMinutes,
            int cancellationDeadlineHours, int guestWindowDays, int memberWindowDays) {
        return """
                {
                  "name": "%s",
                  "description": "Club de prueba integral",
                  "address": "Av. 24 de Septiembre 1500",
                  "city": "Córdoba",
                  "phone": "+54 351 555 0100",
                  "policy": {
                    "depositPercent": %d,
                    "holdMinutes": %d,
                    "cancellationDeadlineHours": %d,
                    "guestBookingWindowDays": %d,
                    "memberBookingWindowDays": %d,
                    "loyaltyEnabled": false,
                    "loyaltyMinCompleted": 5,
                    "loyaltyDepositPercent": 15
                  }
                }
                """.formatted(name, depositPercent, holdMinutes, cancellationDeadlineHours,
                guestWindowDays, memberWindowDays);
    }

    private static String bookingPayload(UUID courtId, Instant startsAt, String name, String email) {
        return """
                {
                  "courtId": "%s",
                  "startsAt": "%s",
                  "locale": "es",
                  "customer": {
                    "name": "%s",
                    "email": "%s",
                    "phone": "+54 351 555 0100"
                  }
                }
                """.formatted(courtId, startsAt, name, email);
    }

    private static String slotStatus(Answer availability, UUID courtId, Instant startsAt) {
        List<String> statuses = availability.read(
                "$.courts[?(@.court.id == '%s')].slots[?(@.startsAt == '%s')].status"
                        .formatted(courtId, startsAt));
        assertThat(statuses).as("slot %s on court %s", startsAt, courtId).hasSize(1);
        return statuses.getFirst();
    }

    private static long slotNumber(Answer availability, UUID courtId, Instant startsAt, String field) {
        List<Number> values = availability.read(
                "$.courts[?(@.court.id == '%s')].slots[?(@.startsAt == '%s')].%s"
                        .formatted(courtId, startsAt, field));
        assertThat(values).as("%s for slot %s on court %s", field, startsAt, courtId).hasSize(1);
        return values.getFirst().longValue();
    }

    private record Answer(int status, String body) {
        <T> T read(String path) {
            return JsonPath.read(body, path);
        }
    }

    /** Carries SESSION and XSRF-TOKEN cookies across real HTTP requests like a browser. */
    private final class ClientSession {

        private String sessionCookie;
        private String xsrfToken;

        void establishCsrf() {
            Answer session = get("/api/v1/auth/session");
            assertThat(session.status()).isEqualTo(200);
            assertThat(xsrfToken).isNotBlank();
        }

        Answer get(String path, String... extraHeaders) {
            HttpRequest.Builder builder = baseRequest(path, extraHeaders).GET();
            return send(builder);
        }

        Answer postJson(String path, String jsonBody, String... extraHeaders) {
            HttpRequest.Builder builder = baseRequest(path, extraHeaders)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(jsonBody));
            return send(builder);
        }

        Answer putJson(String path, String jsonBody, String... extraHeaders) {
            HttpRequest.Builder builder = baseRequest(path, extraHeaders)
                    .header("Content-Type", "application/json")
                    .PUT(HttpRequest.BodyPublishers.ofString(jsonBody));
            return send(builder);
        }

        Answer postEmpty(String path, String... extraHeaders) {
            HttpRequest.Builder builder = baseRequest(path, extraHeaders)
                    .POST(HttpRequest.BodyPublishers.noBody());
            return send(builder);
        }

        private HttpRequest.Builder baseRequest(String path, String... extraHeaders) {
            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
            String cookieHeader = buildCookieHeader();
            if (!cookieHeader.isEmpty()) {
                builder.header("Cookie", cookieHeader);
            }
            if (xsrfToken != null) {
                builder.header("X-XSRF-TOKEN", xsrfToken);
            }
            for (int i = 0; i + 1 < extraHeaders.length; i += 2) {
                builder.header(extraHeaders[i], extraHeaders[i + 1]);
            }
            return builder;
        }

        private String buildCookieHeader() {
            StringBuilder header = new StringBuilder();
            if (xsrfToken != null) {
                header.append("XSRF-TOKEN=").append(xsrfToken);
            }
            if (sessionCookie != null) {
                if (!header.isEmpty()) {
                    header.append("; ");
                }
                header.append(sessionCookie);
            }
            return header.toString();
        }

        private Answer send(HttpRequest.Builder builder) {
            try {
                HttpResponse<String> response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
                captureCookies(response);
                return new Answer(response.statusCode(), response.body());
            } catch (IOException | InterruptedException exception) {
                if (exception instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                }
                throw new AssertionError(exception);
            }
        }

        private void captureCookies(HttpResponse<String> response) {
            for (String header : response.headers().allValues("Set-Cookie")) {
                String pair = header.contains(";") ? header.substring(0, header.indexOf(';')).trim() : header.trim();
                int eq = pair.indexOf('=');
                if (eq <= 0) {
                    continue;
                }
                String name = pair.substring(0, eq);
                String value = pair.substring(eq + 1);
                if ("SESSION".equals(name)) {
                    sessionCookie = value.isBlank() ? null : pair;
                } else if ("XSRF-TOKEN".equals(name) && !value.isBlank()) {
                    xsrfToken = value;
                }
            }
        }
    }
}
