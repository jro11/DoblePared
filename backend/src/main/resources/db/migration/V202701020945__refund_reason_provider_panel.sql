-- A deposit that the club returns from the panel of the provider is recorded as a refund (spec 04).
ALTER TABLE refund DROP CONSTRAINT refund_reason_check;
ALTER TABLE refund ADD CONSTRAINT refund_reason_check
    CHECK (reason IN ('CUSTOMER_CANCELLED', 'CLUB_CANCELLED', 'LATE_PAYMENT', 'AMOUNT_MISMATCH', 'PROVIDER_PANEL'));
