package org.fabt.availability.repository;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.availability.repository.BedAvailabilityRepository.DriftRow;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link BedAvailabilityRepository#findDriftedRows()} jumps from pair to pair through an index.
 * A mistake in the jump would skip a shelter without any error, so these tests compare it with a
 * plain query that reads every row.
 */
@DisplayName("Finding wrong hold counts: no shelter is skipped")
class FindDriftedRowsTest extends BaseIntegrationTest {

    /** Reads the whole history: slow, and simple enough to trust. */
    private static final String PLAIN = """
            SELECT l.tenant_id, l.shelter_id, l.population_type, l.beds_on_hold, h.held
            FROM bed_availability l
            CROSS JOIN LATERAL (
                SELECT COUNT(*)::int AS held FROM reservation r
                WHERE r.shelter_id = l.shelter_id AND r.population_type = l.population_type AND r.status = 'HELD'
            ) h
            WHERE l.snapshot_ts = (SELECT MAX(m.snapshot_ts) FROM bed_availability m
                                   WHERE m.shelter_id = l.shelter_id AND m.population_type = l.population_type)
              AND l.beds_on_hold <> h.held
            """;

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private BedAvailabilityRepository repository;

    private final List<UUID> created = new ArrayList<>();
    private UUID tenantA;
    private UUID tenantB;
    private UUID userA;

    @BeforeEach
    void setUp() {
        tenantA = authHelper.setupTestTenant().getId();
        userA = authHelper.setupAdminUser().getId();
        tenantB = authHelper.setupSecondaryTenant("drift-second-coc").getId();
    }

    @AfterEach
    void removeShelters() {
        // Otherwise the deliberate mismatches would show up in other tests of the reconciliation.
        TenantContext.runWithContext(tenantA, true, () ->
                created.forEach(id -> jdbcTemplate.update("DELETE FROM shelter WHERE id = ?", id)));
    }

    @Test
    @DisplayName("every kind of mismatch is found, and the result equals the plain query's")
    void findsTheSameRowsAsThePlainQuery() {
        TenantContext.runWithContext(tenantA, true, () -> {
            // Several bed types: first, middle and last in the index order; one is right.
            UUID several = shelter(tenantA, false);
            snapshot(several, tenantA, "FAMILY_WITH_CHILDREN", 2, 1);
            snapshot(several, tenantA, "SINGLE_ADULT", 0, 1);
            snapshot(several, tenantA, "VETERAN", 1, 1);
            snapshot(several, tenantA, "YOUTH_18_24", 4, 1);
            hold(several, tenantA, "VETERAN");

            UUID dv = shelter(tenantA, true);
            snapshot(dv, tenantA, "DV_SURVIVOR", 3, 1);

            UUID other = shelter(tenantB, false);
            snapshot(other, tenantB, "SINGLE_ADULT", 5, 1);

            // Only the newest snapshot counts, in both directions.
            UUID corrected = shelter(tenantA, false);
            snapshot(corrected, tenantA, "SINGLE_ADULT", 6, 60);
            snapshot(corrected, tenantA, "SINGLE_ADULT", 0, 1);
            UUID nowWrong = shelter(tenantA, false);
            snapshot(nowWrong, tenantA, "SINGLE_ADULT", 0, 60);
            snapshot(nowWrong, tenantA, "SINGLE_ADULT", 7, 1);

            // A hold the snapshot does not know about.
            UUID missed = shelter(tenantA, false);
            snapshot(missed, tenantA, "SINGLE_ADULT", 0, 1);
            hold(missed, tenantA, "SINGLE_ADULT");

            List<DriftRow> found = repository.findDriftedRows();

            assertThat(found).filteredOn(r -> created.contains(r.shelterId())).containsExactlyInAnyOrder(
                    new DriftRow(tenantA, several, "FAMILY_WITH_CHILDREN", 2, 0),
                    new DriftRow(tenantA, several, "YOUTH_18_24", 4, 0),
                    new DriftRow(tenantA, dv, "DV_SURVIVOR", 3, 0),
                    new DriftRow(tenantB, other, "SINGLE_ADULT", 5, 0),
                    new DriftRow(tenantA, nowWrong, "SINGLE_ADULT", 7, 0),
                    new DriftRow(tenantA, missed, "SINGLE_ADULT", 0, 1));
            assertThat(found).as("the same rows as the plain query, for every shelter in the database")
                    .containsExactlyInAnyOrderElementsOf(plain());
        });
    }

    @Test
    @DisplayName("without DV access, a DV shelter's mismatch is not returned and the rest still is")
    void withoutDvAccessTheDvShelterStaysHidden() {
        UUID[] ids = new UUID[2];
        TenantContext.runWithContext(tenantA, true, () -> {
            ids[0] = shelter(tenantA, true);
            snapshot(ids[0], tenantA, "DV_SURVIVOR", 3, 1);
            ids[1] = shelter(tenantA, false);
            snapshot(ids[1], tenantA, "SINGLE_ADULT", 2, 1);
        });
        TenantContext.runWithContext(tenantA, false, () ->
                assertThat(repository.findDriftedRows()).extracting(DriftRow::shelterId)
                        .contains(ids[1]).doesNotContain(ids[0]));
    }

    private List<DriftRow> plain() {
        return jdbcTemplate.query(PLAIN, (rs, n) -> new DriftRow(rs.getObject(1, UUID.class),
                rs.getObject(2, UUID.class), rs.getString(3), rs.getInt(4), rs.getInt(5)));
    }

    private UUID shelter(UUID tenant, boolean dv) {
        UUID id = UUID.randomUUID();
        jdbcTemplate.update("INSERT INTO shelter (id, tenant_id, name, dv_shelter, shelter_type, created_at, updated_at) "
                + "VALUES (?, ?, ?, ?, ?, NOW(), NOW())", id, tenant, "Drift " + id, dv, dv ? "DV" : "EMERGENCY");
        created.add(id);
        return id;
    }

    private void snapshot(UUID shelter, UUID tenant, String type, int onHold, int minutesAgo) {
        jdbcTemplate.update("INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, "
                + "beds_occupied, beds_on_hold, accepting_new_guests, snapshot_ts, updated_by) "
                + "VALUES (?, ?, ?, 20, 5, ?, true, NOW() - make_interval(mins => ?), 'test:drift')",
                shelter, tenant, type, onHold, minutesAgo);
    }

    private void hold(UUID shelter, UUID tenant, String type) {
        jdbcTemplate.update("INSERT INTO reservation (shelter_id, tenant_id, population_type, user_id, status, expires_at) "
                + "VALUES (?, ?, ?, ?, 'HELD', NOW() + interval '1 hour')", shelter, tenant, type, userA);
    }
}
