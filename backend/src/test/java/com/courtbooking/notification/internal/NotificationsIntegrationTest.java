package com.courtbooking.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.api.model.BookingKind;
import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.booking.LatePaymentRefunded;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.payment.PaymentChargedBack;
import com.courtbooking.payment.RefundFailed;
import com.courtbooking.payment.RefundSucceeded;
import com.courtbooking.payment.RefundedFromProviderPanel;
import com.courtbooking.shared.Ids;
import com.courtbooking.shared.Outbox;
import com.courtbooking.shared.OutboxMessage;
import com.courtbooking.testing.IntegrationTest;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;

class NotificationsIntegrationTest extends IntegrationTest {

    private static final String MAILPIT_IMAGE = "axllent/mailpit:v1.35.1";
    private static final int SMTP_PORT = 1025;
    private static final int HTTP_PORT = 8025;

    private static final GenericContainer<?> MAILPIT = new GenericContainer<>(DockerImageName.parse(MAILPIT_IMAGE))
            .withExposedPorts(SMTP_PORT, HTTP_PORT)
            .waitingFor(Wait.forHttp("/api/v1/messages").forPort(HTTP_PORT));

    static {
        MAILPIT.start();
    }

    @DynamicPropertySource
    static void mailProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.mail.host", MAILPIT::getHost);
        registry.add("spring.mail.port", () -> MAILPIT.getMappedPort(SMTP_PORT));
    }

    @Autowired
    private OutboxSender sender;

    @Autowired
    private Outbox outbox;

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private JavaMailSenderImpl mailSender;

    private RestClient mailpit;

    @BeforeEach
    void resetMailpit() {
        mailSender.setHost(MAILPIT.getHost());
        mailSender.setPort(MAILPIT.getMappedPort(SMTP_PORT));
        mailpit = RestClient.builder()
                .baseUrl("http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(HTTP_PORT))
                .build();
        mailpit.delete().uri("/api/v1/messages").retrieve().toBodilessEntity();
    }

    @Test
    void ac0501_rolledBackBookingTransactionLeavesNoOutboxMessage() {
        UUID club = data.club().slug("club-rb").name("Club Rollback").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID booking = insertOnlineBooking(club, court, "AB23CD45", "ana@example.com", "es",
                clock.instant().plus(Duration.ofDays(2)), BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status -> {
            events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10)));
            status.setRollbackOnly();
        });

        assertThat(count("outbox_message")).isZero();

        // Sanity check: the same event in a committed transaction does enqueue messages.
        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10))));
        assertThat(count("outbox_message")).isPositive();
    }

    @Test
    void ac0502_bookingConfirmedWhenMailServerDownAndEmailDeliveredLaterWithBackoff() {
        UUID club = data.club().slug("club-down").name("Club Down").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID booking = insertOnlineBooking(club, court, "CD45EF67", "ana@example.com", "es",
                clock.instant().plus(Duration.ofHours(10)), BookingStatus.CONFIRMED);

        // Mail server is unreachable during booking confirmation.
        mailSender.setPort(1);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 8))));

        // Booking stays confirmed and outbox message is queued.
        assertThat(bookingStatus(booking)).isEqualTo("CONFIRMED");
        assertThat(count("outbox_message")).isEqualTo(1);

        // First attempt fails -> retry scheduled in 1 minute.
        sender.run();
        Map<String, Object> row = outboxRow("booking-confirmed:" + booking);
        assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", 1);
        assertThat(toInstant(row.get("available_at")))
                .isEqualTo(clock.instant().plus(Duration.ofMinutes(1)));
        assertThat(mailpitMessages()).isEmpty();

        // Still not due after 30 seconds.
        clock.advance(Duration.ofSeconds(30));
        sender.run();
        assertThat(outboxRow("booking-confirmed:" + booking)).containsEntry("attempts", 1);

        // Due after 1 minute, fails again -> retry scheduled in 5 minutes.
        clock.advance(Duration.ofSeconds(30));
        sender.run();
        row = outboxRow("booking-confirmed:" + booking);
        assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", 2);
        assertThat(toInstant(row.get("available_at")))
                .isEqualTo(clock.instant().plus(Duration.ofMinutes(5)));

        // Mail server comes back up -> delivered on next due attempt.
        mailSender.setPort(MAILPIT.getMappedPort(SMTP_PORT));
        clock.advance(Duration.ofMinutes(5));
        sender.run();

        assertThat(outboxRow("booking-confirmed:" + booking)).containsEntry("status", "SENT");
        assertThat(mailpitMessages()).hasSize(1);
    }

    @Test
    void retriesFollowScheduleAndMarkDeadAfterFiveRetries() {
        mailSender.setPort(1);
        String key = "verify-email:" + Ids.next();
        Instant expiresAt = clock.instant().plus(Duration.ofDays(2));
        transaction.executeWithoutResult(status -> outbox.enqueue(new OutboxMessage(
                "verify-email", "ana@example.com", Locale.forLanguageTag("es"), key, clock.instant(),
                Map.of("tokenId", "t1", "token", "secret-token", "url", "http://localhost:4200/verificar-email?token=secret-token",
                        "fullName", "Ana", "expiresAt", expiresAt.toString()))));

        List<Duration> expectedDelays = List.of(
                Duration.ofMinutes(1),
                Duration.ofMinutes(5),
                Duration.ofMinutes(30),
                Duration.ofHours(2),
                Duration.ofHours(12));

        for (int i = 0; i < expectedDelays.size(); i++) {
            sender.run();
            Map<String, Object> row = outboxRow(key);
            assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", i + 1);
            assertThat(toInstant(row.get("available_at")))
                    .isEqualTo(clock.instant().plus(expectedDelays.get(i)));
            clock.advance(expectedDelays.get(i));
        }

        // 6th attempt fails -> DEAD and token redacted (Rule 10).
        sender.run();
        Map<String, Object> dead = outboxRow(key);
        assertThat(dead).containsEntry("status", "DEAD").containsEntry("attempts", 6);
        assertThat(payloadJson(key)).doesNotContain("secret-token").doesNotContain("\"token\"").doesNotContain("\"url\"");
    }

    @Test
    void ac0503_cancelledBookingReminderIsDiscardedAndNotSent() {
        UUID club = data.club().slug("club-rem").name("Club Reminder").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        // 48h in the future -> reminder scheduled at startsAt - 24h.
        Instant startsAt = clock.instant().plus(Duration.ofHours(48));
        UUID booking = insertOnlineBooking(club, court, "EF67GH89", "ana@example.com", "es",
                startsAt, BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10))));

        // Send confirmation email now.
        sender.run();
        assertThat(mailpitMessages()).hasSize(1);
        mailpit.delete().uri("/api/v1/messages").retrieve().toBodilessEntity();

        // Cancel the booking before the reminder is due.
        jdbc.sql("UPDATE booking SET status = 'CANCELLED', cancelled_by = 'CUSTOMER' WHERE id = :id")
                .param("id", booking).update();

        // Advance to when the reminder is due and run the job.
        clock.set(startsAt.minus(Duration.ofHours(24)));
        sender.run();

        assertThat(outboxRow("booking-reminder:" + booking)).containsEntry("status", "DISCARDED");
        assertThat(mailpitMessages()).isEmpty();
    }

    @Test
    void doesNotScheduleReminderWhenLessThan26HoursRemain() {
        UUID club = data.club().slug("club-short").name("Club Short").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        // 25h 59m remaining -> no reminder (Rule 4).
        Instant startsAt = clock.instant().plus(Duration.ofHours(25)).plus(Duration.ofMinutes(59));
        UUID booking = insertOnlineBooking(club, court, "SH23RT45", "ana@example.com", "es",
                startsAt, BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 9))));

        assertThat(jdbc.sql("SELECT type FROM outbox_message").query(String.class).list())
                .containsExactly("booking-confirmed");
    }

    @Test
    void ac0504_englishBookingHasEnglishSubjectBodyClubHourAndIcsAttachment() {
        UUID club = data.club().slug("club-en").name("Club Norte").insert();
        UUID court = data.court(club).name("Court 2").insert();
        // 2027-01-10 22:30 UTC = Sunday, January 10, 19:30 in America/Argentina/Cordoba (UTC-3).
        Instant startsAt = Instant.parse("2027-01-10T22:30:00Z");
        UUID booking = insertOnlineBooking(club, court, "EN23BK45", "john@example.com", "en",
                startsAt, BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10))));
        sender.run();

        List<Map<String, Object>> messages = mailpitMessages();
        assertThat(messages).hasSize(1);
        Map<String, Object> detail = mailpitMessage((String) messages.getFirst().get("ID"));
        String subject = (String) detail.get("Subject");
        String html = (String) detail.get("HTML");
        String text = (String) detail.get("Text");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> attachments = (List<Map<String, Object>>) detail.get("Attachments");

        assertThat(subject).contains("Booking confirmed").contains("Club Norte");
        assertThat(html).contains("Sunday, January 10, 19:30").contains("Court 2").contains("EN23BK45");
        assertThat(text).contains("Sunday, January 10, 19:30").contains("Court 2").contains("EN23BK45");
        assertThat(attachments).hasSize(1);
        assertThat((String) attachments.getFirst().get("FileName")).endsWith(".ics");
    }

    @Test
    void ac0508_refundFromProviderPanelNotifiesEachOwnerAndPlayerOnceEvenWhenRepeated() {
        UUID club = data.club().slug("club-panel").name("Club Panel").insert();
        jdbc.sql("UPDATE club SET phone = '+54 351 444-9999' WHERE id = :id").param("id", club).update();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID ownerEs = data.user("owner-es@example.com", "Dueño Uno");
        UUID ownerEn = data.user("owner-en@example.com", "Owner Two");
        jdbc.sql("UPDATE app_user SET locale = 'en' WHERE id = :id").param("id", ownerEn).update();
        data.member(club, ownerEs, ClubRole.OWNER);
        data.member(club, ownerEn, ClubRole.OWNER);

        UUID booking = insertOnlineBooking(club, court, "PR23VD45", "player@example.com", "es",
                clock.instant().plus(Duration.ofDays(2)), BookingStatus.CONFIRMED);
        UUID refundId = Ids.next();

        // Publish twice to simulate repeated webhook / reconciliation notifications.
        transaction.executeWithoutResult(status ->
                events.publishEvent(new RefundedFromProviderPanel(refundId, booking, 720_000L)));
        transaction.executeWithoutResult(status ->
                events.publishEvent(new RefundedFromProviderPanel(refundId, booking, 720_000L)));

        sender.run();

        List<Map<String, Object>> messages = mailpitMessages();
        assertThat(messages).hasSize(3);

        Map<String, Object> playerEmail = findMessageTo(messages, "player@example.com");
        assertThat((String) playerEmail.get("Text"))
                .contains("PR23VD45")
                .contains("7.200")
                .contains("+54 351 444-9999")
                .containsIgnoringCase("sigue confirmada");

        Map<String, Object> ownerEsEmail = findMessageTo(messages, "owner-es@example.com");
        assertThat((String) ownerEsEmail.get("Text"))
                .contains("PR23VD45")
                .containsIgnoringCase("sigue confirmada");

        Map<String, Object> ownerEnEmail = findMessageTo(messages, "owner-en@example.com");
        assertThat((String) ownerEnEmail.get("Text"))
                .contains("PR23VD45")
                .containsIgnoringCase("still confirmed");
    }

    @Test
    void redactsTokenAndUrlOnSentAndDiscarded() {
        String sentKey = "verify-email:" + Ids.next();
        String discardedKey = "reset-password:" + Ids.next();
        transaction.executeWithoutResult(status -> {
            outbox.enqueue(new OutboxMessage(
                    "verify-email", "sent@example.com", Locale.forLanguageTag("es"), sentKey, clock.instant(),
                    Map.of("tokenId", "t-sent", "token", "raw-sent-token",
                            "url", "http://localhost:4200/verificar-email?token=raw-sent-token",
                            "fullName", "Ana", "expiresAt", clock.instant().plus(Duration.ofHours(24)).toString())));
            outbox.enqueue(new OutboxMessage(
                    "reset-password", "disc@example.com", Locale.forLanguageTag("es"), discardedKey, clock.instant(),
                    Map.of("tokenId", "t-disc", "token", "raw-disc-token",
                            "url", "http://localhost:4200/restablecer-clave?token=raw-disc-token",
                            "fullName", "Ana", "expiresAt", clock.instant().minus(Duration.ofMinutes(1)).toString())));
        });

        sender.run();

        assertThat(outboxRow(sentKey)).containsEntry("status", "SENT");
        assertThat(payloadJson(sentKey)).doesNotContain("raw-sent-token").doesNotContain("\"token\"").doesNotContain("\"url\"");

        assertThat(outboxRow(discardedKey)).containsEntry("status", "DISCARDED");
        assertThat(payloadJson(discardedKey)).doesNotContain("raw-disc-token").doesNotContain("\"token\"").doesNotContain("\"url\"");
    }

    @Test
    void sendsOtherLifecycleEmailsAndSkipsUnconfirmedCancellation() {
        UUID club = data.club().slug("club-life").name("Club Life").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID owner = data.user("owner@example.com", "Owner");
        data.member(club, owner, ClubRole.OWNER);

        // Unpaid online booking cancelled -> should NOT enqueue booking-cancelled.
        UUID unpaidBooking = insertOnlineBooking(club, court, "UN23PD45", "unpaid@example.com", "es",
                clock.instant().plus(Duration.ofDays(1)), BookingStatus.CANCELLED);
        data.payment(unpaidBooking); // status = CREATED
        transaction.executeWithoutResult(status -> events.publishEvent(new BookingCancelled(
                unpaidBooking, club, court, LocalDate.of(2027, 1, 9), CancelledBy.CUSTOMER, false)));
        assertThat(count("outbox_message")).isZero();

        // Paid booking cancelled -> enqueues booking-cancelled.
        UUID paidBooking = insertOnlineBooking(club, court, "PD23CN45", "paid@example.com", "es",
                clock.instant().plus(Duration.ofDays(2)), BookingStatus.CANCELLED);
        UUID paymentId = data.payment(paidBooking);
        jdbc.sql("UPDATE payment SET status = 'PAID' WHERE id = :id").param("id", paymentId).update();
        UUID refundId = Ids.next();

        transaction.executeWithoutResult(status -> {
            events.publishEvent(new BookingCancelled(
                    paidBooking, club, court, LocalDate.of(2027, 1, 10), CancelledBy.CLUB, true));
            events.publishEvent(new LatePaymentRefunded(paidBooking, club));
            events.publishEvent(new RefundSucceeded(refundId, paidBooking));
            events.publishEvent(new RefundFailed(Ids.next(), paidBooking));
            events.publishEvent(new PaymentChargedBack(paymentId, paidBooking));
        });

        sender.run();

        assertThat(mailpitMessages()).hasSize(5);
    }

    private UUID insertOnlineBooking(UUID clubId, UUID courtId, String reference, String email, String locale,
                                     Instant startsAt, BookingStatus status) {
        UUID id = Ids.next();
        Instant endsAt = startsAt.plus(Duration.ofMinutes(90));
        jdbc.sql("""
                        INSERT INTO booking (id, reference, club_id, court_id, kind, status, starts_at, ends_at,
                            customer_name, customer_email, customer_phone, locale, price_cents, deposit_cents,
                            refundable_until, created_at, updated_at)
                        VALUES (:id, :reference, :clubId, :courtId, :kind, :status, :startsAt, :endsAt,
                            'Ana Gómez', :email, '+54 351 555-0100', :locale, 2400000, 720000,
                            :refundableUntil, :now, :now)
                        """)
                .param("id", id)
                .param("reference", reference)
                .param("clubId", clubId)
                .param("courtId", courtId)
                .param("kind", BookingKind.ONLINE.name())
                .param("status", status.name())
                .param("startsAt", startsAt.atOffset(ZoneOffset.UTC))
                .param("endsAt", endsAt.atOffset(ZoneOffset.UTC))
                .param("email", email)
                .param("locale", locale)
                .param("refundableUntil", startsAt.minus(Duration.ofHours(24)).atOffset(ZoneOffset.UTC))
                .param("now", clock.instant().atOffset(ZoneOffset.UTC))
                .update();
        return id;
    }

    private String bookingStatus(UUID bookingId) {
        return jdbc.sql("SELECT status FROM booking WHERE id = :id")
                .param("id", bookingId).query(String.class).single();
    }

    private Map<String, Object> outboxRow(String dedupeKey) {
        return jdbc.sql("""
                        SELECT status, attempts::int AS attempts, available_at, last_error
                        FROM outbox_message WHERE dedupe_key = :key
                        """)
                .param("key", dedupeKey).query().singleRow();
    }

    private static Instant toInstant(Object value) {
        if (value instanceof Timestamp ts) {
            return ts.toInstant();
        }
        return ((OffsetDateTime) value).toInstant();
    }

    private String payloadJson(String dedupeKey) {
        return jdbc.sql("SELECT payload::text FROM outbox_message WHERE dedupe_key = :key")
                .param("key", dedupeKey).query(String.class).single();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> mailpitMessages() {
        Map<String, Object> body = mailpit.get().uri("/api/v1/messages").retrieve().body(Map.class);
        return body == null ? List.of() : (List<Map<String, Object>>) body.getOrDefault("messages", List.of());
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> mailpitMessage(String id) {
        return mailpit.get().uri("/api/v1/message/{id}", id).retrieve().body(Map.class);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> findMessageTo(List<Map<String, Object>> messages, String recipient) {
        for (Map<String, Object> summary : messages) {
            List<Map<String, Object>> to = (List<Map<String, Object>>) summary.get("To");
            if (to != null && to.stream().anyMatch(addr -> recipient.equals(addr.get("Address")))) {
                return mailpitMessage((String) summary.get("ID"));
            }
        }
        throw new AssertionError("No message found for " + recipient);
    }
}
