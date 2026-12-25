package org.fabt.analytics.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Deletes stored batch runs older than the retention period (#299). Two jobs run every five minutes,
 * so history grows by about 580 runs a day. The latest run of each job is always kept: the exports
 * run once a year, and the admin page shows when each job last ran.
 */
@Component
public class BatchHistoryCleanup {

    private static final Logger log = LoggerFactory.getLogger(BatchHistoryCleanup.class);

    private static final String OLD_RUNS = """
            SELECT e.job_execution_id FROM batch_job_execution e
              JOIN batch_job_instance i ON i.job_instance_id = e.job_instance_id
             WHERE e.create_time < now() - make_interval(days => ?)
               AND e.job_execution_id < (SELECT max(e2.job_execution_id) FROM batch_job_execution e2
                                           JOIN batch_job_instance i2 ON i2.job_instance_id = e2.job_instance_id
                                          WHERE i2.job_name = i.job_name)
            """;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final int retentionDays;

    public BatchHistoryCleanup(JdbcTemplate jdbc, PlatformTransactionManager txManager,
                               @Value("${fabt.batch.history-retention-days:30}") int retentionDays) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(txManager);
        this.retentionDays = retentionDays;
    }

    @Scheduled(cron = "0 40 3 * * *")
    public void deleteOldRuns() {
        Integer deleted = tx.execute(status -> {
            Long[] runs = jdbc.queryForList(OLD_RUNS, Long.class, retentionDays).toArray(Long[]::new);
            if (runs.length == 0) {
                return 0;
            }
            Long[] instances = jdbc.queryForList(
                    "SELECT DISTINCT job_instance_id FROM batch_job_execution WHERE job_execution_id = ANY (?)",
                    Long.class, (Object) runs).toArray(Long[]::new);
            delete("DELETE FROM batch_step_execution_context WHERE step_execution_id IN "
                    + "(SELECT step_execution_id FROM batch_step_execution WHERE job_execution_id = ANY (?))", runs);
            delete("DELETE FROM batch_step_execution WHERE job_execution_id = ANY (?)", runs);
            delete("DELETE FROM batch_job_execution_context WHERE job_execution_id = ANY (?)", runs);
            delete("DELETE FROM batch_job_execution_params WHERE job_execution_id = ANY (?)", runs);
            delete("DELETE FROM batch_job_execution WHERE job_execution_id = ANY (?)", runs);
            // An instance keeps its row while any run of it remains (a restart is a second run).
            delete("DELETE FROM batch_job_instance i WHERE i.job_instance_id = ANY (?) AND NOT EXISTS "
                    + "(SELECT 1 FROM batch_job_execution e WHERE e.job_instance_id = i.job_instance_id)", instances);
            return runs.length;
        });
        if (deleted != null && deleted > 0) {
            log.info("Batch history: deleted {} runs older than {} days", deleted, retentionDays);
        }
    }

    private void delete(String sql, Long[] ids) {
        jdbc.update(sql, (Object) ids);
    }
}
