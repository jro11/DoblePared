package com.courtbooking.booking.internal.operations;

import com.courtbooking.api.model.BookingKind;
import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.CancelledBy;
import com.courtbooking.booking.internal.BookingLifecycle;
import com.courtbooking.booking.internal.BookingRow;
import com.courtbooking.booking.internal.BookingStatuses;
import com.courtbooking.booking.internal.BookingStore;
import com.courtbooking.booking.internal.Dates;
import com.courtbooking.club.ClubDirectory;
import com.courtbooking.club.ClubInfo;
import com.courtbooking.club.CourtInfo;
import com.courtbooking.club.OpeningWindow;
import com.courtbooking.club.SlotCatalog;
import com.courtbooking.identity.ClubAccess;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.Payments;
import com.courtbooking.shared.ApiException;
import com.courtbooking.shared.AuditLog;
import com.courtbooking.shared.CourtLock;
import com.courtbooking.shared.Ids;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Club operations for the agenda, search, manual bookings, blocks, updates and club cancellations (spec 06). */
@Service
class AdminBookings {

    record AgendaView(LocalDate date, @Nullable Integer opensMinute, @Nullable Integer closesMinute,
                      List<CourtInfo> courts, List<BookingDetail> bookings) {
    }

    record BookingDetail(BookingRow booking, CourtInfo court, Optional<PaymentView> payment) {
    }

    record SearchResult(List<BookingDetail> items, int page, int size, long totalItems) {
    }

    record CreateCommand(BookingKind kind, UUID courtId, Instant startsAt, Instant endsAt,
                         @Nullable String customerName, @Nullable String customerPhone,
                         @Nullable String notes, @Nullable Long priceCents) {
    }

    record UpdateCommand(@Nullable BookingStatus status, @Nullable Boolean balancePaid, @Nullable String notes) {
    }

    private static final String REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int REFERENCE_LENGTH = 8;
    private static final Duration MIN_DURATION = Duration.ofMinutes(30);
    private static final Duration MAX_MANUAL_DURATION = Duration.ofHours(6);
    private static final Duration MAX_BLOCK_DURATION = Duration.ofHours(24);
    private static final Duration CORRECTION_WINDOW = Duration.ofDays(7);
    private static final Set<BookingStatus> BALANCE_PAID_STATUSES =
            Set.of(BookingStatus.CONFIRMED, BookingStatus.COMPLETED, BookingStatus.NO_SHOW);
    private static final long MAX_PRICE_CENTS = 10_000_000_000L;
    private static final int MINUTES_PER_DAY = 1440;

