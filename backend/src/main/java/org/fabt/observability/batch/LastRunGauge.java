package org.fabt.observability.batch;

import java.time.Clock;
import java.util.concurrent.atomic.AtomicLong;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;

/**
 * Epoch-seconds gauge of the last completed run of a scheduled job, for
 * "job stalled" alerts of the form {@code time() - gauge > period + margin} (#271).
 *
 * <p>Why not the counter's {@code _created} sample: Micrometer's Prometheus
 * registry emits no {@code _created} series, so the original Stalled rules
 * could never fire.
 *
 * <p>Why the initial value is the start time and not 0: a gauge born at 0 would
 * read as "last run in 1970" and page after every restart until the next
 * scheduled run (up to a week for the anchor job). Seeding with the start time
 * means the alert fires when no run completes within the stall window measured
 * from the later of startup and the last run. Spring Batch execution history is
 * not a usable seed: on prod it has had no rows since 2026-03-30.
 *
 * <p>The instance must stay referenced (a field on the owning config): Micrometer
 * holds gauge state weakly.
 */
public final class LastRunGauge {

    private final AtomicLong epochSeconds;
    private final Clock clock;

    private LastRunGauge(AtomicLong epochSeconds, Clock clock) {
        this.epochSeconds = epochSeconds;
        this.clock = clock;
    }

    /** Registers the gauge now, seeded with the current time. Returns a no-op instance when metrics are off. */
    public static LastRunGauge register(MeterRegistry registry, String name, String description, Clock clock) {
        AtomicLong state = new AtomicLong(clock.instant().getEpochSecond());
        if (registry != null) {
            Gauge.builder(name, state, AtomicLong::get)
                    .description(description)
                    .strongReference(true)
                    .register(registry);
        }
        return new LastRunGauge(state, clock);
    }

    /** Call when a run completes (whatever its per-tenant outcome). */
    public void markCompleted() {
        epochSeconds.set(clock.instant().getEpochSecond());
    }

    long valueForTest() {
        return epochSeconds.get();
    }
}
