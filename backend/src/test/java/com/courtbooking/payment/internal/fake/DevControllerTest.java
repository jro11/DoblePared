package com.courtbooking.payment.internal.fake;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.payment.CheckoutDetails;
import com.courtbooking.payment.NewPayment;
import com.courtbooking.payment.Payments;
import com.courtbooking.testing.IntegrationTest;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

class DevControllerTest extends IntegrationTest {

    @Autowired
    private MockMvc mvc;
    @Autowired
    private Payments payments;
    @Autowired
    private TransactionTemplate transaction;

    @ParameterizedTest
    @CsvSource({"approve, PAID", "reject, FAILED"})
    void resolvingAFakePaymentFollowsThePathOfANotification(String outcome, String expected) throws Exception {
        UUID club = data.club().insert();
        UUID booking = data.booking(club, data.court(club).insert()).status(BookingStatus.PENDING_PAYMENT).insert();
        UUID payment = transaction.execute(tx -> payments.open(new NewPayment(booking, club, 720_000, "ARS")));
        String orderId = payments.checkout(payment,
                        new CheckoutDetails("Seña", "ana@example.com", Duration.ofMinutes(10), "K7M2QX9P"))
                .providerOrderId();

        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/{outcome}", orderId, outcome).with(csrf()))
                .andExpect(status().isNoContent());

        assertThat(jdbc.sql("SELECT status FROM payment WHERE id = :id").param("id", payment)
                .query(String.class).single()).isEqualTo(expected);
        assertThat(count("payment_webhook_event")).isEqualTo(1);
    }

    @Test
    void anUnknownOrderIsNotFound() throws Exception {
        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/approve", "nope").with(csrf()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void anOutcomeOtherThanApproveOrRejectIsInvalid() throws Exception {
        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/maybe", "nope").with(csrf()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }

    @ParameterizedTest
    @CsvSource({"approve, PAID", "reject, FAILED"})
    void repeatingTheSameOutcomeStillReturnsNoContent(String outcome, String expected) throws Exception {
        UUID club = data.club().insert();
        UUID booking = data.booking(club, data.court(club).insert()).status(BookingStatus.PENDING_PAYMENT).insert();
        UUID payment = transaction.execute(tx -> payments.open(new NewPayment(booking, club, 720_000, "ARS")));
        String orderId = payments.checkout(payment,
                        new CheckoutDetails("Seña", "ana@example.com", Duration.ofMinutes(10), "K7M2QX9P"))
                .providerOrderId();

        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/{outcome}", orderId, outcome).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/{outcome}", orderId, outcome).with(csrf()))
                .andExpect(status().isNoContent());

        assertThat(jdbc.sql("SELECT status FROM payment WHERE id = :id").param("id", payment)
                .query(String.class).single()).isEqualTo(expected);
    }

    @ParameterizedTest
    @CsvSource({"approve, reject, PAID", "reject, approve, FAILED"})
    void resolvingAnOrderThatAlreadyEndedInAnotherWayReturnsConflict(String first, String opposite, String expected)
            throws Exception {
        UUID club = data.club().insert();
        UUID booking = data.booking(club, data.court(club).insert()).status(BookingStatus.PENDING_PAYMENT).insert();
        UUID payment = transaction.execute(tx -> payments.open(new NewPayment(booking, club, 720_000, "ARS")));
        String orderId = payments.checkout(payment,
                        new CheckoutDetails("Seña", "ana@example.com", Duration.ofMinutes(10), "K7M2QX9P"))
                .providerOrderId();

        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/{outcome}", orderId, first).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(post("/api/v1/dev/fake-payments/{orderId}/{outcome}", orderId, opposite).with(csrf()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        assertThat(jdbc.sql("SELECT status FROM payment WHERE id = :id").param("id", payment)
                .query(String.class).single()).isEqualTo(expected);
        assertThat(count("payment_webhook_event")).isEqualTo(1);
    }
}
