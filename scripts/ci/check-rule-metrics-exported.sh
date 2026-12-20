#!/usr/bin/env bash
#
# check-rule-metrics-exported.sh — dead-alert guard (#245, follow-up to #234).
#
# Every `fabt_*` metric named in a Prometheus alert rule must be exported by a
# freshly started backend, and every `increase(X[..]) > 0` / `rate(X[..]) > 0`
# target must be present in that first scrape (born at zero). promtool cannot
# catch either defect: its unit tests feed synthetic series, so a rule that
# queries `fabt_dv_referrals_created_total` while the backend exports
# `fabt_dv_referrals_total` (#234), or `increase()` over a counter that is
# lazily created and therefore born at 1 (FabtRefreshTokenReuse before
# 0b05e77), passes promtool and never fires in production.
#
# What it does:
#   1. Extracts every `expr:` block (inline or `|`/`>` multi-line) from the rule
#      files, remembering the owning `- alert:` / `- record:` name. Only expr
#      text is scanned — annotations and comments also mention metric names.
#   2. Scrapes METRICS_URL (or reads SCRAPE_FILE) and builds the exported set:
#      sample names (token before `{` or space on non-`#` lines) plus `# TYPE`
#      family names, so a rule naming `fabt_x_seconds_bucket` is satisfied by
#      the exported histogram family `fabt_x_seconds`.
#   3. Diffs rule metrics against the exported set. A missing metric fails
#      unless it is listed in deploy/prometheus/rule-metrics.allowlist (one
#      name per line, each with a `# why` comment). An allowlisted name that IS
#      exported fails too: the allowlist is stale and must be pruned.
#   4. Born-at-zero: for every expr containing `> 0` and an
#      `increase(X` / `rate(X` / `irate(X`, X must be present in the scrape.
#      An allowlisted X is reported as a WARNING (the alert cannot fire until
#      the counter is registered in a constructor) instead of failing. A rule
#      whose expr also contains the new-series branch
#      `(X > 0) unless (X offset w)` for the same X is covered and skipped (#270).
#
# Suffix handling: a name is "exported" if it appears verbatim, or if stripping
# one of `_bucket` `_count` `_sum` `_max` yields an exported family. `_total`
# is matched verbatim (sample lines always carry it). `_created` is NEVER
# stripped: Micrometer's PrometheusMeterRegistry does not emit `_created`
# samples in either exposition format, so a rule naming one is dead.
#
# Usage (CI — backend on :8080 behind JWT, no management port):
#   METRICS_URL=http://localhost:8080/actuator/prometheus \
#   METRICS_LOGIN_EMAIL=admin@dev.fabt.org METRICS_LOGIN_PASSWORD=admin123 \
#   bash scripts/ci/check-rule-metrics-exported.sh
#
# Usage (prod-shaped / dev-start.sh --observability — management port, no auth):
#   bash scripts/ci/check-rule-metrics-exported.sh          # :9091 default
#
# Usage (offline / unit test):
#   SCRAPE_FILE=scrape.txt RULE_FILES="a.rules.yml b.rules.yml" ALLOWLIST=x.allowlist \
#   bash scripts/ci/check-rule-metrics-exported.sh
#
# Env:
#   METRICS_URL             default http://localhost:9091/actuator/prometheus
#   METRICS_BEARER_TOKEN    sent as `Authorization: Bearer` when set
#   METRICS_LOGIN_EMAIL / METRICS_LOGIN_PASSWORD / METRICS_LOGIN_TENANT (dev-coc)
#   METRICS_LOGIN_URL       default <scheme://host:port of METRICS_URL>/api/v1/auth/login
#   SCRAPE_FILE             read the scrape from this file instead of curl
#   RULE_FILES              space-separated list; default deploy/prometheus/*.rules.yml
#   ALLOWLIST               default deploy/prometheus/rule-metrics.allowlist
#
# Exit codes:
#   0 = every rule metric is exported (or allowlisted and absent); born-at-zero holds
#   1 = at least one missing metric, stale allowlist entry, or born-at-zero violation
#   2 = environmental failure (scrape unreachable / non-200 / empty, no rule files)
#
# Portable: bash + awk + grep -oE + sort -u + comm (Git Bash on Windows, ubuntu runners).

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

METRICS_URL="${METRICS_URL:-http://localhost:9091/actuator/prometheus}"
ALLOWLIST="${ALLOWLIST:-deploy/prometheus/rule-metrics.allowlist}"
SCRAPE_FILE="${SCRAPE_FILE:-}"
METRICS_BEARER_TOKEN="${METRICS_BEARER_TOKEN:-}"
METRICS_LOGIN_EMAIL="${METRICS_LOGIN_EMAIL:-}"
METRICS_LOGIN_PASSWORD="${METRICS_LOGIN_PASSWORD:-}"
METRICS_LOGIN_TENANT="${METRICS_LOGIN_TENANT:-dev-coc}"
METRICS_LOGIN_URL="${METRICS_LOGIN_URL:-}"

