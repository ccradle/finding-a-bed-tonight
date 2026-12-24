#!/usr/bin/env bash
# scripts/ops/db-backup.test.sh — self-test for db-backup.sh (#244). Needs docker, age, jq, sha256sum.
# Streams files into the container over stdin (no docker cp / in-container path args: Git Bash rewrites them).
# Spins up a throwaway postgres:16, seeds the tables the manifest counts, runs db-backup.sh with
# --dry-upload (no rclone, no credentials) into a temp metrics dir, then asserts: manifest fields,
# metric file contents, ciphertext decrypts with the test identity, plaintext sha256 matches, and
# pg_restore --list reads the dump. A second run with a bad container name must write success=0
# and keep the previous success timestamp. Run by the CI `ops-scripts` job and locally.
set -euo pipefail
cd "$(dirname "$0")/../.."
for b in docker age age-keygen jq sha256sum; do command -v $b >/dev/null || { echo "SKIP: $b missing"; exit 0; }; done
T=$(mktemp -d); C="fabt-db-backup-test-$$"; fails=0
cleanup() { docker rm -f "$C" >/dev/null 2>&1 || true; rm -rf "$T"; }; trap cleanup EXIT
chk() { if eval "$2"; then echo "  ok   $1"; else echo "  FAIL $1"; fails=$((fails+1)); fi; }