    private final ClubAccess clubAccess;
    private final ClubDirectory directory;
    private final SlotCatalog catalog;
    private final BookingStore store;
    private final BookingLifecycle lifecycle;
    private final CourtLock courtLock;
    private final Payments payments;
    private final AuditLog auditLog;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    AdminBookings(ClubAccess clubAccess, ClubDirectory directory, SlotCatalog catalog, BookingStore store,
            BookingLifecycle lifecycle, CourtLock courtLock, Payments payments, AuditLog auditLog, Clock clock) {
        this.clubAccess = clubAccess;
        this.directory = directory;
        this.catalog = catalog;
        this.store = store;
        this.lifecycle = lifecycle;
        this.courtLock = courtLock;
        this.payments = payments;
        this.auditLog = auditLog;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    AgendaView getAgenda(UUID clubId, LocalDate date) {
        clubAccess.require(clubId, ClubRole.STAFF);
        if (!Dates.holds(date)) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        ClubInfo club = directory.byId(clubId);
        Optional<OpeningWindow> todayHours = catalog.openingHours(clubId, date);
        LocalDate previousDay = date.minusDays(1);
        Optional<OpeningWindow> previousHours = Dates.holds(previousDay)
                ? catalog.openingHours(clubId, previousDay)
                : Optional.empty();

        int prevAfterMidnight = previousHours
                .map(hours -> Math.max(0, hours.closesMinute() - MINUTES_PER_DAY))
                .orElse(0);
        int startMinute = todayHours
                .map(hours -> Math.min(hours.opensMinute(), prevAfterMidnight))
                .orElse(prevAfterMidnight);
        int endMinute = todayHours
                .map(hours -> Math.max(MINUTES_PER_DAY, hours.closesMinute()))
                .orElse(MINUTES_PER_DAY);

        Instant from = date.atStartOfDay().plusMinutes(startMinute).atZone(club.zone()).toInstant();
        Instant to = date.atStartOfDay().plusMinutes(endMinute).atZone(club.zone()).toInstant();

        List<BookingRow> rows = store.agendaBookings(clubId, from, to, clock.instant());
        List<CourtInfo> allCourts = directory.courts(clubId, true);
        Set<UUID> bookedCourts = rows.stream().map(BookingRow::courtId).collect(Collectors.toSet());
        List<CourtInfo> agendaCourts = allCourts.stream()
                .filter(court -> court.active() || bookedCourts.contains(court.id()))
                .toList();
        Map<UUID, CourtInfo> courtsById = indexCourts(allCourts);

        List<BookingDetail> bookings = rows.stream()
                .map(row -> toDetail(row, courtsById))
                .toList();
        return new AgendaView(
                date,
                todayHours.map(OpeningWindow::opensMinute).orElse(null),
                todayHours.map(OpeningWindow::closesMinute).orElse(null),
                agendaCourts,
                bookings);
    }

    @Transactional(readOnly = true)
    SearchResult listBookings(UUID clubId, @Nullable String query, @Nullable LocalDate from, @Nullable LocalDate to,
            @Nullable List<BookingStatus> statuses, @Nullable UUID courtId, int page, int size) {
        clubAccess.require(clubId, ClubRole.STAFF);
        if ((from != null && !Dates.holds(from))
                || (to != null && (!Dates.holds(to) || !Dates.holds(to.plusDays(1))))
                || (from != null && to != null && to.isBefore(from))
                || page < 0 || size < 1 || size > 100
                || (query != null && query.indexOf('\0') >= 0)) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        String normalizedQuery = query == null || query.isBlank() ? null : query.strip();
        ClubInfo club = directory.byId(clubId);
        Instant fromInstant = from == null ? null : from.atStartOfDay(club.zone()).toInstant();
        Instant toInstant = to == null ? null : to.plusDays(1).atStartOfDay(club.zone()).toInstant();

        BookingStore.BookingPage found = store.search(clubId, normalizedQuery, fromInstant, toInstant,
                statuses, courtId, page, size);
        Map<UUID, CourtInfo> courtsById = indexCourts(directory.courts(clubId, true));
        List<BookingDetail> items = found.items().stream()
                .map(row -> toDetail(row, courtsById))
                .toList();
        return new SearchResult(items, page, size, found.totalItems());
    }

    @Transactional
    BookingDetail createBooking(UUID clubId, CreateCommand command) {
        clubAccess.require(clubId, ClubRole.STAFF);
        if (command.kind() != BookingKind.MANUAL && command.kind() != BookingKind.BLOCK) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        ClubInfo club = directory.byId(clubId);
        CourtInfo court = directory.courts(clubId, true).stream()
                .filter(candidate -> candidate.id().equals(command.courtId()))
                .findFirst()
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        if (!court.active()) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }

        validateRange(club, command.kind(), command.startsAt(), command.endsAt());
        String customerName = null;
        String customerPhone = null;
        String notes;
        long priceCents;
        if (command.kind() == BookingKind.MANUAL) {
            customerName = requireText(command.customerName(), 120);
            customerPhone = normalizeOptionalText(command.customerPhone(), 30);
            notes = normalizeOptionalText(command.notes(), 500);
            if (command.priceCents() != null) {
                if (command.priceCents() < 0 || command.priceCents() > MAX_PRICE_CENTS) {
                    throw new ApiException(ErrorCode.VALIDATION_FAILED);
                }
                priceCents = command.priceCents();
            } else {
                priceCents = catalog.price(court.id(), command.startsAt(), command.endsAt()).orElse(0L);
            }
        } else {
            if (command.priceCents() != null && command.priceCents() != 0L) {
                throw new ApiException(ErrorCode.VALIDATION_FAILED);
            }
            notes = requireText(command.notes(), 500);
            priceCents = 0L;
        }

        // Strict lock order: court first, booking rows second.
        courtLock.acquire(court.id());
        lifecycle.expireRunOutHolds(court.id(), command.startsAt(), command.endsAt());

        UUID bookingId = Ids.next();
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        store.insertManual(new BookingStore.ManualBooking(
                bookingId, reference(), clubId, court.id(), command.kind(), command.startsAt(), command.endsAt(),
                customerName, customerPhone, notes, priceCents, now));
        lifecycle.createdConfirmed(bookingId, clubId, court.id(), command.startsAt());

        auditLog.record(clubId, "booking.created", "booking", bookingId, Map.of(
                "kind", command.kind().name(),
                "courtId", court.id().toString(),
                "startsAt", command.startsAt().toString(),
                "endsAt", command.endsAt().toString(),
                "priceCents", priceCents));

        BookingRow created = store.find(bookingId, clubId).orElseThrow();
        return new BookingDetail(created, court, Optional.empty());
    }

