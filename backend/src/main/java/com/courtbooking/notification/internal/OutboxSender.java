package com.courtbooking.notification.internal;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.RefundStatus;
import com.courtbooking.booking.BookingReader;
import com.courtbooking.booking.BookingView;
import com.courtbooking.club.ClubDirectory;
import com.courtbooking.club.ClubInfo;
import com.courtbooking.club.CourtInfo;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.MailException;
import org.springframework.mail.MailSendException;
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
    private static final ZoneId DEFAULT_ZONE = ZoneId.of("America/Argentina/Cordoba");
    private static final Pattern SMTP_CODE = Pattern.compile("\\b([245]\\d{2})\\b");

    private static final Logger log = LoggerFactory.getLogger(OutboxSender.class);

    private final OutboxStore store;
    private final BookingReader bookings;
    private final ClubDirectory clubs;
    private final Payments payments;
    private final MailRenderer renderer;
    private final ObjectProvider<JavaMailSender> mailSender;
    private final SenderProperties senderProperties;
    private final NotificationProperties appProperties;
    private final Clock clock;

    OutboxSender(OutboxStore store, BookingReader bookings, ClubDirectory clubs, Payments payments,
                 MailRenderer renderer, SmtpProperties smtpProperties, ObjectProvider<JavaMailSender> mailSender,
                 SenderProperties senderProperties, NotificationProperties appProperties, Clock clock) {
        this.store = store;
        this.bookings = bookings;
        this.clubs = clubs;
        this.payments = payments;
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
        Instant now = clock.instant();

        // Spec 05 rule 5: before sending, check it still makes sense.
        if (("booking-confirmed".equals(message.type()) || "club-new-booking".equals(message.type()))
                && booking.status() == BookingStatus.CANCELLED) {
            return Optional.empty();
        }
        if ("booking-reminder".equals(message.type())
                && (booking.status() != BookingStatus.CONFIRMED || !now.isBefore(booking.startsAt()))) {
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
        String adminUrl = baseUrl + "/admin/" + club.id() + "/agenda";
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
        model.put("dayFormatted", MailFormatter.formatDate(booking.startsAt(), club.zone(), locale));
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
        model.put("bookingCancelled", booking.status() == BookingStatus.CANCELLED);

        if ("booking-cancelled".equals(message.type())) {
            boolean alreadyRefunded = payments.ofBooking(booking.id())
                    .flatMap(PaymentView::refund)
                    .map(refund -> refund.status() == RefundStatus.SUCCEEDED)
                    .orElse(false);
            model.put("alreadyRefunded", alreadyRefunded);
        }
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
                    now,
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

    /**
     * Records and logs only the failure kind and SMTP status code (if any), never the server's
     * free-text reply or recipient address (spec 11).
     */
    private void handleFailure(DueMessage message, Exception failure) {
        String sanitized = sanitizeFailure(failure);
        if (message.attempts() <= BACKOFF.size()) {
            Duration delay = BACKOFF.get(message.attempts() - 1);
            log.warn("Outbox message {} ({}) attempt {} failed ({}); retrying in {}",
                    message.id(), message.type(), message.attempts(), sanitized, delay);
            store.scheduleRetry(message.id(), clock.instant().plus(delay), sanitized);
            return;
        }
        log.error("Outbox message {} ({}) is DEAD after {} attempts ({})",
                message.id(), message.type(), message.attempts(), sanitized);
        store.markDead(message.id(), message.type(), sanitized);
    }

    static String sanitizeFailure(Throwable failure) {
        String topKind = failure.getClass().getSimpleName();
        String smtpCode = null;
        String detailKind = null;

        Deque<Throwable> queue = new ArrayDeque<>();
        queue.add(failure);
        int visited = 0;
        while (!queue.isEmpty() && visited < 32) {
            Throwable current = queue.poll();
            visited++;
            if (current instanceof MailSendException mse) {
                for (Exception failed : mse.getFailedMessages().values()) {
                    if (failed != null) {
                        queue.add(failed);
                    }
                }
            }
            if (current.getCause() != null && current.getCause() != current) {
                queue.add(current.getCause());
            }
            if (current != failure) {
                detailKind = current.getClass().getSimpleName();
            }
            if (smtpCode == null) {
                smtpCode = extractSmtpCode(current);
            }
        }

        if (smtpCode != null) {
            return topKind + " (SMTP " + smtpCode + ")";
        }
        if (detailKind != null && !detailKind.equals(topKind)) {
            return topKind + " (" + detailKind + ")";
        }
        return topKind;
    }

    private static String extractSmtpCode(Throwable t) {
        try {
            var method = t.getClass().getMethod("getReturnCode");
            if (method.invoke(t) instanceof Integer code && code >= 200 && code <= 599) {
                return String.valueOf(code);
            }
        } catch (ReflectiveOperationException ignored) {
            // Not an SMTP exception with getReturnCode(); check message for 3-digit code only.
        }
        if (t.getClass().getSimpleName().startsWith("SMTP") && t.getMessage() != null) {
            Matcher m = SMTP_CODE.matcher(t.getMessage());
            if (m.find()) {
                return m.group(1);
            }
        }
        return null;
    }

    private static String stringVal(Object value) {
        return value == null ? "" : String.valueOf(value);
    }
}
