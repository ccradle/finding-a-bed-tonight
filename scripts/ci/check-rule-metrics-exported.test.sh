#!/usr/bin/env bash
#
# check-rule-metrics-exported.test.sh — offline self-test of the #245 guard's
# parser and verdicts. No backend, no promtool, no bats: a fixture rule file
# plus a fixture scrape under scripts/ci/fixtures/check-rule-metrics-exported/.
#
# Cases covered (see fixture.rules.yml):
#   exact match                      -> exported
#   suffix family (_bucket vs TYPE)  -> exported-family
#   allowlisted and absent           -> allowlisted (OK)
#   allowlisted but present          -> STALE-ALLOWLIST (FAIL)
#   increase() > 0 over absent metric-> MISSING + born-at-zero (FAIL)
#   annotation / comment mentions    -> never extracted
#   increase() with threshold != 0   -> no born-at-zero check
# Then a second run with a corrected allowlist and an extended scrape must PASS.
#
# Usage: bash scripts/ci/check-rule-metrics-exported.test.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

GUARD=scripts/ci/check-rule-metrics-exported.sh
FIX=scripts/ci/fixtures/check-rule-metrics-exported

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

failures=0
assert_contains() {
    local label="$1" needle="$2" file="$3"
    if grep -qF -- "$needle" "$file"; then
        echo "  ok   $label"
    else
        echo "  FAIL $label — expected output to contain: $needle"
        failures=$((failures + 1))
    fi
}
assert_not_contains() {
    local label="$1" needle="$2" file="$3"
    if grep -qF -- "$needle" "$file"; then
        echo "  FAIL $label — output must NOT contain: $needle"
        failures=$((failures + 1))
    else
        echo "  ok   $label"
    fi
}

# ---------------------------------------------------------------------------
echo "Case 1: fixture rules vs fixture scrape (expected exit 1)"
set +e
SCRAPE_FILE="$FIX/scrape.txt" RULE_FILES="$FIX/fixture.rules.yml" ALLOWLIST="$FIX/fixture.allowlist" \
    bash "$GUARD" > "$WORK/run1.txt" 2>&1
rc=$?
set -e
if [[ $rc -eq 1 ]]; then echo "  ok   exit code 1"; else echo "  FAIL exit code $rc (expected 1)"; failures=$((failures + 1)); cat "$WORK/run1.txt"; fi

assert_contains     "exact match is exported"              "fabt_fx_exact_total                                        exported " "$WORK/run1.txt"
assert_contains     "_bucket satisfied by TYPE family"     "fabt_fx_timer_seconds_bucket                               exported-family" "$WORK/run1.txt"
assert_contains     "allowlisted + absent is OK"           "fabt_fx_event_only_total                                   allowlisted" "$WORK/run1.txt"
assert_contains     "allowlisted + present is stale"       "fabt_fx_stale_gauge                                        STALE-ALLOWLIST" "$WORK/run1.txt"
assert_contains     "stale allowlist fails the run"        "FAIL: allowlisted metrics that ARE exported" "$WORK/run1.txt"
assert_contains     "absent metric is MISSING"             "fabt_fx_lazy_total                                         MISSING" "$WORK/run1.txt"
assert_contains     "missing names its rule + file"        "fabt_fx_lazy_total  <- FxBornAtOne ($FIX/fixture.rules.yml)" "$WORK/run1.txt"
assert_contains     "increase()>0 over absent metric fails born-at-zero" "fabt_fx_lazy_total  rule=FxBornAtOne  file=$FIX/fixture.rules.yml" "$WORK/run1.txt"
assert_not_contains "annotation mention not extracted"     "fabt_fx_only_in_annotation" "$WORK/run1.txt"
assert_not_contains "PromQL comment mention not extracted" "fabt_fx_in_comment" "$WORK/run1.txt"
assert_not_contains "threshold != 0 skips born-at-zero"    "rule=FxThresholdNotZero" "$WORK/run1.txt"
assert_not_contains "exact-match rule never in born-at-zero" "rule=FxExact" "$WORK/run1.txt"
assert_contains     "unreferenced allowlist entry warns"   "fabt_fx_unreferenced_total" "$WORK/run1.txt"
assert_contains     "verdict line"                         "RESULT: FAIL" "$WORK/run1.txt"

# ---------------------------------------------------------------------------
echo "Case 2: corrected allowlist + lazy counter now registered at zero (expected exit 0)"
{
    cat "$FIX/scrape.txt" | grep -v '^# EOF'
    echo '# TYPE fabt_fx_lazy_total counter'
    echo 'fabt_fx_lazy_total{application="fixture"} 0.0'
    echo '# EOF'
} > "$WORK/scrape2.txt"
{
    echo 'fabt_fx_event_only_total  # still event-only'
} > "$WORK/allow2.txt"
# drop the stale-gauge rule so the only allowlist entry is the absent one
grep -v 'fabt_fx_stale_gauge' "$FIX/fixture.rules.yml" > "$WORK/rules2.yml"

