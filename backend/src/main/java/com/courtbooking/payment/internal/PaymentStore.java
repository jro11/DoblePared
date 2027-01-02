package com.courtbooking.payment.internal;

import com.courtbooking.api.model.PaymentStatus;
import com.courtbooking.api.model.RefundStatus;
import com.courtbooking.payment.NewPayment;
import com.courtbooking.payment.PaymentView;
import com.courtbooking.payment.RefundReason;
import com.courtbooking.payment.RefundView;
import com.courtbooking.shared.Ids;
import java.sql.ResultSet;
import java.sql.SQLException;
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
 * Every write of {@code payment} and {@code refund}. SQL and not JPA: correctness
 * depends on row locks and on writes that only apply to the state they expect, so
 * what reaches the database has to be visible here.
 *
 * <p>Lock order: the payment row first, then its refund.
 */
@Component
class PaymentStore implements FakeOrderLookup {

    private static final String PAYMENT = """
            SELECT id, booking_id, club_id, provider_order_id, status, amount_cents, currency, checkout_url,
                   created_at, last_checked_at
            FROM payment
            """;

    private final JdbcClient jdbc;

    PaymentStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    UUID insert(NewPayment payment, PaymentProvider provider, Instant now) {
        UUID id = Ids.next();
        jdbc.sql("""
                        INSERT INTO payment (id, booking_id, club_id, provider, status, amount_cents, currency,
                            created_at, updated_at)
                        VALUES (:id, :bookingId, :clubId, :provider, 'CREATED', :amount, :currency, :now, :now)
                        """)
                .param("id", id)
                .param("bookingId", payment.bookingId())
                .param("clubId", payment.clubId())
                .param("provider", provider.name())
                .param("amount", payment.amountCents())
                .param("currency", payment.currency())
                .param("now", utc(now))
                .update();
        return id;
    }

    Optional<PaymentRow> find(UUID id) {
        return jdbc.sql(PAYMENT + "WHERE id = :id")
                .param("id", id)
                .query(PaymentStore::payment)
                .optional();
    }

    Optional<PaymentRow> findByOrder(PaymentProvider provider, String providerOrderId) {
        return jdbc.sql(PAYMENT + "WHERE provider = :provider AND provider_order_id = :orderId")
                .param("provider", provider.name())
                .param("orderId", providerOrderId)
                .query(PaymentStore::payment)
                .optional();
    }

    @Override
    public Optional<ProviderOrder> findFakeOrder(String providerOrderId) {
        if (providerOrderId == null) {
            return Optional.empty();
        }
        return findByOrder(PaymentProvider.FAKE, providerOrderId).map(PaymentStore::toFakeOrder);
    }

    @Override
    public Optional<ProviderOrder> findFakeOrderByReference(String externalReference) {
        UUID paymentId = parseUuid(externalReference);
        if (paymentId == null) {
            return Optional.empty();
        }
        return jdbc.sql(PAYMENT + "WHERE id = :id AND provider = :provider AND provider_order_id IS NOT NULL")
                .param("id", paymentId)
                .param("provider", PaymentProvider.FAKE.name())
                .query(PaymentStore::payment)
                .optional()
                .map(PaymentStore::toFakeOrder);
    }

    /** Holds the row until the transaction ends. Everything that changes the status starts here. */
    Optional<PaymentRow> lock(UUID id) {
        return jdbc.sql(PAYMENT + "WHERE id = :id FOR NO KEY UPDATE")
                .param("id", id)
                .query(PaymentStore::payment)
                .optional();
    }

    /**
     * Only a paid payment is locked. One that is being approved right now does not
     * match yet, so the caller does not wait for it and no deadlock with the listeners
     * of that approval is possible.
     */
    Optional<PaymentRow> lockPaidByBooking(UUID bookingId) {
        return jdbc.sql(PAYMENT + "WHERE booking_id = :bookingId AND status = 'PAID' FOR NO KEY UPDATE")
                .param("bookingId", bookingId)
                .query(PaymentStore::payment)
                .optional();
    }

    /** Keeps the first order saved for a payment. */
    void saveOrder(UUID id, String providerOrderId, @Nullable String checkoutUrl, Instant now) {
        jdbc.sql("""
                        UPDATE payment SET provider_order_id = :orderId,
                            checkout_url = COALESCE(checkout_url, :url), updated_at = :now, version = version + 1
                        WHERE id = :id AND (provider_order_id IS NULL OR provider_order_id = :orderId)
                        """)
                .param("id", id)
                .param("orderId", providerOrderId)
                .param("url", checkoutUrl)
                .param("now", utc(now))
                .update();
    }

