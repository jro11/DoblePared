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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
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
public class BookingStore {

    /** The statuses that occupy a court, as in the constraint {@code booking_no_overlap}. */
    private static final String OCCUPYING = "status IN ('PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW')";

    private static final String OVERLAPS =
            "tstzrange(starts_at, ends_at, '[)') && tstzrange(:from, :to, '[)')";

    private static final String COLUMNS = """
            id, reference, club_id, court_id, series_id, user_id, kind, status, starts_at, ends_at, customer_name,
            customer_email, customer_phone, locale, price_cents, deposit_cents, balance_paid_at, hold_expires_at,
            refundable_until, notes, cancelled_by, created_at""";

    private static final String SELECT = "SELECT " + COLUMNS + " FROM booking ";

    /** The first answer to an idempotency key, and whether the new request is the same one. */
    record SameKey(BookingRow booking, boolean sameRequest) {
    }

    public record ManualBooking(UUID id, String reference, UUID clubId, UUID courtId, BookingKind kind,
                                Instant startsAt, Instant endsAt, @Nullable String customerName,
                                @Nullable String customerPhone, @Nullable String notes, long priceCents,
                                Instant createdAt) {
    }

    public record BookingPage(List<BookingRow> items, long totalItems) {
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

    public Optional<BookingRow> find(UUID id, UUID clubId) {
        return jdbc.sql(SELECT + "WHERE id = :id AND club_id = :clubId")
                .param("id", id)
                .param("clubId", clubId)
                .query(BookingStore::row)
                .optional();
    }

    /** Waits for whoever is changing the row, and returns it as it is after that. */
    Optional<BookingRow> lock(UUID id) {
        return jdbc.sql(SELECT + "WHERE id = :id FOR NO KEY UPDATE").param("id", id).query(BookingStore::row).optional();
    }

