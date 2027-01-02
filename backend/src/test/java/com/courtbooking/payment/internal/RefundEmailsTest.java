package com.courtbooking.payment.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.identity.ClubRole;
import com.courtbooking.payment.internal.fake.FakeCheckout;
import com.courtbooking.payment.internal.fake.FakeGateway;
import com.courtbooking.payment.internal.fake.FakeGateway.Operation;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.context.ApplicationContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.client.RestClient;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;

/**
 * What the owners and the player receive when the money of a booking goes back, or does not: the
 * real booking, payment and notification modules, read from a real mail server (spec 05).
 */
@TestPropertySource(properties = "app.payments.jobs.enabled=false")
class RefundEmailsTest extends IntegrationTest {

    private static final int SMTP_PORT = 1025;
    private static final int HTTP_PORT = 8025;
    private static final GenericContainer<?> MAILPIT =
            new GenericContainer<>(DockerImageName.parse("axllent/mailpit:v1.35.1"))
                    .withExposedPorts(SMTP_PORT, HTTP_PORT)
                    .waitingFor(Wait.forHttp("/api/v1/messages").forPort(HTTP_PORT));

    static {
        MAILPIT.start();
    }

    private static final String SLUG = "club-emails";
    private static final String PLAYER = "jugadora@example.com";
    private static final String OWNER = "duenia@example.com";
    private static final String SECOND_OWNER = "duenio@example.com";

    @Autowired
    private MockMvc mvc;
    @Autowired
    private FakeGateway provider;
    @Autowired
    private FakeCheckout checkoutPage;
    @Autowired
    private PaymentNotifications notifications;
    @Autowired
    private RefundSender refunds;
    @Autowired
    private JavaMailSenderImpl mailSender;
    @Autowired
    private ApplicationContext context;

    private RestClient mailpit;
    private UUID court;

    @DynamicPropertySource
    static void mailServer(DynamicPropertyRegistry registry) {
        registry.add("spring.mail.host", MAILPIT::getHost);
        registry.add("spring.mail.port", () -> MAILPIT.getMappedPort(SMTP_PORT));
    }