if [[ -n "${RULE_FILES:-}" ]]; then
    # shellcheck disable=SC2206
    RULE_FILE_LIST=($RULE_FILES)
else
    RULE_FILE_LIST=(deploy/prometheus/*.rules.yml)
fi
if [[ ${#RULE_FILE_LIST[@]} -eq 0 || ! -f "${RULE_FILE_LIST[0]}" ]]; then
    echo "FAIL: no rule files found (RULE_FILES='${RULE_FILES:-deploy/prometheus/*.rules.yml}')" >&2
    exit 2
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------------------
# 1. Extract expr blocks: one record per line — file<TAB>rule<TAB>flattened expr
# ---------------------------------------------------------------------------
extract_exprs() {
    local f="$1"
    awk -v FNAME="$f" '
        function emit() { print FNAME "\t" rule "\t" expr; inexpr = 0; expr = "" }
        {
            line = $0
            sub(/\r$/, "", line)
            if (inexpr) {
                if (line ~ /^[[:space:]]*$/) next
                match(line, /^[[:space:]]*/); ind = RLENGTH
                if (ind > keyind) {
                    s = line
                    sub(/[[:space:]]#.*$/, "", s)
                    expr = expr " " s
                    next
                }
                emit()
            }
            if (line ~ /^[[:space:]]*-[[:space:]]*(alert|record):/) {
                rule = line
                sub(/^[[:space:]]*-[[:space:]]*(alert|record):[[:space:]]*/, "", rule)
                sub(/[[:space:]]*(#.*)?$/, "", rule)
                gsub(/["'"'"']/, "", rule)
                next
            }
            if (line ~ /^[[:space:]]*expr:/) {
                match(line, /^[[:space:]]*/); keyind = RLENGTH
                rest = line
                sub(/^[[:space:]]*expr:[[:space:]]*/, "", rest)
                if (rest ~ /^[|>]/) { inexpr = 1; expr = ""; next }
                sub(/[[:space:]]#.*$/, "", rest)
                print FNAME "\t" rule "\t" rest
            }
        }
        END { if (inexpr) emit() }
    ' "$f"
}

: > "$WORK/exprs.tsv"
for f in "${RULE_FILE_LIST[@]}"; do
    extract_exprs "$f" >> "$WORK/exprs.tsv"
done

if [[ ! -s "$WORK/exprs.tsv" ]]; then
    echo "FAIL: no expr: blocks found in ${RULE_FILE_LIST[*]}" >&2
    exit 2
fi

# rule-metrics.tsv: metric<TAB>file<TAB>rule
: > "$WORK/rule-metrics.tsv"
# born-zero.tsv: metric<TAB>file<TAB>rule  (increase/rate targets of `> 0` exprs)
: > "$WORK/born-zero.tsv"
while IFS=$'\t' read -r file rule expr; do
    names="$(printf '%s\n' "$expr" | grep -oE 'fabt_[a-z0-9_]+' | sort -u || true)"
    for n in $names; do
        printf '%s\t%s\t%s\n' "$n" "$file" "$rule" >> "$WORK/rule-metrics.tsv"
    done
    # `> 0`, `> 0.0`, `>0` — but not `> 10`, `>= 300`, `> 0.5`
    if printf '%s\n' "$expr" | grep -qE '>[[:space:]]*0(\.0+)?([^0-9.]|$)'; then
        targets="$(printf '%s\n' "$expr" | grep -oE '(increase|irate|rate)\(fabt_[a-z0-9_]+' | sed -E 's/^[a-z]+\(//' | sort -u || true)"
        for t in $targets; do
            # #270: a rule that also carries the new-series branch
            # `(X > 0) unless (X offset w)` for the same X fires on the first
            # (born-at-1) sample, so it is not a born-at-zero defect.
            if printf '%s\n' "$expr" | grep -qE "unless[[:space:]]*\\(?[[:space:]]*${t}(\\{[^}]*\\})?[[:space:]]+offset[[:space:]]"; then
                continue
            fi
            printf '%s\t%s\t%s\n' "$t" "$file" "$rule" >> "$WORK/born-zero.tsv"
        done
    fi
done < "$WORK/exprs.tsv"

cut -f1 "$WORK/rule-metrics.tsv" | sort -u > "$WORK/rule-names.txt"

# ---------------------------------------------------------------------------
# 2. Scrape (or read) the exposition and build the exported-name set
# ---------------------------------------------------------------------------
fetch_scrape() {
    local out="$1"
    local -a hdr=(-H 'Accept: application/openmetrics-text;version=1.0.0;charset=utf-8,text/plain;version=0.0.4;q=0.5')
    if [[ -z "$METRICS_BEARER_TOKEN" && -n "$METRICS_LOGIN_EMAIL" ]]; then
        local login_url="$METRICS_LOGIN_URL"
        if [[ -z "$login_url" ]]; then
            login_url="$(printf '%s' "$METRICS_URL" | sed -E 's#^([a-z]+://[^/]+).*$#\1#')/api/v1/auth/login"
        fi
        local body
        body="$(printf '{"email":"%s","password":"%s","tenantSlug":"%s"}' "$METRICS_LOGIN_EMAIL" "$METRICS_LOGIN_PASSWORD" "$METRICS_LOGIN_TENANT")"
        local resp
        resp="$(curl -sS -m 30 -X POST "$login_url" -H 'Content-Type: application/json' -d "$body" || true)"
        METRICS_BEARER_TOKEN="$(printf '%s' "$resp" | grep -oE '"accessToken"[[:space:]]*:[[:space:]]*"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/' || true)"
        if [[ -z "$METRICS_BEARER_TOKEN" ]]; then
            echo "FAIL: login at $login_url returned no accessToken for $METRICS_LOGIN_EMAIL" >&2
            exit 2
        fi
        echo "Authenticated scrape as $METRICS_LOGIN_EMAIL (tenant $METRICS_LOGIN_TENANT)"
    fi
    if [[ -n "$METRICS_BEARER_TOKEN" ]]; then
        hdr+=(-H "Authorization: Bearer $METRICS_BEARER_TOKEN")
    fi
    local code
    code="$(curl -sS -m 60 -o "$out" -w '%{http_code}' "${hdr[@]}" "$METRICS_URL" || echo 000)"
    if [[ "$code" != "200" ]]; then
        echo "FAIL: GET $METRICS_URL returned HTTP $code (expected 200)" >&2
        exit 2
    fi
}

if [[ -n "$SCRAPE_FILE" ]]; then
    if [[ ! -s "$SCRAPE_FILE" ]]; then
        echo "FAIL: SCRAPE_FILE '$SCRAPE_FILE' missing or empty" >&2
        exit 2
    fi
    cp "$SCRAPE_FILE" "$WORK/scrape.txt"
    echo "Scrape source: $SCRAPE_FILE"
else
    fetch_scrape "$WORK/scrape.txt"
    echo "Scrape source: $METRICS_URL"
fi

{
    # sample names: non-comment, non-blank lines → token before `{` or whitespace
    grep -vE '^[[:space:]]*(#|$)' "$WORK/scrape.txt" | sed -E 's/^([a-zA-Z_:][a-zA-Z0-9_:]*).*$/\1/'
    # family names from TYPE lines
    grep -E '^# TYPE ' "$WORK/scrape.txt" | awk '{ print $3 }'
} | tr -d '\r' | grep -E '^[a-zA-Z_:][a-zA-Z0-9_:]*$' | sort -u > "$WORK/exported.txt"

if [[ ! -s "$WORK/exported.txt" ]]; then
    echo "FAIL: scrape produced no metric names — is $METRICS_URL really a Prometheus exposition?" >&2
    exit 2
fi

is_exported() {
    local n="$1"
    if grep -qxF -- "$n" "$WORK/exported.txt"; then return 0; fi
    local base
    base="$(printf '%s' "$n" | sed -E 's/_(bucket|count|sum|max)$//')"
    if [[ "$base" != "$n" ]] && grep -qxF -- "$base" "$WORK/exported.txt"; then return 0; fi
    return 1
}

# ---------------------------------------------------------------------------
# 3. Allowlist
# ---------------------------------------------------------------------------
: > "$WORK/allow.txt"
if [[ -f "$ALLOWLIST" ]]; then
    sed -E 's/#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//' "$ALLOWLIST" | tr -d '\r' | grep -E '^fabt_[a-z0-9_]+$' | sort -u > "$WORK/allow.txt" || true
fi

is_allowlisted() { grep -qxF -- "$1" "$WORK/allow.txt"; }

rules_for() {
    # metric → "rule (file), rule (file)"
    awk -F'\t' -v m="$1" '$1 == m { printf "%s%s (%s)", (n++ ? ", " : ""), $3, $2 } END { print "" }' "$WORK/rule-metrics.tsv"
}

# ---------------------------------------------------------------------------
# 4. Evaluate
# ---------------------------------------------------------------------------
fail=0
: > "$WORK/table.txt"
: > "$WORK/missing.txt"
: > "$WORK/stale.txt"
: > "$WORK/bz-fail.txt"
: > "$WORK/bz-warn.txt"

while read -r m; do
    [[ -z "$m" ]] && continue
    if is_exported "$m"; then
        if is_allowlisted "$m"; then
            printf '%s\t%s\t%s\n' "$m" "STALE-ALLOWLIST" "$(rules_for "$m")" >> "$WORK/table.txt"
            echo "$m" >> "$WORK/stale.txt"
        elif grep -qxF -- "$m" "$WORK/exported.txt"; then
            printf '%s\t%s\t%s\n' "$m" "exported" "$(rules_for "$m")" >> "$WORK/table.txt"
        else
            printf '%s\t%s\t%s\n' "$m" "exported-family" "$(rules_for "$m")" >> "$WORK/table.txt"
        fi
    elif is_allowlisted "$m"; then
        printf '%s\t%s\t%s\n' "$m" "allowlisted" "$(rules_for "$m")" >> "$WORK/table.txt"
    else
        printf '%s\t%s\t%s\n' "$m" "MISSING" "$(rules_for "$m")" >> "$WORK/table.txt"
        echo "$m" >> "$WORK/missing.txt"
    fi
done < "$WORK/rule-names.txt"

# allowlisted names no rule references any more → warning only
comm -23 "$WORK/allow.txt" "$WORK/rule-names.txt" > "$WORK/allow-unused.txt" || true

# born-at-zero
sort -u "$WORK/born-zero.tsv" | while IFS=$'\t' read -r m file rule; do
    [[ -z "$m" ]] && continue
    if is_exported "$m"; then continue; fi
    if is_allowlisted "$m"; then
        printf '%s\t%s\t%s\n' "$m" "$rule" "$file" >> "$WORK/bz-warn.txt"
    else
        printf '%s\t%s\t%s\n' "$m" "$rule" "$file" >> "$WORK/bz-fail.txt"
    fi
done

# ---------------------------------------------------------------------------
# 5. Report
# ---------------------------------------------------------------------------
echo
echo "Rule files : ${RULE_FILE_LIST[*]}"
echo "Allowlist  : $ALLOWLIST ($(wc -l < "$WORK/allow.txt" | tr -d ' ') names)"
echo "Exported   : $(wc -l < "$WORK/exported.txt" | tr -d ' ') names ($(grep -c '^fabt_' "$WORK/exported.txt" || true) fabt_*)"
echo "Rule metrics: $(wc -l < "$WORK/rule-names.txt" | tr -d ' ') distinct fabt_* names across $(wc -l < "$WORK/exprs.tsv" | tr -d ' ') exprs"
echo
printf '%-58s %-16s %s\n' "METRIC" "STATUS" "RULES"
printf '%-58s %-16s %s\n' "------" "------" "-----"
while IFS=$'\t' read -r m st rules; do
    printf '%-58s %-16s %s\n' "$m" "$st" "$rules"
done < "$WORK/table.txt"
echo

if [[ -s "$WORK/allow-unused.txt" ]]; then
    echo "WARNING: allowlist names no rule references (prune $ALLOWLIST):"
    sed 's/^/  - /' "$WORK/allow-unused.txt"
    echo
fi

if [[ -s "$WORK/bz-warn.txt" ]]; then
    echo "WARNING: born-at-zero — allowlisted metric used with increase()/rate() > 0."
    echo "         The alert cannot fire until the counter is registered at 0 in a constructor"
    echo "         (see feedback_counter_born_at_one_increase_zero / AuthThrottleCounterPrometheusNameTest):"
    while IFS=$'\t' read -r m rule file; do
        echo "  - $m  rule=$rule  file=$file"
    done < "$WORK/bz-warn.txt"
    echo
fi

if [[ -s "$WORK/missing.txt" ]]; then
    fail=1
    echo "FAIL: rule metrics the backend does not export (and not allowlisted):"
    while read -r m; do
        echo "  - $m  <- $(rules_for "$m")"
    done < "$WORK/missing.txt"
    echo "  Fix the rule name, register the meter at startup, or add the name to $ALLOWLIST with a '# why' comment."
    echo
fi

if [[ -s "$WORK/stale.txt" ]]; then
    fail=1
    echo "FAIL: allowlisted metrics that ARE exported — remove them from $ALLOWLIST:"
    sed 's/^/  - /' "$WORK/stale.txt"
    echo
fi

if [[ -s "$WORK/bz-fail.txt" ]]; then
    fail=1
    echo "FAIL: born-at-zero — increase()/rate() > 0 over a metric absent from a fresh scrape."
    echo "      A lazily created Micrometer counter is born at 1, so increase() over it is 0 forever:"
    while IFS=$'\t' read -r m rule file; do
        echo "  - $m  rule=$rule  file=$file"
    done < "$WORK/bz-fail.txt"
    echo
fi

if [[ $fail -ne 0 ]]; then
    echo "RESULT: FAIL"
    exit 1
fi
echo "RESULT: PASS — every rule metric is exported or allowlisted; increase()/rate() > 0 targets are present."
exit 0
