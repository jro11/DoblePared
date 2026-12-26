package com.courtbooking.seed.internal;

import com.courtbooking.api.model.Sport;
import com.courtbooking.identity.ClubRole;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Conditional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Repeatable sample dataset from spec 02 and spec 10. Writes directly to the schema tables so the
 * seed stays decoupled from other modules' internals, runs in {@code dev} or when
 * {@code app.demo-enabled=true}, and never runs in {@code prod} with the demo disabled.
 */
@Component
@Conditional(SeedEnabledCondition.class)
class DevSeed {

    static final String DEMO_PASSWORD = "demo-password";

    static final UUID CLUB_DEMO_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0001");
    static final UUID CLUB_NORTE_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0002");

    static final UUID OWNER_USER_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0a01");
    static final UUID STAFF_USER_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0a02");
    static final UUID PLAYER_USER_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0a03");
    static final UUID NORTE_OWNER_USER_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0a04");

    private static final UUID DEMO_COURT_1_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c1");
    private static final UUID DEMO_COURT_2_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c2");
    private static final UUID DEMO_COURT_3_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c3");
    private static final UUID NORTE_COURT_1_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c4");
    private static final UUID NORTE_COURT_2_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c00c5");

    private static final UUID DEMO_RULE_GENERAL_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0101");
    private static final UUID DEMO_RULE_NIGHT_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0102");
    private static final UUID DEMO_RULE_FOOTBALL_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0103");
    private static final UUID NORTE_RULE_GENERAL_ID = UUID.fromString("7b0e6c1e-6f0a-4c56-9a51-0d8f5a1c0201");

    private final JdbcClient jdbc;
    private final Clock clock;
    private final PasswordEncoder passwordEncoder;

