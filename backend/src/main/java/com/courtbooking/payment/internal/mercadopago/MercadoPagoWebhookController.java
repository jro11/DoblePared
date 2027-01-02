package com.courtbooking.payment.internal.mercadopago;

import com.courtbooking.api.WebhooksApi;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.payment.internal.ClubId;
import com.courtbooking.payment.internal.PaymentCredentials;
import com.courtbooking.payment.internal.PaymentGatewayException;
import com.courtbooking.payment.internal.PaymentNotifications;
import com.courtbooking.shared.ApiException;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;

/**
 * The notifications of Mercado Pago (spec 04). A signed one is stored and answered at once, and
 * processed afterwards: the body is kept for auditing and never believed.
 */
@RestController
@Conditional(MercadoPagoCondition.class)
class MercadoPagoWebhookController implements WebhooksApi {

    private static final Logger log = LoggerFactory.getLogger(MercadoPagoWebhookController.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    /**
     * A notification does not say its club, and today every club has the same secret. With
     * accounts per club, this is where the club has to be found.
     */
    private static final ClubId ANY_CLUB = new ClubId(new UUID(0, 0));

    private final PaymentCredentials credentials;
    private final PaymentNotifications notifications;
    private final WebhookQueue queue;

    MercadoPagoWebhookController(PaymentCredentials credentials, PaymentNotifications notifications,
            WebhookQueue queue) {
        this.credentials = credentials;
        this.notifications = notifications;
        this.queue = queue;
    }

    @Override
    public ResponseEntity<Void> mercadoPagoWebhook(String dataId, String xSignature, String xRequestId,
            Map<String, Object> requestBody, @Nullable String type) {
        String secret = credentials.forClub(ANY_CLUB).webhookSecret();
        if (!MercadoPagoSignature.isValid(xSignature, xRequestId, dataId, secret)) {
            throw new ApiException(ErrorCode.UNAUTHENTICATED);
        }
        String action = requestBody.get("action") instanceof String text ? text : null;
        UUID event = notifications.record(dataId, action, JSON.writeValueAsString(requestBody));
        queue.submit(() -> process(event, dataId));
        return ResponseEntity.ok().build();
    }

    private void process(UUID event, String orderId) {
        try {
            notifications.handle(event, orderId);
        } catch (RuntimeException failure) {
            // Only the messages of the gateway are known to carry no data of anyone.
            log.warn("The notification of order {} could not be processed now and will be retried: {}", orderId,
                    failure instanceof PaymentGatewayException ? failure.getMessage()
                            : failure.getClass().getSimpleName());
        }
    }
}
