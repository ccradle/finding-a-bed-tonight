package org.fabt.observability.batch;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** #271: the V104 table round-trips a job's last run as the application role. */
@DisplayName("LastRunGauge JDBC store (scheduled_job_last_run)")
class LastRunGaugeJdbcStoreTest extends BaseIntegrationTest {

    @Autowired private JdbcTemplate jdbcTemplate;

    @Test
    void load_is_null_until_saved_and_save_overwrites() {
        LastRunGauge.Store store = LastRunGauge.jdbcStore(jdbcTemplate);
        String job = "test-job-" + UUID.randomUUID();
        assertThat(store.load(job)).isNull();
        store.save(job, 1_797_000_000L);
        assertThat(store.load(job)).isEqualTo(1_797_000_000L);
        store.save(job, 1_797_086_400L);
        assertThat(store.load(job)).isEqualTo(1_797_086_400L);
    }
}
