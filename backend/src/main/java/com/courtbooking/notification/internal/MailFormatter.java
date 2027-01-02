package com.courtbooking.notification.internal;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Formats dates in the club's time zone, ARS amounts, and map links following docs/04-design-system.md. */
final class MailFormatter {

    private static final Locale ES_AR = Locale.forLanguageTag("es-AR");
    private static final DateTimeFormatter ES_DATE =
            DateTimeFormatter.ofPattern("EEEE d 'de' MMMM", ES_AR);
    private static final DateTimeFormatter EN_DATE =
            DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.ENGLISH);
    private static final DateTimeFormatter ES_DATE_TIME =
            DateTimeFormatter.ofPattern("EEEE d 'de' MMMM, HH:mm", ES_AR);
    private static final DateTimeFormatter EN_DATE_TIME =
            DateTimeFormatter.ofPattern("EEEE, MMMM d, HH:mm", Locale.ENGLISH);
    private static final DateTimeFormatter TIME_ONLY = DateTimeFormatter.ofPattern("HH:mm");

    private MailFormatter() {
    }

    static String formatDate(Instant instant, ZoneId zone, Locale locale) {
        ZonedDateTime zdt = instant.atZone(zone);
        if (isEnglish(locale)) {
            return EN_DATE.format(zdt);
        }
        return ES_DATE.format(zdt).toLowerCase(ES_AR);
    }

    static String formatDateTime(Instant instant, ZoneId zone, Locale locale) {
        ZonedDateTime zdt = instant.atZone(zone);
        if (isEnglish(locale)) {
            return EN_DATE_TIME.format(zdt);
        }
        return ES_DATE_TIME.format(zdt).toLowerCase(ES_AR);
    }

    static String formatTimeRange(Instant startsAt, Instant endsAt, ZoneId zone) {
        return TIME_ONLY.format(startsAt.atZone(zone)) + "–" + TIME_ONLY.format(endsAt.atZone(zone));
    }

    /** Formats cents as "$ 9.600" (non-breaking space after $), with "ARS" in English to avoid USD confusion. */
    static String formatMoney(long cents, String currency, Locale locale) {
        long whole = cents / 100;
        long remainder = Math.abs(cents % 100);
        DecimalFormatSymbols symbols = new DecimalFormatSymbols(ES_AR);
        symbols.setGroupingSeparator('.');
        symbols.setDecimalSeparator(',');
        DecimalFormat wholeFormat = new DecimalFormat("#,##0", symbols);
        String number = wholeFormat.format(whole);
        if (remainder != 0) {
            number = number + "," + String.format("%02d", remainder);
        }
        String amount = "$\u00A0" + number;
        if (isEnglish(locale) && currency != null && !currency.isBlank()) {
            return amount + " " + currency;
        }
        return amount;
    }

    static String mapsUrl(String address, String city) {
        String query = (address == null ? "" : address) + (city == null || city.isBlank() ? "" : ", " + city);
        return "https://www.google.com/maps/search/?api=1&query=" + URLEncoder.encode(query, StandardCharsets.UTF_8);
    }

    static boolean isEnglish(Locale locale) {
        return locale != null && "en".equalsIgnoreCase(locale.getLanguage());
    }
}
