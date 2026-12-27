package org.fabt.availability.repository;

import java.sql.Timestamp;
import java.util.List;
import java.util.UUID;

import org.fabt.availability.domain.BedAvailability;
import org.fabt.availability.api.CountReport;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/**
 * JdbcTemplate-based repository for bed_availability. Append-only — no UPDATE or DELETE.
 * Uses DISTINCT ON for latest-snapshot queries with the descending index.
 */
@Repository
public class BedAvailabilityRepository {

    private final JdbcTemplate jdbcTemplate;

    private static final RowMapper<BedAvailability> ROW_MAPPER = (rs, rowNum) -> {
        BedAvailability ba = new BedAvailability();
        ba.setId(rs.getObject("id", UUID.class));
        ba.setShelterId(rs.getObject("shelter_id", UUID.class));
        ba.setTenantId(rs.getObject("tenant_id", UUID.class));
        ba.setPopulationType(rs.getString("population_type"));
        ba.setBedsTotal(rs.getInt("beds_total"));
        ba.setBedsOccupied(rs.getInt("beds_occupied"));
        ba.setBedsOnHold(rs.getInt("beds_on_hold"));
        ba.setAcceptingNewGuests(rs.getBoolean("accepting_new_guests"));
        Timestamp ts = rs.getTimestamp("snapshot_ts");
        ba.setSnapshotTs(ts != null ? ts.toInstant() : null);
        ba.setUpdatedBy(rs.getString("updated_by"));
        ba.setNotes(rs.getString("notes"));
        ba.setOverflowBeds(rs.getObject("overflow_beds", Integer.class));
        Timestamp reported = rs.getTimestamp("count_reported_at");
        ba.setCountReportedAt(reported != null ? reported.toInstant() : null);
        return ba;
    };

    public BedAvailabilityRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /**
     * Latest snapshot per (shelter_id, population_type) for a tenant.
     *
     * Uses a recursive CTE to emulate a skip scan for distinct (shelter_id,
     * population_type) combos, then a LATERAL join to fetch the latest row
     * for each combo. PostgreSQL lacks native skip scan, so SELECT DISTINCT
     * reads all matching rows (875K at NYC scale → 249ms). The recursive CTE
     * hops across the idx_bed_avail_tenant_latest index with Index Only Scans,
     * touching only one entry per combo (826 combos → 10ms). 24x speedup
     * verified via EXPLAIN ANALYZE at NYC scale (2.4M rows).
     */
    public List<BedAvailability> findLatestByTenantId(UUID tenantId) {
        return jdbcTemplate.query(
                """
                WITH RECURSIVE combos AS (
                    (SELECT shelter_id, population_type
                     FROM bed_availability
                     WHERE tenant_id = ?
                     ORDER BY shelter_id, population_type
                     LIMIT 1)
                    UNION ALL
                    (SELECT ba.shelter_id, ba.population_type
                     FROM combos c, LATERAL (
                         SELECT shelter_id, population_type
                         FROM bed_availability
                         WHERE tenant_id = ?
                           AND (shelter_id, population_type) > (c.shelter_id, c.population_type)
                         ORDER BY shelter_id, population_type
                         LIMIT 1
                     ) ba)
                )
                SELECT ba.*
                FROM combos
                CROSS JOIN LATERAL (
                    SELECT *
                    FROM bed_availability ba
                    WHERE ba.tenant_id = ?
                      AND ba.shelter_id = combos.shelter_id
                      AND ba.population_type = combos.population_type
                    ORDER BY ba.snapshot_ts DESC
                    LIMIT 1
                ) ba
                """,
                ROW_MAPPER,
                tenantId, tenantId, tenantId
        );
    }

    /**
     * Latest snapshot per population_type for a single shelter.
     */
    public List<BedAvailability> findLatestByShelterId(UUID shelterId) {
        return jdbcTemplate.query(
                """
                SELECT DISTINCT ON (population_type) *
                FROM bed_availability
                WHERE shelter_id = ?
                ORDER BY population_type, snapshot_ts DESC
                """,
                ROW_MAPPER,
                shelterId
        );
    }

