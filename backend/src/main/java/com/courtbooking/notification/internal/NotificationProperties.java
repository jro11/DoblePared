package com.courtbooking.notification.internal;

import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("app")
record NotificationProperties(@Nullable String name, @Nullable String baseUrl, @Nullable String demoEnabled) {

    boolean isDemoEnabled() {
        return Boolean.parseBoolean(demoEnabled);
    }

    String brandName() {
        return name == null || name.isBlank() ? "Doble Pared" : name.strip();
    }

    String normalizedBaseUrl() {
        if (baseUrl == null || baseUrl.isBlank()) {
            return "";
        }
        return baseUrl.replaceAll("/+$", "");
    }
}
