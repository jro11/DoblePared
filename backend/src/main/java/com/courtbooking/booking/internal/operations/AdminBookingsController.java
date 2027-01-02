package com.courtbooking.booking.internal.operations;

import com.courtbooking.api.AdminBookingsApi;
import com.courtbooking.api.model.AdminBooking;
import com.courtbooking.api.model.AdminBookingPage;
import com.courtbooking.api.model.AdminCourt;
import com.courtbooking.api.model.Agenda;
import com.courtbooking.api.model.BookingKind;
import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.CancelByClubRequest;
import com.courtbooking.api.model.ManualBookingRequest;
import com.courtbooking.api.model.Refund;
import com.courtbooking.api.model.RefundStatus;
import com.courtbooking.api.model.UpdateBookingRequest;
import com.courtbooking.booking.internal.ApiModels;
import com.courtbooking.booking.internal.BookingRow;
import com.courtbooking.booking.internal.operations.AdminBookings.AgendaView;
import com.courtbooking.booking.internal.operations.AdminBookings.BookingDetail;
import com.courtbooking.booking.internal.operations.AdminBookings.CreateCommand;
import com.courtbooking.booking.internal.operations.AdminBookings.SearchResult;
import com.courtbooking.booking.internal.operations.AdminBookings.UpdateCommand;
import com.courtbooking.club.CourtInfo;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.RefundView;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

/** The operations of the {@code admin-bookings} tag. It maps and delegates, nothing else. */
@RestController
class AdminBookingsController implements AdminBookingsApi {

    private final AdminBookings adminBookings;

    AdminBookingsController(AdminBookings adminBookings) {
        this.adminBookings = adminBookings;
    }

    @Override
    public ResponseEntity<Agenda> adminGetAgenda(UUID clubId, LocalDate date) {
        AgendaView view = adminBookings.getAgenda(clubId, date);
        return ResponseEntity.ok(new Agenda(
                view.date(),
                view.opensMinute(),
                view.closesMinute(),
                view.courts().stream().map(AdminBookingsController::toAdminCourt).toList(),
                view.bookings().stream().map(AdminBookingsController::toAdminBooking).toList()));
    }

    @Override
    public ResponseEntity<AdminBookingPage> adminListBookings(UUID clubId, @Nullable String q,
            @Nullable LocalDate from, @Nullable LocalDate to, @Nullable List<BookingStatus> status,
            @Nullable UUID courtId, Integer page, Integer size) {
        SearchResult result = adminBookings.listBookings(clubId, q, from, to, status, courtId, page, size);
        return ResponseEntity.ok(new AdminBookingPage(
                result.items().stream().map(AdminBookingsController::toAdminBooking).toList(),
                result.page(),
                result.size(),
                result.totalItems()));
    }

    @Override
    public ResponseEntity<AdminBooking> adminCreateBooking(UUID clubId, ManualBookingRequest request) {
        BookingKind kind = BookingKind.fromValue(request.getKind().getValue());
        BookingDetail created = adminBookings.createBooking(clubId, new CreateCommand(
                kind,
                request.getCourtId(),
                request.getStartsAt().toInstant(),
                request.getEndsAt().toInstant(),
                request.getCustomerName(),
                request.getCustomerPhone(),
                request.getNotes(),
                request.getPriceCents()));
        return ResponseEntity.status(HttpStatus.CREATED).body(toAdminBooking(created));
    }

    @Override
    public ResponseEntity<AdminBooking> adminGetBooking(UUID clubId, UUID bookingId) {
        return ResponseEntity.ok(toAdminBooking(adminBookings.getBooking(clubId, bookingId)));
    }

    @Override
    public ResponseEntity<AdminBooking> adminUpdateBooking(UUID clubId, UUID bookingId, UpdateBookingRequest request) {
        BookingStatus status = request.getStatus() == null
                ? null
                : BookingStatus.fromValue(request.getStatus().getValue());
        BookingDetail updated = adminBookings.updateBooking(clubId, bookingId,
                new UpdateCommand(status, request.getBalancePaid(), request.getNotes()));
        return ResponseEntity.ok(toAdminBooking(updated));
    }

    @Override
    public ResponseEntity<AdminBooking> adminCancelBooking(UUID clubId, UUID bookingId, CancelByClubRequest request) {
        BookingDetail cancelled = adminBookings.cancelBooking(clubId, bookingId, request.getReason());
        return ResponseEntity.ok(toAdminBooking(cancelled));
    }

    private static AdminCourt toAdminCourt(CourtInfo court) {
        return new AdminCourt(court.id(), court.name(), court.sport(), court.indoor(),
                AdminCourt.SlotMinutesEnum.fromValue(court.slotMinutes()), court.active(), court.displayOrder());
    }

    private static AdminBooking toAdminBooking(BookingDetail detail) {
        BookingRow row = detail.booking();
        AdminBooking booking = new AdminBooking(
                row.id(),
                row.reference(),
                row.kind(),
                row.status(),
                ApiModels.court(detail.court()),
                utc(row.startsAt()),
                utc(row.endsAt()),
                row.userId() != null,
                row.priceCents(),
                row.depositCents(),
                utc(row.createdAt()));
        booking.setCustomerName(row.customerName());
        booking.setCustomerEmail(row.customerEmail());
        booking.setCustomerPhone(row.customerPhone());
        booking.setBalancePaidAt(row.balancePaidAt() == null ? null : utc(row.balancePaidAt()));
        booking.setNotes(row.notes());
        booking.setSeriesId(row.seriesId());
        if (row.status() == BookingStatus.PENDING_PAYMENT && row.holdExpiresAt() != null) {
            booking.setHoldExpiresAt(utc(row.holdExpiresAt()));
        }
        if (row.cancelledBy() != null) {
            booking.setCancelledBy(AdminBooking.CancelledByEnum.fromValue(row.cancelledBy().name()));
        }
        detail.payment().ifPresent(payment -> {
            booking.setPaymentStatus(payment.status());
            payment.refund().ifPresent(refund -> booking.setRefund(toRefund(refund)));
        });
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
