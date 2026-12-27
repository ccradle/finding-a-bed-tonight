# Java and utility packages upgrade runbook

**Version:** v1.0 (2026-12-27: server facts read the same day; not yet run)
**Scope:** `temurin-25-jdk`, and every waiting package that is not Docker, network or kernel (list in §1). **Out of scope:** those three groups, and Node.js (§8).
**Why now:** #206.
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
| Trigger | #206, or a Temurin security release |
| Authorization | The operator's go. No rehearsal covers host packages. What gives confidence: the running app does not use these packages (its container has its own Java), and §4 builds the app with the new JDK. |
| What users notice | Nothing. |
| Blast radius | The JDK is used only to build the app on the server. `libglib2.0-0` and `libaudit1` are shared libraries: running services keep the old copy until they restart, and `NEEDRESTART_MODE=l` keeps apt from restarting them. |
| Rollback | §5, for the JDK. The utilities are not worth rolling back; fix forward. |
| Abort | §1 fails, or apt wants to **remove** anything. |
| Announcement | None. |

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
- [ ] **The list.** Everything waiting except the other two windows:
  ```bash
  apt list --upgradable 2>/dev/null | tail -n +2 | cut -d/ -f1 \
    | grep -vE '^(docker-|containerd)|netplan|^iproute2$|^linux-' > ~/util-packages.txt; cat ~/util-packages.txt
  ```
  On 2026-12-27: `distro-info`, `fwupd`, `landscape-common`, `libaudit-common`, `libaudit1`, `libglib2.0-0`, `libglib2.0-bin`, `libglib2.0-data`, `libjcat1`, `libxmlb2`, `nano`, `open-vm-tools`, `python3-distro-info`, `python3-distupgrade`, `snapd`, `temurin-25-jdk`, `tmux`, `ubuntu-advantage-tools`, `ubuntu-pro-client`, `ubuntu-pro-client-l10n`, `ubuntu-release-upgrader-core`, `xfsprogs`. Look up anything new.
- [ ] **Simulation:** `apt-get -s install --only-upgrade $(cat ~/util-packages.txt) 2>/dev/null | grep -E '^Remv|^[0-9]+ upgraded'` → `0 to remove`.

---

## §2 Snapshot

```bash
TS=$(date -u +%Y%m%d-%H%M%SZ); echo "TS=$TS"
dpkg-query -W -f '${Package}=${Version}\n' $(cat ~/util-packages.txt) | tee ~/util-old-$TS.txt
java -version 2>&1 | head -1; snap list | awk '{print $1,$2}'                                       # record
```

---

## §3 Execute

```bash
sudo systemd-run --unit=util-upgrade --setenv=DEBIAN_FRONTEND=noninteractive --setenv=NEEDRESTART_MODE=l \
    apt-get install -y --only-upgrade -o Dpkg::Options::=--force-confold $(cat ~/util-packages.txt)
until ! systemctl is-active --quiet util-upgrade; do sleep 2; done
sudo journalctl -u util-upgrade --no-pager | tail -5                                                 # no "E:" line
```

`--force-confold` keeps a config file we changed. If the log names one, compare it with the `.dpkg-dist` file beside it.

---

## §4 Verify (all must pass)

- [ ] **The new JDK builds the app**, in a copy, so the deployed checkout is not touched:
  ```bash
  java -version 2>&1 | head -1                                                                       # new version
  B=$(mktemp -d) && git -C ~/finding-a-bed-tonight archive HEAD backend | tar -x -C "$B"
  mvn -B -DskipTests -f "$B/backend/pom.xml" clean package -q; echo "maven exit $?"                   # 0
  ls "$B"/backend/target/*.jar; rm -rf "$B"                                                          # one JAR, the deployed version
  ```
- [ ] No container restarted: `docker ps --format '{{.Names}} {{.Status}}'` shows the uptimes from before.
- [ ] `oracle-cloud-agent` still runs: `snap services oracle-cloud-agent | grep -c ' active'` → at least 1.
- [ ] Certificates can still renew: `sudo certbot renew --dry-run 2>&1 | tail -3` reports success.
- [ ] The site gives 200 on `/`, `/login` and `/api/v1/version`; 0 active alerts.
- [ ] SSH works **in a second terminal** before you close the first.

---

## §5 Rollback

| Symptom | Action |
|---|---|
| The build fails with the new JDK | `sudo apt-get install -y --allow-downgrades $(grep temurin ~/util-old-*.txt)` (the old version was still in the repository on 2026-12-27), then file an issue. The running app is not affected. |
| Packages half installed | `sudo dpkg --configure -a`, then `sudo apt-get install -f`. |

---

## §6 Record

The run entry in §9. No copies to destroy. `rm ~/util-packages.txt ~/util-old-*.txt ~/before-containers.txt` after a week.

## §7 After the run

- [ ] Run entry in §9 and a comment on #206.
- [ ] The new libraries take full effect with the reboot in the [network and kernel window](upgrade-network-and-kernel.md).

## §8 Open follow-ups

- **Node.js 20 on the server** (`nodejs` 20.20.2 from NodeSource). Node 20 is past its end of life (April 2026), and nothing found on the server uses it: no timer, cron job or script. The frontend is built in a container. Candidate for removal, with its repository, as a separate step.

## §9 Provenance & execution history

- Server facts read 2026-12-27 16:44Z: 38 packages waiting, 22 of them in this window; simulation removes none.

### Run #1: not run yet
