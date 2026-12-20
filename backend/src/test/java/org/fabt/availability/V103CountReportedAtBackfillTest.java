package org.fabt.availability;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * shelter-facts-in-answers task 3.2: the V103 backfill fills only the newest row
 * per group, from the newest row a person wrote (UUID-shaped updated_by), and
 * leaves groups with no report NULL. Built on a mix of writers matching the live
 * database survey of 2026-12-20, then the real migration script is re-run (it is
 * idempotent: ADD COLUMN IF NOT EXISTS, UPDATE, guard).
 */
@DisplayName("V103 backfill: newest row per group gets the newest person report")
class V103CountReportedAtBackfillTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;

    private UUID tenantId;
    private UUID shelterId;
    private final Instant t0 = Instant.now().minus(10, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MILLIS);
    private final String person1 = UUID.randomUUID().toString();
    private final String person2 = UUID.randomUUID().toString();

    @BeforeEach
    void setUp() {
        tenantId = authHelper.setupTestTenant().getId();
        shelterId = UUID.randomUUID();
        asTenant(() -> jdbcTemplate.update("INSERT INTO shelter (id, tenant_id, name, dv_shelter, created_at, updated_at) "
                + "VALUES (?, ?, ?, false, NOW(), NOW())", shelterId, tenantId, "V103 Backfill Shelter"));
    }

    @Test
    void backfill_matches_d1() throws IOException {
        // Group A: person report, then hold events → newest row gets the report time.
        row("SINGLE_ADULT", 1, person1);
        row("SINGLE_ADULT", 2, "system:reservation");
        row("SINGLE_ADULT", 3, "system:reconciliation");
        // Group B: only non-report writers → stays NULL.
        row("FAMILY_WITH_CHILDREN", 1, "demo-seed");
        row("FAMILY_WITH_CHILDREN", 2, "seed");
        row("FAMILY_WITH_CHILDREN", 3, "shelter-update");
        row("FAMILY_WITH_CHILDREN", 4, "system");
        row("FAMILY_WITH_CHILDREN", 5, "V45-rca-backfill");
        // Group C: two reports, then a details save → the later report.
        row("VETERAN", 1, person1);
        row("VETERAN", 3, person2);
        row("VETERAN", 4, "shelter-update");
        // Group D: the newest row is itself a report.
        row("YOUTH_18_24", 2, "shelter-create");
        row("YOUTH_18_24", 6, person2);

        asTenant(() -> jdbcTemplate.update(
                "UPDATE bed_availability SET count_reported_at = NULL WHERE shelter_id = ?", shelterId));
        // The column already exists (Flyway ran V103 as the owner). The application
        // role cannot ALTER, so re-run the real script from the backfill onward:
        // set_config, the UPDATE, and the guard.
        String script = new ClassPathResource("db/migration/V103__bed_availability_count_reported_at.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        int start = script.indexOf("SELECT set_config('app.dv_access'");
        assertThat(start).as("backfill section present in V103").isPositive();
        String backfill = script.substring(start);
        asTenant(() -> jdbcTemplate.execute(backfill));

        assertThat(newest("SINGLE_ADULT")).isEqualTo(at(1));
        assertThat(newest("FAMILY_WITH_CHILDREN")).isNull();
        assertThat(newest("VETERAN")).isEqualTo(at(3));
        assertThat(newest("YOUTH_18_24")).isEqualTo(at(6));

        List<Timestamp> older = readAsTenant(() -> jdbcTemplate.queryForList(
                "SELECT count_reported_at FROM bed_availability b WHERE shelter_id = ? AND snapshot_ts < "
                        + "(SELECT max(snapshot_ts) FROM bed_availability m WHERE m.shelter_id = b.shelter_id "
                        + "AND m.population_type = b.population_type)", Timestamp.class, shelterId));
        assertThat(older).as("only the newest row per group is filled").allMatch(ts -> ts == null);
    }

    private Instant at(int hours) {
        return t0.plus(hours, ChronoUnit.HOURS);
    }

    private void row(String populationType, int hours, String updatedBy) {
        asTenant(() -> jdbcTemplate.update("INSERT INTO bed_availability (shelter_id, tenant_id, population_type, "
                        + "beds_total, beds_occupied, beds_on_hold, accepting_new_guests, snapshot_ts, updated_by) "
                        + "VALUES (?, ?, ?, 10, 2, 0, true, ?, ?)",
                shelterId, tenantId, populationType, Timestamp.from(at(hours)), updatedBy));
    }

    private Instant newest(String populationType) {
        Timestamp ts = readAsTenant(() -> jdbcTemplate.queryForObject("SELECT count_reported_at FROM bed_availability "
                        + "WHERE shelter_id = ? AND population_type = ? ORDER BY snapshot_ts DESC LIMIT 1",
                Timestamp.class, shelterId, populationType));
        return ts != null ? ts.toInstant() : null;
    }

    /** RlsDataSourceConfig sets ROLE fabt_app on every connection; bind the tenant with DV access. */
    private void asTenant(Runnable action) {
        TenantContext.runWithContext(tenantId, true, action);
    }

    private <T> T readAsTenant(java.util.function.Supplier<T> supplier) {
        java.util.concurrent.atomic.AtomicReference<T> out = new java.util.concurrent.atomic.AtomicReference<>();
        asTenant(() -> out.set(supplier.get()));
        return out.get();
    }
}
