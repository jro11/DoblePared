package com.courtbooking.seed.internal;

import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.core.type.AnnotatedTypeMetadata;

/**
 * Activates the sample dataset in local development ({@code dev & !prod}) or when the closed demo
 * is enabled ({@code app.demo-enabled=true}). With {@code prod} and the demo disabled it never
 * activates, whatever else is configured (AC-10-08).
 */
final class SeedEnabledCondition implements Condition {

    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        Environment environment = context.getEnvironment();
        boolean demoEnabled = Boolean.TRUE.equals(environment.getProperty("app.demo-enabled", Boolean.class));
        boolean devWithoutProd = environment.acceptsProfiles(Profiles.of("dev & !prod"));
        return demoEnabled || devWithoutProd;
    }
}
