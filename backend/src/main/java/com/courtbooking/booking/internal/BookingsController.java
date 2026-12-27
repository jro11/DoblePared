package com.courtbooking.booking.internal;

import com.courtbooking.api.BookingsApi;
import com.courtbooking.api.model.Booking;
import com.courtbooking.api.model.BookingClub;
import com.courtbooking.api.model.BookingCreated;
import com.courtbooking.api.model.BookingLinkRequest;
import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.CreateBookingRequest;
import com.courtbooking.api.model.Refund;
import com.courtbooking.api.model.RefundStatus;
import com.courtbooking.club.ClubInfo;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.RefundView;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class BookingsController implements BookingsApi {

    private final OnlineBookings onlineBookings;
    private final PlayerBookings playerBookings;

    BookingsController(OnlineBookings onlineBookings, PlayerBookings playerBookings) {
        this.onlineBookings = onlineBookings;
        this.playerBookings = playerBookings;
    }

    @Override
    public ResponseEntity<BookingCreated> createBooking(String slug, UUID idempotencyKey,
            CreateBookingRequest request) {
        OnlineBookings.Held held = onlineBookings.create(new OnlineBookings.Request(slug, idempotencyKey,
                request.getCourtId(), request.getStartsAt().toInstant(), request.getCustomer().getName(),
                request.getCustomer().getEmail(), request.getCustomer().getPhone(), request.getLocale().getValue()));
        return ResponseEntity.status(HttpStatus.CREATED).body(new BookingCreated(held.reference(),
                held.manageToken(), held.checkoutUrl(), utc(held.holdExpiresAt())));
    }

    @Override
    public ResponseEntity<Booking> getBooking(String reference, @Nullable String manageToken) {
        return ResponseEntity.ok(toBooking(playerBookings.get(reference, manageToken)));
    }

    @Override
    public ResponseEntity<Booking> cancelBooking(String reference, @Nullable String manageToken, Boolean unpaidOnly) {
        return ResponseEntity.ok(toBooking(playerBookings.cancel(reference, manageToken,
                Boolean.TRUE.equals(unpaidOnly))));
    }

    @Override
    public ResponseEntity<Void> resendBookingLink(BookingLinkRequest request) {
        playerBookings.resendLink(request.getReference(), request.getEmail());
        return ResponseEntity.noContent().build();
    }

    private static Booking toBooking(PlayerBookings.Details details) {
        BookingRow row = details.booking();
        ClubInfo club = details.club();
        Booking booking = new Booking(row.reference(), row.status(),
                new BookingClub(club.id(), club.slug(), club.name(), club.address(), club.city(),
                        club.phone(), club.zone().getId()),
                ApiModels.court(details.court()), utc(row.startsAt()), utc(row.endsAt()), row.customerName(),
                row.priceCents(), row.depositCents(), utc(details.refundableUntil()), details.canCancel());
        if (row.status() == BookingStatus.PENDING_PAYMENT) {
            booking.setCheckoutUrl(details.payment().map(PaymentView::checkoutUrl).orElse(null));
            booking.setHoldExpiresAt(row.holdExpiresAt() == null ? null : utc(row.holdExpiresAt()));
        }
        details.payment().flatMap(PaymentView::refund).ifPresent(refund -> booking.setRefund(toRefund(refund)));
        if (row.cancelledBy() != null) {
            booking.setCancelledBy(Booking.CancelledByEnum.fromValue(row.cancelledBy().name()));
        }
        return booking;
    }

    private static Refund toRefund(RefundView view) {
        Refund refund = new Refund(view.amountCents(), view.status());
        if (view.status() == RefundStatus.SUCCEEDED) {
            view.completedAt().ifPresent(completedAt -> refund.setCompletedAt(utc(completedAt)));
        }
        return refund;
    }

    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
