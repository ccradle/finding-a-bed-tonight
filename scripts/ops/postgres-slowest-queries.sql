-- Which queries take the database's time, and how often it waits for the disk. Read-only.
-- Needs the pg_stat_statements extension and a superuser. Values are shown as $1, $2, never as typed.
-- Numbers count from the last reset or restart. A slow COMMIT shows in the disk part, not in a query's time.
\pset pager off
\echo '== Ten queries with the most time in total'
SELECT calls, round(total_exec_time)::bigint AS total_ms, round(mean_exec_time::numeric, 2) AS mean_ms,
       round(max_exec_time::numeric, 1) AS max_ms, rows, left(regexp_replace(query, '\s+', ' ', 'g'), 140) AS query
FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
ORDER BY total_exec_time DESC LIMIT 10;
\echo '== Ten queries with the slowest single run'
SELECT calls, round(max_exec_time::numeric, 1) AS max_ms, round(mean_exec_time::numeric, 2) AS mean_ms,
       left(regexp_replace(query, '\s+', ' ', 'g'), 140) AS query
FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
ORDER BY max_exec_time DESC LIMIT 10;
\echo '== Writing to disk (times are 0 unless track_wal_io_timing is on)'
SELECT wal_sync AS disk_syncs, round(wal_sync_time::numeric) AS sync_ms_total,
       round((wal_sync_time / nullif(wal_sync, 0))::numeric, 2) AS sync_ms_mean, stats_reset::timestamp(0) AS since
FROM pg_stat_wal;
