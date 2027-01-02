package com.courtbooking.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import org.junit.jupiter.api.Test;

class MailRendererTest {

    private final MailRenderer renderer = new MailRenderer();

    @Test
    void ac_05_05_rendersAllTemplatesInSpanishAndEnglishWithSampleData() {
        List<SampleTemplate> templates = List.of(
                new SampleTemplate("verify-email", baseAuthModel()),
                new SampleTemplate("reset-password", baseAuthModel()),
                new SampleTemplate("booking-confirmed", baseBookingModel()),
                new SampleTemplate("booking-link", baseBookingModel()),
                new SampleTemplate("booking-reminder", baseBookingModel()),
                new SampleTemplate("booking-cancelled", cancelledModel("CUSTOMER", true, false)),
                new SampleTemplate("booking-cancelled", cancelledModel("CLUB", false, false)),
                new SampleTemplate("booking-cancelled", cancelledModel("CUSTOMER", false, true)),
                new SampleTemplate("late-payment-refunded", baseBookingModel()),
                new SampleTemplate("refund-succeeded", refundModel(false, false)),
                new SampleTemplate("refund-succeeded", refundModel(true, false)),
                new SampleTemplate("refund-succeeded", refundModel(true, true)),
                new SampleTemplate("club-new-booking", ownerBookingModel()),
                new SampleTemplate("club-attention", attentionModel("REFUND_FAILED", false)),
                new SampleTemplate("club-attention", attentionModel("CHARGEBACK", false)),
                new SampleTemplate("club-attention", attentionModel("PROVIDER_PANEL_REFUND", false)),
                new SampleTemplate("club-attention", attentionModel("PROVIDER_PANEL_REFUND", true)));

        for (SampleTemplate sample : templates) {
            RenderedEmail es = renderer.render(sample.type(), Locale.forLanguageTag("es"), sample.model());
            RenderedEmail en = renderer.render(sample.type(), Locale.ENGLISH, sample.model());

            assertValidEmail(sample.type(), "es", es);
            assertValidEmail(sample.type(), "en", en);
            assertThat(es.subject())
                    .as("Spanish and English subjects should differ for %s", sample.type())
                    .isNotEqualTo(en.subject());
        }
    }

    @Test
    void ac_05_06_escapesHtmlInCustomerClubAndCourtNames() {
        Map<String, Object> model = new LinkedHashMap<>(baseBookingModel());
        model.put("customerName", "<script>alert('xss')</script>");
        model.put("clubName", "<b>Club & \"Norte\"</b>");
        model.put("courtName", "<img src=x onerror=alert(1)>");

        RenderedEmail rendered = renderer.render("booking-confirmed", Locale.forLanguageTag("es"), model);

        assertThat(rendered.html())
                .doesNotContain("<script>")
                .doesNotContain("<img src=x")
                .doesNotContain("<b>Club")
                .contains("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;")
                .contains("&lt;b&gt;Club &amp; &quot;Norte&quot;&lt;/b&gt;")
                .contains("&lt;img src=x onerror=alert(1)&gt;");
    }

    @Test
    void reminderUsesMatchDayInsteadOfTomorrowInBothLanguages() {
        Map<String, Object> esModel = new LinkedHashMap<>(baseBookingModel());
        esModel.put("dayFormatted", "domingo 10 de enero");
        RenderedEmail es = renderer.render("booking-reminder", Locale.forLanguageTag("es"), esModel);
        assertThat(es.subject()).contains("domingo 10 de enero").doesNotContainIgnoringCase("mañana");
        assertThat(es.text()).contains("domingo 10 de enero").doesNotContainIgnoringCase("mañana");

        Map<String, Object> enModel = new LinkedHashMap<>(baseBookingModel());
        enModel.put("dayFormatted", "Sunday, January 10");
        RenderedEmail en = renderer.render("booking-reminder", Locale.ENGLISH, enModel);
        assertThat(en.subject()).contains("Sunday, January 10").doesNotContainIgnoringCase("tomorrow");
        assertThat(en.text()).contains("Sunday, January 10").doesNotContainIgnoringCase("tomorrow");
    }

    @Test
    void latePaymentSaysSlotNoLongerAvailableWithoutClaimingSomeoneElseTookIt() {
        RenderedEmail es = renderer.render("late-payment-refunded", Locale.forLanguageTag("es"), baseBookingModel());
        RenderedEmail en = renderer.render("late-payment-refunded", Locale.ENGLISH, baseBookingModel());
        assertThat(es.text()).doesNotContainIgnoringCase("alguien más");
        assertThat(en.text()).doesNotContainIgnoringCase("someone else");
    }