    /**
     * Append-only insert. Uses clock_timestamp() for the snapshot_ts to ensure each
     * insert within the same transaction gets a distinct timestamp (unlike NOW() which
     * returns the transaction start time). ON CONFLICT DO NOTHING handles the rare case
     * where two coordinator updates collide at the same microsecond — one is silently
     * dropped. For system-driven writes (reservations), the advisory lock serializes
     * transactions so clock_timestamp() guarantees distinct timestamps.
     */
    public BedAvailability insert(BedAvailability ba, CountReport report) {
        java.util.Objects.requireNonNull(report, "CountReport is required (shelter-facts-in-answers D1)");
        // count_reported_at per design D1. CARRY_FORWARD reads the group's latest
        // report inside this statement, not earlier in Java, so a hold event that
        // races a coordinator report loses the race by at most the report's own
        // uncommitted window; the next report corrects it.
        List<BedAvailability> results = jdbcTemplate.query(
                """
                WITH t AS (SELECT clock_timestamp() AS now)
                INSERT INTO bed_availability
                    (shelter_id, tenant_id, population_type, beds_total, beds_occupied,
                     beds_on_hold, accepting_new_guests, snapshot_ts, updated_by, notes, overflow_beds,
                     count_reported_at)
                SELECT ?, ?, ?, ?, ?, ?, ?, t.now, ?, ?, ?,
                        CASE ?
                            WHEN 'REPORTED_NOW' THEN t.now
                            WHEN 'CARRY_FORWARD' THEN (
                                SELECT max(prev.count_reported_at)
                                FROM bed_availability prev
                                WHERE prev.shelter_id = ? AND prev.population_type = ?)
                            ELSE NULL
                        END
                FROM t
                ON CONFLICT ON CONSTRAINT uq_bed_avail_shelter_pop_ts DO NOTHING
                RETURNING *
                """,
                ROW_MAPPER,
                ba.getShelterId(), ba.getTenantId(), ba.getPopulationType(),
                ba.getBedsTotal(), ba.getBedsOccupied(), ba.getBedsOnHold(),
                ba.isAcceptingNewGuests(), ba.getUpdatedBy(), ba.getNotes(),
                ba.getOverflowBeds() != null ? ba.getOverflowBeds() : 0,
                report.name(), ba.getShelterId(), ba.getPopulationType()
        );
        if (results.isEmpty()) {
            // Concurrent insert — silently dropped per HSDS spec. Return the input as-is.
            return ba;
        }
        return results.get(0);
    }

    /**
     * Drift row returned by {@link #findDriftedRows()}: shelter+population pairs where the
     * latest {@code bed_availability} snapshot's {@code beds_on_hold} disagrees with the
     * actual count of {@code HELD} reservations from the source-of-truth reservation table.
     *
     * <p>The record lives here (in the availability repository package) so the
     * reconciliation tasklet can consume it without needing to import any reservation
     * domain types — the SQL JOIN is the only place reservation data crosses into
     * availability code.</p>
     */
    /**
     * Writes a new row for the group with the same numbers as its newest row and
     * {@code count_reported_at = now}: "the counts are still right" (shelter-facts
     * D3, D11). Must run inside a transaction: it first takes the same advisory
     * lock as hold creation, so a hold placed at the same moment cannot be
     * overwritten by the copied {@code beds_on_hold}.
     *
     * @return the new row, or null when the group has no row to confirm
     */
    public BedAvailability reportUnchanged(UUID shelterId, String populationType, String updatedBy) {
        // Same key as ReservationRepository.acquireAdvisoryLock; if that formula
        // changes, change this one with it.
        long lockKey = (shelterId.hashCode() * 31L) + populationType.hashCode();
        jdbcTemplate.execute("SELECT pg_advisory_xact_lock(" + lockKey + ")");
        List<BedAvailability> rows = jdbcTemplate.query(
                """
                WITH t AS (SELECT clock_timestamp() AS now),
                     prev AS (
                         SELECT * FROM bed_availability
                         WHERE shelter_id = ? AND population_type = ?
                         ORDER BY snapshot_ts DESC LIMIT 1)
                INSERT INTO bed_availability
                    (shelter_id, tenant_id, population_type, beds_total, beds_occupied,
                     beds_on_hold, accepting_new_guests, snapshot_ts, updated_by, notes, overflow_beds,
                     count_reported_at)
                SELECT prev.shelter_id, prev.tenant_id, prev.population_type, prev.beds_total, prev.beds_occupied,
                       prev.beds_on_hold, prev.accepting_new_guests, t.now, ?, NULL, prev.overflow_beds, t.now
                FROM prev, t
                ON CONFLICT ON CONSTRAINT uq_bed_avail_shelter_pop_ts DO NOTHING
                RETURNING *
                """,
                ROW_MAPPER, shelterId, populationType, updatedBy);
        return rows.isEmpty() ? null : rows.get(0);
    }

