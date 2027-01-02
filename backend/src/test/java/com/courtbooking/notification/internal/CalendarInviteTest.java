package com.courtbooking.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CalendarInviteTest {

    @Test
    void ac0507_icsUsesUtcInstantsSoAnyPhoneTimeZoneShowsTheRightHour() {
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

        // Verify the same UTC instant maps to 23:30 in Europe/Madrid (UTC+1 in January)
        // and 19:30 in America/Argentina/Cordoba (UTC-3).
        assertThat(startsAt.atZone(ZoneId.of("Europe/Madrid")).getHour()).isEqualTo(23);
        assertThat(startsAt.atZone(clubZone).getHour()).isEqualTo(19);
    }
}
