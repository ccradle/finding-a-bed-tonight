-- V104: scheduled_job_last_run — when each scheduled job last completed.
--
-- #271 follow-up. The "job stalled" alerts read a gauge of the last completed
-- run. Seeded only with the backend start time, a restart resets the clock, so
-- with deploys more frequent than the stall window (10 days for the audit
-- anchor job) a job that never runs would never alert. The gauge is now seeded
-- from this table, and falls back to the start time only when a job has no row
-- yet. Spring Batch history cannot be the seed: without the JDBC job-repository
-- starter, executions are kept in memory only.
--
-- Not tenant data: one row per job name, no RLS.

CREATE TABLE IF NOT EXISTS scheduled_job_last_run (
    job_name      VARCHAR(100) PRIMARY KEY,
    completed_at  TIMESTAMPTZ  NOT NULL
);

COMMENT ON TABLE scheduled_job_last_run IS
    'Last completed run per scheduled job. Seeds the *_last_run_epoch_seconds '
    'gauges at startup so a restart does not hide a stalled job (#271).';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fabt_app') THEN
        GRANT SELECT, INSERT, UPDATE ON scheduled_job_last_run TO fabt_app;
    END IF;
END $$;
