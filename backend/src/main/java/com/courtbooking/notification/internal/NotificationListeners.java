package com.courtbooking.notification.internal;

import com.courtbooking.api.model.BookingKind;
import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.BookingReader;
import com.courtbooking.booking.BookingView;
import com.courtbooking.booking.LatePaymentRefunded;
import com.courtbooking.identity.ClubAccess;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.identity.TeamMember;
import com.courtbooking.payment.PaymentChargedBack;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import com.courtbooking.payment.RefundFailed;
import com.courtbooking.payment.RefundSucceeded;
import com.courtbooking.payment.RefundView;
import com.courtbooking.payment.RefundedFromProviderPanel;
import com.courtbooking.shared.Outbox;
import com.courtbooking.shared.OutboxMessage;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Enqueues outbox messages inside the transaction of the change that triggered them.
 * Never {@code AFTER_COMMIT}: a failure must roll back with the change so no email is lost.
 */
@Component
class NotificationListeners {

    private static final Duration REMINDER_LEAD = Duration.ofHours(24);
    private static final Duration MIN_REMINDER_HORIZON = Duration.ofHours(26);
    private static final Set<PaymentStatus> CONFIRMED_PAYMENT_STATUSES =
            Set.of(PaymentStatus.PAID, PaymentStatus.REFUNDED, PaymentStatus.CHARGED_BACK);

    private final Outbox outbox;
    private final BookingReader bookings;
    private final ClubAccess clubAccess;
    private final Payments payments;
    private final Clock clock;

    NotificationListeners(Outbox outbox, BookingReader bookings, ClubAccess clubAccess,
                          Payments payments, Clock clock) {
        this.outbox = outbox;
        this.bookings = bookings;
        this.clubAccess = clubAccess;
        this.payments = payments;
        this.clock = clock;
    }

    @EventListener
    void on(BookingConfirmed event) {
        BookingView booking = bookings.get(event.bookingId());
        Instant now = clock.instant();

        if (hasEmail(booking)) {
            outbox.enqueue(new OutboxMessage(
                    "booking-confirmed",
                    booking.customerEmail(),
                    booking.locale(),
                    "booking-confirmed:" + booking.id(),
                    now,
                    Map.of("bookingId", booking.id().toString())));

            // Rule 4: reminder 24 h before start, only if at least 26 h remain.
            if (!booking.startsAt().isBefore(now.plus(MIN_REMINDER_HORIZON))) {
                outbox.enqueue(new OutboxMessage(
                        "booking-reminder",
                        booking.customerEmail(),
                        booking.locale(),
                        "booking-reminder:" + booking.id(),
                        booking.startsAt().minus(REMINDER_LEAD),
                        Map.of("bookingId", booking.id().toString())));
            }
        }

        if (booking.kind() == BookingKind.ONLINE) {
            for (TeamMember owner : clubAccess.team(booking.clubId(), ClubRole.OWNER)) {
                outbox.enqueue(new OutboxMessage(
                        "club-new-booking",
                        owner.email(),
                        owner.locale(),
                        "club-new-booking:" + booking.id() + ":" + owner.userId(),
                        now,
                        Map.of("bookingId", booking.id().toString(), "ownerName", owner.fullName())));
            }
        }
    }

    @EventListener
    void on(BookingCancelled event) {
        BookingView booking = bookings.get(event.bookingId());
        if (!hasEmail(booking)) {
            return;
        }
        // Spec 05: only when cancelled after it was confirmed.
        if (booking.kind() == BookingKind.ONLINE && !wasOnlineBookingConfirmed(booking)) {
            return;
        }
        outbox.enqueue(new OutboxMessage(
                "booking-cancelled",
                booking.customerEmail(),
                booking.locale(),
                "booking-cancelled:" + booking.id(),
                clock.instant(),
                Map.of(
                        "bookingId", booking.id().toString(),
                        "cancelledBy", event.by().name(),
                        "refunded", event.refunded())));
    }

    @EventListener
    void on(LatePaymentRefunded event) {
        BookingView booking = bookings.get(event.bookingId());
        if (!hasEmail(booking)) {
            return;
        }
        outbox.enqueue(new OutboxMessage(
                "late-payment-refunded",
                booking.customerEmail(),
                booking.locale(),
                "late-payment-refunded:" + booking.id(),
                clock.instant(),
                Map.of("bookingId", booking.id().toString())));
    }

