package com.courtbooking.notification.internal;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.booking.BookingReader;
import com.courtbooking.booking.BookingView;
import com.courtbooking.club.ClubDirectory;
import com.courtbooking.club.ClubInfo;
import com.courtbooking.club.CourtInfo;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.MailException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

/**
 * Claims due outbox messages in a short transaction, renders and sends them over SMTP
 * outside any transaction, and records the outcome in another short transaction.
 */
@Component
class OutboxSender {

    static final Duration LEASE = Duration.ofMinutes(5);
    static final List<Duration> BACKOFF = List.of(
            Duration.ofMinutes(1),
            Duration.ofMinutes(5),
            Duration.ofMinutes(30),
            Duration.ofHours(2),
            Duration.ofHours(12));

    private static final int BATCH = 100;
    private static final int ERROR_LENGTH = 500;
    private static final ZoneId DEFAULT_ZONE = ZoneId.of("America/Argentina/Cordoba");

    private static final Logger log = LoggerFactory.getLogger(OutboxSender.class);

    private final OutboxStore store;
    private final BookingReader bookings;
    private final ClubDirectory clubs;
    private final MailRenderer renderer;
    private final ObjectProvider<JavaMailSender> mailSender;
    private final SenderProperties senderProperties;
    private final NotificationProperties appProperties;
    private final Clock clock;

    OutboxSender(OutboxStore store, BookingReader bookings, ClubDirectory clubs, MailRenderer renderer,
                 SmtpProperties smtpProperties, ObjectProvider<JavaMailSender> mailSender,
                 SenderProperties senderProperties, NotificationProperties appProperties, Clock clock) {
        this.store = store;
        this.bookings = bookings;
        this.clubs = clubs;
        this.renderer = renderer;
        this.mailSender = mailSender;
        this.senderProperties = senderProperties;
        this.appProperties = appProperties;
        this.clock = clock;
    }

    void run() {
        // Spec 05 rule 8: with demo enabled, messages are stored and never sent.
        if (appProperties.isDemoEnabled()) {
            return;
        }
        for (int processed = 0; processed < BATCH; processed++) {
            Instant now = clock.instant();
            Optional<DueMessage> due = store.claimDue(now, now.plus(LEASE));
            if (due.isEmpty()) {
                return;
            }
            process(due.get());
        }
    }

    private void process(DueMessage message) {
        try {
            Optional<RenderedEmail> rendered = prepare(message);
            if (rendered.isEmpty()) {
                store.markDiscarded(message.id(), message.type(), "Discarded before sending");
                return;
            }
            sendSmtp(message.recipient(), rendered.get());
            store.markSent(message.id(), message.type(), clock.instant());
        } catch (RuntimeException | MessagingException failure) {
            handleFailure(message, failure);
        }
    }

    /** Returns empty when the message no longer makes sense and should become DISCARDED (rule 5). */
    private Optional<RenderedEmail> prepare(DueMessage message) {
        return switch (message.type()) {
            case "verify-email", "reset-password" -> prepareAuthEmail(message);
            case "booking-confirmed", "booking-link", "booking-reminder", "booking-cancelled",
                 "late-payment-refunded", "refund-succeeded", "club-new-booking", "club-attention" ->
                    prepareBookingEmail(message);
            default -> throw new IllegalStateException("Unsupported outbox message type: " + message.type());
        };
    }

    private Optional<RenderedEmail> prepareAuthEmail(DueMessage message) {
        Map<String, Object> payload = message.payload();
        String url = stringVal(payload.get("url"));
        if (url.isBlank()) {
            return Optional.empty();
        }
        String expiresRaw = stringVal(payload.get("expiresAt"));
        String expiresFormatted = "";
        if (!expiresRaw.isBlank()) {
            Instant expiresAt = Instant.parse(expiresRaw);
            if (clock.instant().isAfter(expiresAt)) {
                return Optional.empty();
            }
            expiresFormatted = MailFormatter.formatDateTime(expiresAt, DEFAULT_ZONE, message.locale());
        }
        Map<String, Object> model = new LinkedHashMap<>();
        model.put("brandName", appProperties.brandName());
        model.put("fullName", stringVal(payload.get("fullName")));
        model.put("url", url);
        model.put("expiresAtFormatted", expiresFormatted);
        return Optional.of(renderer.render(message.type(), message.locale(), model));
    }

