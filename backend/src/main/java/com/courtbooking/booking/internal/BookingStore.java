package com.courtbooking.booking.internal;

import com.courtbooking.api.model.BookingKind;
import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.booking.CancelledBy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The SQL of the {@code booking} table. SQL and not entities, so every lock is visible
 * and a row is never read from a cache after waiting for one.
 */
@Component
class BookingStore {

    /** The statuses that occupy a court, as in the constraint {@code booking_no_overlap}. */
    private static final String OCCUPYING = "status IN ('PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW')";

    private static final String OVERLAPS =
            "tstzrange(starts_at, ends_at, '[)') && tstzrange(:from, :to, '[)')";

    private static final String COLUMNS = """
            id, reference, club_id, court_id, user_id, kind, status, starts_at, ends_at, customer_name,
            customer_email, customer_phone, locale, price_cents, deposit_cents, hold_expires_at,
            refundable_until, cancelled_by, created_at""";

    private static final String SELECT = "SELECT " + COLUMNS + " FROM booking ";

    /** The first answer to an idempotency key, and whether the new request is the same one. */
    record SameKey(BookingRow booking, boolean sameRequest) {
    }

    record Occupancy(UUID courtId, BookingStatus status, Instant startsAt, Instant endsAt,
                     @Nullable Instant holdExpiresAt) {
    }

    private final JdbcClient jdbc;
    private final Clock clock;

