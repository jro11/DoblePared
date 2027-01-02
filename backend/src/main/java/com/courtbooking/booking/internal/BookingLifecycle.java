package com.courtbooking.booking.internal;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.BookingCancelled;
import com.courtbooking.booking.BookingConfirmed;
import com.courtbooking.booking.BookingCreated;
import com.courtbooking.booking.BookingExpired;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import com.courtbooking.payment.RefundReason;
import com.courtbooking.shared.ApiException;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Every change of status goes through here: it checks the change is allowed, saves it and
 * publishes its event, all in the transaction of the caller. The caller holds the lock of
 * the row, and also the lock of the court when the change makes a booking occupy it.
 */
@Component
@Transactional(propagation = Propagation.MANDATORY)
public class BookingLifecycle {

    private final BookingStore store;
    private final ClubDays days;
    private final Payments payments;
    private final ApplicationEventPublisher events;

    BookingLifecycle(BookingStore store, ClubDays days, Payments payments, ApplicationEventPublisher events) {
        this.store = store;
        this.days = days;
        this.payments = payments;
        this.events = events;
    }

    /** A new hold has no earlier status; this only tells the others about it. */
    void created(NewBooking booking) {
        events.publishEvent(new BookingCreated(booking.id(), booking.clubId(), booking.courtId(),
                days.of(booking.clubId(), booking.startsAt())));
    }

    /** A manual booking or block starts confirmed; tell realtime and other listeners. */
    public void createdConfirmed(UUID bookingId, UUID clubId, UUID courtId, Instant startsAt) {
        events.publishEvent(new BookingConfirmed(bookingId, clubId, courtId, days.of(clubId, startsAt)));
    }

    void confirm(BookingRow booking) {
        change(booking, BookingStatus.CONFIRMED, null);
        events.publishEvent(new BookingConfirmed(booking.id(), booking.clubId(), booking.courtId(),
                days.of(booking.clubId(), booking.startsAt())));
    }

    void expire(BookingRow booking) {
        change(booking, BookingStatus.EXPIRED, null);
        events.publishEvent(new BookingExpired(booking.id(), booking.clubId(), booking.courtId(),
                days.of(booking.clubId(), booking.startsAt())));
    }

    /** Frees the holds that ran out and are in the way. Needs the lock of the court. */
    public void expireRunOutHolds(UUID courtId, Instant from, Instant to) {
        store.lockRunOutHolds(courtId, from, to).forEach(this::expire);
    }

    /** The cancellation and its refund are saved together or not at all. */
    public void cancel(BookingRow booking, CancelledBy by, boolean refund) {
        change(booking, BookingStatus.CANCELLED, by);
        boolean refunded = false;
        if (refund) {
            payments.requestFullRefund(booking.id(), by == CancelledBy.CLUB
                    ? RefundReason.CLUB_CANCELLED : RefundReason.CUSTOMER_CANCELLED);
            // False when nothing had been paid.
            refunded = payments.ofBooking(booking.id()).flatMap(PaymentView::refund).isPresent();
        }
        events.publishEvent(new BookingCancelled(booking.id(), booking.clubId(), booking.courtId(),
                days.of(booking.clubId(), booking.startsAt()), by, refunded));
    }

    public void complete(BookingRow booking) {
        change(booking, BookingStatus.COMPLETED, null);
    }

    public void markNoShow(BookingRow booking) {
        change(booking, BookingStatus.NO_SHOW, null);
    }

    private void change(BookingRow booking, BookingStatus to, @Nullable CancelledBy cancelledBy) {
        if (!BookingStatuses.allows(booking.status(), to)) {
            throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
        }
        store.changeStatus(booking.id(), booking.status(), to, cancelledBy);
    }
}