    /** The caller holds the lock of the row. */
    void setStatus(UUID id, PaymentStatus status, Instant now) {
        jdbc.sql("""
                        UPDATE payment SET status = :status, updated_at = :now, version = version + 1,
                            paid_at = CASE WHEN :status = 'PAID' THEN :now ELSE paid_at END
                        WHERE id = :id
                        """)
                .param("id", id)
                .param("status", status.name())
                .param("now", utc(now))
                .update();
    }

    List<PaymentRow> openCreatedBefore(PaymentProvider provider, Instant createdBefore) {
        return jdbc.sql(PAYMENT + """
                        WHERE status = 'CREATED' AND provider = :provider AND created_at <= :createdBefore
                        ORDER BY last_checked_at NULLS FIRST, created_at
                        """)
                .param("provider", provider.name())
                .param("createdBefore", utc(createdBefore))
                .query(PaymentStore::payment)
                .list();
    }

    /** True for the one process that may check the payment now. */
    boolean claimCheck(PaymentRow payment, Instant now) {
        return jdbc.sql("""
                        UPDATE payment SET last_checked_at = :now
                        WHERE id = :id AND status = 'CREATED'
                          AND last_checked_at IS NOT DISTINCT FROM CAST(:seen AS timestamptz)
                        """)
                .param("id", payment.id())
                .param("now", utc(now))
                .param("seen", payment.lastCheckedAt() == null ? null : utc(payment.lastCheckedAt()))
                .update() == 1;
    }

    /** True for the one process that may process the notifications of this payment now. */
    boolean claimRetry(UUID paymentId, @Nullable Instant seen, Instant now) {
        return jdbc.sql("""
                        UPDATE payment SET last_checked_at = :now
                        WHERE id = :id AND last_checked_at IS NOT DISTINCT FROM CAST(:seen AS timestamptz)
                        """)
                .param("id", paymentId)
                .param("now", utc(now))
                .param("seen", seen == null ? null : utc(seen))
                .update() == 1;
    }

    /** The open payment of the booking, unless it was checked after {@code checkedBefore}. */
    Optional<PaymentRow> claimStaleCheck(PaymentProvider provider, UUID bookingId, Instant now,
            Instant checkedBefore) {
        return jdbc.sql("""
                        UPDATE payment SET last_checked_at = :now
                        WHERE booking_id = :bookingId AND provider = :provider AND status = 'CREATED'
                          AND (last_checked_at IS NULL OR last_checked_at <= :checkedBefore)
                        RETURNING id, booking_id, club_id, provider_order_id, status, amount_cents, currency,
                            checkout_url, created_at, last_checked_at
                        """)
                .param("bookingId", bookingId)
                .param("provider", provider.name())
                .param("now", utc(now))
                .param("checkedBefore", utc(checkedBefore))
                .query(PaymentStore::payment)
                .optional();
    }

    Optional<PaymentView> view(UUID bookingId) {
        return jdbc.sql("""
                        SELECT p.status, p.amount_cents, p.checkout_url, r.status AS refund_status,
                               r.amount_cents AS refund_amount_cents, r.completed_at
                        FROM payment p LEFT JOIN refund r ON r.payment_id = p.id
                        WHERE p.booking_id = :bookingId
                        """)
                .param("bookingId", bookingId)
                .query((row, number) -> new PaymentView(
                        PaymentStatus.valueOf(row.getString("status")),
                        row.getLong("amount_cents"),
                        row.getString("checkout_url"),
                        refundOf(row)))
                .optional();
    }

    /** A payment has one refund at most; asking again changes nothing. */
    void insertRefund(UUID paymentId, long amountCents, RefundReason reason, Instant now) {
        jdbc.sql("""
                        INSERT INTO refund (id, payment_id, amount_cents, reason, status, next_attempt_at, created_at)
                        VALUES (:id, :paymentId, :amount, :reason, 'PENDING', :now, :now)
                        ON CONFLICT (payment_id) DO NOTHING
                        """)
                .param("id", Ids.next())
                .param("paymentId", paymentId)
                .param("amount", amountCents)
                .param("reason", reason.name())
                .param("now", utc(now))
                .update();
    }

