package com.courtbooking.notification.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Claims due outbox messages with {@code FOR UPDATE SKIP LOCKED} and updates their state
 * in short transactions, never holding database locks across SMTP calls.
 */
@Component
class OutboxStore {

    private static final Set<String> TOKEN_BEARING_TYPES = Set.of("verify-email", "reset-password");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    private final JdbcClient jdbc;
    private final JsonMapper json;

    OutboxStore(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /**
     * Claims one due message by incrementing {@code attempts} and advancing {@code available_at}
     * to {@code leaseUntil}. If the process dies before marking the outcome, another run
     * picks it up once the lease expires.
     */
    @Transactional
    Optional<DueMessage> claimDue(Instant now, Instant leaseUntil) {
        return jdbc.sql("""
                        UPDATE outbox_message
                        SET attempts = attempts + 1, available_at = :leaseUntil
                        WHERE id = (
                            SELECT id FROM outbox_message
                            WHERE status = 'PENDING' AND available_at <= :now
                            ORDER BY available_at, id
                            LIMIT 1
                            FOR UPDATE SKIP LOCKED)
                        RETURNING id, type, recipient, locale, payload::text AS payload_json, attempts::int AS attempts
                        """)
                .param("now", utc(now))
                .param("leaseUntil", utc(leaseUntil))
                .query((row, number) -> new DueMessage(
                        row.getObject("id", UUID.class),
                        row.getString("type"),
                        row.getString("recipient"),
                        Locale.forLanguageTag(row.getString("locale")),
                        parsePayload(row.getString("payload_json")),
                        row.getInt("attempts")))
                .optional();
    }

    @Transactional
    void markSent(UUID id, String type, Instant now) {
        if (carriesToken(type)) {
            jdbc.sql("""
                            UPDATE outbox_message
                            SET status = 'SENT', sent_at = :now, last_error = NULL,
                                payload = payload - 'token' - 'url'
                            WHERE id = :id AND status = 'PENDING'
                            """)
                    .param("id", id)
                    .param("now", utc(now))
                    .update();
            return;
        }
        jdbc.sql("""
                        UPDATE outbox_message
                        SET status = 'SENT', sent_at = :now, last_error = NULL
                        WHERE id = :id AND status = 'PENDING'
                        """)
                .param("id", id)
                .param("now", utc(now))
                .update();
    }

    @Transactional
    void scheduleRetry(UUID id, Instant nextAttemptAt, String error) {
        jdbc.sql("""
                        UPDATE outbox_message
                        SET available_at = :nextAttemptAt, last_error = :error
                        WHERE id = :id AND status = 'PENDING'
                        """)
                .param("id", id)
                .param("nextAttemptAt", utc(nextAttemptAt))
                .param("error", error)
                .update();
    }

    @Transactional
    void markDead(UUID id, String type, String error) {
        if (carriesToken(type)) {
            jdbc.sql("""
                            UPDATE outbox_message
                            SET status = 'DEAD', last_error = :error,
                                payload = payload - 'token' - 'url'
                            WHERE id = :id AND status = 'PENDING'
                            """)
                    .param("id", id)
                    .param("error", error)
                    .update();
            return;
        }
        jdbc.sql("""
                        UPDATE outbox_message
                        SET status = 'DEAD', last_error = :error
                        WHERE id = :id AND status = 'PENDING'
                        """)
                .param("id", id)
                .param("error", error)
                .update();
    }

    @Transactional
    void markDiscarded(UUID id, String type, String reason) {
        if (carriesToken(type)) {
            jdbc.sql("""
                            UPDATE outbox_message
                            SET status = 'DISCARDED', last_error = :reason,
                                payload = payload - 'token' - 'url'
                            WHERE id = :id AND status = 'PENDING'
                            """)
                    .param("id", id)
                    .param("reason", reason)
                    .update();
            return;
        }
        jdbc.sql("""
                        UPDATE outbox_message
                        SET status = 'DISCARDED', last_error = :reason
                        WHERE id = :id AND status = 'PENDING'
                        """)
                .param("id", id)
                .param("reason", reason)
                .update();
    }

    private Map<String, Object> parsePayload(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) {
            return Map.of();
        }
        return json.readValue(payloadJson, MAP_TYPE);
    }

    private static boolean carriesToken(String type) {
        return TOKEN_BEARING_TYPES.contains(type);
    }

    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