set +e
SCRAPE_FILE="$WORK/scrape2.txt" RULE_FILES="$WORK/rules2.yml" ALLOWLIST="$WORK/allow2.txt" \
    bash "$GUARD" > "$WORK/run2.txt" 2>&1
rc=$?
set -e
if [[ $rc -eq 0 ]]; then echo "  ok   exit code 0"; else echo "  FAIL exit code $rc (expected 0)"; failures=$((failures + 1)); cat "$WORK/run2.txt"; fi
assert_contains     "pass verdict"                         "RESULT: PASS" "$WORK/run2.txt"
assert_not_contains "no FAIL sections"                     "FAIL:" "$WORK/run2.txt"

# ---------------------------------------------------------------------------
echo "Case 3: allowlisted metric under increase() > 0 is a WARNING, not a failure"
{
    echo 'fabt_fx_lazy_total  # lazily registered — known dead-alert risk'
} > "$WORK/allow3.txt"
set +e
SCRAPE_FILE="$FIX/scrape.txt" RULE_FILES="$WORK/rules2.yml" ALLOWLIST="$WORK/allow3.txt" \
    bash "$GUARD" > "$WORK/run3.txt" 2>&1
rc=$?
set -e
# fabt_fx_event_only_total is not allowlisted here, so the run still fails on it —
# the point is that fabt_fx_lazy_total moves from the FAIL section to the WARNING one.
assert_contains     "born-at-zero warning section"         "WARNING: born-at-zero" "$WORK/run3.txt"
assert_contains     "lazy counter listed under warning"    "fabt_fx_lazy_total  rule=FxBornAtOne" "$WORK/run3.txt"
assert_not_contains "lazy counter not in MISSING"          "fabt_fx_lazy_total  <- FxBornAtOne" "$WORK/run3.txt"

# ---------------------------------------------------------------------------
echo "Case 4: environmental failures exit 2"
set +e
SCRAPE_FILE="$WORK/does-not-exist.txt" RULE_FILES="$FIX/fixture.rules.yml" bash "$GUARD" > "$WORK/run4.txt" 2>&1
rc=$?
set -e
if [[ $rc -eq 2 ]]; then echo "  ok   missing scrape -> 2"; else echo "  FAIL missing scrape exit $rc (expected 2)"; failures=$((failures + 1)); fi
set +e
SCRAPE_FILE="$FIX/scrape.txt" RULE_FILES="$WORK/no-such.rules.yml" bash "$GUARD" > "$WORK/run5.txt" 2>&1
rc=$?
set -e
if [[ $rc -eq 2 ]]; then echo "  ok   missing rules -> 2"; else echo "  FAIL missing rules exit $rc (expected 2)"; failures=$((failures + 1)); fi

# ---------------------------------------------------------------------------
echo "Case 5: new-series branch (#270) covers its own metric, not a different one"
cat > "$WORK/rules5.yml" <<'EOF'
groups:
  - name: fx5
    rules:
      - alert: FxCovered
        expr: |
          sum by (tenant) (
            increase(fabt_fx_lazy_total{env="prod"}[1h])
          ) > 0
          or
          sum by (tenant) (
            (fabt_fx_lazy_total{env="prod"} > 0)
            unless (fabt_fx_lazy_total{env="prod"} offset 1h)
          )
        labels:
          severity: critical
      - alert: FxWrongMetricInBranch
        expr: |
          sum(increase(fabt_fx_lazy_b_total[1h])) > 0
          or
          sum((fabt_fx_other_total > 0) unless (fabt_fx_other_total offset 1h))
        labels:
          severity: critical
EOF
{
    echo 'fabt_fx_lazy_total    # lazy'
    echo 'fabt_fx_lazy_b_total  # lazy'
    echo 'fabt_fx_other_total   # lazy'
} > "$WORK/allow5.txt"
set +e
SCRAPE_FILE="$FIX/scrape.txt" RULE_FILES="$WORK/rules5.yml" ALLOWLIST="$WORK/allow5.txt" \
    bash "$GUARD" > "$WORK/run6.txt" 2>&1
rc=$?
set -e
assert_not_contains "covered rule not warned"              "rule=FxCovered" "$WORK/run6.txt"
assert_contains     "branch on another metric still warns" "fabt_fx_lazy_b_total  rule=FxWrongMetricInBranch" "$WORK/run6.txt"
if [[ $rc -eq 0 ]]; then echo "  ok   exit code 0 (warnings only)"; else echo "  FAIL exit code $rc (expected 0)"; failures=$((failures + 1)); cat "$WORK/run6.txt"; fi

echo
if [[ $failures -eq 0 ]]; then
    echo "check-rule-metrics-exported.test.sh: all assertions passed"
    exit 0
fi
echo "check-rule-metrics-exported.test.sh: $failures assertion(s) failed"
exit 1
