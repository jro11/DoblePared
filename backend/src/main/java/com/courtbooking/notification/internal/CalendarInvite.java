package com.courtbooking.notification.internal;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.UUID;

/**
 * Generates RFC 5545 iCalendar (.ics) invites using UTC timestamps so any calendar app
 * converts the slot to the right local time regardless of the phone's time zone.
 */
final class CalendarInvite {

    private static final DateTimeFormatter ICS_UTC =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);

    private CalendarInvite() {
    }

    static String build(UUID bookingId, String reference, String clubName, String courtName,
                        String address, String city, Instant startsAt, Instant endsAt,
                        Instant now, String manageUrl, String balanceFormatted, Locale locale) {
        String summary = clubName + " - " + courtName;
        String location = (address == null ? "" : address) + (city == null || city.isBlank() ? "" : ", " + city);
        String description = MailFormatter.isEnglish(locale)
                ? "Booking " + reference + "\nBalance at the club: " + balanceFormatted + "\nManage: " + manageUrl
                : "Reserva " + reference + "\nSaldo en el club: " + balanceFormatted + "\nGestioná tu reserva: " + manageUrl;

        StringBuilder ics = new StringBuilder();
        appendLine(ics, "BEGIN:VCALENDAR");
        appendLine(ics, "VERSION:2.0");
        appendLine(ics, "PRODID:-//Doble Pared//Court Booking//EN");
        appendLine(ics, "CALSCALE:GREGORIAN");
        appendLine(ics, "METHOD:PUBLISH");
        appendLine(ics, "BEGIN:VEVENT");
        appendLine(ics, "UID:booking-" + bookingId + "@doblepared");
        appendLine(ics, "DTSTAMP:" + ICS_UTC.format(now));
        appendLine(ics, "DTSTART:" + ICS_UTC.format(startsAt));
        appendLine(ics, "DTEND:" + ICS_UTC.format(endsAt));
        appendLine(ics, "SUMMARY:" + escapeText(summary));
        appendLine(ics, "LOCATION:" + escapeText(location));
        appendLine(ics, "DESCRIPTION:" + escapeText(description));
        appendLine(ics, "URL:" + manageUrl);
        appendLine(ics, "END:VEVENT");
        appendLine(ics, "END:VCALENDAR");
        return ics.toString();
    }

    /** RFC 5545 section 3.3.11 TEXT escaping. */
    private static String escapeText(String value) {
        if (value == null) {
            return "";
        }
        return value
                .replace("\\", "\\\\")
                .replace("\r\n", "\\n")
                .replace("\n", "\\n")
                .replace("\r", "\\n")
                .replace(",", "\\,")
                .replace(";", "\\;");
    }

    /** RFC 5545 section 3.1 line folding at 75 octets by Unicode code point (never splitting surrogate pairs). */
    private static void appendLine(StringBuilder sb, String line) {
        byte[] utf8 = line.getBytes(StandardCharsets.UTF_8);
        if (utf8.length <= 75) {
            sb.append(line).append("\r\n");
            return;
        }
        int octets = 0;
        for (int i = 0; i < line.length(); ) {
            int cp = line.codePointAt(i);
            int charCount = Character.charCount(cp);
            String symbol = line.substring(i, i + charCount);
            int symbolBytes = symbol.getBytes(StandardCharsets.UTF_8).length;
            if (octets + symbolBytes > 75) {
                sb.append("\r\n ");
                octets = 1;
            }
            sb.append(symbol);
            octets += symbolBytes;
            i += charCount;
        }
        sb.append("\r\n");
    }
}
