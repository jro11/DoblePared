package com.courtbooking.notification.internal;

import java.util.Locale;
import java.util.Map;
import java.util.UUID;

record DueMessage(UUID id, String type, String recipient, Locale locale, Map<String, Object> payload, int attempts) {
}
