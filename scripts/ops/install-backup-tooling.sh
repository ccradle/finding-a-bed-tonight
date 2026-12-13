#!/usr/bin/env bash
# scripts/ops/install-backup-tooling.sh — install the two host binaries the nightly backup
# needs, pinned by version AND sha256 (linux/arm64). Idempotent: skips a binary whose
# installed version already matches. Run as root on the VM.
#   age     — encrypts the dump to the operator's recipient (>= 1.4.0 for age1pq1 recipients)
#   rclone  — uploads to OCI Object Storage with the bucket-scoped service principal
# node_exporter is NOT installed on the host: it runs as the `node-exporter` compose
# service (textfile collector only) so no new host listener exists (design D5).
# Pins researched 2026-12-13 against the projects' official release artifacts; age ships no
# checksum file (Sigsum proofs only) so its sha256 is the GitHub release asset digest,
# cross-checked by download. Update both lines together when bumping.
# OpenSpec: db-backup-offsite-restore-drill (#244), design D2/D3/D9.
set -euo pipefail

AGE_VERSION="v1.4.0"
AGE_URL="https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-arm64.tar.gz"
AGE_SHA256="2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436"

RCLONE_VERSION="v1.76.1"
RCLONE_URL="https://downloads.rclone.org/${RCLONE_VERSION}/rclone-${RCLONE_VERSION}-linux-arm64.zip"
RCLONE_SHA256="3eef4b7ed3f71f9d8c37ab63939caafb35f61441819bb91c53b4ce5c1181c698"

BIN_DIR="${BIN_DIR:-/usr/local/bin}"
[[ "$(uname -m)" == "aarch64" ]] || { echo "this installer pins linux/arm64 artifacts; host is $(uname -m)" >&2; exit 2; }
command -v unzip >/dev/null || { echo "unzip required (apt-get install -y unzip)" >&2; exit 2; }

WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
fetch_verify() {  # $1 url $2 sha256 $3 out
  curl -fsSL --retry 3 --max-time 120 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c --quiet || { echo "sha256 MISMATCH for $1 — refusing to install" >&2; exit 3; }
}

# ---- age ----
if command -v age >/dev/null && age --version 2>/dev/null | grep -qx "$AGE_VERSION"; then
  echo "age $AGE_VERSION already installed"
else
  fetch_verify "$AGE_URL" "$AGE_SHA256" "$WORK/age.tgz"
  tar -xzf "$WORK/age.tgz" -C "$WORK" age/age age/age-keygen
  install -m 755 "$WORK/age/age" "$BIN_DIR/age"
  install -m 755 "$WORK/age/age-keygen" "$BIN_DIR/age-keygen"
  echo "installed age $(age --version)"
fi

# ---- rclone ----
if command -v rclone >/dev/null && rclone version 2>/dev/null | head -1 | grep -q "rclone $RCLONE_VERSION"; then
  echo "rclone $RCLONE_VERSION already installed"
else
  fetch_verify "$RCLONE_URL" "$RCLONE_SHA256" "$WORK/rclone.zip"
  unzip -q -o "$WORK/rclone.zip" -d "$WORK"
  install -m 755 "$WORK/rclone-${RCLONE_VERSION}-linux-arm64/rclone" "$BIN_DIR/rclone"
  echo "installed $(rclone version | head -1)"
fi

mkdir -p /var/lib/fabt/metrics /etc/fabt /opt/fabt
chmod 755 /var/lib/fabt/metrics
echo "ok: age + rclone pinned; /var/lib/fabt/metrics ready"