    BookingStore(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /**
     * Serializes online booking creation for the same normalized email across all courts and
     * clubs. Always acquired before {@link com.courtbooking.shared.CourtLock} and any booking
     * row lock, and released automatically when the transaction ends.
     */
    void lockEmail(String email) {
        jdbc.sql("SELECT 1 FROM pg_advisory_xact_lock(:key)")
                .param("key", emailLockKey(email))
                .query(Integer.class)
                .single();
    }

    /** Live holds for a normalized email across the whole installation at {@code now}. */
    long countLiveHoldsByEmail(String email, Instant now) {
        return jdbc.sql("""
                        SELECT count(*) FROM booking
                        WHERE customer_email = lower(:email)
                          AND status = 'PENDING_PAYMENT'
                          AND hold_expires_at > :now
                        """)
                .param("email", email.strip())
                .param("now", utc(now))
                .query(Long.class)
                .single();
    }

    Optional<BookingRow> find(UUID id) {
        return jdbc.sql(SELECT + "WHERE id = :id").param("id", id).query(BookingStore::row).optional();
    }

    /** Waits for whoever is changing the row, and returns it as it is after that. */
    Optional<BookingRow> lock(UUID id) {
        return jdbc.sql(SELECT + "WHERE id = :id FOR NO KEY UPDATE").param("id", id).query(BookingStore::row).optional();
    }

    Optional<BookingRow> findByReference(String reference) {
        return jdbc.sql(SELECT + "WHERE reference = :reference")
                .param("reference", reference)
                .query(BookingStore::row)
                .optional();
    }

    Optional<BookingRow> findByReferenceAndEmail(String reference, String email) {
        return jdbc.sql(SELECT + "WHERE reference = :reference AND customer_email = lower(:email)")
                .param("reference", reference)
                .param("email", email)
                .query(BookingStore::row)
                .optional();
    }

    Optional<SameKey> findByIdempotencyKey(UUID key, UUID clubId, UUID courtId, Instant startsAt,
            NewBooking.Customer customer) {
        return jdbc.sql("SELECT " + COLUMNS + """
                        , (club_id = :clubId AND court_id = :courtId AND starts_at = :startsAt
                           AND customer_name = :name AND customer_email = lower(:email)
                           AND customer_phone = :phone AND locale = :locale) AS same_request
                        FROM booking WHERE idempotency_key = :key
                        """)
                .param("key", key)
                .param("clubId", clubId)
                .param("courtId", courtId)
                .param("startsAt", utc(startsAt))
                .param("name", customer.name())
                .param("email", customer.email())
                .param("phone", customer.phone())
                .param("locale", customer.locale())
                .query((result, number) -> new SameKey(row(result, number), result.getBoolean("same_request")))
                .optional();
    }

    /**
     * Holds the slot. {@code false} if the idempotency key is taken; a slot that is taken
     * fails with the constraint {@code booking_no_overlap}.
     */
    boolean insert(NewBooking booking) {
        return jdbc.sql("""
                        INSERT INTO booking (id, reference, club_id, court_id, user_id, kind, status, starts_at,
                            ends_at, customer_name, customer_email, customer_phone, locale, price_cents,
                            deposit_cents, hold_expires_at, refundable_until, idempotency_key, created_at, updated_at)
                        VALUES (:id, :reference, :clubId, :courtId, :userId, 'ONLINE', 'PENDING_PAYMENT', :startsAt,
                            :endsAt, :name, lower(:email), :phone, :locale, :price, :deposit, :holdExpiresAt,
                            :refundableUntil, :key, :createdAt, :createdAt)
                        ON CONFLICT (idempotency_key) DO NOTHING
                        """)
                .param("id", booking.id())
                .param("reference", booking.reference())
                .param("clubId", booking.clubId())
                .param("courtId", booking.courtId())
                .param("userId", booking.userId())
                .param("startsAt", utc(booking.startsAt()))
                .param("endsAt", utc(booking.endsAt()))
                .param("name", booking.customer().name())
                .param("email", booking.customer().email())
                .param("phone", booking.customer().phone())
                .param("locale", booking.customer().locale())
                .param("price", booking.priceCents())
                .param("deposit", booking.depositCents())
                .param("holdExpiresAt", utc(booking.holdExpiresAt()))
                .param("refundableUntil", utc(booking.refundableUntil()))
                .param("key", booking.idempotencyKey())
                .param("createdAt", utc(booking.createdAt()))
                .update() == 1;
    }

    /** The row has to be locked by the caller. Only {@link BookingLifecycle} calls this. */
    void changeStatus(UUID id, BookingStatus from, BookingStatus to, @Nullable CancelledBy cancelledBy) {
        OffsetDateTime now = utc(clock.instant());
        int changed = jdbc.sql("""
                        UPDATE booking SET status = :to, cancelled_by = :cancelledBy, cancelled_at = :cancelledAt,
                            hold_expires_at = CASE WHEN :to = 'CONFIRMED' THEN NULL ELSE hold_expires_at END,
                            updated_at = :now, version = version + 1
                        WHERE id = :id AND status = :from
                        """)
                .param("id", id)
                .param("from", from.name())
                .param("to", to.name())
                .param("cancelledBy", cancelledBy == null ? null : cancelledBy.name())
                .param("cancelledAt", cancelledBy == null ? null : now)
                .param("now", now)
                .update();
        if (changed != 1) {
            throw new IllegalStateException("Booking " + id + " is not " + from + " any more");
        }
    }

    /** Holds of a court that ran out and are in the way of a range. */
    List<BookingRow> lockRunOutHolds(UUID courtId, Instant from, Instant to) {
        return jdbc.sql(SELECT + "WHERE court_id = :courtId AND status = 'PENDING_PAYMENT'"
                        + " AND hold_expires_at <= :now AND " + OVERLAPS + " ORDER BY id FOR NO KEY UPDATE")
                .param("courtId", courtId)
                .param("now", utc(clock.instant()))
                .param("from", utc(from))
                .param("to", utc(to))
                .query(BookingStore::row)
                .list();
    }

    /** A batch of holds that ran out, leaving out the ones somebody else is changing. */
    List<BookingRow> claimRunOutHolds(int limit) {
        return jdbc.sql(SELECT + """
                        WHERE status = 'PENDING_PAYMENT' AND hold_expires_at <= :now
                        ORDER BY hold_expires_at LIMIT :limit FOR NO KEY UPDATE SKIP LOCKED
                        """)
                .param("now", utc(clock.instant()))
                .param("limit", limit)
                .query(BookingStore::row)
                .list();
    }

    /** A batch of confirmed bookings that ended before a moment. Blocks are not bookings. */
    List<BookingRow> claimConfirmedEndedBefore(Instant moment, int limit) {
        return jdbc.sql(SELECT + """
                        WHERE status = 'CONFIRMED' AND kind <> 'BLOCK' AND ends_at <= :moment
                        ORDER BY ends_at LIMIT :limit FOR NO KEY UPDATE SKIP LOCKED
                        """)
                .param("moment", utc(moment))
                .param("limit", limit)
                .query(BookingStore::row)
                .list();
    }

    boolean isOccupied(UUID courtId, Instant from, Instant to) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM booking WHERE court_id = :courtId AND " + OCCUPYING
                        + " AND " + OVERLAPS + ")")
                .param("courtId", courtId)
                .param("from", utc(from))
                .param("to", utc(to))
                .query(Boolean.class)
                .single();
    }

    /** Everything that occupies any of the courts in a range, in one query. */
    List<Occupancy> occupancies(List<UUID> courtIds, Instant from, Instant to) {
        return jdbc.sql("SELECT court_id, status, starts_at, ends_at, hold_expires_at FROM booking"
                        + " WHERE court_id IN (:courtIds) AND " + OCCUPYING + " AND " + OVERLAPS)
                .param("courtIds", courtIds)
                .param("from", utc(from))
                .param("to", utc(to))
                .query((result, number) -> new Occupancy(
                        result.getObject("court_id", UUID.class),
                        BookingStatus.valueOf(result.getString("status")),
                        instant(result, "starts_at"),
                        instant(result, "ends_at"),
                        optionalInstant(result, "hold_expires_at")))
                .list();
    }

    private static BookingRow row(ResultSet result, int number) throws SQLException {
        String cancelledBy = result.getString("cancelled_by");
        return new BookingRow(
                result.getObject("id", UUID.class),
                result.getString("reference"),
                result.getObject("club_id", UUID.class),
                result.getObject("court_id", UUID.class),
                result.getObject("user_id", UUID.class),
                BookingKind.valueOf(result.getString("kind")),
                BookingStatus.valueOf(result.getString("status")),
                instant(result, "starts_at"),
                instant(result, "ends_at"),
                result.getString("customer_name"),
                result.getString("customer_email"),
                result.getString("customer_phone"),
                Locale.forLanguageTag(result.getString("locale")),
                result.getLong("price_cents"),
                result.getLong("deposit_cents"),
                optionalInstant(result, "hold_expires_at"),
                optionalInstant(result, "refundable_until"),
                cancelledBy == null ? null : CancelledBy.valueOf(cancelledBy),
                instant(result, "created_at"));
    }

    private static Instant instant(ResultSet result, String column) throws SQLException {
        return result.getObject(column, OffsetDateTime.class).toInstant();
    }

    private static @Nullable Instant optionalInstant(ResultSet result, String column) throws SQLException {
        OffsetDateTime value = result.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    /** The PostgreSQL driver does not accept an Instant. */
    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private static long emailLockKey(String email) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(("booking-email:" + email.strip().toLowerCase(Locale.ROOT))
                    .getBytes(StandardCharsets.UTF_8));
            long key = 0;
            for (int i = 0; i < Long.BYTES; i++) {
                key = (key << 8) | (hash[i] & 0xFFL);
            }
            return key;
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is not available", exception);
        }
    }
}
