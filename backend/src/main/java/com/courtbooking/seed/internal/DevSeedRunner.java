package com.courtbooking.seed.internal;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Conditional;
import org.springframework.stereotype.Component;

/** Populates the sample dataset on startup in {@code dev} or when {@code app.demo-enabled=true}. */
@Component
@Conditional(SeedEnabledCondition.class)
class DevSeedRunner implements ApplicationRunner {

    private final DevSeed devSeed;

    DevSeedRunner(DevSeed devSeed) {
        this.devSeed = devSeed;
    }

    @Override
    public void run(ApplicationArguments args) {
        devSeed.seed();
    }
}
