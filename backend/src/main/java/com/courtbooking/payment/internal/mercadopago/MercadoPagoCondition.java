package com.courtbooking.payment.internal.mercadopago;

import com.courtbooking.payment.internal.PaymentProvider;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.core.type.AnnotatedTypeMetadata;

/**
 * Reads the provider as the settings do, so every spelling they accept, such as {@code mercadopago}
 * or {@code MERCADO_PAGO}, brings the adapter.
 */
class MercadoPagoCondition implements Condition {

    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        return Binder.get(context.getEnvironment())
                .bind("app.payments.provider", PaymentProvider.class)
                .orElse(null) == PaymentProvider.MERCADO_PAGO;
    }
}