    @Test
    void spanishTemplatesUseEmailNotCorreoAndChargebackUsesDepositLabel() {
        RenderedEmail verify = renderer.render("verify-email", Locale.forLanguageTag("es"), baseAuthModel());
        assertThat(verify.subject()).containsIgnoringCase("email").doesNotContainIgnoringCase("correo");
        assertThat(verify.text()).containsIgnoringCase("email").doesNotContainIgnoringCase("correo");

        RenderedEmail link = renderer.render("booking-link", Locale.forLanguageTag("es"), baseBookingModel());
        assertThat(link.text()).doesNotContainIgnoringCase("correo");

        RenderedEmail chargebackEs = renderer.render("club-attention", Locale.forLanguageTag("es"),
                attentionModel("CHARGEBACK", false));
        assertThat(chargebackEs.text()).contains("Seña pagada").doesNotContain("Devolución:");

        RenderedEmail chargebackEn = renderer.render("club-attention", Locale.ENGLISH,
                attentionModel("CHARGEBACK", false));
        assertThat(chargebackEn.text()).contains("Deposit paid").doesNotContain("Refund:");
    }

    @Test
    void spanishAndEnglishMessageBundlesHaveIdenticalKeys() throws Exception {
        Properties es = new Properties();
        Properties en = new Properties();
        try (var inEs = MailRenderer.class.getResourceAsStream("/mail/messages_es.properties");
             var inEn = MailRenderer.class.getResourceAsStream("/mail/messages_en.properties")) {
            es.load(new InputStreamReader(inEs, StandardCharsets.UTF_8));
            en.load(new InputStreamReader(inEn, StandardCharsets.UTF_8));
        }
        assertThat(es.stringPropertyNames()).containsExactlyInAnyOrderElementsOf(en.stringPropertyNames());
    }

    private static void assertValidEmail(String type, String lang, RenderedEmail email) {
        assertThat(email.subject()).as("%s [%s] subject", type, lang).isNotBlank();
        assertThat(email.html()).as("%s [%s] html", type, lang)
                .isNotBlank()
                .contains("<!DOCTYPE html>")
                .contains("600px")
                .doesNotContain("{{");
        assertThat(email.text()).as("%s [%s] text", type, lang)
                .isNotBlank()
                .doesNotContain("{{");
    }

    private static Map<String, Object> baseAuthModel() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("brandName", "Doble Pared");
        m.put("fullName", "Ana Gómez");
        m.put("url", "http://localhost:4200/verificar-email?token=abc123");
        m.put("expiresAtFormatted", "sábado 10 de enero, 15:00");
        return m;
    }

    private static Map<String, Object> baseBookingModel() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("brandName", "Doble Pared");
        m.put("reference", "AB23CD45");
        m.put("customerName", "Ana Gómez");
        m.put("customerEmail", "ana@example.com");
        m.put("customerPhone", "+54 351 555-0100");
        m.put("clubName", "Club Demo");
        m.put("clubAddress", "Av. Colón 1234, Córdoba");
        m.put("clubPhone", "+54 351 400-1234");
        m.put("mapsUrl", "https://www.google.com/maps/search/?api=1&query=Av.+Col%C3%B3n+1234%2C+C%C3%B3rdoba");
        m.put("courtName", "Cancha 1");
        m.put("dayFormatted", "domingo 10 de enero");
        m.put("dateTimeFormatted", "domingo 10 de enero, 19:30");
        m.put("timeRange", "19:30–21:00");
        m.put("totalFormatted", "$\u00A024.000");
        m.put("depositFormatted", "$\u00A07.200");
        m.put("balanceFormatted", "$\u00A016.800");
        m.put("refundableUntilFormatted", "sábado 9 de enero, 19:30");
        m.put("manageUrl", "http://localhost:4200/reserva/AB23CD45?token=signed");
        m.put("clubUrl", "http://localhost:4200/c/club-demo");
        m.put("adminUrl", "http://localhost:4200/admin/01950000-0000-7000-8000-000000000001/agenda");
        return m;
    }

    private static Map<String, Object> cancelledModel(String cancelledBy, boolean refunded, boolean alreadyRefunded) {
        Map<String, Object> m = new LinkedHashMap<>(baseBookingModel());
        m.put("cancelledBy", cancelledBy);
        m.put("refunded", refunded);
        m.put("alreadyRefunded", alreadyRefunded);
        return m;
    }

    private static Map<String, Object> refundModel(boolean fromProviderPanel, boolean bookingCancelled) {
        Map<String, Object> m = new LinkedHashMap<>(baseBookingModel());
        m.put("amountFormatted", "$\u00A07.200");
        m.put("fromProviderPanel", fromProviderPanel);
        m.put("bookingCancelled", bookingCancelled);
        return m;
    }

    private static Map<String, Object> ownerBookingModel() {
        Map<String, Object> m = new LinkedHashMap<>(baseBookingModel());
        m.put("ownerName", "Carlos Dueño");
        return m;
    }

    private static Map<String, Object> attentionModel(String reason, boolean bookingCancelled) {
        Map<String, Object> m = new LinkedHashMap<>(ownerBookingModel());
        m.put("reason", reason);
        m.put("amountFormatted", "$\u00A07.200");
        m.put("bookingCancelled", bookingCancelled);
        return m;
    }

    private record SampleTemplate(String type, Map<String, Object> model) {
    }
}
