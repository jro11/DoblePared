package com.courtbooking.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
import jakarta.servlet.http.Cookie;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.MediaType;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(OutputCaptureExtension.class)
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

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JsonMapper json;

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
    void ac_05_01_rolledBackBookingTransactionLeavesNoOutboxMessage() {
        UUID club = data.club().slug("club-rb").name("Club Rollback").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID booking = insertOnlineBooking(club, court, "AB23CD45", "ana@example.com", "es",
                clock.instant().plus(Duration.ofDays(2)), BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status -> {
            events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10)));
            status.setRollbackOnly();
        });

        assertThat(count("outbox_message")).isZero();

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10))));
        assertThat(count("outbox_message")).isPositive();
    }

    @Test
    void ac_05_02_bookingConfirmedWhenMailServerDownAndEmailDeliveredLaterWithBackoff() {
        UUID club = data.club().slug("club-down").name("Club Down").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID booking = insertOnlineBooking(club, court, "CD45EF67", "ana@example.com", "es",
                clock.instant().plus(Duration.ofHours(10)), BookingStatus.CONFIRMED);

        mailSender.setPort(1);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 8))));

        assertThat(bookingStatus(booking)).isEqualTo("CONFIRMED");
        assertThat(count("outbox_message")).isEqualTo(1);

        sender.run();
        Map<String, Object> row = outboxRow("booking-confirmed:" + booking);
        assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", 1);
        assertThat(toInstant(row.get("available_at")))
                .isEqualTo(clock.instant().plus(Duration.ofMinutes(1)));
        assertThat(mailpitMessages()).isEmpty();

        clock.advance(Duration.ofSeconds(30));
        sender.run();
        assertThat(outboxRow("booking-confirmed:" + booking)).containsEntry("attempts", 1);

        clock.advance(Duration.ofSeconds(30));
        sender.run();
        row = outboxRow("booking-confirmed:" + booking);
        assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", 2);
        assertThat(toInstant(row.get("available_at")))
                .isEqualTo(clock.instant().plus(Duration.ofMinutes(5)));

        mailSender.setPort(MAILPIT.getMappedPort(SMTP_PORT));
        clock.advance(Duration.ofMinutes(5));
        sender.run();

        assertThat(outboxRow("booking-confirmed:" + booking)).containsEntry("status", "SENT");
        assertThat(mailpitMessages()).hasSize(1);
    }

    @Test
    void discardsBookingConfirmedAndClubNewBookingWhenCancelledBeforeSending() {
        UUID club = data.club().slug("club-disc-conf").name("Club Discard").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID owner = data.user("owner-disc@example.com", "Owner");
        data.member(club, owner, ClubRole.OWNER);
        UUID booking = insertOnlineBooking(club, court, "DC23CF45", "ana@example.com", "es",
                clock.instant().plus(Duration.ofHours(10)), BookingStatus.CONFIRMED);

        mailSender.setPort(1);
        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 8))));

        // First attempt fails while mail server is down.
        sender.run();
        assertThat(outboxRow("booking-confirmed:" + booking)).containsEntry("status", "PENDING");
        assertThat(outboxRow("club-new-booking:" + booking + ":" + owner)).containsEntry("status", "PENDING");

        // Player cancels before the retry; then mail server comes back.
        jdbc.sql("UPDATE booking SET status = 'CANCELLED', cancelled_by = 'CUSTOMER' WHERE id = :id")
                .param("id", booking).update();
        mailSender.setPort(MAILPIT.getMappedPort(SMTP_PORT));
        clock.advance(Duration.ofMinutes(1));
        sender.run();

        assertThat(outboxRow("booking-confirmed:" + booking)).containsEntry("status", "DISCARDED");
        assertThat(outboxRow("club-new-booking:" + booking + ":" + owner)).containsEntry("status", "DISCARDED");
        assertThat(mailpitMessages()).isEmpty();
    }

    @Test
    void retriesFollowScheduleAndMarkDeadAfterFiveRetries() {
        mailSender.setPort(1);
        String key = "verify-email:" + Ids.next();
        Instant expiresAt = clock.instant().plus(Duration.ofDays(2));
        transaction.executeWithoutResult(status -> outbox.enqueue(new OutboxMessage(
                "verify-email", "ana@example.com", Locale.forLanguageTag("es"), key, clock.instant(),
                Map.of("tokenId", "t1", "token", "secret-token",
                        "url", "http://localhost:4200/verificar-email?token=secret-token",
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

        sender.run();
        Map<String, Object> dead = outboxRow(key);
        assertThat(dead).containsEntry("status", "DEAD").containsEntry("attempts", 6);
        assertThat(payloadJson(key)).doesNotContain("secret-token").doesNotContain("\"token\"").doesNotContain("\"url\"");
    }

    @Test
    void ac_05_03_cancelledBookingReminderIsDiscardedAndNotSent() {
        UUID club = data.club().slug("club-rem").name("Club Reminder").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        Instant startsAt = clock.instant().plus(Duration.ofHours(48));
        UUID booking = insertOnlineBooking(club, court, "EF67GH89", "ana@example.com", "es",
                startsAt, BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10))));

        sender.run();
        assertThat(mailpitMessages()).hasSize(1);
        mailpit.delete().uri("/api/v1/messages").retrieve().toBodilessEntity();

        jdbc.sql("UPDATE booking SET status = 'CANCELLED', cancelled_by = 'CUSTOMER' WHERE id = :id")
                .param("id", booking).update();

        clock.set(startsAt.minus(Duration.ofHours(24)));
        sender.run();

        assertThat(outboxRow("booking-reminder:" + booking)).containsEntry("status", "DISCARDED");
        assertThat(mailpitMessages()).isEmpty();
    }

    @Test
    void discardsBookingReminderOnceMatchHasStarted() {
        UUID club = data.club().slug("club-rem-late").name("Club Late Rem").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        Instant startsAt = clock.instant().plus(Duration.ofHours(48));
        UUID booking = insertOnlineBooking(club, court, "RM23LT45", "ana@example.com", "es",
                startsAt, BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 10))));
        sender.run();
        mailpit.delete().uri("/api/v1/messages").retrieve().toBodilessEntity();

        // Advance clock past start time (match already started).
        clock.set(startsAt.plus(Duration.ofMinutes(10)));
        sender.run();

        assertThat(outboxRow("booking-reminder:" + booking)).containsEntry("status", "DISCARDED");
        assertThat(mailpitMessages()).isEmpty();
    }

    @Test
    void doesNotScheduleReminderWhenLessThan26HoursRemain() {
        UUID club = data.club().slug("club-short").name("Club Short").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        Instant startsAt = clock.instant().plus(Duration.ofHours(25)).plus(Duration.ofMinutes(59));
        UUID booking = insertOnlineBooking(club, court, "SH23RT45", "ana@example.com", "es",
                startsAt, BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new BookingConfirmed(booking, club, court, LocalDate.of(2027, 1, 9))));

        assertThat(jdbc.sql("SELECT type FROM outbox_message").query(String.class).list())
                .containsExactly("booking-confirmed");
    }

    @Test
    void ac_05_04_englishBookingHasEnglishSubjectBodyClubHourAndIcsAttachment() {
        UUID club = data.club().slug("club-en").name("Club Norte").insert();
        UUID court = data.court(club).name("Court 2").insert();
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
    void ac_05_08_refundFromProviderPanelNotifiesEachOwnerAndPlayerOnceEvenWhenRepeated() {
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
                .containsIgnoringCase("sigue confirmada")
                .contains("/admin/" + club + "/agenda")
                .doesNotContain("/admin/club-panel/agenda");

        Map<String, Object> ownerEnEmail = findMessageTo(messages, "owner-en@example.com");
        assertThat((String) ownerEnEmail.get("Text"))
                .contains("PR23VD45")
                .containsIgnoringCase("still confirmed")
                .contains("/admin/" + club + "/agenda");
    }

    @Test
    void providerPanelRefundReflectsCancelledStatusWhenBookingCancelledBeforeSending() {
        UUID club = data.club().slug("club-panel-cn").name("Club Panel Cancelled").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID owner = data.user("owner-cn@example.com", "Dueño");
        data.member(club, owner, ClubRole.OWNER);
        UUID booking = insertOnlineBooking(club, court, "PC23VD45", "player-cn@example.com", "es",
                clock.instant().plus(Duration.ofDays(2)), BookingStatus.CONFIRMED);

        transaction.executeWithoutResult(status ->
                events.publishEvent(new RefundedFromProviderPanel(Ids.next(), booking, 720_000L)));

        // Booking gets cancelled before the outbox job sends the emails.
        jdbc.sql("UPDATE booking SET status = 'CANCELLED', cancelled_by = 'CLUB' WHERE id = :id")
                .param("id", booking).update();

        sender.run();

        List<Map<String, Object>> messages = mailpitMessages();
        assertThat(messages).hasSize(2);

        Map<String, Object> playerEmail = findMessageTo(messages, "player-cn@example.com");
        assertThat((String) playerEmail.get("Text"))
                .contains("PC23VD45")
                .doesNotContainIgnoringCase("sigue confirmada")
                .containsIgnoringCase("cancelada");

        Map<String, Object> ownerEmail = findMessageTo(messages, "owner-cn@example.com");
        assertThat((String) ownerEmail.get("HTML"))
                .doesNotContainIgnoringCase("sigue confirmada")
                .doesNotContainIgnoringCase("cancelala manualmente")
                .containsIgnoringCase("cancelada");
    }

    @Test
    void bookingCancelledAfterProviderPanelRefundSaysDepositWasAlreadyReturned() {
        UUID club = data.club().slug("club-already-ref").name("Club Already Refunded").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        UUID booking = insertOnlineBooking(club, court, "AR23CN45", "player-ar@example.com", "es",
                clock.instant().plus(Duration.ofDays(2)), BookingStatus.CANCELLED);
        UUID paymentId = data.payment(booking);
        jdbc.sql("UPDATE payment SET status = 'REFUNDED' WHERE id = :id").param("id", paymentId).update();
        jdbc.sql("""
                        INSERT INTO refund (id, payment_id, amount_cents, reason, status, completed_at, created_at)
                        VALUES (:id, :paymentId, 720000, 'CLUB_CANCELLED', 'SUCCEEDED', :now, :now)
                        """)
                .param("id", Ids.next())
                .param("paymentId", paymentId)
                .param("now", clock.instant().atOffset(ZoneOffset.UTC))
                .update();

        // Even when cancelled by player after deadline (refunded=false), the deposit was already returned.
        transaction.executeWithoutResult(status -> events.publishEvent(new BookingCancelled(
                booking, club, court, LocalDate.of(2027, 1, 10), CancelledBy.CUSTOMER, false)));

        sender.run();

        List<Map<String, Object>> messages = mailpitMessages();
        assertThat(messages).hasSize(1);
        Map<String, Object> detail = mailpitMessage((String) messages.getFirst().get("ID"));
        assertThat((String) detail.get("Text"))
                .containsIgnoringCase("ya había sido devuelta")
                .doesNotContainIgnoringCase("no tiene devolución")
                .doesNotContainIgnoringCase("Vamos a devolverte");
    }

    @Test
    void smtpFailureDoesNotLeakRecipientEmailOrServerReplyInLogsOrLastError(CapturedOutput output) throws Exception {
        String recipient = "secret.player@example.com";
        try (ServerSocket fakeSmtp = new ServerSocket(0)) {
            Thread server = Thread.ofVirtual().start(() -> {
                try (Socket client = fakeSmtp.accept();
                     BufferedReader in = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8));
                     BufferedWriter out = new BufferedWriter(new OutputStreamWriter(client.getOutputStream(), StandardCharsets.UTF_8))) {
                    out.write("220 fake.smtp ESMTP\r\n");
                    out.flush();
                    String line;
                    while ((line = in.readLine()) != null) {
                        if (line.startsWith("EHLO") || line.startsWith("HELO")) {
                            out.write("250 fake.smtp\r\n");
                        } else if (line.startsWith("MAIL FROM")) {
                            out.write("250 OK\r\n");
                        } else if (line.startsWith("RCPT TO")) {
                            out.write("550 5.1.1 <" + recipient + ">: Recipient address rejected\r\n");
                        } else if (line.startsWith("QUIT")) {
                            out.write("221 Bye\r\n");
                            out.flush();
                            break;
                        } else {
                            out.write("250 OK\r\n");
                        }
                        out.flush();
                    }
                } catch (Exception ignored) {
                }
            });

            mailSender.setHost("127.0.0.1");
            mailSender.setPort(fakeSmtp.getLocalPort());

            String key = "verify-email:" + Ids.next();
            transaction.executeWithoutResult(status -> outbox.enqueue(new OutboxMessage(
                    "verify-email", recipient, Locale.forLanguageTag("es"), key, clock.instant(),
                    Map.of("tokenId", "t-leak", "token", "tok",
                            "url", "http://localhost:4200/verificar-email?token=tok",
                            "fullName", "Ana", "expiresAt", clock.instant().plus(Duration.ofHours(24)).toString()))));

            sender.run();
            server.join(2000);

            String lastError = (String) outboxRow(key).get("last_error");
            assertThat(lastError)
                    .isNotBlank()
                    .contains("550")
                    .doesNotContain(recipient)
                    .doesNotContain("Recipient address rejected");
            assertThat(output.getAll())
                    .doesNotContain(recipient)
                    .doesNotContain("Recipient address rejected");
        }
    }

    @Test
    void silentSmtpServerTimesOutAndSchedulesRetry() throws Exception {
        // Verify production defaults from application.yml are bound.
        assertThat(mailSender.getJavaMailProperties().getProperty("mail.smtp.connectiontimeout")).isEqualTo("5000");
        assertThat(mailSender.getJavaMailProperties().getProperty("mail.smtp.timeout")).isEqualTo("10000");
        assertThat(mailSender.getJavaMailProperties().getProperty("mail.smtp.writetimeout")).isEqualTo("10000");

        Properties original = new Properties();
        original.putAll(mailSender.getJavaMailProperties());
        try (ServerSocket silentServer = new ServerSocket(0)) {
            CountDownLatch accepted = new CountDownLatch(1);
            Thread server = Thread.ofVirtual().start(() -> {
                try (Socket client = silentServer.accept()) {
                    accepted.countDown();
                    // Accept connection and say nothing until test closes the socket.
                    client.getInputStream().read();
                } catch (Exception ignored) {
                }
            });

            mailSender.setHost("127.0.0.1");
            mailSender.setPort(silentServer.getLocalPort());
            mailSender.getJavaMailProperties().setProperty("mail.smtp.connectiontimeout", "300");
            mailSender.getJavaMailProperties().setProperty("mail.smtp.timeout", "300");
            mailSender.getJavaMailProperties().setProperty("mail.smtp.writetimeout", "300");

            String key = "verify-email:" + Ids.next();
            transaction.executeWithoutResult(status -> outbox.enqueue(new OutboxMessage(
                    "verify-email", "timeout@example.com", Locale.forLanguageTag("es"), key, clock.instant(),
                    Map.of("tokenId", "t-to", "token", "tok",
                            "url", "http://localhost:4200/verificar-email?token=tok",
                            "fullName", "Ana", "expiresAt", clock.instant().plus(Duration.ofHours(24)).toString()))));

            long startNanos = System.nanoTime();
            sender.run();
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);

            assertThat(accepted.await(2, TimeUnit.SECONDS)).isTrue();
            assertThat(elapsedMs).isLessThan(5_000L);
            Map<String, Object> row = outboxRow(key);
            assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", 1);
            assertThat(toInstant(row.get("available_at")))
                    .isEqualTo(clock.instant().plus(Duration.ofMinutes(1)));
            server.interrupt();
        } finally {
            mailSender.setJavaMailProperties(original);
        }
    }

    @Test
    void parallelSendersDeliverEachMessageExactlyOnce() throws Exception {
        int totalMessages = 40;
        int workers = 8;
        transaction.executeWithoutResult(status -> {
            for (int i = 0; i < totalMessages; i++) {
                String key = "verify-email:par-" + i + "-" + Ids.next();
                outbox.enqueue(new OutboxMessage(
                        "verify-email", "par-" + i + "@example.com", Locale.forLanguageTag("es"),
                        key, clock.instant(),
                        Map.of("tokenId", "t-" + i, "token", "tok-" + i,
                                "url", "http://localhost:4200/verificar-email?token=tok-" + i,
                                "fullName", "Player " + i,
                                "expiresAt", clock.instant().plus(Duration.ofHours(24)).toString())));
            }
        });

        CountDownLatch ready = new CountDownLatch(workers);
        CountDownLatch go = new CountDownLatch(1);
        try (ExecutorService pool = Executors.newFixedThreadPool(workers)) {
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < workers; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    try {
                        go.await();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                    sender.run();
                }));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            for (Future<?> f : futures) {
                f.get(30, TimeUnit.SECONDS);
            }
        }

        assertThat(jdbc.sql("SELECT count(*) FROM outbox_message WHERE status = 'SENT'").query(Long.class).single())
                .isEqualTo(totalMessages);
        assertThat(mailpitMessages()).hasSize(totalMessages);
    }

    @Test
    void bookingCancelledThroughRealHttpFlowEnqueuesAndSendsCancellationEmail() throws Exception {
        UUID club = data.club().slug("club-http-cn").name("Club Real Cancel").insert();
        UUID court = data.court(club).name("Cancha 1").insert();
        // Saturday (weekday 6) open 09:00-23:00 (90-min slots align with 18:00); 2027-01-09 is Saturday.
        data.openingHours(club, 6, 540, 1380);
        data.priceRule(club).price(2_400_000).insert();

        Instant startsAt = Instant.parse("2027-01-09T21:00:00Z"); // Saturday 18:00 in Cordoba
        String createBody = """
                {
                  "courtId": "%s",
                  "startsAt": "%s",
                  "customer": {
                    "name": "Ana Gómez",
                    "email": "real-cancel@example.com",
                    "phone": "+54 351 555-0100"
                  },
                  "locale": "es"
                }
                """.formatted(court, startsAt);

        MvcResult created = mvc.perform(post("/api/v1/clubs/{slug}/bookings", "club-http-cn")
                        .cookie(new Cookie("XSRF-TOKEN", "csrf-1"))
                        .header("X-XSRF-TOKEN", "csrf-1")
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createBody))
                .andExpect(status().isCreated())
                .andReturn();

        JsonNode createdJson = json.readTree(created.getResponse().getContentAsString());
        String reference = createdJson.get("reference").asString();
        String manageToken = createdJson.get("manageToken").asString();
        String checkoutUrl = createdJson.get("checkoutUrl").asString();
        String pathOnly = checkoutUrl.contains("?") ? checkoutUrl.substring(0, checkoutUrl.indexOf('?')) : checkoutUrl;
        String orderId = pathOnly.substring(pathOnly.lastIndexOf('/') + 1);

        // Approve the fake payment through the real dev endpoint.
        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/approve", orderId)
                        .cookie(new Cookie("XSRF-TOKEN", "csrf-1"))
                        .header("X-XSRF-TOKEN", "csrf-1"))
                .andExpect(status().isNoContent());

        // Deliver confirmation email and clear Mailpit.
        sender.run();
        assertThat(mailpitMessages()).hasSize(1);
        mailpit.delete().uri("/api/v1/messages").retrieve().toBodilessEntity();

        // Cancel through the real HTTP endpoint.
        mvc.perform(post("/api/v1/bookings/{reference}/cancel", reference)
                        .cookie(new Cookie("XSRF-TOKEN", "csrf-1"))
                        .header("X-XSRF-TOKEN", "csrf-1")
                        .header("X-Manage-Token", manageToken))
                .andExpect(status().isOk());

        sender.run();

        List<Map<String, Object>> messages = mailpitMessages();
        assertThat(messages).hasSize(1);
        Map<String, Object> detail = mailpitMessage((String) messages.getFirst().get("ID"));
        assertThat((String) detail.get("Subject")).contains("Reserva cancelada").contains(reference);
        assertThat((String) detail.get("Text")).contains("cancelaste tu reserva");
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

        UUID unpaidBooking = insertOnlineBooking(club, court, "UN23PD45", "unpaid@example.com", "es",
                clock.instant().plus(Duration.ofDays(1)), BookingStatus.CANCELLED);
        data.payment(unpaidBooking);
        transaction.executeWithoutResult(status -> events.publishEvent(new BookingCancelled(
                unpaidBooking, club, court, LocalDate.of(2027, 1, 9), CancelledBy.CUSTOMER, false)));
        assertThat(count("outbox_message")).isZero();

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
        Map<String, Object> body = mailpit.get().uri("/api/v1/messages?limit=100").retrieve().body(Map.class);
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