    DevSeed(JdbcClient jdbc, Clock clock, ObjectProvider<PasswordEncoder> passwordEncoder) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.passwordEncoder = passwordEncoder.getIfAvailable(BCryptPasswordEncoder::new);
    }

    @Transactional
    void seed() {
        OffsetDateTime now = clock.instant().atOffset(ZoneOffset.UTC);
        String passwordHash = passwordEncoder.encode(DEMO_PASSWORD);

        seedUser(OWNER_USER_ID, "owner@example.com", passwordHash, "Olivia Owner", now);
        seedUser(STAFF_USER_ID, "staff@example.com", passwordHash, "Sofía Staff", now);
        seedUser(PLAYER_USER_ID, "player@example.com", passwordHash, "Pablo Player", now);
        seedUser(NORTE_OWNER_USER_ID, "norte-owner@example.com", passwordHash, "Nicolás Norte", now);

        seedClubDemo(now);
        seedClubNorte(now);
    }

    private void seedClubDemo(OffsetDateTime now) {
        seedClub(
                CLUB_DEMO_ID,
                "club-demo",
                "Club Demo",
                "Tres canchas en barrio General Paz.",
                "Av. 24 de Septiembre 1500",
                "Córdoba",
                "+54 351 555 0100",
                true,
                now);
        seedMember(CLUB_DEMO_ID, OWNER_USER_ID, ClubRole.OWNER, now);
        seedMember(CLUB_DEMO_ID, STAFF_USER_ID, ClubRole.STAFF, now);

        seedCourt(DEMO_COURT_1_ID, CLUB_DEMO_ID, "Cancha 1", Sport.PADEL, true, 90, 1);
        seedCourt(DEMO_COURT_2_ID, CLUB_DEMO_ID, "Cancha 2", Sport.PADEL, false, 90, 2);
        seedCourt(DEMO_COURT_3_ID, CLUB_DEMO_ID, "Fútbol 5", Sport.FOOTBALL_5, false, 60, 3);

        for (int weekday = 1; weekday <= 5; weekday++) {
            seedOpeningHours(CLUB_DEMO_ID, weekday, 540, 1440);
        }
        for (int weekday = 6; weekday <= 7; weekday++) {
            seedOpeningHours(CLUB_DEMO_ID, weekday, 540, 1530);
        }

        seedPriceRule(DEMO_RULE_GENERAL_ID, CLUB_DEMO_ID, null, "Tarifa general", "{1,2,3,4,5,6,7}", 540, 1080,
                2_400_000L, 0);
        seedPriceRule(DEMO_RULE_NIGHT_ID, CLUB_DEMO_ID, null, "Tarifa nocturna", "{1,2,3,4,5,6,7}", 1080, 1530,
                3_200_000L, 10);
        seedPriceRule(DEMO_RULE_FOOTBALL_ID, CLUB_DEMO_ID, DEMO_COURT_3_ID, "Fútbol 5", "{1,2,3,4,5,6,7}", 540, 1530,
                3_600_000L, 5);
    }

    private void seedClubNorte(OffsetDateTime now) {
        seedClub(
                CLUB_NORTE_ID,
                "club-norte",
                "Club Norte",
                "Dos canchas en zona norte.",
                "Av. Rafael Núñez 4200",
                "Córdoba",
                "+54 351 555 0200",
                false,
                now);
        seedMember(CLUB_NORTE_ID, NORTE_OWNER_USER_ID, ClubRole.OWNER, now);

        seedCourt(NORTE_COURT_1_ID, CLUB_NORTE_ID, "Cancha Norte 1", Sport.PADEL, false, 90, 1);
        seedCourt(NORTE_COURT_2_ID, CLUB_NORTE_ID, "Tenis 1", Sport.TENNIS, false, 60, 2);

        for (int weekday = 1; weekday <= 7; weekday++) {
            seedOpeningHours(CLUB_NORTE_ID, weekday, 480, 1380);
        }

        seedPriceRule(NORTE_RULE_GENERAL_ID, CLUB_NORTE_ID, null, "Tarifa general", "{1,2,3,4,5,6,7}", 480, 1380,
                2_800_000L, 0);
    }

    private void seedUser(UUID id, String email, String passwordHash, String fullName, OffsetDateTime now) {
        jdbc.sql("""
                        INSERT INTO app_user (id, email, password_hash, full_name, locale, email_verified_at, created_at)
                        VALUES (:id, :email, :passwordHash, :fullName, 'es', :now, :now)
                        ON CONFLICT DO NOTHING
                        """)
                .param("id", id)
                .param("email", email)
                .param("passwordHash", passwordHash)
                .param("fullName", fullName)
                .param("now", now)
                .update();
    }

    private void seedClub(UUID id, String slug, String name, String description, String address, String city,
            String phone, boolean loyaltyEnabled, OffsetDateTime now) {
        jdbc.sql("""
                        INSERT INTO club (id, slug, name, description, address, city, phone, timezone, currency, active,
                            deposit_percent, hold_minutes, cancellation_deadline_hours,
                            guest_booking_window_days, member_booking_window_days,
                            loyalty_enabled, loyalty_min_completed, loyalty_deposit_percent, created_at)
                        VALUES (:id, :slug, :name, :description, :address, :city, :phone,
                            'America/Argentina/Cordoba', 'ARS', true,
                            30, 10, 24, 7, 14, :loyaltyEnabled, 5, 15, :now)
                        ON CONFLICT DO NOTHING
                        """)
                .param("id", id)
                .param("slug", slug)
                .param("name", name)
                .param("description", description)
                .param("address", address)
                .param("city", city)
                .param("phone", phone)
                .param("loyaltyEnabled", loyaltyEnabled)
                .param("now", now)
                .update();
    }

    private void seedMember(UUID clubId, UUID userId, ClubRole role, OffsetDateTime now) {
        jdbc.sql("""
                        INSERT INTO club_member (club_id, user_id, role, created_at)
                        VALUES (:clubId, :userId, :role, :now)
                        ON CONFLICT DO NOTHING
                        """)
                .param("clubId", clubId)
                .param("userId", userId)
                .param("role", role.name())
                .param("now", now)
                .update();
    }

    private void seedCourt(UUID id, UUID clubId, String name, Sport sport, boolean indoor, int slotMinutes,
            int displayOrder) {
        jdbc.sql("""
                        INSERT INTO court (id, club_id, name, sport, indoor, slot_minutes, active, display_order)
                        VALUES (:id, :clubId, :name, :sport, :indoor, :slotMinutes, true, :displayOrder)
                        ON CONFLICT DO NOTHING
                        """)
                .param("id", id)
                .param("clubId", clubId)
                .param("name", name)
                .param("sport", sport.name())
                .param("indoor", indoor)
                .param("slotMinutes", slotMinutes)
                .param("displayOrder", displayOrder)
                .update();
    }

    private void seedOpeningHours(UUID clubId, int weekday, int opensMinute, int closesMinute) {
        jdbc.sql("""
                        INSERT INTO opening_hours (club_id, weekday, opens_minute, closes_minute)
                        VALUES (:clubId, :weekday, :opensMinute, :closesMinute)
                        ON CONFLICT DO NOTHING
                        """)
                .param("clubId", clubId)
                .param("weekday", weekday)
                .param("opensMinute", opensMinute)
                .param("closesMinute", closesMinute)
                .update();
    }

    private void seedPriceRule(UUID id, UUID clubId, @Nullable UUID courtId, String name, String weekdays,
            int startsMinute, int endsMinute, long priceCents, int priority) {
        jdbc.sql("""
                        INSERT INTO price_rule (id, club_id, court_id, name, weekdays, starts_minute, ends_minute,
                            price_cents, priority)
                        VALUES (:id, :clubId, :courtId, :name, CAST(:weekdays AS smallint[]), :startsMinute,
                            :endsMinute, :priceCents, :priority)
                        ON CONFLICT DO NOTHING
                        """)
                .param("id", id)
                .param("clubId", clubId)
                .param("courtId", courtId)
                .param("name", name)
                .param("weekdays", weekdays)
                .param("startsMinute", startsMinute)
                .param("endsMinute", endsMinute)
                .param("priceCents", priceCents)
                .param("priority", priority)
                .update();
    }
}
