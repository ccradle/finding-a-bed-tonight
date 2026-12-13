package org.fabt.auth.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

/**
 * Injectable clock for the auth module's time-dependent services
 * ({@code LoginThrottleService}, {@code RefreshTokenService}). Production
 * uses the system UTC clock; integration tests replace the bean with a
 * mutable clock so cooldown and leeway assertions are about durations,
 * not wall time (design D1/D8).
 */
@Configuration
public class AuthClockConfig {

    @Bean
    @ConditionalOnMissingBean(Clock.class)
    public Clock authClock() {
        return Clock.systemUTC();
    }
}
