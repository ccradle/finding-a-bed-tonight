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
 * <p>Seed: the job's last completed run from {@code scheduled_job_last_run}
 * (V104), so a restart does not reset the stall clock. With deploys more
 * frequent than the stall window, a start-time seed alone would hide a job
 * that never runs. Only when the job has no row yet (first deploy, or the
 * table cannot be read) is the start time used, never 0: a gauge born at 0
 * would read as "last run in 1970" and page at once. Spring Batch execution
 * history is not a usable seed: without the JDBC job-repository starter it is
 * kept in memory only.
 *
 * <p>The instance must stay referenced (a field on the owning config): Micrometer
 * holds gauge state weakly.
 */
public final class LastRunGauge {

    private final AtomicLong epochSeconds;
    private final Clock clock;

    private final Store store;
    private final String jobName;

    /** Durable record of the last completed run. */
    public interface Store {
        /** @return epoch seconds of the job's last completed run, or null if none is recorded */
        Long load(String jobName);

        void save(String jobName, long epochSeconds);
    }

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(LastRunGauge.class);

    private LastRunGauge(AtomicLong epochSeconds, Clock clock, Store store, String jobName) {
        this.epochSeconds = epochSeconds;
        this.clock = clock;
        this.store = store;
        this.jobName = jobName;
    }

    /** A {@link Store} on {@code scheduled_job_last_run}. */
    public static Store jdbcStore(org.springframework.jdbc.core.JdbcTemplate jdbc) {
        return new Store() {
            @Override
            public Long load(String jobName) {
                java.util.List<Long> rows = jdbc.queryForList(
                        "SELECT EXTRACT(EPOCH FROM completed_at)::bigint FROM scheduled_job_last_run WHERE job_name = ?",
                        Long.class, jobName);
                return rows.isEmpty() ? null : rows.get(0);
            }

            @Override
            public void save(String jobName, long epochSeconds) {
                jdbc.update("INSERT INTO scheduled_job_last_run (job_name, completed_at) VALUES (?, to_timestamp(?)) "
                        + "ON CONFLICT (job_name) DO UPDATE SET completed_at = EXCLUDED.completed_at",
                        jobName, epochSeconds);
            }
        };
    }

    /** In-memory only (tests): seeded with the current time. */
    public static LastRunGauge register(MeterRegistry registry, String name, String description, Clock clock) {
        return register(registry, name, description, clock, null, null);
    }

    /**
     * Registers the gauge now, seeded from the store, or with the current time when the
     * job has no recorded run. Still tracks state when metrics are off (null registry).
     */
    public static LastRunGauge register(MeterRegistry registry, String name, String description, Clock clock,
                                        Store store, String jobName) {
        long seed = clock.instant().getEpochSecond();
        if (store != null) {
            try {
                Long recorded = store.load(jobName);
                if (recorded != null) {
                    seed = recorded;
                }
            } catch (RuntimeException e) {
                log.warn("Last-run seed for job {} could not be read; using start time: {}", jobName, e.toString());
            }
        }
        AtomicLong state = new AtomicLong(seed);
        if (registry != null) {
            Gauge.builder(name, state, AtomicLong::get)
                    .description(description)
                    .strongReference(true)
                    .register(registry);
        }
        return new LastRunGauge(state, clock, store, jobName);
    }

    /** Call when a run completes (whatever its per-tenant outcome). */
    public void markCompleted() {
        long now = clock.instant().getEpochSecond();
        epochSeconds.set(now);
        if (store != null) {
            try {
                store.save(jobName, now);
            } catch (RuntimeException e) {
                // The run itself succeeded; losing the record only costs the seed after a restart.
                log.warn("Last-run record for job {} could not be saved: {}", jobName, e.toString());
            }
        }
    }

    long valueForTest() {
        return epochSeconds.get();
    }
}
