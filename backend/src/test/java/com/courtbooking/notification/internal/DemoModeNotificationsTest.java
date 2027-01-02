package com.courtbooking.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.shared.Ids;
import com.courtbooking.shared.Outbox;
import com.courtbooking.shared.OutboxMessage;
import com.courtbooking.testing.IntegrationTest;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.support.TransactionTemplate;

@TestPropertySource(properties = "app.demo-enabled=true")
class DemoModeNotificationsTest extends IntegrationTest {

    @Autowired
    private Outbox outbox;

    @Autowired
    private OutboxSender sender;

    @Autowired
    private TransactionTemplate transaction;

    @Test
    void demoEnabledStoresMessagesWithoutSending() {
        String key = "verify-email:" + Ids.next();
        transaction.executeWithoutResult(status -> outbox.enqueue(new OutboxMessage(
                "verify-email", "demo@example.com", Locale.forLanguageTag("es"), key, clock.instant(),
                Map.of("tokenId", "t1", "token", "tok", "url", "http://localhost:4200/verificar-email?token=tok",
                        "fullName", "Demo", "expiresAt", clock.instant().plus(Duration.ofHours(24)).toString()))));

        sender.run();

        Map<String, Object> row = jdbc.sql("SELECT status, attempts::int AS attempts FROM outbox_message WHERE dedupe_key = :key")
                .param("key", key).query().singleRow();
        assertThat(row).containsEntry("status", "PENDING").containsEntry("attempts", 0);
    }
}
