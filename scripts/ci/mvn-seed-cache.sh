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

# Surefire fetches its JUnit-platform provider lazily at test time, and `test -Dtest=__none__` returns before
# that happens (main d7cf1ee: the DV canary asked Central for surefire-junit-platform:3.5.2 and got a 404).
# Resolve it explicitly, at the surefire version the module's effective POM binds.
seed_surefire_provider() {  # run inside the module dir
  local v
  "${MVN[@]}" -q help:effective-pom -Doutput=/tmp/seed-effective-pom.xml >/dev/null
  v="$(grep -A1 '<artifactId>maven-surefire-plugin</artifactId>' /tmp/seed-effective-pom.xml \
        | grep -oE '<version>[0-9][0-9.]*</version>' | head -1 | sed -E 's#</?version>##g')"
  [[ -n "$v" ]] || { echo "::error::could not determine the surefire version from the effective POM"; return 1; }
  echo "surefire $v -> resolving surefire-junit-platform:$v (+ transitives)"
  "${MVN[@]}" dependency:get -Dartifact="org.apache.maven.surefire:surefire-junit-platform:$v" -Dtransitive=true
  # dependency:get misses two things surefire asks for at test time: the launcher matching the project's own JUnit
  # engine, and junit-platform-commons at each launcher's version (karate: commons 1.9.3, 429 on main 2026-12-15).
  # Fetch both for every JUnit platform version already in the repository.
  local p=~/.m2/repository/org/junit/platform jv
  for jv in $(ls "$p/junit-platform-engine" "$p/junit-platform-launcher" | grep -E '^[0-9][0-9.]*$' | sort -u); do
    "${MVN[@]}" dependency:get -Dartifact="org.junit.platform:junit-platform-launcher:$jv" -Dtransitive=true
    "${MVN[@]}" dependency:get -Dartifact="org.junit.platform:junit-platform-commons:$jv" -Dtransitive=true
  done
}

echo "::group::backend: dependencies + plugins (default + pgaudit-tests profiles)"
( cd backend
  "${MVN[@]}" -P pgaudit-tests dependency:go-offline dependency:resolve-plugins
  # Packaging + build-info pull plugin dependencies go-offline does not (jar/spring-boot plugins).
  "${MVN[@]}" -DskipTests spring-boot:build-info package
  seed_surefire_provider
)
echo "::endgroup::"

echo "::group::e2e/karate: dependencies + plugins (surefire 3.5.2 pinned here, not in backend)"
( cd e2e/karate
  "${MVN[@]}" dependency:go-offline dependency:resolve-plugins
  seed_surefire_provider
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
