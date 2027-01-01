package org.fabt.auth.platform;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Rotation of the platform token signing key (#215, change
 * platform-jwt-key-rotation-tooling): the endpoint, the window in which the
 * retired generation is still accepted, the immediate form, the audit rows,
 * and what the application's database role may not do.
 */
@DisplayName("Platform signing key rotation (#215)")
class PlatformKeyRotationIntegrationTest extends BaseIntegrationTest {

    private static final String ROTATE = "/api/v1/platform/key-material/rotate";
    private static final String ME = "/api/v1/auth/platform/me";
    private static final String WHY = "IT 215 - rotating the platform signing key";

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformKeyRotationService keyService;
    @Autowired private TransactionTemplate txTemplate;
    @Autowired private MeterRegistry meterRegistry;

    @BeforeEach
    void freshCopyOfTheTable() {
        keyService.invalidateCacheForTest();
    }

    // ------------------------------------------------------------------ routine

    @Test
    @DisplayName("routine rotation: next generation is active, the old token still works, a new sign-in uses the new kid")
    void routineRotation() {
        HttpHeaders before = authHelper.platformOperatorHeaders(WHY);
        String oldKid = kidOf(before);
        int oldGeneration = activeGeneration();

        ResponseEntity<Map<String, Object>> response = rotate(before, null);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        Map<String, Object> body = response.getBody();
        assertThat(body).isNotNull();
        assertThat(((Number) body.get("oldGeneration")).intValue()).isEqualTo(oldGeneration);
        assertThat(((Number) body.get("newGeneration")).intValue()).isEqualTo(oldGeneration + 1);
        assertThat(body.get("immediate")).isEqualTo(false);
        String newKid = (String) body.get("newKid");
        assertThat(newKid).isNotEqualTo(oldKid);
        assertThat(body.toString()).doesNotContainIgnoringCase("bytes");

        assertThat(count("SELECT COUNT(*) FROM platform_key_material WHERE active")).isEqualTo(1);
        assertThat(activeGeneration()).isEqualTo(oldGeneration + 1);
        Map<String, Object> retired = jdbc.queryForMap(
                "SELECT rotated_at, accept_until, octet_length(key_bytes) AS len, "
                        + "EXTRACT(EPOCH FROM (accept_until - rotated_at)) AS window_s "
                        + "FROM platform_key_material WHERE kid = ?", oldKid);
        assertThat(retired.get("rotated_at")).isNotNull();
        assertThat(((Number) retired.get("window_s")).intValue()).isEqualTo(900);
        assertThat(((Number) retired.get("len")).intValue()).as("a key still inside its window is kept").isEqualTo(32);

        assertThat(me(before).getStatusCode()).as("token signed by the retired key, inside its window").isEqualTo(HttpStatus.OK);

        HttpHeaders after = authHelper.platformOperatorHeaders(WHY);
        assertThat(kidOf(after)).isEqualTo(newKid);
        assertThat(me(after).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    // ---------------------------------------------------------------- immediate

    @Test
    @DisplayName("immediate rotation: the old token is refused at once, its key bytes are erased, a new sign-in works")
    void immediateRotation() {
        HttpHeaders before = authHelper.platformOperatorHeaders(WHY);
        String oldKid = kidOf(before);

        ResponseEntity<Map<String, Object>> response = rotate(before, "{\"immediate\": true}");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().get("immediate")).isEqualTo(true);
        assertThat(me(before).getStatusCode()).as("the caller's own token").isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(count("SELECT octet_length(key_bytes) FROM platform_key_material WHERE kid = ?", oldKid))
                .as("a retired key with no window left is erased").isZero();
        assertThat(count("SELECT COUNT(*) FROM platform_key_material WHERE kid = ? AND accept_until = rotated_at", oldKid))
                .isEqualTo(1);

        assertThat(me(authHelper.platformOperatorHeaders(WHY)).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("immediate rotation also ends the window of an earlier generation that was still inside it")
    void immediateRotationClosesEarlierWindows() {
        HttpHeaders first = authHelper.platformOperatorHeaders(WHY);
        String firstKid = kidOf(first);
        assertThat(rotate(first, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(me(first).getStatusCode()).as("inside its 15-minute window").isEqualTo(HttpStatus.OK);

        HttpHeaders second = authHelper.platformOperatorHeaders(WHY);
        assertThat(rotate(second, "{\"immediate\": true}").getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(me(first).getStatusCode()).as("two generations back").isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(me(second).getStatusCode()).as("one generation back").isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(count("SELECT COUNT(*) FROM platform_key_material WHERE NOT active AND octet_length(key_bytes) > 0"))
                .as("no retired generation keeps its key").isZero();
        assertThat(count("SELECT COUNT(*) FROM platform_key_material WHERE kid = ? AND accept_until <= now()", firstKid))
                .isEqualTo(1);
    }

    // ------------------------------------------------------------------- window

    @Test
    @DisplayName("a retired generation past accept_until is refused, and counted")
    void retiredPastItsWindowIsRefused() {
        HttpHeaders before = authHelper.platformOperatorHeaders(WHY);
        String oldKid = kidOf(before);
        assertThat(rotate(before, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(me(before).getStatusCode()).isEqualTo(HttpStatus.OK);

        asOwner("UPDATE platform_key_material SET rotated_at = now() - interval '20 minutes', "
                + "accept_until = now() - interval '5 minutes' WHERE kid = ?", oldKid);
        keyService.invalidateCacheForTest();
        double refusedBefore = retiredCounter();

        assertThat(me(before).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        // The counter counts refused validations, not requests: this endpoint's token is checked by the
        // security filter and again by the controller, so one request adds two.
        assertThat(retiredCounter()).isGreaterThan(refusedBefore);
    }

    @Test
    @DisplayName("an accept_until edited by hand cannot outlast the token lifetime")
    void handEditedWindowIsCapped() {
        HttpHeaders before = authHelper.platformOperatorHeaders(WHY);
        String oldKid = kidOf(before);
        assertThat(rotate(before, null).getStatusCode()).isEqualTo(HttpStatus.OK);

        // Retired 16 minutes ago, but the row claims it is acceptable for another hour.
        asOwner("UPDATE platform_key_material SET rotated_at = now() - interval '16 minutes', "
                + "accept_until = now() + interval '1 hour' WHERE kid = ?", oldKid);
        keyService.invalidateCacheForTest();

        assertThat(me(before).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThatThrownBy(() -> keyService.resolveVerificationKey(oldKid))
                .isInstanceOf(PlatformKeyRotationService.RetiredPlatformKeyException.class);
    }

    @Test
    @DisplayName("a kid no row has is refused; the active kid resolves")
    void unknownKid() {
        assertThatThrownBy(() -> keyService.resolveVerificationKey("no-such-kid-" + UUID.randomUUID()))
                .isInstanceOf(PlatformJwtException.class)
                .isNotInstanceOf(PlatformKeyRotationService.RetiredPlatformKeyException.class);
        assertThat(keyService.resolveVerificationKey(keyService.findActiveKey().kid())).isNotNull();
    }

    @Test
    @DisplayName("the next rotation erases the key bytes of a generation whose window has ended")
    void olderGenerationErasedAtNextRotation() {
        HttpHeaders first = authHelper.platformOperatorHeaders(WHY);
        String firstKid = kidOf(first);
        assertThat(rotate(first, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        asOwner("UPDATE platform_key_material SET rotated_at = now() - interval '20 minutes', "
                + "accept_until = now() - interval '5 minutes' WHERE kid = ?", firstKid);
        assertThat(count("SELECT octet_length(key_bytes) FROM platform_key_material WHERE kid = ?", firstKid)).isEqualTo(32);

        assertThat(rotate(authHelper.platformOperatorHeaders(WHY), null).getStatusCode()).isEqualTo(HttpStatus.OK);

        Map<String, Object> row = jdbc.queryForMap(
                "SELECT octet_length(key_bytes) AS len, generation, kid, rotated_at FROM platform_key_material WHERE kid = ?", firstKid);
        assertThat(((Number) row.get("len")).intValue()).isZero();
        assertThat(row.get("rotated_at")).as("the row stays as the record").isNotNull();
        assertThatThrownBy(() -> keyService.resolveVerificationKey(firstKid))
                .isInstanceOf(PlatformKeyRotationService.RetiredPlatformKeyException.class);
    }

    // ------------------------------------------------------------------- access

    @Test
    @DisplayName("a CoC admin is refused with 403 and nothing changes")
    void cocAdminRefused() {
        authHelper.setupTestTenant();
        User cocAdmin = authHelper.createUserInTenant(authHelper.getTestTenantId(),
                "rotate-coc-" + UUID.randomUUID() + "@test.fabt.org", "CoC Admin", new String[]{"COC_ADMIN"}, true);
        HttpHeaders headers = authHelper.withJustification(authHelper.headersForUser(cocAdmin), WHY);
        headers.set("Content-Type", "application/json");
        int generation = activeGeneration();

        ResponseEntity<String> response = restTemplate.exchange(ROTATE, HttpMethod.POST, new HttpEntity<>(headers), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(activeGeneration()).isEqualTo(generation);
    }

    @Test
    @DisplayName("no token is refused with 401, and no justification with 400; nothing changes")
    void anonymousAndMissingJustificationRefused() {
        int generation = activeGeneration();
        HttpHeaders anonymous = new HttpHeaders();
        anonymous.set("X-Platform-Justification", WHY);
        assertThat(restTemplate.exchange(ROTATE, HttpMethod.POST, new HttpEntity<>(anonymous), String.class).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        HttpHeaders noReason = authHelper.platformOperatorHeaders(WHY);
        noReason.remove("X-Platform-Justification");
        assertThat(restTemplate.exchange(ROTATE, HttpMethod.POST, new HttpEntity<>(noReason), String.class).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        assertThat(activeGeneration()).isEqualTo(generation);
    }

    // -------------------------------------------------------------------- audit

    @Test
    @DisplayName("each rotation writes a request row and an outcome row; neither holds key material")
    void audited() {
        long requestedBefore = systemAuditCount("PLATFORM_SIGNING_KEY_ROTATION_REQUESTED");
        long rotatedBefore = systemAuditCount("PLATFORM_SIGNING_KEY_ROTATED");
        TestAuthHelper.PlatformOperatorFixture operator = authHelper.setupPlatformOperator();
        HttpHeaders headers = new HttpHeaders();
        headers.set("Authorization", operator.bearer());
        headers.set("X-Platform-Justification", WHY);
        headers.set("Content-Type", "application/json");

        Map<String, Object> body = rotate(headers, null).getBody();

        assertThat(systemAuditCount("PLATFORM_SIGNING_KEY_ROTATION_REQUESTED")).isEqualTo(requestedBefore + 1);
        assertThat(systemAuditCount("PLATFORM_SIGNING_KEY_ROTATED")).isEqualTo(rotatedBefore + 1);
        Map<String, Object> row = txTemplate.execute(status -> {
            jdbc.queryForObject("SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000001', true)", String.class);
            return jdbc.queryForMap("SELECT actor_user_id, details::text AS details FROM audit_events "
                    + "WHERE action = 'PLATFORM_SIGNING_KEY_ROTATED' ORDER BY timestamp DESC LIMIT 1");
        });
        assertThat(row.get("actor_user_id")).isEqualTo(operator.userId());
        String details = (String) row.get("details");
        assertThat(details)
                .contains("\"newGeneration\": " + body.get("newGeneration"))
                .contains("\"oldGeneration\": " + body.get("oldGeneration"))
                .contains((String) body.get("newKid"))
                .contains("\"immediate\": false")
                .contains("acceptOldUntil");
        String activeKeyBase64 = Base64.getEncoder().encodeToString(keyService.findActiveKey().key().getEncoded());
        assertThat(details).doesNotContain(activeKeyBase64).doesNotContainIgnoringCase("key_bytes");
    }

    // ----------------------------------------------------------------- database

    @Test
    @DisplayName("the application's database role cannot write the table, and the function refuses a bad window")
    void applicationRoleCannotWriteDirectly() {
        assertThatThrownBy(() -> jdbc.update("UPDATE platform_key_material SET active = false"))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO platform_key_material (id, generation, kid, key_bytes, active) VALUES (?, 999, ?, ?, false)",
                UUID.randomUUID(), "direct-" + UUID.randomUUID(), new byte[32]))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.update("DELETE FROM platform_key_material"))
                .isInstanceOf(DataAccessException.class);

        int generation = activeGeneration();
        assertThatThrownBy(() -> jdbc.queryForList(
                "SELECT * FROM platform_key_material_rotate(?, ?, ?, false, 3600)",
                UUID.randomUUID(), "long-" + UUID.randomUUID(), new byte[32]))
                .as("a window longer than 900 seconds").isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.queryForList(
                "SELECT * FROM platform_key_material_rotate(?, ?, ?, false, 900)",
                UUID.randomUUID(), "short-" + UUID.randomUUID(), new byte[8]))
                .as("a key shorter than 32 bytes").isInstanceOf(DataAccessException.class);
        assertThat(activeGeneration()).isEqualTo(generation);
    }

    @Test
    @DisplayName("the row constraint: an active row has no retirement fields, a retired row has both")
    void rowConstraint() {
        String activeKid = keyService.findActiveKey().kid();
        assertThatThrownBy(() -> asOwner("UPDATE platform_key_material SET accept_until = now() WHERE kid = ?", activeKid))
                .hasMessageContaining("platform_key_material_retired_fields");
    }

    // -------------------------------------------------------------- concurrency

    @Test
    @DisplayName("two rotations at the same moment never leave two active rows")
    void concurrentRotations() throws Exception {
        int start = activeGeneration();
        ExecutorService pool = Executors.newFixedThreadPool(4);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<String>> results = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            results.add(pool.submit(() -> {
                go.await();
                try {
                    keyService.rotate(false, null);
                    return "rotated";
                } catch (ConcurrencyFailureException | DuplicateKeyException e) {
                    return "conflict";
                }
            }));
        }
        go.countDown();
        int rotated = 0;
        for (Future<String> f : results) {
            if ("rotated".equals(f.get(60, TimeUnit.SECONDS))) {
                rotated++;
            }
        }
        pool.shutdownNow();

        assertThat(rotated).as("at least one of four rotations goes through").isGreaterThanOrEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM platform_key_material WHERE active")).isEqualTo(1);
        assertThat(activeGeneration()).isEqualTo(start + rotated);
        assertThat(count("SELECT COUNT(*) - COUNT(DISTINCT generation) FROM platform_key_material"))
                .as("no generation number used twice").isZero();
    }

    // ------------------------------------------------------------------ helpers

    private ResponseEntity<Map<String, Object>> rotate(HttpHeaders headers, String body) {
        return restTemplate.exchange(ROTATE, HttpMethod.POST, new HttpEntity<>(body, headers),
                new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<String> me(HttpHeaders headers) {
        return restTemplate.exchange(ME, HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    private static String kidOf(HttpHeaders headers) {
        String token = headers.getFirst("Authorization").substring("Bearer ".length());
        String header = new String(Base64.getUrlDecoder().decode(token.split("\\.")[0]));
        int at = header.indexOf("\"kid\":\"") + 7;
        return header.substring(at, header.indexOf('"', at));
    }

    private int activeGeneration() {
        return jdbc.queryForObject("SELECT generation FROM platform_key_material WHERE active", Integer.class);
    }

    private long count(String sql, Object... args) {
        Long n = jdbc.queryForObject(sql, Long.class, args);
        return n == null ? 0 : n;
    }

    private double retiredCounter() {
        var counter = meterRegistry.find("fabt.security.platform_jwt_retired_kid.count").counter();
        return counter == null ? 0 : counter.count();
    }

    private long systemAuditCount(String action) {
        Long n = txTemplate.execute(status -> {
            jdbc.queryForObject("SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000001', true)", String.class);
            return jdbc.queryForObject("SELECT COUNT(*) FROM audit_events WHERE action = ?", Long.class, action);
        });
        return n == null ? 0 : n;
    }

    /** The table is closed to the application role, so a test that edits a row does it as the owner. */
    private void asOwner(String sql, Object... args) {
        try (var conn = jdbc.getDataSource().getConnection()) {
            conn.createStatement().execute("RESET ROLE");
            try (var ps = conn.prepareStatement(sql)) {
                for (int i = 0; i < args.length; i++) {
                    ps.setObject(i + 1, args[i]);
                }
                ps.executeUpdate();
            } finally {
                conn.createStatement().execute("SET ROLE fabt_app");
            }
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException(e.getMessage(), e);
        }
    }
}
