-- V105: indexes for stored batch runs (#299).
--
-- Runs are stored again, about 580 a day, and old ones are deleted nightly. Postgres does not index
-- foreign keys by itself, so reading one job's history and each delete would scan the whole table.

CREATE INDEX IF NOT EXISTS idx_batch_job_execution_instance ON batch_job_execution (job_instance_id);
CREATE INDEX IF NOT EXISTS idx_batch_job_execution_params_execution ON batch_job_execution_params (job_execution_id);
CREATE INDEX IF NOT EXISTS idx_batch_step_execution_execution ON batch_step_execution (job_execution_id);
