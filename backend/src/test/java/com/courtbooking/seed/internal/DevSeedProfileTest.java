package com.courtbooking.seed.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.testing.IntegrationTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.jdbc.core.simple.JdbcClient;

class DevSeedProfileTest extends IntegrationTest {

    @Autowired
    private ObjectProvider<DevSeed> devSeed;

    @Autowired
    private ObjectProvider<DevSeedRunner> devSeedRunner;

    @Test
    void seedDoesNotActivateInDefaultIntegrationTests() {
        assertThat(devSeed.getIfAvailable()).isNull();
        assertThat(devSeedRunner.getIfAvailable()).isNull();
        assertThat(count("club")).isZero();
    }

    @Test
    void ac1008_seedNeverActivatesWithProdAndDemoDisabled() {
        ApplicationContextRunner runner = baseRunner();

        runner.withPropertyValues("spring.profiles.active=prod")
                .run(context -> {
                    assertThat(context).doesNotHaveBean(DevSeed.class);
                    assertThat(context).doesNotHaveBean(DevSeedRunner.class);
                });

        runner.withPropertyValues("spring.profiles.active=prod", "app.demo-enabled=false")
                .run(context -> {
                    assertThat(context).doesNotHaveBean(DevSeed.class);
                    assertThat(context).doesNotHaveBean(DevSeedRunner.class);
                });

        runner.withPropertyValues("spring.profiles.active=dev,prod")
                .run(context -> {
                    assertThat(context).doesNotHaveBean(DevSeed.class);
                    assertThat(context).doesNotHaveBean(DevSeedRunner.class);
                });

        runner.withPropertyValues("spring.profiles.active=dev,prod", "app.demo-enabled=false")
                .run(context -> {
                    assertThat(context).doesNotHaveBean(DevSeed.class);
                    assertThat(context).doesNotHaveBean(DevSeedRunner.class);
                });

        assertThat(count("club")).isZero();
        assertThat(count("app_user")).isZero();
    }

    @Test
    void ac1008_seedStillActivatesInDevWithoutDemoEnabled() {
        baseRunner()
                .withPropertyValues("spring.profiles.active=dev")
                .run(context -> {
                    assertThat(context).hasSingleBean(DevSeed.class);
                    assertThat(context).hasSingleBean(DevSeedRunner.class);
                });
    }

    @Test
    void ac1008_seedActivatesWithProdAndDemoEnabledAndIsIdempotentOnSecondStart() {
        baseRunner()
                .withPropertyValues("spring.profiles.active=prod", "app.demo-enabled=true")
                .run(context -> {
                    assertThat(context).hasSingleBean(DevSeed.class);
                    assertThat(context).hasSingleBean(DevSeedRunner.class);

                    DevSeedRunner seedRunner = context.getBean(DevSeedRunner.class);
                    seedRunner.run(null);

                    List<String> clubSlugs = jdbc.sql("SELECT slug FROM club ORDER BY slug")
                            .query(String.class)
                            .list();
                    List<String> userEmails = jdbc.sql("SELECT email FROM app_user ORDER BY email")
                            .query(String.class)
                            .list();
                    assertThat(clubSlugs).containsExactly("club-demo", "club-norte");
                    assertThat(userEmails).containsExactly(
                            "norte-owner@example.com",
                            "owner@example.com",
                            "player@example.com",
                            "staff@example.com");

                    Map<String, Long> countsAfterFirstStart = rowCounts();

                    seedRunner.run(null);

                    assertThat(rowCounts()).containsExactlyEntriesOf(countsAfterFirstStart);
                });
    }

    private ApplicationContextRunner baseRunner() {
        return new ApplicationContextRunner()
                .withBean(JdbcClient.class, () -> jdbc)
                .withBean(java.time.Clock.class, () -> clock)
                .withUserConfiguration(DevSeed.class, DevSeedRunner.class);
    }

    private Map<String, Long> rowCounts() {
        return Map.of(
                "app_user", count("app_user"),
                "club", count("club"),
                "club_member", count("club_member"),
                "court", count("court"),
                "opening_hours", count("opening_hours"),
                "price_rule", count("price_rule"));
    }
}