    private Optional<RenderedEmail> prepareBookingEmail(DueMessage message) {
        Map<String, Object> payload = message.payload();
        UUID bookingId = UUID.fromString(stringVal(payload.get("bookingId")));
        BookingView booking = bookings.get(bookingId);

        // Spec 05 rule 5: a reminder for a cancelled (or non-confirmed) booking is discarded.
        if ("booking-reminder".equals(message.type()) && booking.status() != BookingStatus.CONFIRMED) {
            return Optional.empty();
        }

        ClubInfo club = clubs.byId(booking.clubId());
        String courtName = clubs.courts(club.id(), true).stream()
                .filter(c -> c.id().equals(booking.courtId()))
                .map(CourtInfo::name)
                .findFirst()
                .orElse("");

        Locale locale = message.locale();
        long balanceCents = Math.max(0L, booking.priceCents() - booking.depositCents());
        String manageUrl = bookings.manageLink(booking.id());
        String baseUrl = appProperties.normalizedBaseUrl();
        String clubUrl = baseUrl + "/c/" + club.slug();
        String adminUrl = baseUrl + "/admin/" + club.slug() + "/agenda";
        String balanceFormatted = MailFormatter.formatMoney(balanceCents, club.currency(), locale);

        Map<String, Object> model = new LinkedHashMap<>();
        model.put("brandName", appProperties.brandName());
        model.put("reference", booking.reference());
        model.put("customerName", booking.customerName() == null ? "" : booking.customerName());
        model.put("customerEmail", booking.customerEmail() == null ? "" : booking.customerEmail());
        model.put("customerPhone", booking.customerPhone() == null ? "" : booking.customerPhone());
        model.put("clubName", club.name());
        model.put("clubAddress", club.address() + ", " + club.city());
        model.put("clubPhone", club.phone() == null ? "" : club.phone());
        model.put("mapsUrl", MailFormatter.mapsUrl(club.address(), club.city()));
        model.put("courtName", courtName);
        model.put("dateTimeFormatted", MailFormatter.formatDateTime(booking.startsAt(), club.zone(), locale));
        model.put("timeRange", MailFormatter.formatTimeRange(booking.startsAt(), booking.endsAt(), club.zone()));
        model.put("totalFormatted", MailFormatter.formatMoney(booking.priceCents(), club.currency(), locale));
        model.put("depositFormatted", MailFormatter.formatMoney(booking.depositCents(), club.currency(), locale));
        model.put("balanceFormatted", balanceFormatted);
        model.put("refundableUntilFormatted", booking.refundableUntil() == null
                ? ""
                : MailFormatter.formatDateTime(booking.refundableUntil(), club.zone(), locale));
        model.put("manageUrl", manageUrl);
        model.put("clubUrl", clubUrl);
        model.put("adminUrl", adminUrl);

        if (payload.containsKey("cancelledBy")) {
            model.put("cancelledBy", stringVal(payload.get("cancelledBy")));
        }
        if (payload.containsKey("refunded")) {
            model.put("refunded", Boolean.TRUE.equals(payload.get("refunded")));
        }
        if (payload.containsKey("fromProviderPanel")) {
            model.put("fromProviderPanel", Boolean.TRUE.equals(payload.get("fromProviderPanel")));
        }
        if (payload.containsKey("ownerName")) {
            model.put("ownerName", stringVal(payload.get("ownerName")));
        }
        if (payload.containsKey("reason")) {
            model.put("reason", stringVal(payload.get("reason")));
        }
        if (payload.get("amountCents") instanceof Number n) {
            model.put("amountFormatted", MailFormatter.formatMoney(n.longValue(), club.currency(), locale));
        }

        Optional<MailAttachment> attachment = Optional.empty();
        if ("booking-confirmed".equals(message.type())) {
            String ics = CalendarInvite.build(
                    booking.id(),
                    booking.reference(),
                    club.name(),
                    courtName,
                    club.address(),
                    club.city(),
                    booking.startsAt(),
                    booking.endsAt(),
                    clock.instant(),
                    manageUrl,
                    balanceFormatted,
                    locale);
            String filename = (MailFormatter.isEnglish(locale) ? "booking-" : "reserva-")
                    + booking.reference() + ".ics";
            attachment = Optional.of(new MailAttachment(
                    filename,
                    "text/calendar; charset=UTF-8; method=PUBLISH",
                    ics.getBytes(StandardCharsets.UTF_8)));
        }

        return Optional.of(renderer.render(message.type(), locale, model, attachment));
    }

    private void sendSmtp(String recipient, RenderedEmail email) throws MessagingException, MailException {
        JavaMailSender sender = mailSender.getObject();
        MimeMessage mime = sender.createMimeMessage();
        MimeMessageHelper helper = new MimeMessageHelper(mime, MimeMessageHelper.MULTIPART_MODE_MIXED_RELATED,
                StandardCharsets.UTF_8.name());
        helper.setFrom(senderProperties.from());
        helper.setTo(recipient);
        helper.setSubject(email.subject());
        helper.setText(email.text(), email.html());
        if (email.attachment().isPresent()) {
            MailAttachment att = email.attachment().get();
            helper.addAttachment(att.filename(), new ByteArrayResource(att.content()), att.contentType());
        }
        sender.send(mime);
    }

    private void handleFailure(DueMessage message, Exception failure) {
        String raw = failure.getClass().getSimpleName() + ": " + failure.getMessage();
        String stored = raw.substring(0, Math.min(raw.length(), ERROR_LENGTH));
        if (message.attempts() <= BACKOFF.size()) {
            Duration delay = BACKOFF.get(message.attempts() - 1);
            log.warn("Outbox message {} ({}) attempt {} failed; retrying in {}",
                    message.id(), message.type(), message.attempts(), delay, failure);
            store.scheduleRetry(message.id(), clock.instant().plus(delay), stored);
            return;
        }
        log.error("Outbox message {} ({}) is DEAD after {} attempts",
                message.id(), message.type(), message.attempts(), failure);
        store.markDead(message.id(), message.type(), stored);
    }

    private static String stringVal(Object value) {
        return value == null ? "" : String.valueOf(value);
    }
}
