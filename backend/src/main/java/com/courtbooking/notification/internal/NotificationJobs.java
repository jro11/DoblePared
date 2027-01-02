package com.courtbooking.notification.internal;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Runs the outbox sender every 5 seconds. Turned off in tests, which call the sender directly. */
@Component
@ConditionalOnProperty(name = "app.notifications.jobs.enabled", havingValue = "true", matchIfMissing = true)
class NotificationJobs {

    private static final String EVERY_FIVE_SECONDS = "PT5S";

    private final OutboxSender sender;

    NotificationJobs(OutboxSender sender) {
        this.sender = sender;
    }

    @Scheduled(initialDelayString = EVERY_FIVE_SECONDS, fixedDelayString = EVERY_FIVE_SECONDS)
    void sendOutbox() {
        sender.run();
    }
}
