-- Lets an administrator see which queries are slow (scripts/ops/postgres-slowest-queries.sql).
-- Run as the database owner (superuser). No restart. Safe to run again.
-- shared_preload_libraries must already contain pg_stat_statements.
\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
-- The application's role must not read other roles' queries. Default privileges give it every new view.
REVOKE ALL ON pg_stat_statements, pg_stat_statements_info FROM PUBLIC, fabt_app;
-- Values people typed must never reach the log: set these two BEFORE the slow query limit.
ALTER SYSTEM SET log_parameter_max_length = 0;
ALTER SYSTEM SET log_parameter_max_length_on_error = 0;
-- Commands such as DO blocks and ALTER ROLE are kept as typed, values included, so they are not recorded.
ALTER SYSTEM SET pg_stat_statements.track_utility = off;
ALTER SYSTEM SET track_wal_io_timing = on;
SELECT pg_reload_conf();
ALTER SYSTEM SET log_min_duration_statement = '500ms';
SELECT pg_reload_conf();
