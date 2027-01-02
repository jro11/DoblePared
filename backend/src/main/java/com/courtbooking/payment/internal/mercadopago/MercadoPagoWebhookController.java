package com.courtbooking.payment.internal.mercadopago;

import com.courtbooking.api.WebhooksApi;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.payment.internal.ClubId;
import com.courtbooking.payment.internal.PaymentCredentials;
import com.courtbooking.payment.internal.PaymentGatewayException;
import com.courtbooking.payment.internal.PaymentNotifications;
import com.courtbooking.shared.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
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

    /** The address is public: anybody can make us refuse, and that must not fill the log. */
    private static final Duration WARNING_INTERVAL = Duration.ofMinutes(1);

    private final AtomicReference<@Nullable Instant> lastWarning = new AtomicReference<>();
    private final PaymentCredentials credentials;
    private final PaymentNotifications notifications;
    private final WebhookQueue queue;
    private final Clock clock;

    MercadoPagoWebhookController(PaymentCredentials credentials, PaymentNotifications notifications,
            WebhookQueue queue, Clock clock) {
        this.credentials = credentials;
        this.notifications = notifications;
        this.queue = queue;
        this.clock = clock;
    }

    /**
     * Runs before the arguments of the request are read: without what signs it, a notification is
     * not trusted, 401 (docs/05-security.md), instead of the 400 of a missing argument.
     */
    @ModelAttribute
    void requireWhatSigns(HttpServletRequest request) {
        if (request.getHeader("x-signature") == null || request.getHeader("x-request-id") == null) {
            throw refused();
        }
    }

    @Override
    public ResponseEntity<Void> mercadoPagoWebhook(String dataId, String xSignature, String xRequestId,
            Map<String, Object> requestBody, @Nullable String type) {
        String secret = credentials.forClub(ANY_CLUB).webhookSecret();
        if (!MercadoPagoSignature.isValid(xSignature, xRequestId, dataId, secret)) {
            throw refused();
        }
        String action = requestBody.get("action") instanceof String text ? text : null;
        UUID event = notifications.record(dataId, action, JSON.writeValueAsString(requestBody));
        queue.submit(() -> process(event, dataId));
        return ResponseEntity.ok().build();
    }

    /** Says it, with no value of the request: a wrong secret would lose every notification in silence. */
    private ApiException refused() {
        Instant now = clock.instant();
        Instant last = lastWarning.get();
        if ((last == null || Duration.between(last, now).abs().compareTo(WARNING_INTERVAL) >= 0)
                && lastWarning.compareAndSet(last, now)) {
            log.warn("A notification of Mercado Pago was refused: its signature is not valid or missing. "
                    + "If all of them are, check MP_WEBHOOK_SECRET");
        }
        return new ApiException(ErrorCode.UNAUTHENTICATED);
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
