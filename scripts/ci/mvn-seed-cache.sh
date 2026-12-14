#!/usr/bin/env bash
# scripts/ci/mvn-seed-cache.sh — populate ~/.m2/repository ONCE per pom hash so every other CI job
# restores a COMPLETE local repository and never asks Maven Central for anything (#227).
#
# Why: Maven Central rate-limits shared egress (GitHub-hosted runners) with HTTP 429 and asks
# consumers to cache rather than retry (https://central.sonatype.org/faq/429-error/). setup-java's
# built-in `cache: maven` shared ONE key across five jobs with different goal sets; the fastest
# successful job (mvn test, no packaging) seeded it, so every packaging job then fetched
# maven-jar-plugin from Central on every run — the artifact behind all eight "stalls" of Dec 2026.
#
# Runs from the repo root. Exits non-zero if any resolution fails (the cache is then NOT saved).
set -euo pipefail
# Go through the retry wrapper: a cold seed is the one place this pipeline still talks to Central, and
# Central answers 429 under load (main run 18fa292: spring-boot-starter-parent:pom (absent) on attempt 1).
MVN=(bash "$(cd "$(dirname "$0")" && pwd)/mvn-retry.sh" --batch-mode --no-transfer-progress)

echo "::group::backend: dependencies + plugins (default + pgaudit-tests profiles)"
( cd backend
  "${MVN[@]}" -P pgaudit-tests dependency:go-offline dependency:resolve-plugins
  # Packaging + build-info pull plugin dependencies go-offline does not (jar/spring-boot plugins).
  "${MVN[@]}" -DskipTests spring-boot:build-info package
  # Surefire's JUnit-platform provider is fetched lazily at test time: run surefire with no tests.
  "${MVN[@]}" -Dtest='__none__' -Dsurefire.failIfNoSpecifiedTests=false test
)
echo "::endgroup::"

echo "::group::e2e/karate: dependencies + plugins (surefire 3.5.2 pinned here, not in backend)"
( cd e2e/karate
  "${MVN[@]}" dependency:go-offline dependency:resolve-plugins
  "${MVN[@]}" -Dtest='__none__' -Dsurefire.failIfNoSpecifiedTests=false test
)
echo "::endgroup::"

echo "::group::e2e/gatling: dependencies + plugins (perf profile)"
( cd e2e/gatling
  "${MVN[@]}" -Pperf dependency:go-offline dependency:resolve-plugins
)
echo "::endgroup::"

# Never cache failure markers: they make the resolver report '(absent)' without re-asking.
find ~/.m2/repository -name '*.lastUpdated' -delete
find ~/.m2/repository -name 'resolver-status.properties' -delete
echo "seeded: $(du -sh ~/.m2/repository | cut -f1), $(find ~/.m2/repository -name '*.jar' | wc -l) jars"