    public record DriftRow(UUID tenantId, UUID shelterId, String populationType,
                           int snapshotValue, int actualCount) {
        public int delta() { return actualCount - snapshotValue; }
    }

    /**
     * Find every (shelter_id, population_type) pair where the latest snapshot's
     * {@code beds_on_hold} value differs from the actual count of HELD reservations
     * for that pair. Drives the bed-holds reconciliation tasklet (Issue #102 RCA).
     *
     * <p>{@code pairs} jumps through {@code idx_bed_avail_latest} from one pair to the
     * next, as {@link #findLatestByTenantId} does within one tenant, and the lateral
     * join reads each pair's newest row. The time depends on the number of pairs, not on
     * the length of the history: 2.5 ms against 380 ms for {@code DISTINCT ON} at 126,519
     * rows. The latest snapshots are joined to a {@code COUNT(*)} of HELD reservations
     * grouped by the same key and filtered to mismatches. The query touches both tables
     * at the SQL level, so the Java code imports no reservation types (ArchUnit boundary).</p>
     *
     * <p>Every tenant, and DV shelters: the caller binds {@code dvAccess=true}.</p>
     */
    public List<DriftRow> findDriftedRows() {
        return jdbcTemplate.query(
                """
                WITH RECURSIVE pairs AS (
                    (SELECT shelter_id, population_type
                     FROM bed_availability
                     ORDER BY shelter_id, population_type
                     LIMIT 1)
                    UNION ALL
                    (SELECT next.shelter_id, next.population_type
                     FROM pairs p, LATERAL (
                         SELECT shelter_id, population_type
                         FROM bed_availability
                         WHERE (shelter_id, population_type) > (p.shelter_id, p.population_type)
                         ORDER BY shelter_id, population_type
                         LIMIT 1
                     ) next)
                ),
                latest AS (
                    SELECT newest.*
                    FROM pairs p
                    CROSS JOIN LATERAL (
                        SELECT tenant_id, shelter_id, population_type, beds_on_hold
                        FROM bed_availability ba
                        WHERE ba.shelter_id = p.shelter_id
                          AND ba.population_type = p.population_type
                        ORDER BY ba.snapshot_ts DESC
                        LIMIT 1
                    ) newest
                ),
                held_counts AS (
                    SELECT shelter_id, population_type, COUNT(*)::int AS held_count
                    FROM reservation
                    WHERE status = 'HELD'
                    GROUP BY shelter_id, population_type
                )
                SELECT l.tenant_id,
                       l.shelter_id,
                       l.population_type,
                       l.beds_on_hold                    AS snapshot_value,
                       COALESCE(h.held_count, 0)::int    AS actual_count
                FROM latest l
                LEFT JOIN held_counts h
                       ON h.shelter_id = l.shelter_id
                      AND h.population_type = l.population_type
                WHERE l.beds_on_hold <> COALESCE(h.held_count, 0)
                """,
                (rs, rowNum) -> new DriftRow(
                        rs.getObject("tenant_id", UUID.class),
                        rs.getObject("shelter_id", UUID.class),
                        rs.getString("population_type"),
                        rs.getInt("snapshot_value"),
                        rs.getInt("actual_count")
                )
        );
    }

    /**
     * Count all snapshots for a shelter + population type (for testing append-only semantics).
     */
    public int countByShelterId(UUID shelterId) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM bed_availability WHERE shelter_id = ?",
                Integer.class,
                shelterId
        );
        return count != null ? count : 0;
    }
}
