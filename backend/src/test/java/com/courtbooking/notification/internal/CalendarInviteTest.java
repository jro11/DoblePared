package com.courtbooking.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CalendarInviteTest {

    @Test
    void ac_05_07_icsUsesUtcInstantsSoAnyPhoneTimeZoneShowsTheRightHour() {
        ZoneId clubZone = ZoneId.of("America/Argentina/Cordoba");
        Instant startsAt = ZonedDateTime.of(LocalDateTime.of(2027, 1, 10, 19, 30), clubZone).toInstant();
        Instant endsAt = ZonedDateTime.of(LocalDateTime.of(2027, 1, 10, 21, 0), clubZone).toInstant();
        Instant now = Instant.parse("2027-01-08T15:00:00Z");
        UUID bookingId = UUID.fromString("01950000-0000-7000-8000-000000000001");

        String ics = CalendarInvite.build(
                bookingId,
                "AB23CD45",
                "Club Demo, Norte",
                "Cancha 1; Techada",
                "Av. Colón 1234",
                "Córdoba",
                startsAt,
                endsAt,
                now,
                "http://localhost:4200/reserva/AB23CD45?token=abc",
                "$\u00A016.800",
                Locale.forLanguageTag("es"));

        assertThat(ics)
                .contains("BEGIN:VCALENDAR\r\n")
                .contains("VERSION:2.0\r\n")
                .contains("METHOD:PUBLISH\r\n")
                .contains("BEGIN:VEVENT\r\n")
                .contains("UID:booking-" + bookingId + "@doblepared\r\n")
                .contains("DTSTAMP:20270108T150000Z\r\n")
                .contains("DTSTART:20270110T223000Z\r\n")
                .contains("DTEND:20270111T000000Z\r\n")
                .contains("SUMMARY:Club Demo\\, Norte - Cancha 1\\; Techada\r\n")
                .contains("LOCATION:Av. Colón 1234\\, Córdoba\r\n")
                .contains("END:VEVENT\r\n")
                .endsWith("END:VCALENDAR\r\n");

        assertThat(startsAt.atZone(ZoneId.of("Europe/Madrid")).getHour()).isEqualTo(23);
        assertThat(startsAt.atZone(clubZone).getHour()).isEqualTo(19);
    }

    @Test
    void foldsLongLinesByCodePointWithoutSplittingSurrogatePairs() {
        // "SUMMARY:" is 8 bytes; 65 ASCII chars reach 73 bytes, so the 4-byte emoji (🎾) crosses the 75-octet limit.
        String clubWithEmojiAtBoundary = "A".repeat(65) + "\uD83C\uDFBE" + " Club";
        String ics = CalendarInvite.build(
                UUID.fromString("01950000-0000-7000-8000-000000000002"),
                "AB23CD45",
                clubWithEmojiAtBoundary,
                "Cancha 1",
                "Av. Colón 1234",
                "Córdoba",
                Instant.parse("2027-01-10T22:30:00Z"),
                Instant.parse("2027-01-11T00:00:00Z"),
                Instant.parse("2027-01-08T15:00:00Z"),
                "http://localhost:4200/reserva/AB23CD45?token=abc",
                "$\u00A016.800",
                Locale.forLanguageTag("es"));

        for (String line : ics.split("\r\n")) {
            assertThat(line.getBytes(StandardCharsets.UTF_8).length).isLessThanOrEqualTo(75);
            for (int i = 0; i < line.length(); i++) {
                char c = line.charAt(i);
                if (Character.isHighSurrogate(c)) {
                    assertThat(i + 1).as("High surrogate must not be split across folded lines").isLessThan(line.length());
                    assertThat(Character.isLowSurrogate(line.charAt(i + 1))).isTrue();
                    i++;
                } else {
                    assertThat(Character.isLowSurrogate(c)).as("Lone low surrogate on folded line").isFalse();
                }
            }
        }
        assertThat(ics.replace("\r\n ", "")).contains(clubWithEmojiAtBoundary);
    }
}
