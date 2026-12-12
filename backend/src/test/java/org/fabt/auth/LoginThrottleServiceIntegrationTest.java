package org.fabt.auth;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.auth.service.LoginThrottleService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Per-account login throttle (auth-brute-force-and-refresh-rotation, design D1/D2;
 * spec login-attempt-throttling). Runs against the real HTTP login endpoint with
 * the injected {@link MutableClockConfig.MutableClock}, so cooldown durations are
 * asserted by moving the clock, never by sleeping. Addresses are simulated with
 * X-Forwarded-For (loopback is a trusted proxy in the test profile).
 */
@Import(MutableClockConfig.class)
@DisplayName("Per-account login throttle")
class LoginThrottleServiceIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private LoginThrottleService throttle;
    @Autowired private MutableClockConfig.MutableClock clock;

    private User victim;
    private UUID tenantId;
    private String slug;

    @BeforeEach
    void setUp() {
        clock.reset();
        authHelper.setupTestTenant();
        authHelper.setupAdminUser();
        tenantId = authHelper.getTestTenantId();
        slug = authHelper.getTestTenantSlug();
        victim = authHelper.createUserInTenant(tenantId, "throttle-victim@test.fabt.org", "Throttle Victim",
                new String[]{"OUTREACH_WORKER"}, false);
        throttle.clear(victim.getId(), tenantId);
        // createUserInTenant is find-or-create and adminResetClears changes the password: pin it back.
        jdbc.update("UPDATE app_user SET password_hash = ? WHERE id = ? AND tenant_id = ?",
                authHelper.getPasswordService().hash(TestAuthHelper.TEST_PASSWORD), victim.getId(), tenantId);
    }

    /** audit_events is FORCE RLS: reads need the tenant GUC bound on the same connection, even for the owner role. */
    private <T> T asTenant(java.util.function.Function<java.sql.Connection, T> fn) {
        return jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<T>) con -> {
            try (var st = con.createStatement()) {
                st.execute("SELECT set_config('app.tenant_id', '" + tenantId + "', false)");
            }
            try {
                return fn.apply(con);
            } finally {
                try (var st = con.createStatement()) { st.execute("RESET app.tenant_id"); }
            }
        });
    }

    private int auditCount(String action, UUID targetUserId) {
        return asTenant(con -> {
            try (var ps = con.prepareStatement("SELECT count(*) FROM audit_events WHERE action = ? AND tenant_id = ?"
                    + (targetUserId == null ? "" : " AND target_user_id = ?"))) {
                ps.setString(1, action);
                ps.setObject(2, tenantId);
                if (targetUserId != null) ps.setObject(3, targetUserId);
                try (var rs = ps.executeQuery()) { rs.next(); return rs.getInt(1); }
            } catch (java.sql.SQLException e) { throw new IllegalStateException(e); }
        });
    }

    private List<Map<String, Object>> auditRows(String action, UUID targetUserId) {
        return asTenant(con -> {
            List<Map<String, Object>> out = new java.util.ArrayList<>();
            try (var ps = con.prepareStatement("SELECT ip_address, details::text AS d FROM audit_events WHERE action = ? AND tenant_id = ? AND target_user_id = ?")) {
                ps.setString(1, action); ps.setObject(2, tenantId); ps.setObject(3, targetUserId);
                try (var rs = ps.executeQuery()) {
                    while (rs.next()) out.add(Map.of("ip_address", String.valueOf(rs.getString(1)), "d", String.valueOf(rs.getString(2))));
                }
            } catch (java.sql.SQLException e) { throw new IllegalStateException(e); }
            return out;
        });
    }


    // ───────────────────────── helpers ─────────────────────────

    private ResponseEntity<String> login(String email, String password, String clientAddress) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (clientAddress != null) headers.set("X-Forwarded-For", clientAddress);
        String body = """
                {"tenantSlug":"%s","email":"%s","password":"%s"}
                """.formatted(slug, email, password);
        return restTemplate.exchange("/api/v1/auth/login", HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private Map<String, Object> row() {
        return jdbc.queryForMap("SELECT failed_login_count, login_cooldown_until, password_auth_disabled_until, "
                + "password_hash, token_version, updated_at FROM app_user WHERE id = ? AND tenant_id = ?", victim.getId(), tenantId);
    }

    private int count() { return ((Number) row().get("failed_login_count")).intValue(); }

    /** Spec: audit details carry ids, counts, timestamps and the client address only. */
    private static void assertHygienic(String details) {
        assertThat(details).doesNotMatch("(?s).*[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}.*");
        assertThat(details).doesNotMatch("(?s).*[A-Za-z0-9_-]{40,}.*");
        assertThat(details.toLowerCase()).doesNotContain("password").doesNotContain("token_hash").doesNotContain("secret").doesNotContain("\"email\"");
    }


    private Instant cooldownUntil() {
        Object v = row().get("login_cooldown_until");
        return v == null ? null : ((Timestamp) v).toInstant();
    }

    private Instant disabledUntil() {
        Object v = row().get("password_auth_disabled_until");
        return v == null ? null : ((Timestamp) v).toInstant();
    }

    // ───────────────────────── scenarios ─────────────────────────

    @Test
    @DisplayName("failures from different addresses accumulate on the account")
    void failuresFromDifferentAddressesAccumulate() {
        login(victim.getEmail(), "wrong-1", "203.0.113.1");
        login(victim.getEmail(), "wrong-2", "203.0.113.2");
        login(victim.getEmail(), "wrong-3", "203.0.113.3");
        assertThat(count()).isEqualTo(3);
        assertThat(cooldownUntil()).as("below the threshold: no cooldown").isNull();
    }

    @Test
    @DisplayName("success resets the count and clears the cooldown")
    void successResets() {
        for (int i = 0; i < 4; i++) login(victim.getEmail(), "wrong", "203.0.113.9");
        assertThat(count()).isEqualTo(4);
        ResponseEntity<String> ok = login(victim.getEmail(), TestAuthHelper.TEST_PASSWORD, "203.0.113.9");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(count()).isZero();
        assertThat(cooldownUntil()).isNull();
    }

    @Test
    @DisplayName("ten concurrent failures count exactly 10 and touch no other column")
    void concurrentFailuresDoNotLoseUpdates() throws Exception {
        Map<String, Object> before = row();
        ExecutorService pool = Executors.newFixedThreadPool(10);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<?>> futures = new java.util.ArrayList<>();
        for (int i = 0; i < 10; i++) {
            final int n = i;
            futures.add(pool.submit(() -> {
                start.await();
                throttle.recordFailure(victim.getId(), tenantId, "203.0.113." + (10 + n));
                return null;
            }));
        }
        start.countDown();
        for (Future<?> f : futures) f.get();
        pool.shutdown();
        Map<String, Object> after = row();
        assertThat(((Number) after.get("failed_login_count")).intValue()).isEqualTo(10);
        assertThat(after.get("password_hash")).isEqualTo(before.get("password_hash"));
        assertThat(after.get("token_version")).isEqualTo(before.get("token_version"));
        assertThat(after.get("updated_at")).isEqualTo(before.get("updated_at"));
    }

    @Test
    @DisplayName("formula: 5th failure → 5 s; 6th → 10 s; 12th → 640 s; 13th → 15 min (clock-relative)")
    void cooldownFormula() {
        Instant t0 = Instant.parse("2026-12-12T12:00:00Z");
        clock.set(t0);
        for (int i = 1; i <= 4; i++) throttle.recordFailure(victim.getId(), tenantId, "203.0.113.5");
        assertThat(cooldownUntil()).isNull();

        LoginThrottleService.FailureOutcome fifth = throttle.recordFailure(victim.getId(), tenantId, "203.0.113.5");
        assertThat(fifth.cooldownStarted()).isTrue();
        assertThat(cooldownUntil()).isEqualTo(t0.plusSeconds(5));

        clock.advance(Duration.ofSeconds(6));   // past the 5 s cooldown
        throttle.recordFailure(victim.getId(), tenantId, "203.0.113.5");   // 6th
        assertThat(cooldownUntil()).isEqualTo(clock.instant().plusSeconds(10));

        for (int n = 7; n <= 11; n++) {
            clock.advance(throttle.cooldownFor(n - 1).plusSeconds(1));
            throttle.recordFailure(victim.getId(), tenantId, "203.0.113.5");
        }
        clock.advance(throttle.cooldownFor(11).plusSeconds(1));
        throttle.recordFailure(victim.getId(), tenantId, "203.0.113.5");   // 12th
        assertThat(count()).isEqualTo(12);
        assertThat(cooldownUntil()).isEqualTo(clock.instant().plusSeconds(640));

        clock.advance(Duration.ofSeconds(641));
        throttle.recordFailure(victim.getId(), tenantId, "203.0.113.5");   // 13th
        assertThat(cooldownUntil()).isEqualTo(clock.instant().plus(Duration.ofMinutes(15)));
        assertThat(throttle.cooldownFor(13)).isEqualTo(Duration.ofMinutes(15));
        assertThat(throttle.cooldownFor(40)).as("cap").isEqualTo(Duration.ofMinutes(15));
    }

    @Test
    @DisplayName("attempts during a cooldown are refused, do not count and do not extend")
    void cooldownRefusesWithoutCounting() {
        Instant t0 = Instant.parse("2026-12-12T12:00:00Z");
        clock.set(t0);
        for (int i = 0; i < 5; i++) login(victim.getEmail(), "wrong", "203.0.113.5");
        assertThat(count()).isEqualTo(5);
        Instant until = cooldownUntil();
        assertThat(until).isEqualTo(t0.plusSeconds(5));

        clock.advance(Duration.ofSeconds(2));
        ResponseEntity<String> correct = login(victim.getEmail(), TestAuthHelper.TEST_PASSWORD, "203.0.113.5");
        assertThat(correct.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(correct.getBody()).isEqualTo("{\"message\":\"Invalid credentials\"}");
        assertThat(correct.getHeaders().getFirst("Retry-After")).isNull();
        ResponseEntity<String> wrong = login(victim.getEmail(), "still-wrong", "203.0.113.6");
        assertThat(wrong.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(count()).as("unevaluated attempts do not count").isEqualTo(5);
        assertThat(cooldownUntil()).as("unevaluated attempts do not extend").isEqualTo(until);

        clock.advance(Duration.ofSeconds(4));   // cooldown expired
        ResponseEntity<String> ok = login(victim.getEmail(), TestAuthHelper.TEST_PASSWORD, "203.0.113.5");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(count()).isZero();
    }

    @Test
    @DisplayName("100th consecutive failure disables password auth for 24 h; expiry starts a fresh streak")
    void ceilingDisablesAndExpires() {
        Instant t0 = Instant.parse("2026-12-12T12:00:00Z");
        clock.set(t0);
        LoginThrottleService.FailureOutcome last = null;
        for (int n = 1; n <= 100; n++) {
            last = throttle.recordFailure(victim.getId(), tenantId, "203.0.113.7");
        }
        assertThat(last.disabledNow()).isTrue();
        assertThat(count()).isEqualTo(100);
        assertThat(disabledUntil()).isEqualTo(t0.plus(Duration.ofHours(24)));
        assertThat(auditCount("LOGIN_PASSWORD_AUTH_DISABLED", victim.getId())).isGreaterThanOrEqualTo(1);
        auditRows("LOGIN_PASSWORD_AUTH_DISABLED", victim.getId()).forEach(r -> assertHygienic((String) r.get("d")));

        // Correct password while disabled: generic 401, no token.
        clock.advance(Duration.ofHours(23));
        ResponseEntity<String> refused = login(victim.getEmail(), TestAuthHelper.TEST_PASSWORD, "203.0.113.7");
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(refused.getBody()).isEqualTo("{\"message\":\"Invalid credentials\"}");
        assertThat(count()).isEqualTo(100);

        // Expiry: a wrong password starts a fresh streak (count 1, no new disablement).
        clock.advance(Duration.ofHours(2));
        login(victim.getEmail(), "wrong-again", "203.0.113.7");
        assertThat(count()).isEqualTo(1);
        assertThat(disabledUntil()).isNull();

        // And a correct password after expiry succeeds with everything reset.
        ResponseEntity<String> ok = login(victim.getEmail(), TestAuthHelper.TEST_PASSWORD, "203.0.113.7");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(count()).isZero();
        assertThat(cooldownUntil()).isNull();
        assertThat(disabledUntil()).isNull();
    }

    @Test
    @DisplayName("cooldown entry writes LOGIN_COOLDOWN_STARTED once per streak with the client address; success after ≥3 failures is audited")
    void auditRows() {
        for (int i = 0; i < 6; i++) login(victim.getEmail(), "wrong", "203.0.113.42");
        clock.advance(Duration.ofSeconds(11));
        // Rows accumulate across methods in the shared tenant: select this test's by its unique address.
        List<Map<String, Object>> cooldownRows = auditRows("LOGIN_COOLDOWN_STARTED", victim.getId()).stream()
                .filter(r -> "203.0.113.42".equals(r.get("ip_address"))).toList();
        assertThat(cooldownRows).hasSize(1);
        assertThat((String) cooldownRows.get(0).get("d")).matches("(?s).*\"streak\":\\s*5.*");
        assertHygienic((String) cooldownRows.get(0).get("d"));

        int successBefore = auditCount("LOGIN_SUCCESS_AFTER_FAILURES", victim.getId());
        ResponseEntity<String> ok = login(victim.getEmail(), TestAuthHelper.TEST_PASSWORD, "203.0.113.42");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(auditCount("LOGIN_SUCCESS_AFTER_FAILURES", victim.getId())).isEqualTo(successBefore + 1);
        auditRows("LOGIN_SUCCESS_AFTER_FAILURES", victim.getId()).forEach(r -> assertHygienic((String) r.get("d")));
    }

    @Test
    @DisplayName("admin password reset clears throttle state")
    void adminResetClears() {
        for (int i = 0; i < 5; i++) login(victim.getEmail(), "wrong", "203.0.113.8");
        assertThat(cooldownUntil()).isNotNull();
        HttpHeaders admin = authHelper.adminHeaders();
        admin.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> reset = restTemplate.exchange("/api/v1/users/" + victim.getId() + "/reset-password",
                HttpMethod.POST, new HttpEntity<>("{\"newPassword\":\"Brand-New-Passw0rd!\"}", admin), String.class);
        assertThat(reset.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(count()).isZero();
        assertThat(cooldownUntil()).isNull();
        assertThat(disabledUntil()).isNull();
        ResponseEntity<String> ok = login(victim.getEmail(), "Brand-New-Passw0rd!", "203.0.113.8");
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
    }
}
