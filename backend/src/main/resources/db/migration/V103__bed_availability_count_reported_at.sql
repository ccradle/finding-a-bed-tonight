-- V103: bed_availability.count_reported_at — when a person last reported the count
-- OpenSpec shelter-facts-in-answers, design D1 (task 3.2).
--
-- Until now the age of a count was the newest snapshot of any kind. Every hold
-- event and every shelter-details save writes a snapshot, so a count nobody had
-- confirmed for days could read "just now". From this migration on, each row
-- records when a person (coordinator, administrator, API key, or an import that
-- carried an occupied number) last reported that group's count. Hold events,
-- reconciliation, deactivation and details saves copy it forward.
--
-- Backfill: only the newest row per (shelter_id, population_type) is filled,
-- from the newest row whose updated_by is a user or API-key UUID. Rows written
-- by system:*, shelter-update, shelter-create, seed, demo-seed, a bare
-- "system", or the V45 backfill are not reports. Checked against the live
-- database on 2026-12-20 (counts only). A group with no report stays NULL,
-- which reads as "unknown", never as fresh.
--
-- Rollback: the previous backend ignores the column. Rows it writes have NULL.

ALTER TABLE bed_availability
    ADD COLUMN IF NOT EXISTS count_reported_at TIMESTAMPTZ;

COMMENT ON COLUMN bed_availability.count_reported_at IS
    'When a person last reported this group''s count (shelter-facts-in-answers D1). Set to now by coordinator/admin/API-key/import reports; copied from the group''s latest report by hold events, reconciliation, deactivation and details saves; NULL when never reported (age unknown).';

-- Hold events, reconciliation and details saves copy the group's latest report
-- forward with max(count_reported_at) inside their INSERT. Without this index
-- that lookup reads every row of the group: measured 38 ms per insert at 20,000
-- rows per group, 0.05 ms with it (pg_stat_statements, 200 runs each,
-- 2026-12-20). The table is small today, so a plain CREATE INDEX is instant.
CREATE INDEX IF NOT EXISTS idx_bed_avail_group_reported
    ON bed_availability (shelter_id, population_type, count_reported_at);

-- DV groups must be visible to the backfill. Flyway runs as the superuser owner
-- today, which skips row-level security; this keeps the backfill complete if the
-- migration role ever changes. Transaction-local.
SELECT set_config('app.dv_access', 'true', true);

WITH latest AS (
    SELECT DISTINCT ON (shelter_id, population_type) id, shelter_id, population_type
    FROM bed_availability
    ORDER BY shelter_id, population_type, snapshot_ts DESC
),
reported AS (
    SELECT shelter_id, population_type, max(snapshot_ts) AS reported_at
    FROM bed_availability
    WHERE updated_by ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    GROUP BY shelter_id, population_type
)
UPDATE bed_availability b
SET count_reported_at = r.reported_at
FROM latest l
JOIN reported r ON r.shelter_id = l.shelter_id AND r.population_type = l.population_type
WHERE b.id = l.id;

-- Fail loudly rather than leave a reported group reading "unknown" because the
-- UPDATE could not see its rows.
DO $$
DECLARE
    missed INTEGER;
BEGIN
    SELECT count(*) INTO missed
    FROM (
        SELECT DISTINCT ON (shelter_id, population_type) shelter_id, population_type, count_reported_at
        FROM bed_availability
        ORDER BY shelter_id, population_type, snapshot_ts DESC
    ) l
    WHERE l.count_reported_at IS NULL
      AND EXISTS (
          SELECT 1 FROM bed_availability p
          WHERE p.shelter_id = l.shelter_id
            AND p.population_type = l.population_type
            AND p.updated_by ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      );
    IF missed > 0 THEN
        RAISE EXCEPTION 'V103: % reported group(s) left without count_reported_at; row-level security may have hidden rows from the migration role', missed;
    END IF;
END $$;
