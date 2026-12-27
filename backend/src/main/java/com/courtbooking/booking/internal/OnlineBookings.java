package com.courtbooking.booking.internal;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.PlayerTerms;
import com.courtbooking.booking.internal.terms.PlayerTermsCalculator;
import com.courtbooking.club.ClubDirectory;
import com.courtbooking.club.ClubInfo;
import com.courtbooking.club.CourtInfo;
import com.courtbooking.club.PricedSlot;
import com.courtbooking.club.SlotCatalog;
import com.courtbooking.payment.CheckoutDetails;
import com.courtbooking.payment.NewPayment;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import com.courtbooking.shared.ApiException;
import com.courtbooking.shared.ClientIp;
import com.courtbooking.shared.CourtLock;
import com.courtbooking.shared.Ids;
import com.courtbooking.shared.SignedInUser;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Creating a booking (spec 03): transaction A holds the slot, the payment provider is asked
 * outside any transaction, and transaction B gives the slot back if there is no checkout.
 *
 * <p>This class is deliberately not transactional: it never keeps a database connection
 * while it talks to the provider or waits for another request.
 */
@Service
class OnlineBookings {

    record Request(String slug, UUID idempotencyKey, UUID courtId, Instant startsAt, String name, String email,
                   String phone, String locale) {

        @Override
        public String toString() {
            return "Request[slug=" + slug + ", courtId=" + courtId + ", startsAt=" + startsAt + "]";
        }
    }

    record Held(String reference, String manageToken, String checkoutUrl, Instant holdExpiresAt) {
    }

    /** Transaction A either held the slot or found that this key already did. */
    private record Hold(@Nullable NewBooking booking, @Nullable UUID paymentId,
                        BookingStore.@Nullable SameKey earlier) {

        static Hold earlier(BookingStore.SameKey earlier) {
            return new Hold(null, null, earlier);
        }
    }

    private static final Logger log = LoggerFactory.getLogger(OnlineBookings.class);

    /** No I, O, 0 or 1: a reference is read aloud at the club. */
    private static final String REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int REFERENCE_LENGTH = 8;

    private static final Duration LONGEST_WAIT_FOR_CHECKOUT = Duration.ofSeconds(30);
    private static final Duration BETWEEN_LOOKS = Duration.ofMillis(200);

    private final ClubDirectory directory;
    private final SlotCatalog catalog;
    private final PlayerTermsCalculator terms;
    private final BookingStore store;
    private final BookingLifecycle lifecycle;
    private final CourtLock courtLock;
    private final Payments payments;
    private final CheckoutTitles titles;
    private final ManageTokens tokens;
    private final SignedInUser signedInUser;
    private final ClientIp clientIp;
    private final BookingRateLimiter rateLimiter;
    private final Clock clock;
    private final TransactionTemplate transaction;
    private final SecureRandom random = new SecureRandom();

