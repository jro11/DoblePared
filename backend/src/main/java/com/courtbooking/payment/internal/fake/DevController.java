package com.courtbooking.payment.internal.fake;

import com.courtbooking.api.DevApi;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.shared.ApiException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

/** The buttons of {@code /dev/checkout/:orderId}. Only with the fake provider. */
@RestController
@ConditionalOnProperty(name = "app.payments.provider", havingValue = "fake")
class DevController implements DevApi {

    private final FakeCheckout checkout;

    DevController(FakeCheckout checkout) {
        this.checkout = checkout;
    }

    @Override
    public ResponseEntity<Void> resolveFakePayment(String orderId, String outcome) {
        boolean approved = switch (outcome) {
            case "approve" -> true;
            case "reject" -> false;
            default -> throw new ApiException(ErrorCode.VALIDATION_FAILED);
        };
        switch (checkout.resolve(orderId, approved)) {
            case RESOLVED -> { }
            case NOT_FOUND -> throw new ApiException(ErrorCode.NOT_FOUND);
            case CONFLICT -> throw new ApiException(ErrorCode.CONFLICT);
        }
        return ResponseEntity.noContent().build();
    }
}