    /**
     * A refund that already happened and that we did not ask for. Empty when the payment already has
     * a refund.
     */
    Optional<UUID> recordProviderPanelRefund(UUID paymentId, long amountCents, Instant now) {
        return jdbc.sql("""
                        INSERT INTO refund (id, payment_id, amount_cents, reason, status, next_attempt_at,
                            created_at, completed_at)
                        VALUES (:id, :paymentId, :amount, :reason, 'SUCCEEDED', :now, :now, :now)
                        ON CONFLICT (payment_id) DO NOTHING
                        RETURNING id
                        """)
                .param("id", Ids.next())
                .param("paymentId", paymentId)
                .param("amount", amountCents)
                .param("reason", RefundReason.PROVIDER_PANEL.name())
                .param("now", utc(now))
                .query(UUID.class)
                .optional();
    }

    /**
     * Counts an attempt and moves the next one to {@code leaseUntil}, before the
     * provider is called. Until then no other process takes the refund, and if this one
     * dies the refund is sent again with the same id.
     */
    Optional<DueRefund> claimDueRefund(PaymentProvider provider, Instant now, Instant leaseUntil) {
        return jdbc.sql("""
                        UPDATE refund r SET attempts = r.attempts + 1, next_attempt_at = :leaseUntil
                        FROM payment p
                        WHERE p.id = r.payment_id AND r.id = (
                            SELECT due.id FROM refund due JOIN payment owner ON owner.id = due.payment_id
                            WHERE due.status = 'PENDING' AND due.next_attempt_at <= :now
                              AND owner.provider = :provider
                            ORDER BY due.next_attempt_at
                            LIMIT 1
                            FOR UPDATE OF due SKIP LOCKED)
                        RETURNING r.id, r.payment_id, p.booking_id, p.club_id, p.provider_order_id,
                            r.amount_cents, r.attempts, p.status
                        """)
                .param("provider", provider.name())
                .param("now", utc(now))
                .param("leaseUntil", utc(leaseUntil))
                .query((row, number) -> new DueRefund(
                        row.getObject("id", UUID.class),
                        row.getObject("payment_id", UUID.class),
                        row.getObject("booking_id", UUID.class),
                        row.getObject("club_id", UUID.class),
                        row.getString("provider_order_id"),
                        row.getLong("amount_cents"),
                        row.getInt("attempts"),
                        PaymentStatus.valueOf(row.getString("status"))))
                .optional();
    }

    /** The refund of the payment that just became successful, or empty when it already was. */
    Optional<UUID> succeedRefund(UUID paymentId, Instant now) {
        return jdbc.sql("""
                        UPDATE refund SET status = 'SUCCEEDED', completed_at = :now, last_error = NULL
                        WHERE payment_id = :paymentId AND status <> 'SUCCEEDED'
                        RETURNING id
                        """)
                .param("paymentId", paymentId)
                .param("now", utc(now))
                .query(UUID.class)
                .optional();
    }

    /** Ignored when another process claimed the refund again in the meantime. */
    void retryRefund(DueRefund refund, Instant nextAttemptAt, String error) {
        jdbc.sql("""
                        UPDATE refund SET next_attempt_at = :next, last_error = :error
                        WHERE id = :id AND status = 'PENDING' AND attempts = :attempts
                        """)
                .param("id", refund.id())
                .param("attempts", refund.attempts())
                .param("next", utc(nextAttemptAt))
                .param("error", error)
                .update();
    }

    /**
     * True the one time the refund is given up. Like {@link #retryRefund}, ignored when
     * another process claimed the refund again in the meantime.
     */
    boolean failRefund(DueRefund refund, String error) {
        return jdbc.sql("""
                        UPDATE refund SET status = 'FAILED', last_error = :error
                        WHERE id = :id AND status = 'PENDING' AND attempts = :attempts
                        """)
                .param("id", refund.id())
                .param("attempts", refund.attempts())
                .param("error", error)
                .update() == 1;
    }

    /** Ends a pending refund that must not be sent. Nobody is told: it is not owed any more. */
    void closeRefund(UUID paymentId, String reason) {
        jdbc.sql("""
                        UPDATE refund SET status = 'FAILED', last_error = :reason
                        WHERE payment_id = :paymentId AND status = 'PENDING'
                        """)
                .param("paymentId", paymentId)
                .param("reason", reason)
                .update();
    }

    UUID insertWebhookEvent(PaymentProvider provider, String providerOrderId, @Nullable String action,
            String payload, Instant now) {
        UUID id = Ids.next();
        jdbc.sql("""
                        INSERT INTO payment_webhook_event
                            (id, provider, provider_order_id, action, payload, received_at)
                        VALUES (:id, :provider, :orderId, :action, CAST(:payload AS jsonb), :now)
                        """)
                .param("id", id)
                .param("provider", provider.name())
                .param("orderId", providerOrderId)
                .param("action", action)
                .param("payload", payload)
                .param("now", utc(now))
                .update();
        return id;
    }

