-- Doble Pared: initial schema (PostgreSQL 16+; the project runs 18).
-- Task T-002 copies this file verbatim to
--   backend/src/main/resources/db/migration/V1__initial_schema.sql
-- After that, change the database only through new Flyway migrations. This file always shows
-- the result: V1 plus the migrations that follow it.
--
-- Conventions
--   money       bigint, in cents (ARS centavos), column suffix _cents
--   instants    timestamptz, always UTC in the application
--   local times minutes from local midnight of the club, 0..1439 for a start,
--               up to 1800 for an end, so 01:30 of the next day is 1530
--   weekday     ISO: 1 = Monday .. 7 = Sunday
--   secrets     account tokens are stored hashed; the guest manage token is an HMAC of
--               the booking id and is not stored at all (spec 03)

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ───────────────────────── identity ─────────────────────────

CREATE TABLE app_user (
    id                uuid PRIMARY KEY,
    email             text NOT NULL CHECK (email = lower(email)),
    password_hash     text NOT NULL,
    full_name         text NOT NULL,
    phone             text,
    locale            text NOT NULL DEFAULT 'es' CHECK (locale IN ('es', 'en')),
    email_verified_at timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT app_user_email_key UNIQUE (email)
);

CREATE TABLE user_token (
    id         uuid PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    purpose    text NOT NULL CHECK (purpose IN ('VERIFY_EMAIL', 'RESET_PASSWORD')),
    token_hash text NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_token_user_idx ON user_token (user_id, purpose);

-- ───────────────────────── club ─────────────────────────

CREATE TABLE club (
    id                           uuid PRIMARY KEY,
    slug                         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    name                         text NOT NULL,
    description                  text,
    address                      text NOT NULL,
    city                         text NOT NULL,
    phone                        text,
    timezone                     text NOT NULL DEFAULT 'America/Argentina/Cordoba',
    currency                     char(3) NOT NULL DEFAULT 'ARS',
    active                       boolean NOT NULL DEFAULT true,
    -- booking policy
    deposit_percent              smallint NOT NULL DEFAULT 30 CHECK (deposit_percent BETWEEN 1 AND 100),
    hold_minutes                 smallint NOT NULL DEFAULT 10 CHECK (hold_minutes BETWEEN 5 AND 30),
    cancellation_deadline_hours  smallint NOT NULL DEFAULT 24 CHECK (cancellation_deadline_hours BETWEEN 0 AND 168),
    -- registered-player benefits (spec 09)
    guest_booking_window_days    smallint NOT NULL DEFAULT 7  CHECK (guest_booking_window_days BETWEEN 1 AND 60),
    member_booking_window_days   smallint NOT NULL DEFAULT 14 CHECK (member_booking_window_days BETWEEN 1 AND 90),
    loyalty_enabled              boolean  NOT NULL DEFAULT false,
    loyalty_min_completed        smallint NOT NULL DEFAULT 5  CHECK (loyalty_min_completed BETWEEN 1 AND 100),
    loyalty_deposit_percent      smallint NOT NULL DEFAULT 15 CHECK (loyalty_deposit_percent BETWEEN 1 AND 100),
    -- demo tenants (spec 10)
    demo_expires_at              timestamptz,
    created_at                   timestamptz NOT NULL DEFAULT now(),
    CHECK (member_booking_window_days >= guest_booking_window_days),
    CHECK (loyalty_deposit_percent <= deposit_percent)
);

CREATE TABLE club_member (
    club_id    uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    role       text NOT NULL CHECK (role IN ('OWNER', 'STAFF')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (club_id, user_id)
);
CREATE INDEX club_member_user_idx ON club_member (user_id);

CREATE TABLE court (
    id            uuid PRIMARY KEY,
    club_id       uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    name          text NOT NULL,
    sport         text NOT NULL CHECK (sport IN ('PADEL', 'FOOTBALL_5', 'TENNIS')),
    indoor        boolean NOT NULL DEFAULT false,
    slot_minutes  smallint NOT NULL CHECK (slot_minutes IN (60, 90, 120)),
    active        boolean NOT NULL DEFAULT true,
    display_order smallint NOT NULL DEFAULT 0,
    UNIQUE (club_id, name),
    UNIQUE (id, club_id)                       -- target of the tenant-safe foreign keys
);

CREATE TABLE opening_hours (
    club_id       uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    weekday       smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    opens_minute  smallint NOT NULL CHECK (opens_minute BETWEEN 0 AND 1439),
    closes_minute smallint NOT NULL CHECK (closes_minute BETWEEN 1 AND 1800),
    PRIMARY KEY (club_id, weekday),            -- no row = closed that day
    CHECK (closes_minute > opens_minute)
);

CREATE TABLE price_rule (
    id            uuid PRIMARY KEY,
    club_id       uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    court_id      uuid,                        -- NULL = every court of the club
    name          text NOT NULL,
    weekdays      smallint[] NOT NULL CHECK (cardinality(weekdays) > 0 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
    starts_minute smallint NOT NULL CHECK (starts_minute BETWEEN 0 AND 1799),
    ends_minute   smallint NOT NULL CHECK (ends_minute BETWEEN 1 AND 1800),
    price_cents   bigint NOT NULL CHECK (price_cents > 0),
    priority      smallint NOT NULL DEFAULT 0,
    CHECK (ends_minute > starts_minute),
    FOREIGN KEY (court_id, club_id) REFERENCES court (id, club_id) ON DELETE CASCADE
);
CREATE INDEX price_rule_club_idx ON price_rule (club_id);

-- ───────────────────────── booking ─────────────────────────

CREATE TABLE booking_series (
    id             uuid PRIMARY KEY,
    club_id        uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    court_id       uuid NOT NULL,
    weekday        smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    starts_minute  smallint NOT NULL CHECK (starts_minute BETWEEN 0 AND 1799),
    ends_minute    smallint NOT NULL CHECK (ends_minute BETWEEN 1 AND 1800),
    starts_on      date NOT NULL,
    ends_on        date NOT NULL,
    customer_name  text NOT NULL,
    customer_phone text,
    cancelled_at   timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_minute > starts_minute),
    CHECK (ends_on >= starts_on),
    FOREIGN KEY (court_id, club_id) REFERENCES court (id, club_id) ON DELETE CASCADE
);
CREATE INDEX booking_series_club_idx ON booking_series (club_id);

-- One table holds everything that occupies a court: online bookings, bookings the
-- club typed in, recurring bookings and maintenance blocks. That is what lets a
-- single constraint guarantee that nothing ever overlaps.
CREATE TABLE booking (
    id                uuid PRIMARY KEY,
    reference         text NOT NULL UNIQUE CHECK (reference ~ '^[A-HJ-NP-Z2-9]{8}$'),
    club_id           uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    court_id          uuid NOT NULL,
    series_id         uuid REFERENCES booking_series (id) ON DELETE SET NULL,
    user_id           uuid REFERENCES app_user (id) ON DELETE SET NULL,
    kind              text NOT NULL CHECK (kind IN ('ONLINE', 'MANUAL', 'BLOCK')),
    status            text NOT NULL CHECK (status IN
                          ('PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'EXPIRED')),
    starts_at         timestamptz NOT NULL,
    ends_at           timestamptz NOT NULL,
    customer_name     text,
    customer_email    text CHECK (customer_email = lower(customer_email)),
    customer_phone    text,
    locale            text NOT NULL DEFAULT 'es' CHECK (locale IN ('es', 'en')),
    price_cents       bigint NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
    deposit_cents     bigint NOT NULL DEFAULT 0 CHECK (deposit_cents >= 0),
    balance_paid_at   timestamptz,             -- rest of the price, paid at the club
    hold_expires_at   timestamptz,
    refundable_until  timestamptz,             -- fixed when the booking is created; null: the club's rule of today
    idempotency_key   uuid UNIQUE,
    notes             text,
    cancelled_at      timestamptz,
    cancelled_by      text CHECK (cancelled_by IN ('CUSTOMER', 'CLUB')),
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    version           integer NOT NULL DEFAULT 0,
    CHECK (ends_at > starts_at),
    CHECK (deposit_cents <= price_cents),
    CHECK (status <> 'PENDING_PAYMENT' OR hold_expires_at IS NOT NULL),
    CHECK (kind = 'BLOCK' OR customer_name IS NOT NULL),
    CHECK (kind <> 'ONLINE' OR customer_email IS NOT NULL),
    CONSTRAINT booking_refundable_until_check CHECK (kind <> 'ONLINE' OR refundable_until IS NOT NULL),
    UNIQUE (id, club_id),                      -- target of the tenant-safe foreign key of payment
    FOREIGN KEY (court_id, club_id) REFERENCES court (id, club_id) ON DELETE CASCADE,

    -- THE invariant of the product. See docs/adr/0002-exclusion-constraint.md
    CONSTRAINT booking_no_overlap EXCLUDE USING gist (
        court_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
    ) WHERE (status IN ('PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED', 'NO_SHOW'))
);
CREATE INDEX booking_agenda_idx ON booking (club_id, starts_at);
CREATE INDEX booking_user_idx   ON booking (user_id, starts_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX booking_email_idx  ON booking (customer_email) WHERE user_id IS NULL;
CREATE INDEX booking_holds_idx  ON booking (hold_expires_at) WHERE status = 'PENDING_PAYMENT';
CREATE INDEX booking_series_idx ON booking (series_id) WHERE series_id IS NOT NULL;

-- ───────────────────────── payment ─────────────────────────

CREATE TABLE payment (
    id                uuid PRIMARY KEY,        -- also sent as external_reference
    booking_id        uuid NOT NULL UNIQUE,
    club_id           uuid NOT NULL,           -- jobs need it to choose the credentials of the provider
    provider          text NOT NULL CHECK (provider IN ('FAKE', 'MERCADO_PAGO')),
    provider_order_id text,
    status            text NOT NULL CHECK (status IN ('CREATED', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED', 'CHARGED_BACK')),
    amount_cents      bigint NOT NULL CHECK (amount_cents > 0),
    currency          char(3) NOT NULL,
    checkout_url      text,
    paid_at           timestamptz,
    last_checked_at   timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    version           integer NOT NULL DEFAULT 0,
    UNIQUE (provider, provider_order_id),
    FOREIGN KEY (booking_id, club_id) REFERENCES booking (id, club_id) ON DELETE CASCADE
);
CREATE INDEX payment_open_idx ON payment (created_at) WHERE status = 'CREATED';

CREATE TABLE refund (
    id                 uuid PRIMARY KEY,       -- also sent as X-Idempotency-Key
    payment_id         uuid NOT NULL UNIQUE REFERENCES payment (id) ON DELETE CASCADE,
    amount_cents       bigint NOT NULL CHECK (amount_cents > 0),
    reason             text NOT NULL CHECK (reason IN ('CUSTOMER_CANCELLED', 'CLUB_CANCELLED', 'LATE_PAYMENT', 'AMOUNT_MISMATCH', 'PROVIDER_PANEL')),
    status             text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED')),
    attempts           smallint NOT NULL DEFAULT 0,
    next_attempt_at    timestamptz NOT NULL DEFAULT now(),
    last_error         text,
    created_at         timestamptz NOT NULL DEFAULT now(),
    completed_at       timestamptz
);
CREATE INDEX refund_due_idx ON refund (next_attempt_at) WHERE status = 'PENDING';

-- Audit trail only. Correctness never depends on this table (see spec 04).
CREATE TABLE payment_webhook_event (
    id                uuid PRIMARY KEY,
    provider          text NOT NULL,
    provider_order_id text,
    action            text,
    payload           jsonb NOT NULL,
    received_at       timestamptz NOT NULL DEFAULT now(),
    processed_at      timestamptz,
    error             text
);
CREATE INDEX payment_webhook_order_idx ON payment_webhook_event (provider_order_id);
CREATE INDEX payment_webhook_unfinished_idx ON payment_webhook_event (provider, provider_order_id, received_at DESC) WHERE processed_at IS NULL;

-- ───────────────────────── notifications ─────────────────────────

CREATE TABLE outbox_message (
    id           uuid PRIMARY KEY,
    type         text NOT NULL,
    recipient    text NOT NULL,
    locale       text NOT NULL CHECK (locale IN ('es', 'en')),
    payload      jsonb NOT NULL,
    dedupe_key   text NOT NULL UNIQUE,         -- e.g. booking-confirmed:<bookingId>
    available_at timestamptz NOT NULL DEFAULT now(),
    attempts     smallint NOT NULL DEFAULT 0,
    status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'DEAD', 'DISCARDED')),
    last_error   text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    sent_at      timestamptz
);
CREATE INDEX outbox_due_idx ON outbox_message (available_at) WHERE status = 'PENDING';

-- ───────────────────────── player benefits ─────────────────────────

CREATE TABLE favorite_club (
    user_id    uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    club_id    uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, club_id)
);

CREATE TABLE slot_alert (
    id          uuid PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    club_id     uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    court_id    uuid NOT NULL,
    starts_at   timestamptz NOT NULL,
    notified_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, court_id, starts_at),
    FOREIGN KEY (court_id, club_id) REFERENCES court (id, club_id) ON DELETE CASCADE
);
CREATE INDEX slot_alert_lookup_idx ON slot_alert (court_id, starts_at) WHERE notified_at IS NULL;

-- ───────────────────────── audit ─────────────────────────

CREATE TABLE audit_log (
    id            uuid PRIMARY KEY,
    club_id       uuid NOT NULL REFERENCES club (id) ON DELETE CASCADE,
    actor_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
    action        text NOT NULL,
    entity_type   text NOT NULL,
    entity_id     uuid NOT NULL,
    data          jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_club_idx ON audit_log (club_id, created_at DESC);