    @Transactional(readOnly = true)
    BookingDetail getBooking(UUID clubId, UUID bookingId) {
        clubAccess.require(clubId, ClubRole.STAFF);
        BookingRow row = store.find(bookingId, clubId)
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        return toDetail(row, indexCourts(directory.courts(clubId, true)));
    }

    @Transactional
    BookingDetail updateBooking(UUID clubId, UUID bookingId, UpdateCommand command) {
        clubAccess.require(clubId, ClubRole.STAFF);
        if (command.status() == null && command.balancePaid() == null && command.notes() == null) {
            BookingRow booking = store.find(bookingId, clubId)
                    .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
            return toDetail(booking, indexCourts(directory.courts(clubId, true)));
        }

        String normalizedNotes = command.notes() == null ? null : normalizeOptionalText(command.notes(), 500);

        BookingRow booking = store.lock(bookingId, clubId)
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));

        if (booking.kind() == BookingKind.BLOCK && command.notes() != null && normalizedNotes == null) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }

        BookingStatus requestedStatus = command.status();
        if (requestedStatus != null) {
            applyStatusChange(booking, requestedStatus);
        }

        BookingStatus resultingStatus = requestedStatus != null ? requestedStatus : booking.status();
        boolean updateBalancePaid = command.balancePaid() != null;
        if (updateBalancePaid
                && (booking.kind() == BookingKind.BLOCK || !BALANCE_PAID_STATUSES.contains(resultingStatus))) {
            throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
        }

        Instant balancePaidAt = Boolean.TRUE.equals(command.balancePaid())
                ? (booking.balancePaidAt() != null ? booking.balancePaidAt() : clock.instant())
                : null;
        boolean updateNotes = command.notes() != null;
        if (updateBalancePaid || updateNotes) {
            store.updateDetails(bookingId, clubId, updateBalancePaid, balancePaidAt, updateNotes, normalizedNotes);
        }

        Map<String, Object> auditData = new LinkedHashMap<>();
        if (requestedStatus != null) {
            auditData.put("status", requestedStatus.name());
        }
        if (updateBalancePaid) {
            auditData.put("balancePaid", command.balancePaid());
        }
        if (updateNotes) {
            auditData.put("notesUpdated", true);
        }
        auditLog.record(clubId, "booking.updated", "booking", bookingId, auditData);

        BookingRow updated = store.find(bookingId, clubId).orElseThrow();
        return toDetail(updated, indexCourts(directory.courts(clubId, true)));
    }

    @Transactional
    BookingDetail cancelBooking(UUID clubId, UUID bookingId, @Nullable String reason) {
        clubAccess.require(clubId, ClubRole.STAFF);
        String normalizedReason = normalizeOptionalText(reason, 300);

        // Lock booking first; BookingLifecycle.cancel locks payment afterwards if paid.
        BookingRow booking = store.lock(bookingId, clubId)
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        lifecycle.cancel(booking, CancelledBy.CLUB, true);

        Map<String, Object> auditData = new LinkedHashMap<>();
        auditData.put("previousStatus", booking.status().name());
        if (normalizedReason != null) {
            auditData.put("reason", normalizedReason);
        }
        auditLog.record(clubId, "booking.cancelled", "booking", bookingId, auditData);

        BookingRow cancelled = store.find(bookingId, clubId).orElseThrow();
        return toDetail(cancelled, indexCourts(directory.courts(clubId, true)));
    }

    private void applyStatusChange(BookingRow booking, BookingStatus target) {
        if (target == BookingStatus.CONFIRMED) {
            if (booking.status() != BookingStatus.CONFIRMED) {
                throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
            }
            return;
        }
        if (booking.kind() == BookingKind.BLOCK) {
            throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
        }
        if (target == booking.status()) {
            return;
        }
        if (!BookingStatuses.allows(booking.status(), target)) {
            throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
        }
        Instant now = clock.instant();
        if (booking.status() == BookingStatus.CONFIRMED) {
            if (now.isBefore(booking.startsAt())) {
                throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
            }
        } else if (booking.status() == BookingStatus.COMPLETED || booking.status() == BookingStatus.NO_SHOW) {
            if (now.isAfter(booking.endsAt().plus(CORRECTION_WINDOW))) {
                throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
            }
        }
        switch (target) {
            case COMPLETED -> lifecycle.complete(booking);
            case NO_SHOW -> lifecycle.markNoShow(booking);
            default -> throw new ApiException(ErrorCode.INVALID_STATUS_TRANSITION);
        }
    }

    private BookingDetail toDetail(BookingRow row, Map<UUID, CourtInfo> courtsById) {
        CourtInfo court = courtsById.get(row.courtId());
        if (court == null) {
            throw new ApiException(ErrorCode.NOT_FOUND);
        }
        Optional<PaymentView> payment = row.kind() == BookingKind.ONLINE
                ? payments.ofBooking(row.id())
                : Optional.empty();
        return new BookingDetail(row, court, payment);
    }

    private static Map<UUID, CourtInfo> indexCourts(List<CourtInfo> courts) {
        return courts.stream().collect(Collectors.toMap(CourtInfo::id, Function.identity()));
    }

    private static void validateRange(ClubInfo club, BookingKind kind, Instant startsAt, Instant endsAt) {
        ZonedDateTime localStart = startsAt.atZone(club.zone());
        ZonedDateTime localEnd = endsAt.atZone(club.zone());
        if (!Dates.holds(localStart.getYear()) || !Dates.holds(localEnd.getYear())
                || !endsAt.isAfter(startsAt)
                || !isThirtyMinuteStep(localStart) || !isThirtyMinuteStep(localEnd)) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        Duration duration = Duration.between(startsAt, endsAt);
        Duration maxDuration = kind == BookingKind.BLOCK ? MAX_BLOCK_DURATION : MAX_MANUAL_DURATION;
        if (duration.compareTo(MIN_DURATION) < 0 || duration.compareTo(maxDuration) > 0) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
    }

    private static boolean isThirtyMinuteStep(ZonedDateTime moment) {
        return moment.getMinute() % 30 == 0 && moment.getSecond() == 0 && moment.getNano() == 0;
    }

    private static String requireText(@Nullable String value, int maxLength) {
        if (value == null || value.indexOf('\0') >= 0) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        String trimmed = value.strip();
        if (trimmed.isEmpty() || trimmed.length() > maxLength) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        return trimmed;
    }

    private static @Nullable String normalizeOptionalText(@Nullable String value, int maxLength) {
        if (value == null) {
            return null;
        }
        if (value.indexOf('\0') >= 0) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        String trimmed = value.strip();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (trimmed.length() > maxLength) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED);
        }
        return trimmed;
    }

    private String reference() {
        StringBuilder reference = new StringBuilder(REFERENCE_LENGTH);
        for (int i = 0; i < REFERENCE_LENGTH; i++) {
            reference.append(REFERENCE_ALPHABET.charAt(random.nextInt(REFERENCE_ALPHABET.length())));
        }
        return reference.toString();
    }
}