    void finishWebhookEvent(UUID id, Instant now, @Nullable String error) {
        jdbc.sql("""
                        UPDATE payment_webhook_event SET processed_at = CAST(:processedAt AS timestamptz),
                            error = :error
                        WHERE id = :id
                        """)
                .param("id", id)
                .param("processedAt", error == null ? utc(now) : null)
                .param("error", error)
                .update();
    }

    /** One entry for each order, however many notifications of it are waiting. */
    List<UnfinishedNotification> unfinishedNotifications(PaymentProvider provider) {
        return jdbc.sql("""
                        SELECT DISTINCT ON (e.provider_order_id)
                               e.provider_order_id, e.received_at, p.id AS payment_id, p.last_checked_at
                        FROM payment_webhook_event e
                        LEFT JOIN payment p
                               ON p.provider = e.provider AND p.provider_order_id = e.provider_order_id
                        WHERE e.processed_at IS NULL AND e.provider = :provider
                          AND e.provider_order_id IS NOT NULL
                        ORDER BY e.provider_order_id, e.received_at DESC
                        """)
                .param("provider", provider.name())
                .query((row, number) -> new UnfinishedNotification(
                        row.getString("provider_order_id"),
                        row.getObject("received_at", OffsetDateTime.class).toInstant(),
                        row.getObject("payment_id", UUID.class),
                        instant(row, "last_checked_at")))
                .list();
    }

    /**
     * Writes the outcome on the unfinished notifications of an order that had arrived by
     * {@code receivedUpTo}. A null {@code processedAt} leaves them to be tried again.
     */
    void finishNotifications(PaymentProvider provider, String providerOrderId, Instant receivedUpTo,
            @Nullable Instant processedAt, @Nullable String error) {
        jdbc.sql("""
                        UPDATE payment_webhook_event SET processed_at = CAST(:processedAt AS timestamptz),
                            error = :error
                        WHERE provider = :provider AND provider_order_id = :orderId
                          AND processed_at IS NULL AND received_at <= :receivedUpTo
                        """)
                .param("provider", provider.name())
                .param("orderId", providerOrderId)
                .param("receivedUpTo", utc(receivedUpTo))
                .param("processedAt", processedAt == null ? null : utc(processedAt))
                .param("error", error)
                .update();
    }

    private static Optional<RefundView> refundOf(ResultSet row) throws SQLException {
        String status = row.getString("refund_status");
        if (status == null) {
            return Optional.empty();
        }
        RefundStatus refundStatus = RefundStatus.valueOf(status);
        Optional<Instant> completedAt = refundStatus == RefundStatus.SUCCEEDED
                ? Optional.ofNullable(instant(row, "completed_at"))
                : Optional.empty();
        return Optional.of(new RefundView(refundStatus, row.getLong("refund_amount_cents"), completedAt));
    }

    private static PaymentRow payment(ResultSet row, int number) throws SQLException {
        return new PaymentRow(
                row.getObject("id", UUID.class),
                row.getObject("booking_id", UUID.class),
                row.getObject("club_id", UUID.class),
                row.getString("provider_order_id"),
                PaymentStatus.valueOf(row.getString("status")),
                row.getLong("amount_cents"),
                row.getString("currency"),
                row.getString("checkout_url"),
                row.getObject("created_at", OffsetDateTime.class).toInstant(),
                instant(row, "last_checked_at"));
    }

    private static @Nullable Instant instant(ResultSet row, String column) throws SQLException {
        OffsetDateTime value = row.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static ProviderOrder toFakeOrder(PaymentRow row) {
        OrderStatus status = switch (row.status()) {
            case CREATED, EXPIRED -> OrderStatus.PENDING;
            case PAID -> OrderStatus.PAID;
            case FAILED -> OrderStatus.FAILED;
            case REFUNDED -> OrderStatus.REFUNDED;
            case CHARGED_BACK -> OrderStatus.CHARGED_BACK;
        };
        return new ProviderOrder(
                row.providerOrderId(),
                status,
                status.name().toLowerCase(Locale.ROOT),
                row.amountCents(),
                row.currency(),
                row.id().toString(),
                row.checkoutUrl());
    }

    private static @Nullable UUID parseUuid(@Nullable String value) {
        if (value == null) {
            return null;
        }
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    /** The PostgreSQL driver does not accept an Instant. */
    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