    /** Waits for whoever is changing the row, scoped to a club. */
    public Optional<BookingRow> lock(UUID id, UUID clubId) {
        return jdbc.sql(SELECT + "WHERE id = :id AND club_id = :clubId FOR NO KEY UPDATE")
                .param("id", id)
                .param("clubId", clubId)
                .query(BookingStore::row)
                .optional();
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

    /**
     * Inserts a confirmed manual booking or maintenance block. An overlap fails with the
     * constraint {@code booking_no_overlap}, which becomes {@code SLOT_TAKEN}.
     */
    public void insertManual(ManualBooking booking) {
        jdbc.sql("""
                        INSERT INTO booking (id, reference, club_id, court_id, kind, status, starts_at, ends_at,
                            customer_name, customer_phone, locale, price_cents, deposit_cents, notes,
                            created_at, updated_at)
                        VALUES (:id, :reference, :clubId, :courtId, :kind, 'CONFIRMED', :startsAt, :endsAt,
                            :customerName, :customerPhone, 'es', :priceCents, 0, :notes, :createdAt, :createdAt)
                        """)
                .param("id", booking.id())
                .param("reference", booking.reference())
                .param("clubId", booking.clubId())
                .param("courtId", booking.courtId())
                .param("kind", booking.kind().name())
                .param("startsAt", utc(booking.startsAt()))
                .param("endsAt", utc(booking.endsAt()))
                .param("customerName", booking.customerName())
                .param("customerPhone", booking.customerPhone())
                .param("priceCents", booking.priceCents())
                .param("notes", booking.notes())
                .param("createdAt", utc(booking.createdAt()))
                .update();
    }

    /** Updates balance paid timestamp and/or notes. The caller holds the lock of the row. */
    public void updateDetails(UUID id, UUID clubId, boolean updateBalancePaid, @Nullable Instant balancePaidAt,
            boolean updateNotes, @Nullable String notes) {
        if (!updateBalancePaid && !updateNotes) {
            return;
        }
        StringBuilder sql = new StringBuilder("UPDATE booking SET updated_at = :now, version = version + 1");
        if (updateBalancePaid) {
            sql.append(", balance_paid_at = CAST(:balancePaidAt AS timestamptz)");
        }
        if (updateNotes) {
            sql.append(", notes = CAST(:notes AS text)");
        }
        sql.append(" WHERE id = :id AND club_id = :clubId");
        JdbcClient.StatementSpec statement = jdbc.sql(sql.toString())
                .param("now", utc(clock.instant()))
                .param("id", id)
                .param("clubId", clubId);
        if (updateBalancePaid) {
            statement = statement.param("balancePaidAt", balancePaidAt == null ? null : utc(balancePaidAt));
        }
        if (updateNotes) {
            statement = statement.param("notes", notes);
        }
        if (statement.update() != 1) {
            throw new IllegalStateException("Booking " + id + " was not found for club " + clubId);
        }
    }

    /** Everything occupying a court in the agenda window, plus live holds, never cancelled or expired. */
    public List<BookingRow> agendaBookings(UUID clubId, Instant from, Instant to, Instant now) {
        return jdbc.sql(SELECT + """
                        WHERE club_id = :clubId
                          AND (status IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')
                               OR (status = 'PENDING_PAYMENT' AND hold_expires_at > :now))
                        """ + " AND " + OVERLAPS + " ORDER BY starts_at ASC, id ASC")
                .param("clubId", clubId)
                .param("now", utc(now))
                .param("from", utc(from))
                .param("to", utc(to))
                .query(BookingStore::row)
                .list();
    }

    /** Filtered, paginated search scoped to one club. Wildcards % and _ in {@code query} are literal text. */
    public BookingPage search(UUID clubId, @Nullable String query, @Nullable Instant from, @Nullable Instant to,
            @Nullable List<BookingStatus> statuses, @Nullable UUID courtId, int page, int size) {
        StringBuilder where = new StringBuilder("WHERE club_id = :clubId");
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("clubId", clubId);

        if (query != null) {
            String escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
            where.append(" AND (reference ILIKE :pattern ESCAPE '\\'"
                    + " OR customer_name ILIKE :pattern ESCAPE '\\'"
                    + " OR customer_email ILIKE :pattern ESCAPE '\\'"
                    + " OR customer_phone ILIKE :pattern ESCAPE '\\')");
            params.put("pattern", "%" + escaped + "%");
        }
        if (from != null) {
            where.append(" AND starts_at >= :from");
            params.put("from", utc(from));
        }
        if (to != null) {
            where.append(" AND starts_at < :to");
            params.put("to", utc(to));
        }
        if (statuses != null && !statuses.isEmpty()) {
            where.append(" AND status IN (:statuses)");
            params.put("statuses", statuses.stream().map(Enum::name).toList());
        }
        if (courtId != null) {
            where.append(" AND court_id = :courtId");
            params.put("courtId", courtId);
        }

        JdbcClient.StatementSpec countSpec = jdbc.sql("SELECT count(*) FROM booking " + where);
        for (Map.Entry<String, Object> entry : params.entrySet()) {
            countSpec = countSpec.param(entry.getKey(), entry.getValue());
        }
        long total = countSpec.query(Long.class).single();
        long offset = (long) page * size;
        if (total == 0L || offset >= total) {
            return new BookingPage(List.of(), total);
        }

        JdbcClient.StatementSpec listSpec = jdbc.sql(SELECT + where
                + " ORDER BY starts_at DESC, id DESC LIMIT :limit OFFSET :offset");
        for (Map.Entry<String, Object> entry : params.entrySet()) {
            listSpec = listSpec.param(entry.getKey(), entry.getValue());
        }
        List<BookingRow> items = listSpec
                .param("limit", size)
                .param("offset", offset)
                .query(BookingStore::row)
                .list();
        return new BookingPage(items, total);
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
                result.getObject("series_id", UUID.class),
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
                optionalInstant(result, "balance_paid_at"),
                optionalInstant(result, "hold_expires_at"),
                optionalInstant(result, "refundable_until"),
                result.getString("notes"),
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
