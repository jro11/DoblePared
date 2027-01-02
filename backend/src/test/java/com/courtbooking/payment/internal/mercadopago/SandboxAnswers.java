package com.courtbooking.payment.internal.mercadopago;

/**
 * What the sandbox of Mercado Pago answered to the calls of this adapter, on 2027-01-02, with the
 * ids replaced and everything that identifies the account or a person removed. The one exception is
 * {@link #FINISHED}.
 */
final class SandboxAnswers {

    /** {@code POST /v1/orders} and {@code GET /v1/orders/{id}} of an order nobody paid yet. */
    static final String CREATED = """
            {"id": "{{id}}", "type": "online", "processing_mode": "manual", "external_reference": "{{reference}}",
             "total_amount": "{{amount}}",
             "checkout_url": "https://www.mercadopago.com.ar/checkout/v1/redirect?order_id={{id}}",
             "expiration_time": "PT10M", "country_code": "ARG", "status": "created",
             "capture_mode": "automatic_async", "currency": "ARS",
             "created_date": "2027-01-02T12:47:52.255Z", "last_updated_date": "2027-01-02T12:47:52.255Z",
             "config": {"online": {"auto_return": "all", "retries": {"allowed": false}},
                        "payment_method": {"not_allowed_types": ["ticket", "atm"]}},
             "items": [{"title": "Seña Cancha 1, 10/01 19:30", "unit_price": "{{amount}}", "quantity": 1}]}
            """;

    /** An order nobody paid in time: the sandbox cancels it, some minutes after its time. */
    static final String EXPIRED = """
            {"id": "{{id}}", "type": "online", "processing_mode": "manual", "external_reference": "{{reference}}",
             "total_amount": "{{amount}}",
             "checkout_url": "https://www.mercadopago.com.ar/checkout/v1/redirect?order_id={{id}}",
             "expiration_time": "PT10M", "country_code": "ARG", "status": "canceled", "status_detail": "expired",
             "capture_mode": "automatic_async", "currency": "ARS",
             "created_date": "2027-01-02T12:47:52.255Z", "last_updated_date": "2027-01-02T13:00:28.499Z",
             "config": {"online": {"auto_return": "all", "retries": {"allowed": false}},
                        "payment_method": {"not_allowed_types": ["ticket", "atm"]}},
             "items": [{"title": "Seña Cancha 1, 10/01 19:30", "unit_price": "{{amount}}", "quantity": 1}]}
            """;

    /** {@code GET /v1/orders?external_reference=…}: no checkout URL. */
    static final String FOUND = """
            {"data": [{"id": "{{id}}", "type": "online", "processing_mode": "manual",
                       "external_reference": "{{reference}}", "total_amount": "{{amount}}",
                       "expiration_time": "PT10M", "status": "created", "capture_mode": "automatic_async",
                       "currency": "ARS", "created_date": "2027-01-02T12:47:52.255Z",
                       "last_updated_date": "2027-01-02T12:47:52.255Z"}],
             "paging": {"total": "1", "total_pages": "1", "offset": "0", "limit": "20"}}
            """;

    static final String FOUND_NOTHING = """
            {"data": [], "paging": {"total": "0", "total_pages": "0", "offset": "0", "limit": "20"}}
            """;

    /** 409, a create key used again with another body. The same body answers the first order. */
    static final String KEY_ALREADY_USED = """
            {"errors": [{"code": "idempotency_key_already_used",
                         "message": "X-Idempotency-Key already used. Please retry with a different value."}]}
            """;

    /** 404. */
    static final String ORDER_NOT_FOUND = """
            {"errors": [{"code": "order_not_found", "message": "Order not found."}]}
            """;

    /** 409, a refund of an order that is not {@code processed}. */
    static final String CANNOT_REFUND = """
            {"errors": [{"code": "cannot_refund_order",
                         "message": "the order cannot be refunded because the current status, '{{status}}', doesn't allow refunds. The order must be in 'processed' status to be refunded."}]}
            """;

    /**
     * A paid, rejected or refunded order. <strong>Not recorded</strong>: no payment has been made in
     * the sandbox yet, so the fields this adapter reads follow the documentation.
     */
    static final String FINISHED = """
            {"id": "{{id}}", "type": "online", "processing_mode": "manual", "external_reference": "{{reference}}",
             "total_amount": "{{amount}}", "total_paid_amount": "{{paid}}", "country_code": "ARG",
             "status": "{{status}}", "status_detail": "{{detail}}", "currency": "ARS"}
            """;

    private SandboxAnswers() {
    }
}
