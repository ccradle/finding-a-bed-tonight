package org.fabt.observability.batch;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;

import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * #271: the two "Stalled" rules queried {@code *_created} series that Micrometer
 * never emits, so they could not fire. They now query last-run gauges. These
 * tests pin (a) the exported names against the rule file, from a real Prometheus
 * registry scrape, and (b) the seed-then-advance behaviour.
 */
@DisplayName("LastRunGauge — job-stalled gauges (#271)")
class LastRunGaugeTest {

    private static final Path RULES = Path.of("..", "deploy", "prometheus", "phase-g-chain-verify.rules.yml");

    /** A clock the test can move. */
    private static final class MovableClock extends Clock {
        private final AtomicReference<Instant> now;
        MovableClock(Instant start) { this.now = new AtomicReference<>(start); }
        void set(Instant i) { now.set(i); }
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now.get(); }
    }

    @Test
    @DisplayName("seeded with start time (not 0), advances on markCompleted")
    void seededWithStartTime_thenAdvances() {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        MovableClock clock = new MovableClock(Instant.parse("2026-12-20T12:00:00Z"));

        LastRunGauge gauge = LastRunGauge.register(registry,
                "fabt.audit.chain_verify.last_run.epoch_seconds", "test", clock);

        assertThat(gauge.valueForTest()).isEqualTo(Instant.parse("2026-12-20T12:00:00Z").getEpochSecond());
        double scraped = registry.get("fabt.audit.chain_verify.last_run.epoch_seconds").gauge().value();
        assertThat(scraped).as("not born at 0: a 0 seed would page on every restart")
                .isEqualTo((double) Instant.parse("2026-12-20T12:00:00Z").getEpochSecond());

        clock.set(Instant.parse("2026-12-21T04:00:05Z"));
        gauge.markCompleted();
        assertThat(gauge.valueForTest()).isEqualTo(Instant.parse("2026-12-21T04:00:05Z").getEpochSecond());
    }

    @Test
    @DisplayName("exported names match the Stalled rules, and the rules no longer use _created")
    void exportedNamesMatchRules() throws IOException {
        PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        Clock clock = Clock.systemUTC();
        LastRunGauge.register(registry, "fabt.audit.chain_verify.last_run.epoch_seconds", "v", clock);
        LastRunGauge.register(registry, "fabt.audit.anchor.last_run.epoch_seconds", "a", clock);
        String scrape = registry.scrape();
        String rules = Files.readString(RULES);

        for (String exported : new String[] {
                "fabt_audit_chain_verify_last_run_epoch_seconds",
                "fabt_audit_anchor_last_run_epoch_seconds"}) {
            assertThat(scrape).as("registry exports %s", exported).contains("\n" + exported + " ");
            assertThat(rules).as("rule file queries %s", exported).contains(exported + "{");
        }
        // Query form only (`name{`): the rule file's comments explain the old
        // `_created` names on purpose.
        assertThat(rules).as("no rule may query a _created series (Micrometer emits none)")
                .doesNotContain("_total_created{");
    }

    @Test
    @DisplayName("null registry (metrics off) still tracks state without throwing")
    void nullRegistryIsNoOp() {
        LastRunGauge gauge = LastRunGauge.register(null, "x", "x", Clock.systemUTC());
        gauge.markCompleted();
        assertThat(gauge.valueForTest()).isPositive();
    }
}
