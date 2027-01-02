package com.courtbooking.booking.internal.operations;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.Sport;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.booking.internal.BookingMaintenance;
import com.courtbooking.booking.internal.BookingRateLimiter;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@Import(AdminBookingsApiTest.EventRecorder.class)
class AdminBookingsApiTest extends IntegrationTest {

    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8); // Friday, clock starts at 12:00 Cordoba
    private static final String SLUG = "club-ops";
    private static final long PRICE = 2_400_000L;

    static class RecordedCancellations {
        final List<BookingCancelled> all = new CopyOnWriteArrayList<>();

        @EventListener
        void on(BookingCancelled event) {
            all.add(event);
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class EventRecorder {
        @Bean
        RecordedCancellations recordedCancellations() {
            return new RecordedCancellations();
        }
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private BookingMaintenance maintenance;

    @Autowired
    private BookingRateLimiter bookingRateLimiter;

    @Autowired
    private RecordedCancellations cancellations;

    private UUID club;
    private UUID otherClub;
    private UUID court1;
    private UUID court2;
    private UUID otherCourt;
    private UUID staff;
    private UUID owner;

    @BeforeEach
    void setUp() {
        bookingRateLimiter.clear();
        cancellations.all.clear();

        club = data.club().slug(SLUG).name("Club Ops").insert();
        otherClub = data.club().slug("club-other").name("Club Other").insert();
        staff = data.user("staff@example.com", "Staff User");
        owner = data.user("owner@example.com", "Owner User");
        data.member(club, staff, ClubRole.STAFF);
        data.member(club, owner, ClubRole.OWNER);

        court1 = data.court(club).name("Cancha 1").sport(Sport.PADEL).slotMinutes(90).displayOrder(1).insert();
        court2 = data.court(club).name("Cancha 2").sport(Sport.FOOTBALL_5).slotMinutes(60).displayOrder(2).insert();
        otherCourt = data.court(otherClub).name("Cancha Otra").sport(Sport.PADEL).slotMinutes(90).displayOrder(1).insert();

        // Mon-Fri 09:00-24:00, Sat 09:00-01:30 (1530), Sun closed.
        for (int weekday = 1; weekday <= 5; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.openingHours(club, 6, 540, 1530);
        data.priceRule(club).price(PRICE).insert();
    }

    @Test
    void ac_06_01_manualBookingClashesWithLiveOnlineHoldAndReturnsSlotTaken() throws Exception {
        Instant startsAt = at(TODAY.plusDays(1), "18:00");
        Instant endsAt = at(TODAY.plusDays(1), "19:30");
        createOnlineHold(court1, startsAt, "Ana Pérez", "ana@example.com");

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(court1, startsAt, endsAt, "Carlos Teléfono")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SLOT_TAKEN"));
    }

    @Test
    void expiredHoldNotYetCleanedByJobDoesNotStopManualBooking() throws Exception {
        Instant startsAt = at(TODAY.plusDays(1), "18:00");
        Instant endsAt = at(TODAY.plusDays(1), "19:30");
        UUID holdId = createOnlineHold(court1, startsAt, "Ana Pérez", "ana@example.com");

        // Hold expires after 10 minutes; job has NOT run yet.
        clock.advance(Duration.ofMinutes(11));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(court1, startsAt, endsAt, "Carlos Teléfono")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.kind").value("MANUAL"))
                .andExpect(jsonPath("$.status").value("CONFIRMED"));

        assertThat(statusOf(holdId)).isEqualTo("EXPIRED");
    }

    @Test
    void ac_06_02_agendaIncludesOvernightBookingOnTheDayItStartsAndAfterMidnightClubSlots() throws Exception {
        // Friday 2027-01-08: 23:30 -> Saturday 01:00
        Instant lateStart = at(TODAY, "23:30");
        Instant lateEnd = at(TODAY.plusDays(1), "01:00");
        UUID overnightId = data.booking(club, court1).between(lateStart, lateEnd).insert();

        // Saturday 2027-01-09 closes at 01:30 (1530): slot 00:00-01:30 Sunday belongs to Saturday.
        LocalDate saturday = TODAY.plusDays(1);
        LocalDate sunday = TODAY.plusDays(2);
        Instant satAfterMidnightStart = at(sunday, "00:00");
        Instant satAfterMidnightEnd = at(sunday, "01:30");
        UUID satAfterMidnightId = data.booking(club, court1).between(satAfterMidnightStart, satAfterMidnightEnd).insert();

        // Cancelled, expired, and run-out holds must NOT appear in agenda; live hold MUST appear.
        data.booking(club, court1).status(BookingStatus.CANCELLED)
                .between(at(TODAY, "15:00"), at(TODAY, "16:30")).insert();
        data.booking(club, court1).status(BookingStatus.EXPIRED)
                .between(at(TODAY, "16:30"), at(TODAY, "18:00")).insert();
        UUID liveHoldId = createOnlineHold(court2, at(TODAY, "20:00"), "Lucía", "lucia@example.com");

        // Friday agenda: opensMinute=540, closesMinute=1440, includes overnight booking + live hold.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", TODAY.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.date").value(TODAY.toString()))
                .andExpect(jsonPath("$.opensMinute").value(540))
                .andExpect(jsonPath("$.closesMinute").value(1440))
                .andExpect(jsonPath("$.courts[*].id").value(contains(court1.toString(), court2.toString())))
                .andExpect(jsonPath("$.bookings[*].id").value(contains(liveHoldId.toString(), overnightId.toString())));

        // Saturday agenda: opensMinute=540, closesMinute=1530, includes 00:00-01:30 after-midnight slot.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", saturday.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.opensMinute").value(540))
                .andExpect(jsonPath("$.closesMinute").value(1530))
                .andExpect(jsonPath("$.bookings[?(@.id=='" + satAfterMidnightId + "')]", hasSize(1)));

        // Sunday is closed: opensMinute=null, closesMinute=null; Saturday's 00:00-01:30 slot is not duplicated.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", sunday.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.opensMinute").doesNotExist())
                .andExpect(jsonPath("$.closesMinute").doesNotExist())
                .andExpect(jsonPath("$.bookings", hasSize(0)));
    }

    @Test
    void agendaExcludesRunOutHoldEvenBeforeJobExpiresIt() throws Exception {
        createOnlineHold(court1, at(TODAY.plusDays(1), "18:00"), "Ana Pérez", "ana@example.com");
        clock.advance(Duration.ofMinutes(11));

        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda")
                        .queryParam("date", TODAY.plusDays(1).toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bookings", hasSize(0)));
    }

    @Test
    void ac_02_07_inactiveCourtAppearsInAgendaOnlyWhenItHasBookingsAndRejectsNewManualBookings() throws Exception {
        UUID inactiveEmpty = data.court(club).name("Cancha Inactiva Vacía").inactive().displayOrder(3).insert();
        UUID inactiveBooked = data.court(club).name("Cancha Inactiva Con Reserva").inactive().displayOrder(4).insert();
        UUID existingBooking = data.booking(club, inactiveBooked)
                .between(at(TODAY, "10:00"), at(TODAY, "11:30"))
                .insert();

        // Agenda includes active courts + inactive court with booking, excludes empty inactive court.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", TODAY.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courts[*].id")
                        .value(contains(court1.toString(), court2.toString(), inactiveBooked.toString())))
                .andExpect(jsonPath("$.courts[2].active").value(false))
                .andExpect(jsonPath("$.bookings[*].id").value(contains(existingBooking.toString())));

        // New MANUAL or BLOCK on inactive court of the same club -> 400 VALIDATION_FAILED.
        Instant start = at(TODAY.plusDays(1), "15:00");
        Instant end = at(TODAY.plusDays(1), "16:30");
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(inactiveEmpty, start, end, "Pedro")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(blockBody(inactiveEmpty, start, end, "Pintura")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // Court of another club -> 404 NOT_FOUND.
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(otherCourt, start, end, "Pedro")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        // Existing booking on inactive court can still be updated and cancelled.
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + existingBooking), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"balancePaid": true, "notes": "Pagó en efectivo"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.balancePaidAt").isNotEmpty())
                .andExpect(jsonPath("$.notes").value("Pagó en efectivo"));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + existingBooking + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Cancha cerrada"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));
    }

    @Test
    void manualBookingUsesSlotCatalogPriceWhenOmittedAndValidatesInputsAndBlocks() throws Exception {
        // 18:00-21:00 covers two 90-min slots (2 * 2_400_000 = 4_800_000).
        Instant s1 = at(TODAY.plusDays(1), "18:00");
        Instant e1 = at(TODAY.plusDays(1), "21:00");
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(court1, s1, e1, "Laura")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.priceCents").value(4_800_000))
                .andExpect(jsonPath("$.depositCents").value(0));

        // Outside opening hours (06:00-07:00) and outside booking window (30 days out) -> allowed, price 0.
        Instant earlyStart = at(TODAY.plusDays(30), "06:00");
        Instant earlyEnd = at(TODAY.plusDays(30), "07:00");
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(court1, earlyStart, earlyEnd, "Madrugador")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.priceCents").value(0));

        // Explicit priceCents overrides catalog.
        Instant s2 = at(TODAY.plusDays(1), "10:00");
        Instant e2 = at(TODAY.plusDays(1), "11:30");
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "kind": "MANUAL",
                                  "courtId": "%s",
                                  "startsAt": "%s",
                                  "endsAt": "%s",
                                  "customerName": "Amigo",
                                  "priceCents": 1500000
                                }
                                """.formatted(court1, s2, e2)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.priceCents").value(1_500_000));

        // 24-hour BLOCK allowed with reason in notes, price 0.
        Instant bStart = at(TODAY.plusDays(2), "00:00");
        Instant bEnd = at(TODAY.plusDays(3), "00:00");
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(blockBody(court1, bStart, bEnd, "Reparación de blindex")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.kind").value("BLOCK"))
                .andExpect(jsonPath("$.priceCents").value(0))
                .andExpect(jsonPath("$.notes").value("Reparación de blindex"));

        // Invalid: not multiple of 30 min, MANUAL > 6h, BLOCK > 24h, MANUAL without name, BLOCK without notes.
        List<String> invalidBodies = List.of(
                manualBody(court2, at(TODAY.plusDays(1), "10:15"), at(TODAY.plusDays(1), "11:15"), "Bad"),
                manualBody(court2, at(TODAY.plusDays(1), "10:00"), at(TODAY.plusDays(1), "16:30"), "Too Long"),
                blockBody(court2, at(TODAY.plusDays(2), "00:00"), at(TODAY.plusDays(3), "00:30"), "Too Long Block"),
                """
                {"kind": "MANUAL", "courtId": "%s", "startsAt": "%s", "endsAt": "%s", "customerName": "   "}
                """.formatted(court2, at(TODAY.plusDays(1), "12:00"), at(TODAY.plusDays(1), "13:00")),
                """
                {"kind": "BLOCK", "courtId": "%s", "startsAt": "%s", "endsAt": "%s", "notes": "  "}
                """.formatted(court2, at(TODAY.plusDays(1), "12:00"), at(TODAY.plusDays(1), "13:00")));

        for (String body : invalidBodies) {
            mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
        }
    }

    @Test
    void ac_06_05_andClockEdges_startHourAfterEndAndSevenDayCorrection() throws Exception {
        // Booking starts at 14:00 and ends at 15:30 on TODAY (clock currently at 12:00).
        Instant startsAt = at(TODAY, "14:00");
        Instant endsAt = at(TODAY, "15:30");
        UUID bookingId = data.booking(club, court1).between(startsAt, endsAt).insert();

        // Future booking -> NO_SHOW and COMPLETED rejected with INVALID_STATUS_TRANSITION.
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "NO_SHOW"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));

        // 1 second before start -> still rejected.
        clock.set(startsAt.minusSeconds(1));
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "COMPLETED"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));

        // 1 hour after end job edge on a second booking: 1s before +1h stays CONFIRMED, at +1h becomes COMPLETED.
        UUID autoCompleteBooking = data.booking(club, court2).between(startsAt, endsAt).insert();
        clock.set(endsAt.plus(Duration.ofHours(1)).minusSeconds(1));
        maintenance.completeEndedBookings();
        assertThat(statusOf(autoCompleteBooking)).isEqualTo("CONFIRMED");

        clock.set(endsAt.plus(Duration.ofHours(1)));
        maintenance.completeEndedBookings();
        assertThat(statusOf(autoCompleteBooking)).isEqualTo("COMPLETED");

        // At exact start on bookingId -> NO_SHOW allowed.
        clock.set(startsAt);
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "NO_SHOW"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NO_SHOW"));

        // CONFIRMED is never a way back from NO_SHOW or COMPLETED.
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "CONFIRMED"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));

        // Exactly 7 days after endsAt -> correction NO_SHOW -> COMPLETED is allowed.
        clock.set(endsAt.plus(Duration.ofDays(7)));
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "COMPLETED"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"));

        // 7 days + 1 second after endsAt -> correction COMPLETED -> NO_SHOW is rejected.
        clock.set(endsAt.plus(Duration.ofDays(7)).plusSeconds(1));
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "NO_SHOW"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));
    }

    @Test
    void ac_06_07_everyStaffWriteRecordsWhoWhatAndWhenInAuditLog() throws Exception {
        Instant startsAt = at(TODAY, "10:00");
        Instant endsAt = at(TODAY, "11:30");

        // 1. Create
        MvcResult created = mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(manualBody(court1, startsAt, endsAt, "Martín")))
                .andExpect(status().isCreated())
                .andReturn();
        UUID bookingId = UUID.fromString(JsonPath.read(created.getResponse().getContentAsString(), "$.id"));

        // 2. Update
        clock.advance(Duration.ofMinutes(5));
        Instant updateTime = clock.instant();
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"balancePaid": true, "notes": "Pagó completo"}
                                """))
                .andExpect(status().isOk());

        // 3. Cancel with reason
        clock.advance(Duration.ofMinutes(5));
        Instant cancelTime = clock.instant();
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Lluvia fuerte"}
                                """))
                .andExpect(status().isOk());

        List<AuditEntry> logs = jdbc.sql("""
                        SELECT actor_user_id, action, entity_type, entity_id, data::text AS data, created_at
                        FROM audit_log
                        WHERE club_id = :clubId
                        ORDER BY created_at
                        """)
                .param("clubId", club)
                .query((rs, n) -> new AuditEntry(
                        rs.getObject("actor_user_id", UUID.class),
                        rs.getString("action"),
                        rs.getString("entity_type"),
                        rs.getObject("entity_id", UUID.class),
                        rs.getString("data"),
                        rs.getObject("created_at", OffsetDateTime.class).toInstant()))
                .list();

        assertThat(logs).hasSize(3);
        assertThat(logs).allSatisfy(entry -> {
            assertThat(entry.actorUserId()).isEqualTo(staff);
            assertThat(entry.entityType()).isEqualTo("booking");
            assertThat(entry.entityId()).isEqualTo(bookingId);
        });
        assertThat(logs.get(0).action()).isEqualTo("booking.created");
        assertThat(logs.get(1).action()).isEqualTo("booking.updated");
        assertThat(logs.get(1).createdAt()).isEqualTo(updateTime);
        assertThat(logs.get(2).action()).isEqualTo("booking.cancelled");
        assertThat(logs.get(2).data()).contains("Lluvia fuerte");
        assertThat(logs.get(2).createdAt()).isEqualTo(cancelTime);
    }

    @Test
    void ac_06_08_paidBookingCancelledByClubOneHourBeforeIsRefundedInFull() throws Exception {
        Instant startsAt = at(TODAY, "15:00");
        UUID bookingId = createPaidOnlineBooking(court1, startsAt, "Sofía", "sofia@example.com");

        // Advance to 1 hour before match (well past the 24h customer refund deadline).
        clock.set(startsAt.minus(Duration.ofHours(1)));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Corte de luz"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.cancelledBy").value("CLUB"))
                .andExpect(jsonPath("$.paymentStatus").value("PAID"))
                .andExpect(jsonPath("$.refund.status").value("PENDING"))
                .andExpect(jsonPath("$.refund.amountCents").value(720_000));

        String refundReason = jdbc.sql("SELECT reason FROM refund").query(String.class).single();
        assertThat(refundReason).isEqualTo("CLUB_CANCELLED");
        assertThat(cancellations.all).singleElement().satisfies(event -> {
            assertThat(event.bookingId()).isEqualTo(bookingId);
            assertThat(event.by()).isEqualTo(CancelledBy.CLUB);
            assertThat(event.refunded()).isTrue();
        });

        String auditData = jdbc.sql("SELECT data::text FROM audit_log WHERE entity_id = :id AND action = 'booking.cancelled'")
                .param("id", bookingId).query(String.class).single();
        assertThat(auditData).contains("Corte de luz");
    }

    @Test
    void listBookingsEscapesPercentAndUnderscoreAndFiltersByClubLocalDaysAndStatus() throws Exception {
        // 22:00 Cordoba on 2027-01-08 is 2027-01-09T01:00:00Z in UTC!
        Instant lateFriday = at(TODAY, "22:00");
        UUID bSpecial = insertNamedBooking(club, court1, lateFriday, lateFriday.plus(Duration.ofMinutes(90)),
                "Ana_100%", "ana100@example.com", "+54 351 111 2222", BookingStatus.CONFIRMED);
        UUID bNormal = insertNamedBooking(club, court2, at(TODAY.plusDays(1), "10:00"), at(TODAY.plusDays(1), "11:00"),
                "Bruno Díaz", "bruno@example.com", "+54 351 333 4444", BookingStatus.CANCELLED);
        // Other club booking must never leak.
        insertNamedBooking(otherClub, otherCourt, lateFriday, lateFriday.plus(Duration.ofMinutes(90)),
                "Ana_100%", "other@example.com", "+54 351 999 9999", BookingStatus.CONFIRMED);

        // '%' matches only literal '%', NOT Bruno.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings").queryParam("q", "%"), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[*].id").value(contains(bSpecial.toString())));

        // '_' matches only literal '_', NOT Bruno.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings").queryParam("q", "_"), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[*].id").value(contains(bSpecial.toString())));

        // Local day filter: from=2027-01-08&to=2027-01-08 includes 22:00 Cordoba (01:00Z Jan 9) and excludes Jan 9 10:00.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings")
                        .queryParam("from", TODAY.toString())
                        .queryParam("to", TODAY.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[*].id").value(contains(bSpecial.toString())));

        // Status filter returns only CANCELLED.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings")
                        .queryParam("status", "CANCELLED"), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[*].id").value(contains(bNormal.toString())));

        // Detail endpoint returns 404 for another club's booking.
        UUID otherBooking = data.booking(otherClub, otherCourt)
                .between(at(TODAY.plusDays(2), "10:00"), at(TODAY.plusDays(2), "11:30")).insert();
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings/" + otherBooking), staff))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void blockRejectsCompletedOrNoShowAndBlankNotesAndCancelRejectsAlreadyCancelled() throws Exception {
        UUID blockId = data.booking(club, court1).block()
                .between(at(TODAY, "09:00"), at(TODAY, "10:30")).insert();

        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + blockId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "COMPLETED"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));

        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + blockId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"notes": "   "}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + blockId + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Ya no hace falta"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));

        // Cancelling again -> 409 INVALID_STATUS_TRANSITION.
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + blockId + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Repetido"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));
    }

    @Test
    void balancePaidOnDisallowedStatusOrBlockReturnsInvalidStatusTransitionAndChangesNothing() throws Exception {
        UUID cancelled = data.booking(club, court1).status(BookingStatus.CANCELLED)
                .between(at(TODAY, "09:00"), at(TODAY, "10:30")).insert();
        UUID expired = data.booking(club, court1).status(BookingStatus.EXPIRED)
                .between(at(TODAY, "10:30"), at(TODAY, "12:00")).insert();
        UUID pending = createOnlineHold(court2, at(TODAY.plusDays(1), "18:00"), "Paula", "paula@example.com");
        UUID block = data.booking(club, court1).block()
                .between(at(TODAY, "12:00"), at(TODAY, "13:30")).insert();

        for (UUID id : List.of(cancelled, expired, pending, block)) {
            for (boolean paid : List.of(true, false)) {
                mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + id), staff)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"balancePaid\": " + paid + "}"))
                        .andExpect(status().isConflict())
                        .andExpect(jsonPath("$.code").value("INVALID_STATUS_TRANSITION"));
            }
            assertThat(jdbc.sql("SELECT balance_paid_at IS NULL FROM booking WHERE id = :id")
                    .param("id", id).query(Boolean.class).single()).isTrue();
        }
        assertThat(count("audit_log")).isZero();

        // Combined status + balancePaid uses resulting status: CONFIRMED -> COMPLETED + balancePaid=true succeeds after start.
        UUID started = data.booking(club, court1).between(at(TODAY, "10:00"), at(TODAY, "11:30")).insert();
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + started), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "COMPLETED", "balancePaid": true}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.balancePaidAt").isNotEmpty());
    }

    @Test
    void emptyPatchReturnsBookingWithoutWritingToBookingOrAuditLog() throws Exception {
        UUID bookingId = data.booking(club, court1).between(at(TODAY, "10:00"), at(TODAY, "11:30")).insert();
        int versionBefore = jdbc.sql("SELECT version FROM booking WHERE id = :id")
                .param("id", bookingId).query(Integer.class).single();
        Instant updatedBefore = jdbc.sql("SELECT updated_at FROM booking WHERE id = :id")
                .param("id", bookingId).query(OffsetDateTime.class).single().toInstant();

        clock.advance(Duration.ofMinutes(5));

        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(bookingId.toString()))
                .andExpect(jsonPath("$.status").value("CONFIRMED"));

        int versionAfter = jdbc.sql("SELECT version FROM booking WHERE id = :id")
                .param("id", bookingId).query(Integer.class).single();
        Instant updatedAfter = jdbc.sql("SELECT updated_at FROM booking WHERE id = :id")
                .param("id", bookingId).query(OffsetDateTime.class).single().toInstant();
        assertThat(versionAfter).isEqualTo(versionBefore);
        assertThat(updatedAfter).isEqualTo(updatedBefore);
        assertThat(count("audit_log")).isZero();
    }

    @Test
    void notesEmptyStringClearsBookingNotesMissingFieldKeepsThemAndEmptyBlockNotesIsValidationFailed() throws Exception {
        UUID bookingId = data.booking(club, court1).between(at(TODAY, "10:00"), at(TODAY, "11:30")).insert();
        jdbc.sql("UPDATE booking SET notes = 'Traer pelotas' WHERE id = :id").param("id", bookingId).update();

        // Missing notes field keeps existing notes.
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"balancePaid": true}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.notes").value("Traer pelotas"));

        // Empty string clears notes to null.
        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + bookingId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"notes": ""}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.notes").doesNotExist());

        assertThat(jdbc.sql("SELECT notes IS NULL FROM booking WHERE id = :id")
                .param("id", bookingId).query(Boolean.class).single()).isTrue();

        // Empty string on a BLOCK is VALIDATION_FAILED and preserves original notes.
        UUID blockId = data.booking(club, court2).block().between(at(TODAY, "10:00"), at(TODAY, "11:00")).insert();
        jdbc.sql("UPDATE booking SET notes = 'Mantenimiento' WHERE id = :id").param("id", blockId).update();

        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + blockId), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"notes": ""}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        String storedBlockNotes = jdbc.sql("SELECT notes FROM booking WHERE id = :id")
                .param("id", blockId).query(String.class).single();
        assertThat(storedBlockNotes).isEqualTo("Mantenimiento");
    }

    @Test
    void clubCancelOnLiveHoldAndRunOutHoldHandlesOpenPaymentCorrectly() throws Exception {
        // 1. Live hold cancelled by club: no payment arrived -> CANCELLED, no refund.
        UUID liveHold = createOnlineHold(court1, at(TODAY.plusDays(1), "18:00"), "Clara", "clara@example.com");
        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + liveHold + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Cancha en obra"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.cancelledBy").value("CLUB"))
                .andExpect(jsonPath("$.refund").doesNotExist());
        assertThat(count("refund")).isZero();

        // 2. Run-out hold (not yet expired by job) cancelled by club -> CANCELLED, no refund;
        //    if late payment arrives afterwards, stays CANCELLED and creates one full CLUB_CANCELLED refund.
        UUID runOutHold = createOnlineHold(court2, at(TODAY.plusDays(1), "19:00"), "Diego", "diego@example.com");
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE booking_id = :id")
                .param("id", runOutHold).query(String.class).single();
        clock.advance(Duration.ofMinutes(11));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + runOutHold + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Lluvia"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.cancelledBy").value("CLUB"));
        assertThat(count("refund")).isZero();

        mvc.perform(post("/api/v1/dev/fake-payments/" + orderId + "/approve").with(csrf()))
                .andExpect(status().isNoContent());

        assertThat(statusOf(runOutHold)).isEqualTo("CANCELLED");
        assertThat(count("refund")).isOne();
        assertThat(jdbc.sql("SELECT reason FROM refund").query(String.class).single()).isEqualTo("CLUB_CANCELLED");
        assertThat(jdbc.sql("SELECT amount_cents FROM refund").query(Long.class).single()).isEqualTo(720_000L);
    }

    @Test
    void changingAndCancellingClubBBookingViaClubAUrlReturns404WithoutModifyingClubB() throws Exception {
        UUID otherBooking = data.booking(otherClub, otherCourt)
                .between(at(TODAY, "09:00"), at(TODAY, "10:30")).insert();
        jdbc.sql("UPDATE booking SET notes = 'Original B' WHERE id = :id").param("id", otherBooking).update();
        int versionBefore = jdbc.sql("SELECT version FROM booking WHERE id = :id")
                .param("id", otherBooking).query(Integer.class).single();

        mvc.perform(as(patch("/api/v1/admin/clubs/" + club + "/bookings/" + otherBooking), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status": "NO_SHOW", "balancePaid": true, "notes": "Tampered"}
                                """))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        mvc.perform(as(post("/api/v1/admin/clubs/" + club + "/bookings/" + otherBooking + "/cancel"), staff)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason": "Tampered"}
                                """))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        assertThat(statusOf(otherBooking)).isEqualTo("CONFIRMED");
        assertThat(jdbc.sql("SELECT notes FROM booking WHERE id = :id")
                .param("id", otherBooking).query(String.class).single()).isEqualTo("Original B");
        assertThat(jdbc.sql("SELECT version FROM booking WHERE id = :id")
                .param("id", otherBooking).query(Integer.class).single()).isEqualTo(versionBefore);
        assertThat(jdbc.sql("SELECT count(*) FROM audit_log WHERE club_id = :clubId")
                .param("clubId", otherClub).query(Long.class).single()).isZero();
        assertThat(count("audit_log")).isZero();
    }

    @Test
    void agendaDayBoundariesPlaceAfterMidnightBlocksAccordingToPreviousDayClosingTime() throws Exception {
        // Saturday 2027-01-09 closes at 01:30 (1530); Sunday 2027-01-10 is closed.
        LocalDate saturday = TODAY.plusDays(1);
        LocalDate sunday = TODAY.plusDays(2);

        // Block 1: Sunday 00:00 -> 01:00 (completely within Saturday's after-midnight window).
        UUID shortBlock = data.booking(club, court1).block()
                .between(at(sunday, "00:00"), at(sunday, "01:00")).insert();
        // Block 2: Sunday 00:00 -> 03:00 (crosses 01:30 into Sunday's agenda day).
        UUID spanningBlock = data.booking(club, court2).block()
                .between(at(sunday, "00:00"), at(sunday, "03:00")).insert();

        // Saturday includes both blocks.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", saturday.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bookings[?(@.id=='" + shortBlock + "')]", hasSize(1)))
                .andExpect(jsonPath("$.bookings[?(@.id=='" + spanningBlock + "')]", hasSize(1)));

        // Sunday includes only the 00:00-03:00 block, NOT the 00:00-01:00 block.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", sunday.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bookings[?(@.id=='" + shortBlock + "')]", hasSize(0)))
                .andExpect(jsonPath("$.bookings[?(@.id=='" + spanningBlock + "')]", hasSize(1)));

        // Same rule when Sunday is open (09:00-24:00): Sunday still starts at 01:30, not 00:00.
        data.openingHours(club, 7, 540, 1440);
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", saturday.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bookings[?(@.id=='" + shortBlock + "')]", hasSize(1)))
                .andExpect(jsonPath("$.bookings[?(@.id=='" + spanningBlock + "')]", hasSize(1)));

        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/agenda").queryParam("date", sunday.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.opensMinute").value(540))
                .andExpect(jsonPath("$.closesMinute").value(1440))
                .andExpect(jsonPath("$.bookings[?(@.id=='" + shortBlock + "')]", hasSize(0)))
                .andExpect(jsonPath("$.bookings[?(@.id=='" + spanningBlock + "')]", hasSize(1)));
    }

    @Test
    void listBookingsFiltersByCourtIdWithDatesAndStatusesAndReturnsEmptyPageForAnotherClubsCourt() throws Exception {
        UUID c1ConfirmedToday = data.booking(club, court1).status(BookingStatus.CONFIRMED)
                .between(at(TODAY, "18:00"), at(TODAY, "19:30")).insert();
        data.booking(club, court1).status(BookingStatus.CANCELLED)
                .between(at(TODAY, "19:30"), at(TODAY, "21:00")).insert();
        data.booking(club, court1).status(BookingStatus.CONFIRMED)
                .between(at(TODAY.plusDays(1), "18:00"), at(TODAY.plusDays(1), "19:30")).insert();
        data.booking(club, court2).status(BookingStatus.CONFIRMED)
                .between(at(TODAY, "18:00"), at(TODAY, "19:00")).insert();
        data.booking(otherClub, otherCourt).status(BookingStatus.CONFIRMED)
                .between(at(TODAY, "18:00"), at(TODAY, "19:30")).insert();

        // Filter by court1 + date range + CONFIRMED -> only c1ConfirmedToday.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings")
                        .queryParam("courtId", court1.toString())
                        .queryParam("from", TODAY.toString())
                        .queryParam("to", TODAY.toString())
                        .queryParam("status", "CONFIRMED"), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(1))
                .andExpect(jsonPath("$.items[*].id").value(contains(c1ConfirmedToday.toString())));

        // A court belonging to another club returns an empty 200 page.
        mvc.perform(as(get("/api/v1/admin/clubs/" + club + "/bookings")
                        .queryParam("courtId", otherCourt.toString()), staff))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalItems").value(0))
                .andExpect(jsonPath("$.items", hasSize(0)));
    }

    private record AuditEntry(UUID actorUserId, String action, String entityType, UUID entityId,
                              String data, Instant createdAt) {
    }

    private UUID createOnlineHold(UUID courtId, Instant startsAt, String name, String email) throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/clubs/" + SLUG + "/bookings")
                        .with(csrf())
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "courtId": "%s",
                                  "startsAt": "%s",
                                  "locale": "es",
                                  "customer": {"name": "%s", "email": "%s", "phone": "+54 351 555 0000"}
                                }
                                """.formatted(courtId, startsAt, name, email)))
                .andExpect(status().isCreated())
                .andReturn();
        String ref = JsonPath.read(result.getResponse().getContentAsString(), "$.reference");
        return jdbc.sql("SELECT id FROM booking WHERE reference = :ref").param("ref", ref).query(UUID.class).single();
    }

    private UUID createPaidOnlineBooking(UUID courtId, Instant startsAt, String name, String email) throws Exception {
        UUID bookingId = createOnlineHold(courtId, startsAt, name, email);
        String orderId = jdbc.sql("SELECT provider_order_id FROM payment WHERE booking_id = :id")
                .param("id", bookingId).query(String.class).single();
        mvc.perform(post("/api/v1/dev/fake-payments/" + orderId + "/approve").with(csrf()))
                .andExpect(status().isNoContent());
        return bookingId;
    }

    private UUID insertNamedBooking(UUID clubId, UUID courtId, Instant startsAt, Instant endsAt,
            String name, String email, String phone, BookingStatus status) {
        UUID id = data.booking(clubId, courtId).status(status).between(startsAt, endsAt).insert();
        jdbc.sql("""
                        UPDATE booking SET customer_name = :name, customer_email = :email, customer_phone = :phone
                        WHERE id = :id
                        """)
                .param("id", id)
                .param("name", name)
                .param("email", email)
                .param("phone", phone)
                .update();
        return id;
    }

    private String statusOf(UUID bookingId) {
        return jdbc.sql("SELECT status FROM booking WHERE id = :id").param("id", bookingId).query(String.class).single();
    }

    private static Instant at(LocalDate date, String time) {
        return date.atTime(LocalTime.parse(time)).atZone(CORDOBA).toInstant();
    }

    private static String manualBody(UUID courtId, Instant startsAt, Instant endsAt, String customerName) {
        return """
                {
                  "kind": "MANUAL",
                  "courtId": "%s",
                  "startsAt": "%s",
                  "endsAt": "%s",
                  "customerName": "%s"
                }
                """.formatted(courtId, startsAt, endsAt, customerName);
    }

    private static String blockBody(UUID courtId, Instant startsAt, Instant endsAt, String reason) {
        return """
                {
                  "kind": "BLOCK",
                  "courtId": "%s",
                  "startsAt": "%s",
                  "endsAt": "%s",
                  "notes": "%s"
                }
                """.formatted(courtId, startsAt, endsAt, reason);
    }

    private static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, UUID userId) {
        return request.with(user(userId.toString())).with(csrf());
    }
}
