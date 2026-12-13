package org.fabt.auth;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/**
 * Test clock for the auth module's time-dependent services. Imported with
 * {@code @Import(MutableClockConfig.class)} so cooldown and leeway assertions
 * are about durations, not wall time (auth-brute-force-and-refresh-rotation
 * design D1/D8). Marked {@code @Primary} so it wins over
 * {@code AuthClockConfig.authClock()} when both are present.
 */
@TestConfiguration
public class MutableClockConfig {

    public static class MutableClock extends Clock {
        private volatile Instant now = Instant.now();

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }

        public void advance(Duration d) { now = now.plus(d); }
        public void set(Instant instant) { now = instant; }
        public void reset() { now = Instant.now(); }
    }

    @Bean
    @Primary
    public MutableClock mutableClock() {
        return new MutableClock();
    }
}