    @BeforeEach
    void openClub() {
        provider.reset();
        checkoutPage.reset();
        mailSender.setHost(MAILPIT.getHost());
        mailSender.setPort(MAILPIT.getMappedPort(SMTP_PORT));
        mailpit = RestClient.create("http://" + MAILPIT.getHost() + ":" + MAILPIT.getMappedPort(HTTP_PORT));
        emptyTheMailbox();
        UUID club = data.club().slug(SLUG).name("Club Emails").insert();
        court = data.court(club).name("Cancha 1").insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(club, weekday, 540, 1440);
        }
        data.priceRule(club).price(2_400_000).insert();
        data.member(club, data.user(OWNER, "Dueña Uno"), ClubRole.OWNER);
        data.member(club, data.user(SECOND_OWNER, "Dueño Dos"), ClubRole.OWNER);
        data.member(club, data.user("staff@example.com", "Staff"), ClubRole.STAFF);
    }

    @Test
    void ac_04_11_aRefundFromThePanelSendsOneEmailToThePlayerAndOneToEachOwner() throws Exception {
        Booked booked = paid();
        provider.change(booked.orderId(), OrderStatus.REFUNDED);

        for (int copy = 0; copy < 3; copy++) {
            notifications.receive(booked.orderId(), "order.refunded", "{}");
            refunds.run();
            sendEmails();
        }

        assertThat(recipients()).containsExactlyInAnyOrder(PLAYER, OWNER, SECOND_OWNER);
        for (String recipient : List.of(PLAYER, OWNER, SECOND_OWNER)) {
            assertThat(textTo(recipient)).contains(booked.reference()).containsIgnoringCase("sigue confirmada");
        }
        assertThat(textTo(PLAYER)).contains("7.200");
        assertThat(sentTypes()).containsExactlyInAnyOrder("refund-succeeded", "club-attention", "club-attention");
    }

    @Test
    void aRefundThatFailsIsToldOnceToEachOwnerAndNeverToThePlayerAsDone() throws Exception {
        Booked booked = paid();
        cancel(booked);
        sendEmails();
        assertThat(recipients()).contains(PLAYER);
        emptyTheMailbox();
        jdbc.sql("DELETE FROM outbox_message").update();
        provider.failNext(Operation.REFUND, 6);

        for (int attempt = 0; attempt < 8; attempt++) {
            refunds.run();
            sendEmails();
            clock.advance(Duration.ofHours(13));
        }

        assertThat(recipients()).containsExactlyInAnyOrder(OWNER, SECOND_OWNER);
        assertThat(textTo(OWNER)).contains(booked.reference()).contains("7.200");
        assertThat(sentTypes()).containsExactly("club-attention", "club-attention");
    }

    private Booked paid() throws Exception {
        Booked booked = book();
        mvc.perform(withCsrf(post("/api/v1/dev/fake-payments/{orderId}/approve", booked.orderId())))
                .andExpect(status().isNoContent());
        sendEmails();
        emptyTheMailbox();
        jdbc.sql("DELETE FROM outbox_message").update();
        return booked;
    }

    private Booked book() throws Exception {
        Instant startsAt = LocalDate.of(2027, 1, 10).atTime(LocalTime.parse("18:00"))
                .atZone(ZoneId.of("America/Argentina/Cordoba")).toInstant();
        String body = """
                {"courtId": "%s", "startsAt": "%s", "locale": "es",
                 "customer": {"name": "Ana Pérez", "email": "%s", "phone": "+54 351 555 0000"}}
                """.formatted(court, startsAt, PLAYER);
        MvcResult result = mvc.perform(withCsrf(post("/api/v1/clubs/{slug}/bookings", SLUG))
                        .header("Idempotency-Key", UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andReturn();
        String json = result.getResponse().getContentAsString();
        String reference = JsonPath.read(json, "$.reference");
        String orderId = jdbc.sql("""
                        SELECT p.provider_order_id FROM payment p JOIN booking b ON b.id = p.booking_id
                        WHERE b.reference = :reference""")
                .param("reference", reference).query(String.class).single();
        return new Booked(reference, JsonPath.read(json, "$.manageToken"), orderId);
    }

    private void cancel(Booked booked) throws Exception {
        mvc.perform(withCsrf(post("/api/v1/bookings/{reference}/cancel", booked.reference()))
                        .header("X-Manage-Token", booked.manageToken()))
                .andExpect(status().isOk());
    }

    /** One turn of the job of the notification module. */
    private void sendEmails() {
        ReflectionTestUtils.invokeMethod(context.getBean("outboxSender"), "run");
    }

    private List<String> sentTypes() {
        return jdbc.sql("SELECT type FROM outbox_message WHERE status = 'SENT'").query(String.class).list();
    }

    private void emptyTheMailbox() {
        mailpit.delete().uri("/api/v1/messages").retrieve().toBodilessEntity();
    }

    private String messages() {
        return mailpit.get().uri("/api/v1/messages?limit=100").retrieve().body(String.class);
    }

    private List<String> recipients() {
        return JsonPath.read(messages(), "$.messages[*].To[*].Address");
    }

    private String textTo(String recipient) {
        List<String> ids = JsonPath.read(messages(),
                "$.messages[?(@.To[0].Address == '" + recipient + "')].ID");
        assertThat(ids).hasSize(1);
        return JsonPath.read(mailpit.get().uri("/api/v1/message/{id}", ids.getFirst()).retrieve()
                .body(String.class), "$.Text");
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) {
        return request.cookie(new Cookie("XSRF-TOKEN", "test-csrf")).header("X-XSRF-TOKEN", "test-csrf");
    }

    private record Booked(String reference, String manageToken, String orderId) {
    }
}
