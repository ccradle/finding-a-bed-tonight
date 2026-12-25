package org.fabt.analytics.config;

import org.springframework.batch.core.configuration.annotation.EnableBatchProcessing;
import org.springframework.batch.core.configuration.annotation.EnableJdbcJobRepository;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.annotation.Isolation;

/**
 * Spring Batch configuration (Design D13).
 *
 * - {@code spring.batch.job.enabled=false} — jobs do not auto-run on startup.
 * - Flyway manages the {@code batch_*} tables (V24, V26, V105).
 * - Cron expressions stored in tenant config JSONB, editable from Admin UI.
 *
 * <p>{@link EnableJdbcJobRepository} stores runs in the database. Since Spring Batch 6,
 * {@link EnableBatchProcessing} alone keeps them in memory, so history was lost from the
 * Spring Boot 4 migration until #299.</p>
 *
 * <p>Runs are created at READ_COMMITTED, not the default SERIALIZABLE: two jobs start at the same
 * second every five minutes, and Postgres may refuse one of two overlapping serializable
 * transactions. The unique key on job name and parameters still refuses a duplicate run.</p>
 */
@Configuration
@EnableBatchProcessing
@EnableJdbcJobRepository(isolationLevelForCreate = Isolation.READ_COMMITTED)
public class BatchConfig {
}