docker run -d --name "$C" -e POSTGRES_USER=fabt -e POSTGRES_PASSWORD=t -e POSTGRES_DB=fabt postgres:16 >/dev/null
for i in $(seq 1 30); do docker exec "$C" pg_isready -q -U fabt -d fabt 2>/dev/null && break; sleep 2; done
docker exec -i "$C" psql -q -U fabt -d fabt <<'SQL'
create table flyway_schema_history(installed_rank int, version text, success boolean);
insert into flyway_schema_history values (1,'1',true),(2,'101',true),(3,'102',false);
create table tenant_dek(id serial, kek_generation int not null default 1);
insert into tenant_dek(kek_generation) values (2),(2);
create table tenant(id int); insert into tenant values (1),(2),(3);
create table app_user(id int); create table shelter(id int); insert into shelter values (1);
create table bed_availability(id int); create table reservation(id int); create table referral_token(id int); create table audit_events(id int);
SQL
age-keygen -o "$T/id.txt" 2>/dev/null; REC=$(age-keygen -y "$T/id.txt")
echo "== run 1: dry-upload"
AGE_RECIPIENT="$REC" FABT_BACKUP_DRY_KEEP_DIR="$T/keep" bash scripts/ops/db-backup.sh --dry-upload --pg-container "$C" --metrics-dir "$T/m" --prefix rehearsal/ > "$T/run1.log" 2>&1 || { cat "$T/run1.log"; echo "FAIL run1 exit"; exit 1; }
M=$(ls "$T"/keep/*.manifest.json); D=$(ls "$T"/keep/*.dump.age)
chk "manifest flyway_hwm=101 (last SUCCESSFUL, not 102)" '[[ "$(jq -r .flyway_hwm "$M")" == "101" ]]'
chk "manifest kek_generation=2" '[[ "$(jq -r .kek_generation "$M")" == "2" ]]'
chk "manifest row_counts.tenant=3, shelter=1, tenant_dek=2" '[[ "$(jq -r .row_counts.tenant "$M")" == "3" && "$(jq -r .row_counts.shelter "$M")" == "1" && "$(jq -r .row_counts.tenant_dek "$M")" == "2" ]]'
chk "manifest dump_object under rehearsal/YYYY/MM" '[[ "$(jq -r .dump_object "$M")" =~ ^rehearsal/[0-9]{4}/[0-9]{2}/fabt-[0-9T]+Z\.dump\.age$ ]]'
chk "cipher sha256 matches file" '[[ "$(sha256sum "$D" | cut -d" " -f1)" == "$(jq -r .sha256_cipher "$M")" ]]'
age -d -i "$T/id.txt" -o "$T/plain.dump" "$D"
chk "plaintext sha256 matches manifest" '[[ "$(sha256sum "$T/plain.dump" | cut -d" " -f1)" == "$(jq -r .sha256_plain "$M")" ]]'
chk "pg_restore --list reads the dump" 'docker exec -i "$C" sh -c "cat > /tmp/p.dump && pg_restore --list /tmp/p.dump" < "$T/plain.dump" | grep "TABLE DATA public tenant_dek" >/dev/null'
chk "metric success=1 with timestamp + kek gen" 'grep -q "^fabt_backup_last_run_success 1" "$T/m/backup.prom" && grep -q "^fabt_backup_last_success_timestamp_seconds [0-9]" "$T/m/backup.prom" && grep -q "^fabt_backup_kek_generation 2" "$T/m/backup.prom"'
TS1=$(awk '/^fabt_backup_last_success_timestamp_seconds /{print $2}' "$T/m/backup.prom")
chk "no secret-looking output in log (no AGE-SECRET, no ocid, no password=)" '! grep -qiE "AGE-SECRET|ocid1\.|password=" "$T/run1.log"'
echo "== run 1b: rows written while the backup runs; the manifest must count what the dump holds"
( for i in $(seq 1 400); do docker exec "$C" psql -q -U fabt -d fabt -c "insert into bed_availability values ($i)" >/dev/null 2>&1 || true; done ) &
WRITER=$!
sleep 1
AGE_RECIPIENT="$REC" FABT_BACKUP_DRY_KEEP_DIR="$T/keepb" bash scripts/ops/db-backup.sh --dry-upload --pg-container "$C" --metrics-dir "$T/mb" --prefix rehearsal/ > "$T/run1b.log" 2>&1 || { cat "$T/run1b.log"; fails=$((fails+1)); }
DURING=$(docker exec "$C" psql -tAq -U fabt -d fabt -c "select count(*) from bed_availability" | tr -d '[:space:]')
kill $WRITER 2>/dev/null || true; wait $WRITER 2>/dev/null || true
MB=$(ls "$T"/keepb/*.manifest.json); DB=$(ls "$T"/keepb/*.dump.age)
age -d -i "$T/id.txt" -o "$T/plainb.dump" "$DB"
docker exec "$C" psql -q -U fabt -d postgres -c "create database restored" >/dev/null
docker exec -i "$C" sh -c "cat > /tmp/pb.dump && pg_restore -U fabt -d restored --no-owner /tmp/pb.dump" < "$T/plainb.dump"
RESTORED=$(docker exec "$C" psql -tAq -U fabt -d restored -c "select count(*) from bed_availability" | tr -d '[:space:]')
chk "the writer was writing during the backup (rows right after the run: $DURING)" '[[ "$DURING" -gt 0 ]]'
chk "manifest bed_availability ($(jq -r .row_counts.bed_availability "$MB")) equals the restored dump ($RESTORED)" '[[ "$(jq -r .row_counts.bed_availability "$MB")" == "$RESTORED" ]]'
chk "a table that does not exist counts as -1" 'docker exec "$C" psql -q -U fabt -d fabt -c "drop table referral_token" >/dev/null && AGE_RECIPIENT="$REC" FABT_BACKUP_DRY_KEEP_DIR="$T/keepc" bash scripts/ops/db-backup.sh --dry-upload --pg-container "$C" --metrics-dir "$T/mc" --prefix rehearsal/ > "$T/run1c.log" 2>&1 && [[ "$(jq -r .row_counts.referral_token "$T"/keepc/*.manifest.json)" == "-1" ]]'
echo "== run 2: failure path (bad container)"
set +e; AGE_RECIPIENT="$REC" bash scripts/ops/db-backup.sh --dry-upload --pg-container no-such-container --metrics-dir "$T/m" > "$T/run2.log" 2>&1; rc=$?; set -e
chk "run 2 exits non-zero" '[[ $rc -ne 0 ]]'
chk "metric success=0 and previous success timestamp retained" 'grep -q "^fabt_backup_last_run_success 0" "$T/m/backup.prom" && grep -q "^fabt_backup_last_success_timestamp_seconds $TS1" "$T/m/backup.prom"'
echo "== run 3: age1pq1 recipient requires age >= 1.4 (version gate)"
set +e; AGE_RECIPIENT="age1pq1fake" bash scripts/ops/db-backup.sh --dry-upload --pg-container "$C" --metrics-dir "$T/m2" > "$T/run3.log" 2>&1; rc3=$?; set -e
if age --version | grep -qE '^v?1\.([4-9]|[1-9][0-9])|^v?[2-9]'; then echo "  skip version gate (age is >= 1.4; recipient would be rejected by age itself: rc=$rc3)"; else chk "old age refuses pq recipient" '[[ $rc3 -eq 3 ]] && grep -q "age >= 1.4.0" "$T/run3.log"'; fi
echo; [[ $fails -eq 0 ]] && echo "db-backup.test.sh: all checks passed" || { echo "db-backup.test.sh: $fails check(s) FAILED"; exit 1; }
