package com.courtbooking.notification.internal;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.text.MessageFormat;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

/**
 * Renders HTML and plain-text emails from {@code resources/mail/}. Every dynamic value
 * interpolated into HTML is escaped so user-supplied text can never inject markup.
 */
@Component
class MailRenderer {

    private static final String HEADER_COURT = "#0B57C2";
    private static final String HEADER_TURF = "#1C7048";
    private static final String HEADER_DANGER = "#B3261E";
    private static final String HEADER_INK = "#0A1F44";

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{\\{\\{([a-zA-Z0-9_]+)\\}\\}\\}|\\{\\{([a-zA-Z0-9_]+)\\}\\}");

    private final String layoutHtml;
    private final Properties messagesEs;
    private final Properties messagesEn;

    MailRenderer() {
        this.layoutHtml = readResource("/mail/layout.html");
        this.messagesEs = loadProperties("/mail/messages_es.properties");
        this.messagesEn = loadProperties("/mail/messages_en.properties");
    }

    RenderedEmail render(String type, Locale locale, Map<String, Object> model) {
        return render(type, locale, model, Optional.empty());
    }

    RenderedEmail render(String type, Locale locale, Map<String, Object> model,
                         Optional<MailAttachment> attachment) {
        Properties msg = MailFormatter.isEnglish(locale) ? messagesEn : messagesEs;
        String lang = MailFormatter.isEnglish(locale) ? "en" : "es";
        String brand = str(model, "brandName", "Doble Pared");

        EmailSpec spec = switch (type) {
            case "verify-email" -> buildAuth(msg, "verify-email", brand, model);
            case "reset-password" -> buildAuth(msg, "reset-password", brand, model);
            case "booking-confirmed" -> buildBookingConfirmed(msg, model);
            case "booking-link" -> buildBookingLink(msg, model);
            case "booking-reminder" -> buildBookingReminder(msg, model);
            case "booking-cancelled" -> buildBookingCancelled(msg, model);
            case "late-payment-refunded" -> buildLatePaymentRefunded(msg, model);
            case "refund-succeeded" -> buildRefundSucceeded(msg, model);
            case "club-new-booking" -> buildClubNewBooking(msg, model);
            case "club-attention" -> buildClubAttention(msg, model);
            default -> throw new IllegalArgumentException("Unknown email template type: " + type);
        };

        String footer = fmt(msg, "footer", brand);
        String html = renderHtml(lang, brand, spec, footer);
        String text = renderText(brand, spec, footer);
        return new RenderedEmail(spec.subject(), html, text, attachment);
    }

    private EmailSpec buildAuth(Properties msg, String prefix, String brand, Map<String, Object> model) {
        List<DetailRow> details = new ArrayList<>();
        String expires = str(model, "expiresAtFormatted", "");
        if (!expires.isBlank()) {
            details.add(DetailRow.plain(msg.getProperty("label.expires"), expires));
        }
        return new EmailSpec(
                fmt(msg, prefix + ".subject", brand),
                msg.getProperty(prefix + ".title"),
                HEADER_COURT,
                null,
                fmt(msg, prefix + ".lead", str(model, "fullName", "")),
                null,
                NoticeTone.INFO,
                details,
                msg.getProperty(prefix + ".cta"),
                str(model, "url", ""),
                msg.getProperty(prefix + ".extra"));
    }

