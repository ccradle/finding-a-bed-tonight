# Docker stack upgrade runbook

**Version:** v1.0 (2026-12-27: server facts read the same day; upgrade and rollback practised with the exact versions in a throwaway Ubuntu 22.04; run on the server the same day, §9)
**Scope:** `docker-ce`, `docker-ce-cli`, `docker-ce-rootless-extras`, `containerd.io`, and the compose, buildx and model plugins. **Out of scope:** every other package.
**Why now:** #206. These packages come from Docker's own repository, which `unattended-upgrades` does not cover, so **security fixes for Docker never arrive by themselves**. 29.4.1 → 29.10.2 and containerd 2.2.3 → 2.4.3 include several.
**Shape:** [`_template.md`](_template.md)

**How to use this runbook**
- `<VM_HOST>` is the server's address, kept in operator memory. Never write it in this file.
- Work from top to bottom and tick each item. If a check fails, stop and read §5.
- No step here reads or prints a secret.

**Order of the three windows (#206):** [Docker](upgrade-docker-stack.md) first, because its updates carry security fixes; then [Java and utilities](upgrade-java-and-utilities.md); then [network and kernel](upgrade-network-and-kernel.md), whose reboot also makes every service load the new libraries. One window at a time, each healthy for a day before the next.

---

## §0 Gate & risk

| Field | Value |
|---|---|
| Trigger | A Docker or containerd update with security fixes, or #206 |
| Authorization | The operator's go, and `scripts/ops/docker-upgrade-drill.sh` passing for the exact versions in §1. The rehearsal harness runs on the laptop's Docker and cannot cover this. |
| What users notice | The site is down while every container restarts. 25 seconds on run #1. **Everyone signs in again**, as with every backend restart. |
| Blast radius | All nine containers, once: `live-restore` is off, so stopping the daemon stops them. Host nginx keeps running and answers 502 meanwhile. |
| Rollback | Install the previous versions again (§5). Practised in the drill, both directions, with a database volume intact. |
| Point of no return | None known. |
| Abort | §1 fails, or the drill fails: postpone. |
| Announcement | The sign-in notice, or the operator's waiver. |

**Do not `docker stop` anything first.** All containers use `unless-stopped`: one that was stopped by hand stays stopped after the daemon restarts.

---

## §1 Pre-flight (all must pass before §3)

- [ ] **Go** from the operator for this run.
- [ ] **Nothing else in flight:** no deploy, no pull request being merged; `gh run list --branch main --limit 3` finished and green.
- [ ] **Not between 03:00 and 03:45 UTC** (nightly backup), and apt is idle on the server: `systemctl is-active apt-daily apt-daily-upgrade` → `inactive` twice.
- [ ] Healthy, on the server:
  ```bash
  curl -s http://localhost:9091/actuator/health                                          # UP
  curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length   # 0
  docker ps --format '{{.Names}}' | sort | tee ~/before-containers.txt | wc -l           # 9
  sudo apt-get update -qq && apt list --upgradable 2>/dev/null | tail -n +2 | wc -l      # record
  ```
- [ ] **Versions**, on the server. Use these variables for the whole run:
  ```bash
  P="docker-ce docker-ce-cli docker-ce-rootless-extras containerd.io docker-compose-plugin docker-buildx-plugin docker-model-plugin"
  for p in $P; do echo "$p=$(dpkg-query -W -f '${Version}' $p)"; done | tee ~/docker-old.txt
  for p in $P; do echo "$p=$(apt-cache policy $p | awk '/Candidate/{print $2}')"; done | tee ~/docker-new.txt
  while IFS='=' read -r p v; do echo "$p $(apt-cache madison $p | grep -cF " $v ")"; done < ~/docker-old.txt   # 1 each: the old versions can still be installed
  ```
- [ ] **Release notes** read for every version in between: Docker Engine, containerd, Compose. For 29.4.1 → 29.10.2 (read 2026-12-27): nothing that touches this setup. The changes marked breaking concern local registries, CRI options (CRI is disabled here) and tracing options. Compose 5.5.0 may recreate containers on the first `up`, see §3.2.
- [ ] **Drill** on the laptop with the versions from the two files → every line `ok`, exit 0:
  ```bash
  bash scripts/ops/docker-upgrade-drill.sh <old engine> <new engine> <old containerd> <new containerd> <old compose> <new compose>
  # e.g. 29.4.1 29.10.2 2.2.3 2.4.3 5.1.3 5.8.1
  ```

---

## §2 Snapshot

```bash
umask 077; TS=$(date -u +%Y%m%d-%H%M%SZ); echo "TS=$TS"
docker exec finding-a-bed-tonight-postgres-1 pg_dump -U fabt -d fabt -Fc > ~/fabt-backups/fabt-pre-docker-$TS.dump
docker exec -i finding-a-bed-tonight-postgres-1 pg_restore -l < ~/fabt-backups/fabt-pre-docker-$TS.dump | grep -c 'TABLE DATA'   # more than 40
docker ps --format '{{.Names}} {{.ID}} {{.Ports}}' | sort > ~/docker-before-$TS.txt
docker images -q | sort -u | wc -l; sudo iptables -t nat -S | grep -c 172.18                                    # record both
docker inspect finding-a-bed-tonight-postgres-1 --format '{{range .Mounts}}{{.Name}} {{end}}'                # record
```

---

## §3 Execute

### §3.0 Download everything first, so the outage does not wait for it

```bash
sudo apt-get install -y --download-only $(cat ~/docker-new.txt)
```

### §3.1 Command-line tools only: no outage

```bash
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l          # list services to restart, restart none
sudo -E apt-get install -y $(grep -E '^docker-(ce-cli|compose|buildx|model)' ~/docker-new.txt)
docker compose version --short; docker ps -q | wc -l              # new version; still 9
```

### §3.2 What would the new Compose do on the next deploy?

A dry run with the full chain. It changes nothing.

```bash
cd ~/finding-a-bed-tonight
unset $(compgen -e | grep -E '^(FABT_|POSTGRES_|SPRING_)'); env | grep -cE '^(FABT_|POSTGRES_|SPRING_)'   # 0
docker compose \
    -f docker-compose.yml \
    -f ~/fabt-secrets/docker-compose.prod.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.43-flyway-ooo.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.44-pgaudit.yml \
    -f ~/fabt-secrets/docker-compose.prod-v0.52-oci-anchor.yml \
    --env-file ~/fabt-secrets/.env.prod --profile alerting --profile observability \
    up -d --dry-run 2>&1 | grep -E ' (Recreate|Create)'           # record; empty is best
```

If it lists containers, nothing is wrong, but the next deploy will restart them as well. Write their names into that deploy's service table.

### §3.3 The daemon: THE OUTAGE

As a detached unit, so that a dropped connection cannot leave the packages half installed:

```bash
date -u +%T; sudo systemd-run --unit=docker-upgrade --setenv=DEBIAN_FRONTEND=noninteractive --setenv=NEEDRESTART_MODE=l \
    apt-get install -y $(cat ~/docker-new.txt)
until ! systemctl is-active --quiet docker-upgrade; do sleep 2; done
sudo journalctl -u docker-upgrade --no-pager | tail -5             # no "E:" line
for i in $(seq 100); do curl -fsS http://localhost:9091/actuator/health 2>/dev/null | grep -q '"status":"UP"' && { date -u +%T; break; }; sleep 3; done
```

- [ ] Backend UP. Outage: `____` s. Not UP after five minutes: §5.

---

## §4 Verify (all must pass)

```bash
docker version --format 'client {{.Client.Version}} server {{.Server.Version}}'; containerd --version
while IFS='=' read -r p v; do [ "$(dpkg-query -W -f '${Version}' $p)" = "$v" ] && echo "ok $p" || echo "WRONG $p"; done < ~/docker-new.txt
docker ps --format '{{.Names}}' | sort | diff ~/before-containers.txt - && echo "same containers"
docker ps --format '{{.Names}} {{.ID}} {{.Ports}}' | sort | diff ~/docker-before-$TS.txt - && echo "same ids and ports"
docker inspect finding-a-bed-tonight-postgres-1 --format '{{range .Mounts}}{{.Name}} {{end}}'             # as in §2
docker images -q | sort -u | wc -l; sudo iptables -t nat -S | grep -c 172.18                                 # as in §2
docker ps --format '{{.Ports}}' | grep -cE '0\.0\.0\.0|\[::\]'                                              # 0: nothing published to the network
for u in / /login /api/v1/version; do curl -s -o /dev/null -w "%{http_code} $u\n" https://findabed.org$u; done   # 200 each
curl -s "http://localhost:9093/api/v2/alerts?active=true&silenced=false" | jq length                         # 0, after five minutes
docker logs --since 10m fabt-backend 2>&1 | grep -c '"level":"ERROR"'                                        # 0
```

- [ ] All pass. Sign in as a demo user and run one bed search.
- [ ] An image can still be built: `printf 'FROM alpine\nRUN true\n' | docker build -q -` prints an id.
- [ ] The next nightly backup succeeds (it runs through `docker exec`): `fabt_backup_last_run_success` = 1 the morning after.

---

## §5 Rollback

| Symptom | Action |
|---|---|
| A container is missing | `docker ps -a`, then `docker start <name>`. Read its log before anything else. |
| The daemon does not start | `sudo journalctl -u docker -u containerd --since -10min --no-pager \| tail -40`, then roll back. |
| Containers run but the site answers 502 | `docker restart fabt-frontend`; if it stays, roll back. |
| Packages half installed | `sudo dpkg --configure -a`, then `sudo apt-get install -f`. |

Roll back (another outage of the same length):

```bash
sudo systemd-run --unit=docker-rollback --setenv=DEBIAN_FRONTEND=noninteractive --setenv=NEEDRESTART_MODE=l \
    apt-get install -y --allow-downgrades $(cat ~/docker-old.txt)
```

Then all of §4 with the old versions. The data is in named volumes, which neither direction touches; the dump from §2 is for the case where that turns out to be wrong.

---

## §6 Record

Fill in the run entry in §9. No secret copies are made, so there is nothing to destroy. Keep the §2 dump for a week. Then `rm ~/docker-old.txt ~/docker-new.txt ~/before-containers.txt ~/docker-before-*.txt`.

## §7 After the run

- [ ] Run entry in §9 and a comment on #206; live-status notes in operator memory.
- [ ] Fix this runbook wherever it was wrong.

## §8 Open follow-ups

- Docker's repository is outside `unattended-upgrades`, on purpose: an automatic upgrade would restart the whole site at a random time. Something must therefore remind us. Until there is an alert for it, look once a month.

## §9 Provenance & execution history

- Server facts read 2026-12-27 16:44Z: Ubuntu 22.04.5 arm64; engine 29.4.1, containerd 2.2.3, compose 5.1.3; no `daemon.json`; containerd image store; all nine containers `unless-stopped`; every old version still in the repository.
- Drill 2026-12-27, on x86-64 (the server is arm64): 29.4.1 → 29.10.2 → 29.4.1. The containers came back with the same ids, a Postgres volume kept its 500 rows both times, and an image built by the new version ran on the old one. The new Compose wanted to recreate containers on its first `up`, so expect a list in §3.2. The simulation on the server upgrades 7 packages and removes none.

### Run #1: 2026-12-27, passed

| Step | Result |
|---|---|
| Versions | engine 29.4.1 → 29.10.2, containerd 2.2.3 → 2.4.3, compose 5.1.3 → 5.8.1, buildx 0.33.0 → 0.39.1 |
| §2 dump | `fabt-pre-docker-20261227-170836Z.dump`, 43 tables |
| §3.1 tools | 17:22Z, 4 packages, containers untouched |
| §3.2 dry run | **All nine containers would be recreated** on the next `up` without `--no-deps`, Postgres included |
| §3.3 daemon | Started 17:22:52Z; backend UP 17:23:25Z. **Outage 25 s.** |
| §4 | All passed: same container ids, ports and volume; 13 images, 12 NAT rules; no alert after five minutes; smoke tests 23 of 23 |
| Sign-in notice | Waived by the operator |

Harmless lines in the logs: `Failed to open /run/systemd/transient/docker-upgrade.service` (systemd reloads while the unit runs) and two `Failed to get event … EOF` from Docker while containerd restarts.
