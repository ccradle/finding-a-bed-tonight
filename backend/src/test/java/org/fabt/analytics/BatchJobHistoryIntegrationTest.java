package org.fabt.analytics;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.analytics.config.BatchHistoryCleanup;
import org.fabt.analytics.config.BatchJobScheduler;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/** Batch runs are stored in the {@code batch_*} tables and shown by the admin API (#299). */
class BatchJobHistoryIntegrationTest extends BaseIntegrationTest {

    @Autowired private BatchJobScheduler scheduler;
    @Autowired private BatchHistoryCleanup cleanup;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestAuthHelper authHelper;

    @Test
    @DisplayName("a run is stored with its steps, and the admin API shows it")
    void runIsStoredAndShown() throws Exception {
        String marker = UUID.randomUUID().toString();
        scheduler.triggerJob("dailyAggregation", Map.of("marker", marker));

        Long id = executionWithMarker(marker);
        assertThat(jdbc.queryForObject("SELECT status FROM batch_job_execution WHERE job_execution_id = ?",
                String.class, id)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM batch_step_execution WHERE job_execution_id = ?",
                Integer.class, id)).isPositive();

        authHelper.setupTestTenant();
        var admin = authHelper.setupUserWithDvAccess("batch-history@test.fabt.org", "Batch History",
                new String[]{"COC_ADMIN"});
        List<Map<String, Object>> history = restTemplate.exchange("/api/v1/batch/jobs/dailyAggregation/executions",
                HttpMethod.GET, new HttpEntity<>(authHelper.headersForUser(admin)),
                new ParameterizedTypeReference<List<Map<String, Object>>>() {}).getBody();
        assertThat(history).anySatisfy(run -> {
            assertThat(((Number) run.get("executionId")).longValue()).isEqualTo(id);
            assertThat(run.get("status")).isEqualTo("COMPLETED");
            assertThat((List<?>) run.get("steps")).isNotEmpty();
        });
    }

    @Test
    @DisplayName("two jobs that start at the same moment are both stored (two are scheduled every five minutes)")
    void simultaneousStarts() {
        for (int round = 0; round < 10; round++) {
            CyclicBarrier together = new CyclicBarrier(2);
            String a = UUID.randomUUID().toString();
            String b = UUID.randomUUID().toString();
            CompletableFuture.allOf(start("bedHoldsReconciliation", a, together),
                    start("referralEscalation", b, together)).join();
            assertThat(executionWithMarker(a)).isNotNull();
            assertThat(executionWithMarker(b)).isNotNull();
        }
    }

    @Test
    @DisplayName("cleanup removes old runs with all their rows, and keeps recent runs and each job's latest run")
    void cleanupKeepsLatest() throws Exception {
        String old = UUID.randomUUID().toString();
        String recent = UUID.randomUUID().toString();
        String onlyRunLongAgo = UUID.randomUUID().toString();
        scheduler.triggerJob("dailyAggregation", Map.of("marker", old));
        scheduler.triggerJob("dailyAggregation", Map.of("marker", recent));
        scheduler.triggerJob("pitExport", Map.of("marker", onlyRunLongAgo));
        Long oldId = executionWithMarker(old);
        Long keptId = executionWithMarker(onlyRunLongAgo);
        Long oldInstance = jdbc.queryForObject(
                "SELECT job_instance_id FROM batch_job_execution WHERE job_execution_id = ?", Long.class, oldId);
        jdbc.update("UPDATE batch_job_execution SET create_time = now() - interval '60 days' WHERE job_execution_id IN (?, ?)",
                oldId, keptId);

        cleanup.deleteOldRuns();

        for (String table : List.of("batch_job_execution", "batch_job_execution_params",
                "batch_job_execution_context", "batch_step_execution")) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE job_execution_id = ?",
                    Integer.class, oldId)).as(table).isZero();
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM batch_job_instance WHERE job_instance_id = ?",
                Integer.class, oldInstance)).isZero();
        assertThat(executionWithMarker(recent)).isNotNull();
        assertThat(executionWithMarker(onlyRunLongAgo)).as("latest run of a yearly job").isEqualTo(keptId);
    }

    private CompletableFuture<Void> start(String job, String marker, CyclicBarrier together) {
        return CompletableFuture.runAsync(() -> {
            try {
                together.await();
                scheduler.triggerJob(job, Map.of("marker", marker));
            } catch (Exception e) {
                throw new IllegalStateException(job, e);
            }
        });
    }

    private Long executionWithMarker(String marker) {
        List<Long> ids = jdbc.queryForList(
                "SELECT job_execution_id FROM batch_job_execution_params WHERE parameter_name = 'marker' AND parameter_value = ?",
                Long.class, marker);
        return ids.isEmpty() ? null : ids.getFirst();
    }
}
