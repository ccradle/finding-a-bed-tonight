# Network packages and kernel upgrade runbook

**Version:** v1.0 (2026-12-27: server facts read the same day; not yet run)
**Scope:** `netplan.io`, `netplan-generator`, `libnetplan0`, `python3-netplan`, `iproute2`; then the kernel packages, and the reboot by [`oracle-vm-kernel-reboot.md`](oracle-vm-kernel-reboot.md). **Out of scope:** Docker and all other packages.
**Why now:** #206. Netplan has broken networking on Oracle servers before, so it never shares a window with Docker.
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
| Trigger | #206, or a newer kernel waiting |
| Authorization | The operator's go. No rehearsal covers this. What gives confidence: netplan only writes the files `systemd-networkd` reads, so if they are **identical** before and after (§4.1), the next boot configures the network exactly as the last one did. |
| What users notice | Nothing until the reboot; then about two minutes without the site, and everyone signs in again. |
| Blast radius | The server's only network interface. A mistake here means no SSH. |
| Rollback | Before the reboot: §5. After it, without SSH: the Oracle Cloud serial console. |
| Point of no return | The reboot. |
| Abort | §4.1 shows a difference: do **not** reboot. |
| Announcement | The sign-in notice, or the operator's waiver. |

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
- [ ] **The operator can sign in to the Oracle Cloud console**, checked now. It is the only way in if the network does not come back. 
- [ ] **The serial console accepts a login.** It asks for a password, and on 2026-12-27 both `ubuntu` and `root` were locked, so it would have let nobody in. The operator sets one, in their own terminal, and keeps it in the password manager:
  ```bash
  sudo sshd -T | grep -E '^(passwordauthentication|kbdinteractiveauthentication) '   # both "no": the password must not open SSH
  sudo passwd ubuntu                                                                # operator only, never through an assistant
  sudo passwd -S ubuntu | awk '{print $2}'                                          # P
  ```
  Lock it again after §4.2 if it is not to stay: `sudo passwd -l ubuntu`.
- [ ] A **second SSH session** is open and stays open until the end of §4.
- [ ] The Docker and utilities windows are done, and the server has been healthy for a day.

---

## §2 Snapshot

The old netplan version is no longer in Ubuntu's repository, so fetch it **before** upgrading; without these files there is no way back.

```bash
TS=$(date -u +%Y%m%d-%H%M%SZ); echo "TS=$TS"; mkdir -p ~/net-$TS/old && cd ~/net-$TS
dpkg-query -W -f '${Package}=${Version}\n' netplan.io netplan-generator libnetplan0 python3-netplan iproute2 linux-image-oracle | tee old.txt
for p in netplan.io netplan-generator libnetplan0 python3-netplan; do v=$(dpkg-query -W -f '${Version}' $p)
  curl -fsSL -o "old/${p}_${v}_arm64.deb" "https://launchpad.net/ubuntu/+archive/primary/+files/${p}_${v}_arm64.deb"; done
for f in old/*.deb; do dpkg-deb -f "$f" Package Version Architecture | tr '\n' ' '; echo; done            # four, with the versions in old.txt
sudo cp -a /run/systemd/network before-network; sudo cp -a /etc/netplan before-netplan
ip -br addr show enp0s6 | awk '{print $1,$2}'; ip route | grep -c '^default'                             # enp0s6 UP; 1
```

---

## §3 Execute

### §3.1 Netplan and iproute2

```bash
sudo systemd-run --unit=net-upgrade --setenv=DEBIAN_FRONTEND=noninteractive --setenv=NEEDRESTART_MODE=l \
    apt-get install -y --only-upgrade -o Dpkg::Options::=--force-confold netplan.io netplan-generator libnetplan0 python3-netplan iproute2
until ! systemctl is-active --quiet net-upgrade; do sleep 2; done; sudo journalctl -u net-upgrade --no-pager | tail -5
```

**Never run `netplan apply` here.** It changes the live connection you are using.

Do §4.1 now.

### §3.2 Kernel packages, only after §4.1 passed

```bash
sudo systemd-run --unit=kernel-upgrade --setenv=DEBIAN_FRONTEND=noninteractive --setenv=NEEDRESTART_MODE=l \
    apt-get install -y linux-oracle linux-image-oracle linux-headers-oracle linux-tools-common
until ! systemctl is-active --quiet kernel-upgrade; do sleep 2; done; sudo journalctl -u kernel-upgrade --no-pager | tail -5
ls /boot/vmlinuz-*                                                                                      # the new one, and the running one
```

### §3.3 Reboot

Follow [`oracle-vm-kernel-reboot.md`](oracle-vm-kernel-reboot.md) from its §1, including the pin in its §2.5.

---

## §4 Verify

### §4.1 The generated network files are identical (before the kernel and the reboot)

```bash
cd ~/net-$TS && mkdir -p after/etc after/run
sudo cp -a /etc/netplan after/etc/; sudo cp -a /run/netplan after/run/     # both: Oracle's boot settings (DNS, client id) are in /run/netplan
sudo netplan generate --root-dir "$PWD/after"                              # a "permissions too open" warning about the copy is harmless
sudo diff -r before-network after/run/systemd/network && echo "IDENTICAL"
sudo diff -r before-netplan /etc/netplan && echo "config unchanged"
```

- [ ] `IDENTICAL` and `config unchanged`. Anything else: **stop, no reboot**, §5.
- [ ] `networkctl status enp0s6 --no-pager | grep State` → `routable (configured)`; a new SSH session opens.

### §4.2 After the reboot

- [ ] Everything in §5 of the reboot runbook.
- [ ] `apt list --upgradable 2>/dev/null | tail -n +2 | wc -l` → 0, or only packages published since. That closes #206.

---

## §5 Rollback

| Symptom | Action |
|---|---|
| §4.1 shows a difference | `sudo apt-get install -y --allow-downgrades ~/net-$TS/old/*.deb`, then §4.1 again. The network has not changed yet, so there is no hurry. |
| SSH does not come back after the reboot | Wait five minutes. Then the serial console in Oracle Cloud: sign in, `networkctl`, `sudo journalctl -u systemd-networkd -b`; install the old packages from `~/net-$TS/old` (they are on the disk, no network needed) and reboot. |
| It boots, but the kernel misbehaves | §6 of the reboot runbook: boot the previous kernel once. |

---

## §6 Record

The run entry in §9, and the reboot runbook's own record. `sudo rm -r ~/net-$TS` after a week.

## §7 After the run

- [ ] Run entry in §9, a comment on #206, live-status notes in operator memory.

## §8 Open follow-ups

- None.

## §9 Provenance & execution history

- Server facts read 2026-12-27 16:44Z: netplan 0.107.1-3ubuntu0.22.04.3 → .5 (the old version gone from the repository, all four files present on Launchpad), iproute2 5.15.0-1ubuntu2 → 2.2, kernel 6.8.0-1071 → 1074. One interface, `enp0s6`, DHCP, one config file from cloud-init, `systemd-networkd`.

- The comparison in §4.1 was tried on the server with the current version: `IDENTICAL`. Without `/run/netplan` it reports two false differences.
- Practised 2026-12-27 in a throwaway Ubuntu 22.04 (x86-64) with a config of the same shape: old → new gives identical files, and the Launchpad packages install as the way back.

### Run #1: not run yet
