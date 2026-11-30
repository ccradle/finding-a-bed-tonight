#!/usr/bin/env bash
# Self-test for refresh-cloudflare-ranges.sh with stubbed curl / nginx / ufw.
# Runs anywhere bash exists (no bats dependency): ./scripts/ops/refresh-cloudflare-ranges.test.sh
# Exercises: happy path (include generated, nginx -t called against the temp conf,
# ufw adds), empty-list refusal, unparseable-line refusal, shrink-threshold refusal,
# nginx -t failure leaves the live include untouched, dry-run writes nothing.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/refresh-cloudflare-ranges.sh"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ok   $*"; }
fail() { FAIL=$((FAIL+1)); echo "  FAIL $*" >&2; }

setup() {
  T="$(mktemp -d)"
  mkdir -p "$T/bin" "$T/etc/nginx/conf.d" "$T/state"
  # live main conf includes conf.d
  cat > "$T/etc/nginx/nginx.conf" <<EOF
events {}
http {
    include $T/etc/nginx/conf.d/*.conf;
}
EOF
  echo "# other" > "$T/etc/nginx/conf.d/00-other.conf"
  # curl stub: serves files named by the URL's basename from $T/lists
  mkdir -p "$T/lists"
  cat > "$T/bin/curl" <<'EOF'
#!/usr/bin/env bash
out=""; url=""
while [[ $# -gt 0 ]]; do case "$1" in -o) out="$2"; shift 2;; -*) shift;; *) url="$1"; shift;; esac; done
src="$STUB_LISTS/$(basename "$url")"
[[ -f "$src" ]] || exit 22
cp "$src" "$out"
EOF
  # nginx stub: records -c path; fails if $STUB_NGINX_FAIL=1; -s reload records
  cat > "$T/bin/nginx" <<'EOF'
#!/usr/bin/env bash
echo "nginx $*" >> "$STUB_LOG"
if [[ "$1" == "-t" ]]; then [[ "${STUB_NGINX_FAIL:-0}" == 1 ]] && { echo "nginx: [emerg] stub failure" >&2; exit 1; }; exit 0; fi
exit 0
EOF
  # ufw stub: status from $STUB_UFW_STATUS; records mutations
  cat > "$T/bin/ufw" <<'EOF'
#!/usr/bin/env bash
echo "ufw $*" >> "$STUB_LOG"
if [[ "$1" == "status" ]]; then cat "${STUB_UFW_STATUS:-/dev/null}"; exit 0; fi
exit 0
EOF
  chmod +x "$T/bin/"*
  export PATH="$T/bin:$PATH" STUB_LISTS="$T/lists" STUB_LOG="$T/stub.log" STUB_UFW_STATUS="$T/ufw-status.txt"
  : > "$STUB_LOG"; : > "$STUB_UFW_STATUS"
  export FABT_CF_INCLUDE="$T/etc/nginx/conf.d/cloudflare-realip.conf" FABT_CF_NGINX_CONF="$T/etc/nginx/nginx.conf" FABT_CF_STATE_DIR="$T/state" FABT_CF_SHRINK_THRESHOLD=3
  printf '173.245.48.0/20\n103.21.244.0/22\n104.16.0.0/13\n' > "$T/lists/ips-v4"
  printf '2400:cb00::/32\n2606:4700::/32\n' > "$T/lists/ips-v6"
}
teardown() { rm -rf "$T"; unset STUB_NGINX_FAIL; }

echo "refresh-cloudflare-ranges.sh self-test"

# 1. happy path
setup
if bash "$SCRIPT" >"$T/out" 2>&1; then
  grep -q 'set_real_ip_from 104.16.0.0/13;' "$FABT_CF_INCLUDE" && grep -q 'real_ip_header CF-Connecting-IP;' "$FABT_CF_INCLUDE" && ok "include generated with ranges + real_ip_header" || fail "include content"
  grep -q '^# fetched:' "$FABT_CF_INCLUDE" && ok "include carries fetch date/count comment" || fail "fetch comment"
  grep -qE 'nginx -t -c .*/nginx.conf' "$STUB_LOG" && ! grep -q "nginx -t -c $FABT_CF_NGINX_CONF" "$STUB_LOG" && ok "nginx -t ran against a TEMP main conf, not the live one" || fail "nginx -t target"
  grep -q 'nginx -s reload' "$STUB_LOG" && ok "nginx reloaded after install" || fail "reload"
  [[ $(grep -c 'ufw allow proto tcp from' "$STUB_LOG") -eq 5 ]] && ok "ufw: 5 allow rules added incrementally" || fail "ufw adds: $(grep -c 'ufw allow' "$STUB_LOG")"
  ! grep -qE 'iptables-restore|netfilter' "$STUB_LOG" && ok "no wholesale ruleset restore" || fail "ruleset restore seen"
  [[ -s "$FABT_CF_STATE_DIR/last-good.txt" ]] && ok "last-good list recorded" || fail "last-good"
else fail "happy path exited non-zero: $(tail -2 "$T/out")"; fi
teardown

# 2. empty v6 list -> refuse, nothing written
setup; : > "$T/lists/ips-v6"
if bash "$SCRIPT" >"$T/out" 2>&1; then fail "empty list accepted"; else [[ ! -f "$FABT_CF_INCLUDE" ]] && ok "empty list refused, include not written" || fail "include written on empty list"; fi
teardown

# 3. unparseable line -> refuse
setup; echo "not-a-cidr" >> "$T/lists/ips-v4"
if bash "$SCRIPT" >"$T/out" 2>&1; then fail "unparseable accepted"; else ok "unparseable line refused"; fi
teardown

# 4. shrink beyond threshold -> refuse
setup; seq 1 10 | sed 's#^#10.0.#; s#$#.0/24#' > "$T/lists/ips-v4"; bash "$SCRIPT" >/dev/null 2>&1 || fail "seed run"; : > "$STUB_LOG"
printf '10.0.1.0/24\n' > "$T/lists/ips-v4"   # drops 9 of 12 ranges
if bash "$SCRIPT" >"$T/out" 2>&1; then fail "shrink accepted"; else grep -q 'refusing' "$T/out" && ok "shrink beyond threshold refused" || fail "shrink message"; fi
teardown

# 5. nginx -t failure -> live include untouched, no reload
setup; echo "# live" > "$FABT_CF_INCLUDE"; export STUB_NGINX_FAIL=1
if bash "$SCRIPT" --no-firewall >"$T/out" 2>&1; then fail "nginx -t failure accepted"; else
  [[ "$(cat "$FABT_CF_INCLUDE")" == "# live" ]] && ok "nginx -t failure leaves live include untouched" || fail "live include changed"
  ! grep -q 'nginx -s reload' "$STUB_LOG" && ok "no reload after failed validation" || fail "reload after failure"; fi
teardown

# 6. dry-run writes nothing
setup
if bash "$SCRIPT" --dry-run >"$T/out" 2>&1; then
  [[ ! -f "$FABT_CF_INCLUDE" ]] && ! grep -q 'ufw allow' "$STUB_LOG" && ok "dry-run installs nothing and changes no rules" || fail "dry-run wrote something"
else fail "dry-run exited non-zero"; fi
teardown

echo "passed=$PASS failed=$FAIL"
(( FAIL == 0 ))