    private EmailSpec buildBookingConfirmed(Properties msg, Map<String, Object> model) {
        List<DetailRow> details = new ArrayList<>();
        details.add(DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")));
        details.add(DetailRow.plain(msg.getProperty("label.club"), str(model, "clubName", "")));
        details.add(DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")));
        details.add(DetailRow.plain(msg.getProperty("label.when"),
                str(model, "dateTimeFormatted", "") + " (" + str(model, "timeRange", "") + ")"));
        details.add(DetailRow.withLink(msg.getProperty("label.address"),
                str(model, "clubAddress", ""),
                msg.getProperty("label.map"),
                str(model, "mapsUrl", "")));
        details.add(DetailRow.plain(msg.getProperty("label.balance"), str(model, "balanceFormatted", "")));
        String deadline = str(model, "refundableUntilFormatted", "");
        if (!deadline.isBlank()) {
            details.add(DetailRow.plain(msg.getProperty("label.cancelDeadline"), deadline));
        }
        return new EmailSpec(
                fmt(msg, "booking-confirmed.subject", str(model, "clubName", ""), str(model, "reference", "")),
                msg.getProperty("booking-confirmed.title"),
                HEADER_COURT,
                msg.getProperty("booking-confirmed.badge"),
                fmt(msg, "booking-confirmed.lead", str(model, "customerName", "")),
                null,
                NoticeTone.INFO,
                details,
                msg.getProperty("booking-confirmed.cta"),
                str(model, "manageUrl", ""),
                msg.getProperty("booking-confirmed.extra"));
    }

    private EmailSpec buildBookingLink(Properties msg, Map<String, Object> model) {
        List<DetailRow> details = List.of(
                DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")),
                DetailRow.plain(msg.getProperty("label.club"), str(model, "clubName", "")),
                DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")),
                DetailRow.plain(msg.getProperty("label.when"), str(model, "dateTimeFormatted", "")));
        return new EmailSpec(
                fmt(msg, "booking-link.subject", str(model, "clubName", ""), str(model, "reference", "")),
                msg.getProperty("booking-link.title"),
                HEADER_COURT,
                null,
                fmt(msg, "booking-link.lead", str(model, "customerName", "")),
                null,
                NoticeTone.INFO,
                details,
                msg.getProperty("booking-link.cta"),
                str(model, "manageUrl", ""),
                msg.getProperty("booking-link.extra"));
    }

    private EmailSpec buildBookingReminder(Properties msg, Map<String, Object> model) {
        String day = str(model, "dayFormatted", str(model, "dateTimeFormatted", ""));
        List<DetailRow> details = List.of(
                DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")),
                DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")),
                DetailRow.plain(msg.getProperty("label.when"),
                        str(model, "dateTimeFormatted", "") + " (" + str(model, "timeRange", "") + ")"),
                DetailRow.withLink(msg.getProperty("label.address"),
                        str(model, "clubAddress", ""),
                        msg.getProperty("label.map"),
                        str(model, "mapsUrl", "")),
                DetailRow.plain(msg.getProperty("label.balance"), str(model, "balanceFormatted", "")));
        return new EmailSpec(
                fmt(msg, "booking-reminder.subject", day, str(model, "clubName", "")),
                fmt(msg, "booking-reminder.title", day),
                HEADER_COURT,
                msg.getProperty("booking-reminder.badge"),
                fmt(msg, "booking-reminder.lead", str(model, "customerName", ""), day, str(model, "clubName", "")),
                null,
                NoticeTone.INFO,
                details,
                msg.getProperty("booking-reminder.cta"),
                str(model, "manageUrl", ""),
                msg.getProperty("booking-reminder.extra"));
    }

    private EmailSpec buildBookingCancelled(Properties msg, Map<String, Object> model) {
        boolean byClub = "CLUB".equalsIgnoreCase(str(model, "cancelledBy", ""));
        boolean refunded = Boolean.TRUE.equals(model.get("refunded"));
        boolean alreadyRefunded = Boolean.TRUE.equals(model.get("alreadyRefunded"));
        String leadKey = byClub ? "booking-cancelled.lead.club" : "booking-cancelled.lead.customer";
        String notice;
        NoticeTone noticeTone;
        if (alreadyRefunded) {
            notice = fmt(msg, "booking-cancelled.notice.alreadyRefunded", str(model, "depositFormatted", ""));
            noticeTone = NoticeTone.INFO;
        } else if (refunded) {
            notice = fmt(msg, "booking-cancelled.notice.refund", str(model, "depositFormatted", ""));
            noticeTone = NoticeTone.INFO;
        } else {
            notice = msg.getProperty("booking-cancelled.notice.noRefund");
            noticeTone = NoticeTone.WARN;
        }
        List<DetailRow> details = List.of(
                DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")),
                DetailRow.plain(msg.getProperty("label.club"), str(model, "clubName", "")),
                DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")),
                DetailRow.plain(msg.getProperty("label.when"), str(model, "dateTimeFormatted", "")));
        return new EmailSpec(
                fmt(msg, "booking-cancelled.subject", str(model, "clubName", ""), str(model, "reference", "")),
                msg.getProperty("booking-cancelled.title"),
                HEADER_INK,
                null,
                fmt(msg, leadKey, str(model, "customerName", ""), str(model, "clubName", "")),
                notice,
                noticeTone,
                details,
                msg.getProperty("booking-cancelled.cta"),
                str(model, "clubUrl", ""),
                msg.getProperty("booking-cancelled.extra"));
    }

    private EmailSpec buildLatePaymentRefunded(Properties msg, Map<String, Object> model) {
        List<DetailRow> details = List.of(
                DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")),
                DetailRow.plain(msg.getProperty("label.club"), str(model, "clubName", "")),
                DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")),
                DetailRow.plain(msg.getProperty("label.when"), str(model, "dateTimeFormatted", "")));
        return new EmailSpec(
                fmt(msg, "late-payment-refunded.subject", str(model, "clubName", "")),
                msg.getProperty("late-payment-refunded.title"),
                HEADER_INK,
                msg.getProperty("booking-late.badge"),
                fmt(msg, "late-payment-refunded.lead", str(model, "customerName", "")),
                fmt(msg, "late-payment-refunded.notice", str(model, "depositFormatted", "")),
                NoticeTone.WARN,
                details,
                msg.getProperty("late-payment-refunded.cta"),
                str(model, "clubUrl", ""),
                msg.getProperty("late-payment-refunded.extra"));
    }

    private EmailSpec buildRefundSucceeded(Properties msg, Map<String, Object> model) {
        boolean fromPanel = Boolean.TRUE.equals(model.get("fromProviderPanel"));
        boolean bookingCancelled = Boolean.TRUE.equals(model.get("bookingCancelled"));
        String amount = str(model, "amountFormatted", str(model, "depositFormatted", ""));
        String clubPhone = str(model, "clubPhone", "");
        String lead = fromPanel
                ? fmt(msg, "refund-succeeded.lead.panel", str(model, "customerName", ""), amount,
                        str(model, "reference", ""), str(model, "clubName", ""))
                : fmt(msg, "refund-succeeded.lead.normal", str(model, "customerName", ""), amount,
                        str(model, "reference", ""), str(model, "clubName", ""));
        String notice = null;
        NoticeTone noticeTone = NoticeTone.WARN;
        if (fromPanel) {
            if (bookingCancelled) {
                notice = msg.getProperty("refund-succeeded.notice.panelCancelled");
                noticeTone = NoticeTone.INFO;
            } else {
                notice = clubPhone.isBlank()
                        ? msg.getProperty("refund-succeeded.notice.panelNoPhone")
                        : fmt(msg, "refund-succeeded.notice.panel", clubPhone);
            }
        }
        List<DetailRow> details = new ArrayList<>();
        details.add(DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")));
        details.add(DetailRow.plain(msg.getProperty("label.club"), str(model, "clubName", "")));
        details.add(DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")));
        details.add(DetailRow.plain(msg.getProperty("label.when"), str(model, "dateTimeFormatted", "")));
        details.add(DetailRow.plain(msg.getProperty("label.refund"), amount));
        if (fromPanel && !bookingCancelled && !clubPhone.isBlank()) {
            details.add(DetailRow.plain(msg.getProperty("label.clubPhone"), clubPhone));
        }
        return new EmailSpec(
                fmt(msg, "refund-succeeded.subject", str(model, "clubName", ""), str(model, "reference", "")),
                msg.getProperty("refund-succeeded.title"),
                HEADER_TURF,
                msg.getProperty("refund-succeeded.badge"),
                lead,
                notice,
                noticeTone,
                details,
                msg.getProperty("refund-succeeded.cta"),
                str(model, "manageUrl", ""),
                msg.getProperty("refund-succeeded.extra"));
    }

    private EmailSpec buildClubNewBooking(Properties msg, Map<String, Object> model) {
        List<DetailRow> details = new ArrayList<>();
        details.add(DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")));
        details.add(DetailRow.plain(msg.getProperty("label.player"), str(model, "customerName", "")));
        String phone = str(model, "customerPhone", "");
        if (!phone.isBlank()) {
            details.add(DetailRow.plain(msg.getProperty("label.phone"), phone));
        }
        details.add(DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")));
        details.add(DetailRow.plain(msg.getProperty("label.when"),
                str(model, "dateTimeFormatted", "") + " (" + str(model, "timeRange", "") + ")"));
        details.add(DetailRow.plain(msg.getProperty("label.deposit"), str(model, "depositFormatted", "")));
        details.add(DetailRow.plain(msg.getProperty("label.balance"), str(model, "balanceFormatted", "")));
        return new EmailSpec(
                fmt(msg, "club-new-booking.subject", str(model, "clubName", ""), str(model, "reference", "")),
                msg.getProperty("club-new-booking.title"),
                HEADER_INK,
                msg.getProperty("club-new-booking.badge"),
                fmt(msg, "club-new-booking.lead", str(model, "ownerName", ""), str(model, "clubName", "")),
                null,
                NoticeTone.INFO,
                details,
                msg.getProperty("club-new-booking.cta"),
                str(model, "adminUrl", ""),
                msg.getProperty("club-new-booking.extra"));
    }

    private EmailSpec buildClubAttention(Properties msg, Map<String, Object> model) {
        String reason = str(model, "reason", "REFUND_FAILED");
        boolean bookingCancelled = Boolean.TRUE.equals(model.get("bookingCancelled"));
        String suffix = switch (reason) {
            case "CHARGEBACK" -> "chargeback";
            case "PROVIDER_PANEL_REFUND" -> "providerPanel";
            default -> "refundFailed";
        };
        String headerBg = "PROVIDER_PANEL_REFUND".equals(reason) ? HEADER_INK : HEADER_DANGER;
        String amount = str(model, "amountFormatted", str(model, "depositFormatted", ""));
        String amountLabel = "CHARGEBACK".equals(reason)
                ? msg.getProperty("label.deposit")
                : msg.getProperty("label.refund");

        String badgeKey = "PROVIDER_PANEL_REFUND".equals(reason) && bookingCancelled
                ? "club-attention.badge.providerPanelCancelled"
                : "club-attention.badge." + suffix;
        String noticeKey = "PROVIDER_PANEL_REFUND".equals(reason) && bookingCancelled
                ? "club-attention.notice.providerPanelCancelled"
                : "club-attention.notice." + suffix;
        NoticeTone noticeTone = "PROVIDER_PANEL_REFUND".equals(reason) && bookingCancelled
                ? NoticeTone.INFO
                : NoticeTone.WARN;

        List<DetailRow> details = List.of(
                DetailRow.plain(msg.getProperty("label.reference"), str(model, "reference", "")),
                DetailRow.plain(msg.getProperty("label.club"), str(model, "clubName", "")),
                DetailRow.plain(msg.getProperty("label.player"), str(model, "customerName", "")),
                DetailRow.plain(msg.getProperty("label.court"), str(model, "courtName", "")),
                DetailRow.plain(msg.getProperty("label.when"), str(model, "dateTimeFormatted", "")),
                DetailRow.plain(amountLabel, amount));
        return new EmailSpec(
                fmt(msg, "club-attention.subject." + suffix, str(model, "reference", "")),
                msg.getProperty("club-attention.title." + suffix),
                headerBg,
                msg.getProperty(badgeKey),
                fmt(msg, "club-attention.lead." + suffix, str(model, "ownerName", ""), amount,
                        str(model, "reference", "")),
                msg.getProperty(noticeKey),
                noticeTone,
                details,
                msg.getProperty("club-attention.cta"),
                str(model, "adminUrl", ""),
                msg.getProperty("club-attention.extra"));
    }

    private String renderHtml(String lang, String brand, EmailSpec spec, String footer) {
        Map<String, String> vars = new LinkedHashMap<>();
        vars.put("lang", lang);
        vars.put("subject", spec.subject());
        vars.put("headerBg", spec.headerBg());
        vars.put("brandName", brand);
        vars.put("title", spec.title());
        vars.put("footer", footer);

        Map<String, String> trustedFragments = new LinkedHashMap<>();
        trustedFragments.put("badgeHtml", renderBadgeHtml(spec.badge()));
        trustedFragments.put("leadHtml",
                "<p style=\"margin:0 0 16px 0;font-size:16px;line-height:1.5;color:#0A1F44;\">"
                        + escapeHtml(spec.lead()) + "</p>");
        trustedFragments.put("noticeHtml", renderNoticeHtml(spec.notice(), spec.noticeTone()));
        trustedFragments.put("detailsHtml", renderDetailsHtml(spec.details()));
        trustedFragments.put("ctaHtml", renderCtaHtml(spec.ctaLabel(), spec.ctaUrl()));
        trustedFragments.put("extraHtml", spec.extra() == null || spec.extra().isBlank()
                ? ""
                : "<p style=\"margin:16px 0 8px 0;font-size:14px;line-height:1.5;color:#4B5D7E;\">"
                        + escapeHtml(spec.extra()) + "</p>");

        return interpolate(layoutHtml, vars, trustedFragments);
    }

    private static String renderBadgeHtml(@Nullable String badge) {
        if (badge == null || badge.isBlank()) {
            return "";
        }
        return "<div style=\"margin-top:12px;\">"
                + "<span style=\"display:inline-block;background-color:#D9EA2F;color:#0A1F44;"
                + "font-size:12px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;"
                + "padding:4px 10px;\">" + escapeHtml(badge) + "</span></div>";
    }

    private static String renderNoticeHtml(@Nullable String notice, NoticeTone tone) {
        if (notice == null || notice.isBlank()) {
            return "";
        }
        String bg = tone == NoticeTone.WARN ? "#FFF1D6" : "#F3F6FB";
        String color = tone == NoticeTone.WARN ? "#855300" : "#0A1F44";
        String border = tone == NoticeTone.WARN ? "#855300" : "#0B57C2";
        return "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\""
                + " style=\"margin:0 0 18px 0;background-color:" + bg + ";border-left:4px solid " + border + ";\">"
                + "<tr><td style=\"padding:12px 14px;font-size:15px;line-height:1.45;font-weight:600;color:" + color + ";\">"
                + escapeHtml(notice) + "</td></tr></table>";
    }

    private static String renderDetailsHtml(List<DetailRow> details) {
        if (details.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        sb.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"")
                .append(" style=\"margin:0 0 20px 0;border-top:2px solid #0A1F44;\">");
        for (DetailRow row : details) {
            sb.append("<tr>")
                    .append("<td style=\"padding:10px 8px 10px 0;border-bottom:1px solid #D3DCEA;")
                    .append("font-size:13px;font-weight:600;color:#4B5D7E;vertical-align:top;width:38%;\">")
                    .append(escapeHtml(row.label()))
                    .append("</td>")
                    .append("<td style=\"padding:10px 0;border-bottom:1px solid #D3DCEA;")
                    .append("font-size:15px;font-weight:700;color:#0A1F44;vertical-align:top;\">")
                    .append(escapeHtml(row.value()));
            if (row.linkUrl() != null && !row.linkUrl().isBlank()) {
                sb.append(" <a href=\"").append(escapeHtml(row.linkUrl())).append("\"")
                        .append(" style=\"color:#0B57C2;text-decoration:underline;font-weight:700;\">")
                        .append(escapeHtml(row.linkLabel())).append("</a>");
            }
            sb.append("</td></tr>");
        }
        sb.append("</table>");
        return sb.toString();
    }

    private static String renderCtaHtml(@Nullable String label, @Nullable String url) {
        if (label == null || label.isBlank() || url == null || url.isBlank()) {
            return "";
        }
        return "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:4px 0 8px 0;\">"
                + "<tr><td style=\"background-color:#0A1F44;\">"
                + "<a href=\"" + escapeHtml(url) + "\" style=\"display:inline-block;padding:14px 24px;"
                + "font-size:16px;font-weight:800;color:#FFFFFF;text-decoration:none;\">"
                + escapeHtml(label) + "</a></td></tr></table>";
    }

    private static String renderText(String brand, EmailSpec spec, String footer) {
        StringBuilder sb = new StringBuilder();
        sb.append(brand.toUpperCase(Locale.ROOT)).append(" — ").append(spec.title()).append("\n\n");
        sb.append(spec.lead()).append("\n\n");
        if (spec.notice() != null && !spec.notice().isBlank()) {
            sb.append(spec.notice()).append("\n\n");
        }
        if (!spec.details().isEmpty()) {
            for (DetailRow row : spec.details()) {
                sb.append("- ").append(row.label()).append(": ").append(row.value());
                if (row.linkUrl() != null && !row.linkUrl().isBlank()) {
                    sb.append(" (").append(row.linkUrl()).append(")");
                }
                sb.append("\n");
            }
            sb.append("\n");
        }
        if (spec.ctaLabel() != null && !spec.ctaLabel().isBlank() && spec.ctaUrl() != null && !spec.ctaUrl().isBlank()) {
            sb.append(spec.ctaLabel()).append(": ").append(spec.ctaUrl()).append("\n\n");
        }
        if (spec.extra() != null && !spec.extra().isBlank()) {
            sb.append(spec.extra()).append("\n\n");
        }
        sb.append("---\n").append(footer).append("\n");
        return sb.toString();
    }

    private static String interpolate(String template, Map<String, String> escapedVars,
                                      Map<String, String> trustedFragments) {
        Matcher matcher = PLACEHOLDER.matcher(template);
        StringBuilder out = new StringBuilder(template.length() + 256);
        while (matcher.find()) {
            String trustedKey = matcher.group(1);
            String escapedKey = matcher.group(2);
            String replacement;
            if (trustedKey != null) {
                replacement = trustedFragments.getOrDefault(trustedKey, "");
            } else {
                replacement = escapeHtml(escapedVars.getOrDefault(escapedKey, ""));
            }
            matcher.appendReplacement(out, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    static String escapeHtml(@Nullable String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '&' -> sb.append("&amp;");
                case '<' -> sb.append("&lt;");
                case '>' -> sb.append("&gt;");
                case '"' -> sb.append("&quot;");
                case '\'' -> sb.append("&#39;");
                default -> sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String fmt(Properties props, String key, Object... args) {
        String pattern = props.getProperty(key);
        if (pattern == null) {
            throw new IllegalStateException("Missing mail message key: " + key);
        }
        return MessageFormat.format(pattern.replace("'", "''"), args);
    }

    private static String str(Map<String, Object> model, String key, String fallback) {
        Object value = model.get(key);
        return value == null ? fallback : String.valueOf(value);
    }

    private static String readResource(String path) {
        try (InputStream in = MailRenderer.class.getResourceAsStream(path)) {
            if (in == null) {
                throw new IllegalStateException("Missing classpath resource: " + path);
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static Properties loadProperties(String path) {
        Properties props = new Properties();
        try (InputStream in = MailRenderer.class.getResourceAsStream(path)) {
            if (in == null) {
                throw new IllegalStateException("Missing classpath resource: " + path);
            }
            props.load(new InputStreamReader(in, StandardCharsets.UTF_8));
            return props;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private enum NoticeTone {
        INFO,
        WARN
    }

    private record DetailRow(String label, String value, @Nullable String linkLabel, @Nullable String linkUrl) {
        static DetailRow plain(String label, String value) {
            return new DetailRow(label, value, null, null);
        }

        static DetailRow withLink(String label, String value, String linkLabel, String linkUrl) {
            return new DetailRow(label, value, linkLabel, linkUrl);
        }
    }

    private record EmailSpec(String subject, String title, String headerBg, @Nullable String badge,
                             String lead, @Nullable String notice, NoticeTone noticeTone,
                             List<DetailRow> details, @Nullable String ctaLabel, @Nullable String ctaUrl,
                             @Nullable String extra) {
    }
}