    OnlineBookings(ClubDirectory directory, SlotCatalog catalog, PlayerTermsCalculator terms, BookingStore store,
            BookingLifecycle lifecycle, CourtLock courtLock, Payments payments, CheckoutTitles titles,
            ManageTokens tokens, SignedInUser signedInUser, ClientIp clientIp, BookingRateLimiter rateLimiter,
            Clock clock, PlatformTransactionManager transactionManager) {
        this.directory = directory;
        this.catalog = catalog;
        this.terms = terms;
        this.store = store;
        this.lifecycle = lifecycle;
        this.courtLock = courtLock;
        this.payments = payments;
        this.titles = titles;
        this.tokens = tokens;
        this.signedInUser = signedInUser;
        this.clientIp = clientIp;
        this.rateLimiter = rateLimiter;
        this.clock = clock;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    Held create(Request request) {
        NewBooking.Customer customer = customer(request);
        ClubInfo club = directory.bySlug(request.slug());
        if (!Dates.holds(request.startsAt().atZone(club.zone()).getYear())) {
            throw new ApiException(ErrorCode.SLOT_NOT_BOOKABLE);
        }
        // A repeated key gets the first answer even if the slot could not be booked any more,
        // and neither counts as an attempt nor is stopped by any booking limit (spec 11).
        Optional<BookingStore.SameKey> earlier = earlier(request, club, customer);
        if (earlier.isPresent()) {
            return answerAgain(club, earlier.get());
        }
        CourtInfo court = court(club, request.courtId());
        PricedSlot slot = bookableSlot(club, court, request.startsAt());
        String ip = clientIp.current();

        Hold hold = transaction.execute(status -> hold(request, club, slot, customer, ip));
        if (hold.earlier() != null) {
            return answerAgain(club, hold.earlier());
        }
        return checkout(club, court, hold.booking(), hold.paymentId());
    }

    /**
     * Transaction A.
     *
     * <p>Locks are always acquired in strict order: email advisory lock, court row lock, then
     * booking row locks. No lock is held while waiting for the payment provider.
     */
    private Hold hold(Request request, ClubInfo club, PricedSlot slot, NewBooking.Customer customer, String ip) {
        Optional<BookingStore.SameKey> earlier = earlier(request, club, customer);
        if (earlier.isPresent()) {
            return Hold.earlier(earlier.get());
        }
        store.lockEmail(customer.email());
        // A request with the same key and email may have finished while this one waited for the lock.
        earlier = earlier(request, club, customer);
        if (earlier.isPresent()) {
            return Hold.earlier(earlier.get());
        }
        courtLock.acquire(slot.courtId());
        // A request with the same key on this court may have finished while this one waited for the lock.
        earlier = earlier(request, club, customer);
        if (earlier.isPresent()) {
            return Hold.earlier(earlier.get());
        }
        // As precise as the database, so a repeated request answers with the same moment.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        rateLimiter.consumeAttempt(ip);
        if (store.countLiveHoldsByEmail(customer.email(), now) >= rateLimiter.maxLiveHoldsPerEmail()) {
            throw new ApiException(ErrorCode.RATE_LIMITED);
        }
        UUID bookingId = Ids.next();
        Instant holdExpiresAt = now.plus(holdOf(club));
        rateLimiter.acquireHold(ip, bookingId, holdExpiresAt);
        releaseOnRollback(bookingId);

        lifecycle.expireRunOutHolds(slot.courtId(), slot.startsAt(), slot.endsAt());

        Optional<UUID> userId = signedInUser.id();
        PlayerTerms player = terms.of(club.policy(), userId);
        NewBooking booking = new NewBooking(bookingId, reference(), club.id(), slot.courtId(),
                userId.orElse(null), slot.startsAt(), slot.endsAt(), customer, slot.priceCents(),
                catalog.deposit(slot.priceCents(), player.depositPercent()), now,
                holdExpiresAt, BookingPolicies.deadline(slot.startsAt(), club),
                request.idempotencyKey());
        // A slot that is taken fails here with booking_no_overlap, which becomes SLOT_TAKEN.
        if (!store.insert(booking)) {
            // The key was just used for another court, whose lock this request does not hold.
            throw new ApiException(ErrorCode.CONFLICT);
        }
        UUID paymentId = payments.open(
                new NewPayment(booking.id(), club.id(), booking.depositCents(), club.currency()));
        lifecycle.created(booking);
        return new Hold(booking, paymentId, null);
    }

    private void releaseOnRollback(UUID bookingId) {
        try {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    if (status != STATUS_COMMITTED) {
                        rateLimiter.releaseHold(bookingId);
                    }
                }
            });
        } catch (RuntimeException failure) {
            rateLimiter.releaseHold(bookingId);
            throw failure;
        }
    }

    /** Outside any transaction. */
    private Held checkout(ClubInfo club, CourtInfo court, NewBooking booking, UUID paymentId) {
        String url;
        try {
            url = payments.checkout(paymentId, new CheckoutDetails(
                    titles.of(booking.customer().locale(), court.name(),
                            booking.startsAt().atZone(club.zone())),
                    booking.customer().email().toLowerCase(Locale.ROOT),
                    Duration.between(clock.instant(), booking.holdExpiresAt()),
                    booking.reference())).url();
        } catch (RuntimeException failure) {
            if (failure instanceof ApiException) {
                log.warn("No checkout for booking {}: {}", booking.id(), failure.getMessage());
            } else {
                log.error("No checkout for booking {}", booking.id(), failure);
            }
            release(booking.id());
            throw new ApiException(ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE);
        }
        return new Held(booking.reference(), tokens.of(booking.id()), url, booking.holdExpiresAt());
    }

    /** Transaction B after a failure: the slot is free again at once. */
    private void release(UUID bookingId) {
        transaction.executeWithoutResult(status -> store.lock(bookingId)
                .filter(booking -> booking.status() == BookingStatus.PENDING_PAYMENT)
                .ifPresent(lifecycle::expire));
    }

    /**
     * The answer of the first request with this key, while it is still useful: the booking was
     * confirmed, or its hold is still valid. If the first request is still with the provider,
     * waits for it, holding no database connection between one look and the next.
     */
    private Held answerAgain(ClubInfo club, BookingStore.SameKey earlier) {
        if (!earlier.sameRequest()) {
            throw new ApiException(ErrorCode.CONFLICT);
        }
        UUID id = earlier.booking().id();
        Instant deadline = clock.instant().plus(LONGEST_WAIT_FOR_CHECKOUT);
        while (true) {
            // The booking first, the checkout second: the first request stores its checkout
            // before anything it does can change the booking.
            BookingRow booking = store.find(id).orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
            boolean pending = booking.status() == BookingStatus.PENDING_PAYMENT;
            // The payment may still get a checkout later, but nobody must pay for a dead booking.
            if (booking.neverConfirmed() && (!pending || booking.holdRanOut(clock.instant()))) {
                throw new ApiException(ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE);
            }
            Optional<String> url = payments.ofBooking(id).map(PaymentView::checkoutUrl);
            if (url.isPresent()) {
                // A confirmed booking has no hold any more; this is the one the first answer gave.
                Instant holdExpiresAt = booking.holdExpiresAt() != null
                        ? booking.holdExpiresAt()
                        : booking.createdAt().plus(holdOf(club));
                return new Held(booking.reference(), tokens.of(id), url.get(), holdExpiresAt);
            }
            if (!pending || !clock.instant().isBefore(deadline)) {
                throw new ApiException(ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE);
            }
            pause();
        }
    }

    private static Duration holdOf(ClubInfo club) {
        return Duration.ofMinutes(club.policy().holdMinutes());
    }

    private static void pause() {
        try {
            Thread.sleep(BETWEEN_LOOKS);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ApiException(ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE);
        }
    }

    private Optional<BookingStore.SameKey> earlier(Request request, ClubInfo club, NewBooking.Customer customer) {
        return store.findByIdempotencyKey(request.idempotencyKey(), club.id(), request.courtId(), request.startsAt(),
                customer);
    }

    private CourtInfo court(ClubInfo club, UUID courtId) {
        return directory.courts(club.id(), false).stream()
                .filter(court -> court.id().equals(courtId))
                .findFirst()
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
    }

    /** The slot that starts exactly then, if it can be booked by whoever is asking. */
    private PricedSlot bookableSlot(ClubInfo club, CourtInfo court, Instant startsAt) {
        LocalDate date = startsAt.atZone(club.zone()).toLocalDate();
        // A slot after midnight belongs to the day before.
        LocalDate day = date.minusDays(1);
        Optional<PricedSlot> slot = slotAt(club, day, court.id(), startsAt);
        if (slot.isEmpty()) {
            day = date;
            slot = slotAt(club, day, court.id(), startsAt);
        }
        if (slot.isEmpty() || !startsAt.isAfter(clock.instant())) {
            throw new ApiException(ErrorCode.SLOT_NOT_BOOKABLE);
        }
        int windowDays = terms.of(club.policy(), signedInUser.id()).windowDays();
        if (day.isAfter(LocalDate.now(clock.withZone(club.zone())).plusDays(windowDays))) {
            throw new ApiException(ErrorCode.OUTSIDE_BOOKING_WINDOW);
        }
        return slot.get();
    }

    private Optional<PricedSlot> slotAt(ClubInfo club, LocalDate day, UUID courtId, Instant startsAt) {
        return catalog.slots(club.id(), day).stream()
                .filter(slot -> slot.courtId().equals(courtId) && slot.startsAt().equals(startsAt))
                .findFirst();
    }

    private static NewBooking.Customer customer(Request request) {
        String name = request.name().strip();
        String email = request.email().strip();
        String phone = request.phone().strip();
        // PostgreSQL does not store U+0000.
        if (name.length() < 2 || phone.length() < 6 || (name + email + phone).indexOf('\0') >= 0) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        return new NewBooking.Customer(name, email, phone, request.locale());
    }

    private String reference() {
        StringBuilder reference = new StringBuilder(REFERENCE_LENGTH);
        for (int i = 0; i < REFERENCE_LENGTH; i++) {
            reference.append(REFERENCE_ALPHABET.charAt(random.nextInt(REFERENCE_ALPHABET.length())));
        }
        return reference.toString();
    }
}