    @EventListener
    void on(RefundSucceeded event) {
        BookingView booking = bookings.get(event.bookingId());
        if (!hasEmail(booking)) {
            return;
        }
        long amountCents = payments.ofBooking(booking.id())
                .flatMap(PaymentView::refund)
                .map(RefundView::amountCents)
                .orElse(booking.depositCents());
        outbox.enqueue(new OutboxMessage(
                "refund-succeeded",
                booking.customerEmail(),
                booking.locale(),
                "refund-succeeded:" + event.refundId(),
                clock.instant(),
                Map.of(
                        "bookingId", booking.id().toString(),
                        "refundId", event.refundId().toString(),
                        "amountCents", amountCents,
                        "fromProviderPanel", false)));
    }

    @EventListener
    void on(RefundFailed event) {
        BookingView booking = bookings.get(event.bookingId());
        long amountCents = payments.ofBooking(booking.id())
                .flatMap(PaymentView::refund)
                .map(RefundView::amountCents)
                .orElse(booking.depositCents());
        Instant now = clock.instant();
        for (TeamMember owner : clubAccess.team(booking.clubId(), ClubRole.OWNER)) {
            outbox.enqueue(new OutboxMessage(
                    "club-attention",
                    owner.email(),
                    owner.locale(),
                    "club-attention:refund-failed:" + event.refundId() + ":" + owner.userId(),
                    now,
                    Map.of(
                            "reason", "REFUND_FAILED",
                            "bookingId", booking.id().toString(),
                            "refundId", event.refundId().toString(),
                            "amountCents", amountCents,
                            "ownerName", owner.fullName())));
        }
    }

    @EventListener
    void on(PaymentChargedBack event) {
        BookingView booking = bookings.get(event.bookingId());
        long amountCents = payments.ofBooking(booking.id())
                .map(PaymentView::amountCents)
                .orElse(booking.depositCents());
        Instant now = clock.instant();
        for (TeamMember owner : clubAccess.team(booking.clubId(), ClubRole.OWNER)) {
            outbox.enqueue(new OutboxMessage(
                    "club-attention",
                    owner.email(),
                    owner.locale(),
                    "club-attention:chargeback:" + event.paymentId() + ":" + owner.userId(),
                    now,
                    Map.of(
                            "reason", "CHARGEBACK",
                            "bookingId", booking.id().toString(),
                            "paymentId", event.paymentId().toString(),
                            "amountCents", amountCents,
                            "ownerName", owner.fullName())));
        }
    }

    @EventListener
    void on(RefundedFromProviderPanel event) {
        BookingView booking = bookings.get(event.bookingId());
        Instant now = clock.instant();
        if (hasEmail(booking)) {
            outbox.enqueue(new OutboxMessage(
                    "refund-succeeded",
                    booking.customerEmail(),
                    booking.locale(),
                    "refund-succeeded:" + event.refundId(),
                    now,
                    Map.of(
                            "bookingId", booking.id().toString(),
                            "refundId", event.refundId().toString(),
                            "amountCents", event.amountCents(),
                            "fromProviderPanel", true)));
        }
        for (TeamMember owner : clubAccess.team(booking.clubId(), ClubRole.OWNER)) {
            outbox.enqueue(new OutboxMessage(
                    "club-attention",
                    owner.email(),
                    owner.locale(),
                    "club-attention:provider-panel-refund:" + event.refundId() + ":" + owner.userId(),
                    now,
                    Map.of(
                            "reason", "PROVIDER_PANEL_REFUND",
                            "bookingId", booking.id().toString(),
                            "refundId", event.refundId().toString(),
                            "amountCents", event.amountCents(),
                            "ownerName", owner.fullName())));
        }
    }

    private boolean wasOnlineBookingConfirmed(BookingView booking) {
        return payments.ofBooking(booking.id())
                .map(PaymentView::status)
                .filter(CONFIRMED_PAYMENT_STATUSES::contains)
                .isPresent();
    }

    private static boolean hasEmail(BookingView booking) {
        return booking.customerEmail() != null && !booking.customerEmail().isBlank();
    }
}
