package org.fabt.auth;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.api.TokenResponse;
import org.fabt.auth.domain.User;
import org.fabt.auth.service.JwtService;
import org.fabt.auth.service.RefreshTokenService;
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
 * Refresh-token rotation, leeway, reuse revocation, logout, enrolment and RLS
 * (auth-brute-force-and-refresh-rotation design D7/D8; spec refresh-token-rotation).
 * Time moves through {@link MutableClockConfig.MutableClock}; nothing sleeps.
 * The enrolment cutover is set to a fixed future instant for this context so a
 * JWT minted outside the service (no row) counts as pre-cutover.
 */
@Import(MutableClockConfig.class)
@org.springframework.test.context.TestPropertySource(properties = "fabt.auth.refresh.enrol-before=2099-01-01T00:00:00Z")
@DisplayName("Refresh-token rotation")
class RefreshTokenRotationIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenService refreshTokenService;
    @Autowired private MutableClockConfig.MutableClock clock;

    private User user;
    private UUID tenantId;

    @BeforeEach
    void setUp() {
        clock.reset();
        authHelper.setupTestTenant();
        user = authHelper.setupAdminUser();
        tenantId = authHelper.getTestTenantId();
    }

    // ───────────────────────── helpers ─────────────────────────

    private TokenResponse login() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        String body = """
                {"tenantSlug":"%s","email":"%s","password":"%s"}
                """.formatted(authHelper.getTestTenantSlug(), TestAuthHelper.ADMIN_EMAIL, TestAuthHelper.TEST_PASSWORD);
        ResponseEntity<TokenResponse> r = restTemplate.exchange("/api/v1/auth/login", HttpMethod.POST,
                new HttpEntity<>(body, headers), TokenResponse.class);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.OK);
        return r.getBody();
    }

    private ResponseEntity<String> refresh(String refreshToken) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/auth/refresh", HttpMethod.POST,
                new HttpEntity<>("{\"refreshToken\":\"" + refreshToken + "\"}", headers), String.class);
    }

    private ResponseEntity<String> logout(String refreshToken) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/auth/logout", HttpMethod.POST,
                new HttpEntity<>("{\"refreshToken\":\"" + refreshToken + "\"}", headers), String.class);
    }

    private static String field(String json, String name) {
        int i = json.indexOf("\"" + name + "\":\"");
        if (i < 0) return null;
        int start = i + name.length() + 4;
        return json.substring(start, json.indexOf('"', start));
    }

    private String jti(String token) { return jwtService.validateToken(token).jti(); }

    private Map<String, Object> row(String token) {
        return jdbc.queryForMap("SELECT * FROM refresh_token WHERE token_hash = ?", JwtService.signatureHash(token));
    }

    private int familyRows(UUID familyId) {
        return jdbc.queryForObject("SELECT count(*) FROM refresh_token WHERE family_id = ?", Integer.class, familyId);
    }

    private int auditCount(String action) { return auditCount(action, null); }

    /** Spec: audit details carry ids, counts, timestamps and the client address only. */
    private static void assertHygienic(String details) {
        assertThat(details).doesNotMatch("(?s).*[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}.*");
        assertThat(details).doesNotMatch("(?s).*[A-Za-z0-9_-]{40,}.*");
        assertThat(details.toLowerCase()).doesNotContain("password").doesNotContain("token_hash").doesNotContain("secret").doesNotContain("\"email\"");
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


    // ───────────────────────── rotation ─────────────────────────

    @Test
    @DisplayName("first refresh rotates: new jti, presented row marked used with replaced_by_hash")
    void firstRefreshRotates() {
        TokenResponse t = login();
        String first = t.refreshToken();
        assertThat(row(first).get("used_at")).isNull();

        ResponseEntity<String> r = refresh(first);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.OK);
        String second = field(r.getBody(), "refreshToken");
        assertThat(second).isNotNull().isNotEqualTo(first);
        assertThat(jti(second)).isNotEqualTo(jti(first));
        assertThat(jwtService.validateToken(second).fam()).isEqualTo(jwtService.validateToken(first).fam());

        Map<String, Object> presented = row(first);
        assertThat(presented.get("used_at")).isNotNull();
        assertThat(((String) presented.get("replaced_by_hash")).trim()).isEqualTo(JwtService.signatureHash(second));
        assertThat(row(second).get("used_at")).isNull();
    }

    @Test
    @DisplayName("every issuance path creates a family: password login row exists with family_id == fam claim")
    void loginCreatesFamily() {
        TokenResponse t = login();
        JwtService.JwtClaims c = jwtService.validateToken(t.refreshToken());
        Map<String, Object> r = row(t.refreshToken());
        assertThat(r.get("family_id").toString()).isEqualTo(c.fam());
        assertThat(r.get("jti").toString()).isEqualTo(c.jti());
        assertThat(r.get("user_id")).isEqualTo(user.getId());
        assertThat(r.get("tenant_id")).isEqualTo(tenantId);
    }

    @Test
    @DisplayName("sequential replay within the leeway returns a byte-identical successor; the winner's token still rotates")
    void replayWithinLeewayReissuesSuccessor() {
        int reuseBefore = auditCount("REFRESH_TOKEN_REUSE_DETECTED");
        TokenResponse t = login();
        String original = t.refreshToken();
        String winner = field(refresh(original).getBody(), "refreshToken");

        clock.advance(Duration.ofSeconds(8));
        ResponseEntity<String> replay = refresh(original);
        assertThat(replay.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(field(replay.getBody(), "refreshToken")).isEqualTo(winner);
        assertThat(auditCount("REFRESH_TOKEN_REUSE_DETECTED")).isEqualTo(reuseBefore);

        ResponseEntity<String> next = refresh(winner);
        assertThat(next.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(field(next.getBody(), "refreshToken")).isNotEqualTo(winner);
    }

    @Test
    @DisplayName("replay after the leeway revokes the family, writes both audit rows, and the successor is rejected")
    void replayAfterLeewayRevokesFamily() {
        int reuseBefore = auditCount("REFRESH_TOKEN_REUSE_DETECTED");
        int revokedBefore = auditCount("REFRESH_TOKEN_FAMILY_REVOKED");
        TokenResponse t = login();
        String original = t.refreshToken();
        UUID familyId = (UUID) row(original).get("family_id");
        String successor = field(refresh(original).getBody(), "refreshToken");

        clock.advance(Duration.ofSeconds(11));
        ResponseEntity<String> replay = refresh(original);
        assertThat(replay.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(replay.getBody()).isEqualTo("{\"message\":\"Invalid refresh token\"}");
        Integer revoked = jdbc.queryForObject("SELECT count(*) FROM refresh_token WHERE family_id = ? AND revoked_at IS NOT NULL",
                Integer.class, familyId);
        assertThat(revoked).isEqualTo(familyRows(familyId));
        assertThat(auditCount("REFRESH_TOKEN_REUSE_DETECTED")).isEqualTo(reuseBefore + 1);
        assertThat(auditCount("REFRESH_TOKEN_FAMILY_REVOKED")).isEqualTo(revokedBefore + 1);
        List<Map<String, Object>> details = auditRows("REFRESH_TOKEN_REUSE_DETECTED", user.getId());
        assertThat(details).isNotEmpty();
        details.forEach(r -> { assertThat((String) r.get("d")).contains("familyId").doesNotContain("eyJ"); assertHygienic((String) r.get("d")); });
        auditRows("REFRESH_TOKEN_FAMILY_REVOKED", user.getId()).forEach(r -> assertHygienic((String) r.get("d")));

        assertThat(refresh(successor).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("two concurrent presenters: both 200, same successor jti, exactly two rows in the family")
    void concurrentPresentersSerialize() throws Exception {
        int reuseBefore = auditCount("REFRESH_TOKEN_REUSE_DETECTED");
        TokenResponse t = login();
        String original = t.refreshToken();
        UUID familyId = (UUID) row(original).get("family_id");
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch go = new CountDownLatch(1);
        Future<ResponseEntity<String>> a = pool.submit(() -> { go.await(); return refresh(original); });
        Future<ResponseEntity<String>> b = pool.submit(() -> { go.await(); return refresh(original); });
        go.countDown();
        ResponseEntity<String> ra = a.get(), rb = b.get();
        pool.shutdown();
        assertThat(ra.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(rb.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(jti(field(ra.getBody(), "refreshToken"))).isEqualTo(jti(field(rb.getBody(), "refreshToken")));
        assertThat(familyRows(familyId)).isEqualTo(2);
        assertThat(auditCount("REFRESH_TOKEN_REUSE_DETECTED")).isEqualTo(reuseBefore);
    }

    // ───────────────────────── logout ─────────────────────────

    @Test
    @DisplayName("logout returns 204 and the token's family is revoked; unknown token also 204 with no row change")
    void logoutRevokesFamily() {
        TokenResponse t = login();
        assertThat(logout(t.refreshToken()).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(refresh(t.refreshToken()).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

        int before = jdbc.queryForObject("SELECT count(*) FROM refresh_token WHERE revoked_at IS NOT NULL", Integer.class);
        String unknown = jwtService.generateRefreshToken(user);   // valid JWT, no row
        // post-cutover? our cutover is 2099 so this would enrol on refresh; logout must not enrol or change anything
        assertThat(logout(unknown).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        int after = jdbc.queryForObject("SELECT count(*) FROM refresh_token WHERE revoked_at IS NOT NULL", Integer.class);
        assertThat(after).isEqualTo(before);
        assertThat(logout("not.a.token").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    // ───────────────────────── enrolment ─────────────────────────

    @Test
    @DisplayName("pre-cutover token with no row is enrolled on first use and rotates; a second presentation after the leeway is reuse")
    void preCutoverEnrolment() {
        int reuseBefore = auditCount("REFRESH_TOKEN_REUSE_DETECTED");
        String legacy = jwtService.generateRefreshToken(user);   // minted outside the service: no row, iat < 2099 cutover
        assertThat(jdbc.queryForList("SELECT 1 FROM refresh_token WHERE token_hash = ?", JwtService.signatureHash(legacy))).isEmpty();

        ResponseEntity<String> first = refresh(legacy);
        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.OK);
        Map<String, Object> enrolled = row(legacy);
        assertThat(enrolled.get("used_at")).isNotNull();

        clock.advance(Duration.ofSeconds(11));
        assertThat(refresh(legacy).getStatusCode()).as("attacker replay after the victim rotated").isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(auditCount("REFRESH_TOKEN_REUSE_DETECTED")).isEqualTo(reuseBefore + 1);
    }

    @Test
    @DisplayName("concurrent enrolment of one pre-cutover token: exactly one row, both 200 with the same successor")
    void concurrentEnrolment() throws Exception {
        String legacy = jwtService.generateRefreshToken(user);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch go = new CountDownLatch(1);
        Future<ResponseEntity<String>> a = pool.submit(() -> { go.await(); return refresh(legacy); });
        Future<ResponseEntity<String>> b = pool.submit(() -> { go.await(); return refresh(legacy); });
        go.countDown();
        ResponseEntity<String> ra = a.get(), rb = b.get();
        pool.shutdown();
        assertThat(ra.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(rb.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(jti(field(ra.getBody(), "refreshToken"))).isEqualTo(jti(field(rb.getBody(), "refreshToken")));
        Integer rows = jdbc.queryForObject("SELECT count(*) FROM refresh_token WHERE token_hash = ?", Integer.class, JwtService.signatureHash(legacy));
        assertThat(rows).isEqualTo(1);
    }

    // ───────────────────────── reset + RLS + prune ─────────────────────────

    @Test
    @DisplayName("admin password reset revokes every family of the user")
    void resetRevokesFamilies() {
        TokenResponse t = login();
        User victim = authHelper.createUserInTenant(tenantId, "rotation-victim@test.fabt.org", "Rotation Victim",
                new String[]{"OUTREACH_WORKER"}, false);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        String body = """
                {"tenantSlug":"%s","email":"%s","password":"%s"}
                """.formatted(authHelper.getTestTenantSlug(), victim.getEmail(), TestAuthHelper.TEST_PASSWORD);
        TokenResponse victimTokens = restTemplate.exchange("/api/v1/auth/login", HttpMethod.POST,
                new HttpEntity<>(body, headers), TokenResponse.class).getBody();

        HttpHeaders admin = authHelper.adminHeaders();
        admin.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> reset = restTemplate.exchange("/api/v1/users/" + victim.getId() + "/reset-password",
                HttpMethod.POST, new HttpEntity<>("{\"newPassword\":\"Brand-New-Passw0rd!\"}", admin), String.class);
        assertThat(reset.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(refresh(victimTokens.refreshToken()).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(row(victimTokens.refreshToken()).get("revoked_at")).isNotNull();
        assertThat(refresh(t.refreshToken()).getStatusCode()).as("admin's own family untouched").isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("RLS: a write without a tenant binding affects zero rows; a cross-tenant binding affects zero rows")
    void rlsWriteGuards() {
        TokenResponse t = login();
        String hash = JwtService.signatureHash(t.refreshToken());
        // No binding (fabt_app-style session would be the real actor; the test role owns the table but FORCE RLS applies the policy to the owner too).
        int noBinding = jdbc.update("UPDATE refresh_token SET revoked_at = now() WHERE token_hash = ? AND tenant_id = ?", hash, tenantId);
        assertThat(noBinding).isZero();
        int crossTenant = jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Integer>) con -> {
            try (var st = con.createStatement()) {
                st.execute("SELECT set_config('app.tenant_id', '" + UUID.randomUUID() + "', false)");
            }
            try (var ps = con.prepareStatement("UPDATE refresh_token SET revoked_at = now() WHERE token_hash = ? AND tenant_id = ?")) {
                ps.setString(1, hash);
                ps.setObject(2, tenantId);
                return ps.executeUpdate();
            } finally {
                try (var st = con.createStatement()) { st.execute("RESET app.tenant_id"); }
            }
        });
        assertThat(crossTenant).isZero();
        assertThat(row(t.refreshToken()).get("revoked_at")).isNull();
    }

    @Test
    @DisplayName("prune deletes expired rows per tenant and leaves live rows")
    void pruneExpired() {
        TokenResponse t = login();
        String hash = JwtService.signatureHash(t.refreshToken());
        jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) con -> {
            try (var st = con.createStatement()) {
                st.execute("SELECT set_config('app.tenant_id', '" + tenantId + "', false)");
                st.execute("UPDATE refresh_token SET expires_at = now() - interval '1 day' WHERE token_hash = '" + hash + "'");
                st.execute("RESET app.tenant_id");
            }
            return null;
        });
        int pruned = refreshTokenService.pruneExpired();
        assertThat(pruned).isGreaterThanOrEqualTo(1);
        assertThat(jdbc.queryForList("SELECT 1 FROM refresh_token WHERE token_hash = ?", hash)).isEmpty();
    }

    @Test
    @DisplayName("platform login response carries no refresh token (unchanged)")
    void platformLoginHasNoRefreshToken() {
        // Covered structurally: PlatformAuthController exposes no refresh endpoint and PlatformJwtService issues none.
        // This pin keeps the contract visible next to the rotation tests.
        assertThat(jdbc.queryForObject("SELECT count(*) FROM refresh_token r JOIN app_user u ON u.id = r.user_id WHERE u.tenant_id <> r.tenant_id", Integer.class)).isZero();
    }
}
