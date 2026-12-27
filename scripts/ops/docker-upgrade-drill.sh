#!/usr/bin/env bash
# Practises a Docker upgrade and its rollback before the server gets it
# (docs/operations/runbooks/upgrade-docker-stack.md). Runs on the laptop, in a throwaway
# Ubuntu 22.04 container with its own Docker inside; nothing outside it is touched.
#
# usage: docker-upgrade-drill.sh <old engine> <new engine> <old containerd> <new containerd> <old compose> <new compose>
#   e.g. docker-upgrade-drill.sh 29.4.1 29.10.2 2.2.3 2.4.3 5.1.3 5.8.1
# exit 0 = after the upgrade and again after the rollback, the containers came back by themselves with
# the same ids, the database kept its rows, the published port answered and an image could be built.
# Not covered: systemd, the host firewall, and arm64 when the laptop is x86-64.
set -euo pipefail
[[ $# -eq 6 ]] || { sed -n '6,7p' "$0"; exit 2; }
NAME="fabt-docker-drill-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

MSYS_NO_PATHCONV=1 docker run -i --rm --privileged --cgroupns=private --name "$NAME" \
    -v /var/lib/docker -v /var/lib/containerd ubuntu:22.04 bash -s -- "$@" <<'INNER'
set -u; export DEBIAN_FRONTEND=noninteractive; FAILED=0
ok()  { echo "ok    $*"; }
bad() { echo "FAIL  $*"; FAILED=1; }
die() { bad "$*"; tail -5 /tmp/apt.log /var/log/dockerd.log 2>/dev/null; exit 1; }
{ apt-get update -qq && apt-get install -y -qq ca-certificates curl iptables procps; } >/tmp/apt.log 2>&1 </dev/null || die "base packages"
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu jammy stable" >/etc/apt/sources.list.d/docker.list
apt-get update -qq </dev/null
printf '#!/bin/sh\nexit 101\n' >/usr/sbin/policy-rc.d; chmod +x /usr/sbin/policy-rc.d   # no systemd here: start by hand
D='~ubuntu.22.04~jammy'
OLD="docker-ce=5:$1-1$D docker-ce-cli=5:$1-1$D containerd.io=$3-1$D docker-compose-plugin=$5-1$D docker-buildx-plugin"
NEW="docker-ce=5:$2-1$D docker-ce-cli=5:$2-1$D containerd.io=$4-1$D docker-compose-plugin=$6-1$D docker-buildx-plugin"
install_set() { apt-get install -y -qq --allow-downgrades $1 >/tmp/apt.log 2>&1 </dev/null || die "install: $1"; }
start() {
    containerd >/var/log/containerd.log 2>&1 </dev/null &
    for _ in $(seq 40); do [ -S /run/containerd/containerd.sock ] && break; sleep .25; done
    dockerd --containerd=/run/containerd/containerd.sock >/var/log/dockerd.log 2>&1 </dev/null &
    for _ in $(seq 120); do docker info >/dev/null 2>&1 && return; sleep .25; done
    die "the daemon did not start"
}
stop() { for p in dockerd containerd; do pkill -x $p || true; while pgrep -x $p >/dev/null; do sleep .2; done; done; }
sql() { docker exec drill-db-1 psql -U postgres -tAc "$1" 2>/dev/null </dev/null; }
look() {  # $1 = when, $2 = engine version expected
    [ "$(docker version --format '{{.Server.Version}}')" = "$2" ] && ok "$1: engine $2" || bad "$1: engine is not $2"
    for _ in $(seq 40); do [ "$(sql 'select 1')" = 1 ] && break; sleep .5; done
    [ "$(sql 'select count(*) from t')" = 500 ] && ok "$1: database has its 500 rows" || bad "$1: database rows"
    [ "$(docker ps -q | sort | tr '\n' ' ')" = "$IDS" ] && ok "$1: same containers, running" || bad "$1: containers differ"
    [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18099/)" = 200 ] && ok "$1: published port answers" || bad "$1: published port"
    printf 'FROM nginx:alpine\nRUN true\n' | docker build -q --no-cache - >/dev/null 2>&1 && ok "$1: an image can be built" || bad "$1: build"
}
install_set "$OLD"; start
mkdir -p /drill; cat >/drill/docker-compose.yml <<'Y'
services:
  db: {image: "postgres:16-alpine", restart: unless-stopped, environment: {POSTGRES_PASSWORD: drill}, volumes: ["dbdata:/var/lib/postgresql/data"]}
  web: {image: "nginx:alpine", restart: unless-stopped, ports: ["127.0.0.1:18099:80"], depends_on: [db]}
volumes: {dbdata: {}}
Y
cd /drill; docker compose up -d --quiet-pull >/tmp/up.log 2>&1 </dev/null || { cat /tmp/up.log; die "compose up"; }
for _ in $(seq 60); do sql 'create table t as select generate_series(1,500) i' >/dev/null && break; sleep 1; done
IDS="$(docker ps -q | sort | tr '\n' ' ')"; [ "$(echo $IDS | wc -w)" = 2 ] || die "expected two containers"
look "before" "$1"
install_set "$NEW"; stop; start; look "after the upgrade" "$2"
if docker compose up -d --dry-run 2>&1 </dev/null | grep -qE ' Recreate'; then echo "note  the new Compose would recreate containers on the next up"; else ok "the new Compose would recreate nothing"; fi
install_set "$OLD"; stop; start; look "after the rollback" "$1"
[ $FAILED = 0 ] && echo "PASS" || echo "FAILED"; exit $FAILED
INNER
