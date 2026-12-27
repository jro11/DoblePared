package com.courtbooking.booking.internal;

import com.courtbooking.api.model.BookingKind;
import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.club.ClubDirectory;
import com.courtbooking.club.ClubInfo;
import com.courtbooking.club.CourtInfo;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import com.courtbooking.shared.ApiException;
import com.courtbooking.shared.ClientIp;
import com.courtbooking.shared.Ids;
import com.courtbooking.shared.Outbox;
import com.courtbooking.shared.OutboxMessage;
import com.courtbooking.shared.SignedInUser;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** What a player does with a booking they already made. */
@Service
class PlayerBookings {

    record Details(BookingRow booking, ClubInfo club, CourtInfo court, Optional<PaymentView> payment,
                   Instant refundableUntil, boolean canCancel) {
    }

    private static final Logger log = LoggerFactory.getLogger(PlayerBookings.class);

    /** Spec 03: the guest manage link expires 30 days after the end of the match. */
    private static final Duration LINK_VALIDITY = Duration.ofDays(30);

    private final BookingStore store;
    private final BookingLifecycle lifecycle;
    private final ClubDirectory directory;
    private final Payments payments;
    private final ManageTokens tokens;
    private final Outbox outbox;
    private final SignedInUser signedInUser;
    private final ClientIp clientIp;
    private final BookingLinkRateLimiter linkRateLimiter;
    private final Clock clock;
    private final TransactionTemplate transaction;

    PlayerBookings(BookingStore store, BookingLifecycle lifecycle, ClubDirectory directory, Payments payments,
            ManageTokens tokens, Outbox outbox, SignedInUser signedInUser, ClientIp clientIp,
            BookingLinkRateLimiter linkRateLimiter, Clock clock, PlatformTransactionManager transactionManager) {
        this.store = store;
        this.lifecycle = lifecycle;
        this.directory = directory;
        this.payments = payments;
        this.tokens = tokens;
        this.outbox = outbox;
        this.signedInUser = signedInUser;
        this.clientIp = clientIp;
        this.linkRateLimiter = linkRateLimiter;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    /** Not transactional: checking the payment asks the provider. */
    Details get(String reference, @Nullable String token) {
        BookingRow booking = authorized(reference, token);
        if (paymentIsOpen(booking)) {
            checkPayment(booking);
            booking = store.find(booking.id()).orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        }
        return details(booking);
    }

    Details cancel(String reference, @Nullable String token, boolean unpaidOnly) {
        BookingRow found = authorized(reference, token);
        transaction.executeWithoutResult(status -> {
            BookingRow booking = store.lock(found.id()).orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
            if (booking.status() == BookingStatus.CANCELLED) {
                return;
            }
            if (booking.status() == BookingStatus.PENDING_PAYMENT) {
                lifecycle.cancel(booking, CancelledBy.CUSTOMER, false);
                return;
            }
            if (unpaidOnly) {
                throw new ApiException(ErrorCode.CANCELLATION_NOT_ALLOWED);
            }
            Instant now = clock.instant();
            if (booking.status() != BookingStatus.CONFIRMED || !booking.startsAt().isAfter(now)) {
                throw new ApiException(ErrorCode.CANCELLATION_NOT_ALLOWED);
            }
            Instant refundableUntil = BookingPolicies.refundableUntil(booking, directory.byId(booking.clubId()));
            lifecycle.cancel(booking, CancelledBy.CUSTOMER, !now.isAfter(refundableUntil));
        });
        return details(store.find(found.id()).orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND)));
    }

    /** Says nothing about whether the reference and the email matched. */
    void resendLink(String reference, String email) {
        linkRateLimiter.consumeIp(clientIp.current());
        if (email.indexOf('\0') >= 0) {
            return;
        }
        transaction.executeWithoutResult(status -> store.findByReferenceAndEmail(reference, email.strip())
                .filter(booking -> booking.kind() != BookingKind.BLOCK)
                .filter(booking -> !isLinkExpired(booking))
                .filter(booking -> linkRateLimiter.tryConsumeBooking(booking.id()))
                .ifPresent(booking -> outbox.enqueue(new OutboxMessage("booking-link", booking.customerEmail(),
                        booking.locale(), "booking-link:" + Ids.next(), clock.instant(),
                        Map.of("bookingId", booking.id().toString())))));
    }

    /** A wrong or expired token looks exactly like a reference that does not exist. */
    private BookingRow authorized(String reference, @Nullable String token) {
        return store.findByReference(reference)
                .filter(booking -> booking.kind() != BookingKind.BLOCK)
                .filter(booking -> (!isLinkExpired(booking) && tokens.matches(booking.id(), token))
                        || isOwner(booking))
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
    }

    private boolean isLinkExpired(BookingRow booking) {
        return clock.instant().isAfter(booking.endsAt().plus(LINK_VALIDITY));
    }

    private boolean isOwner(BookingRow booking) {
        return booking.userId() != null && signedInUser.id().filter(booking.userId()::equals).isPresent();
    }

    private boolean paymentIsOpen(BookingRow booking) {
        return (booking.status() == BookingStatus.PENDING_PAYMENT
                || booking.status() == BookingStatus.EXPIRED
                || (booking.status() == BookingStatus.CANCELLED && booking.neverConfirmed()))
                && payments.ofBooking(booking.id())
                        .filter(payment -> payment.status() == PaymentStatus.CREATED)
                        .isPresent();
    }

    /** So the confirmation does not depend on the notification of the provider arriving. */
    private void checkPayment(BookingRow booking) {
        try {
            payments.checkIfStale(booking.id());
        } catch (ApiException exception) {
            // The booking can still be shown as it is; the reconciliation job asks again.
            log.warn("Could not check the payment of booking {}: {}", booking.id(), exception.getMessage());
        } catch (RuntimeException failure) {
            log.error("Could not check the payment of booking {}", booking.id(), failure);
        }
    }

    private Details details(BookingRow booking) {
        ClubInfo club = directory.byId(booking.clubId());
        CourtInfo court = directory.courts(club.id(), true).stream()
                .filter(candidate -> candidate.id().equals(booking.courtId()))
                .findFirst()
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        boolean canCancel = booking.status() == BookingStatus.PENDING_PAYMENT
                || (booking.status() == BookingStatus.CONFIRMED && booking.startsAt().isAfter(clock.instant()));
        return new Details(booking, club, court, payments.ofBooking(booking.id()),
                BookingPolicies.refundableUntil(booking, club), canCancel);
    }
}
