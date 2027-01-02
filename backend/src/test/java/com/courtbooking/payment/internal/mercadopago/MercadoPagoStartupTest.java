package com.courtbooking.payment.internal.mercadopago;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.testing.IntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

/** With the fake provider, the default of the tests, nothing of Mercado Pago exists. */
class MercadoPagoStartupTest extends IntegrationTest {

    @Autowired
    private ApplicationContext context;
    @Autowired
    private MockMvc mvc;

    @Test
    void theAdapterAndItsWebhookDoNotExistWithAnotherProvider() throws Exception {
        assertThat(context.getBeanNamesForType(MercadoPagoGateway.class)).isEmpty();
        mvc.perform(post("/api/v1/webhooks/mercado-pago")
                        .queryParam("data.id", "ORDTST01NOBODY")
                        .header("x-signature", "ts=1,v1=00")
                        .header("x-request-id", "request-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isNotFound());
    }
}
