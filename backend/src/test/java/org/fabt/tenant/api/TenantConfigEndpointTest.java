package org.fabt.tenant.api;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.errors.ErrorCodes;
import org.fabt.shared.web.TenantContext;
import org.fabt.tenant.service.TenantService;
import org.fabt.tenant.domain.Tenant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Integration tests for {@link TenantConfigController} covering the
 * URL-rule + {@code @PreAuthorize} alignment that broke silently between
 * G-4.4 (2026-04 platform-scope split) and slice 4 12 of the
 * transitional-reentry-support change.
 *
 * <p><b>Background of the latent bug.</b> The G-4.4 refactor migrated most
 * tenant-management endpoints to {@code PLATFORM_OPERATOR} scope and added
 * a catch-all URL rule
 * .requestMatchers("/api/v1/tenants/**").hasAnyRole("PLATFORM_OPERATOR", "PLATFORM_ADMIN").
 * {@link TenantConfigController} kept its class-level
 * {@code @PreAuthorize("hasRole('COC_ADMIN')")} but the URL rule
 * short-circuits ahead of the method gate (Spring matchers are
 * first-match-wins), so a COC_ADMIN reading their own tenant's config
 * received 403. This was invisible because no integration test asserted
 * that COC_ADMIN can in fact reach the endpoint -- the controller's
 * documented role and the live filter chain had drifted apart.
 *
 * <p>The fix added a more-specific URL rule before the catch-all:
 * .requestMatchers("/api/v1/tenants/star/config").hasRole("COC_ADMIN").
 * This test class exists to prevent a future refactor from removing or
 * narrowing that exception silently. If the URL rule is removed or
 * reverted to PLATFORM_OPERATOR, {@link #cocAdmin_getConfig_returns200}
 * fails with 403 -- the failure message points at the SecurityConfig
 * row, not at the controller.
 *
 * <p>Tenant-scoping (cross-tenant abuse) is enforced by
 * {@code TenantPathGuard.requireMatchingTenant}, which is exercised
 * indirectly by every test here that uses a path-tenantId matching the
 * caller's JWT-bound tenant. A dedicated cross-tenant test would require
 * a second tenant fixture and is deferred -- the same guard is already
 * covered by {@code CrossTenantIsolationTest} and
 * {@code ReservationConfigController}'s existing scoping tests.
 */
@DisplayName("/api/v1/tenants/{id}/config -- URL-rule + @PreAuthorize alignment")
class TenantConfigEndpointTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private TenantService tenantService;
    @Autowired private JdbcTemplate jdbc;

    private UUID tenantId;

    @BeforeEach
    void setUp() {
        String slug = "tenant-config-" + UUID.randomUUID().toString().substring(0, 8);
        Tenant t = authHelper.setupTestTenant(slug);
        tenantId = t.getId();
        authHelper.setupCocAdminUser();
        authHelper.setupCoordinatorUser();
        authHelper.setupOutreachWorkerUser();
    }

    @Test
    @DisplayName("COC_ADMIN GET -- REGRESSION: URL rule must let COC_ADMIN reach the method gate")
    void cocAdmin_getConfig_returns200() {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/tenants/" + tenantId + "/config",
                HttpMethod.GET,
                new HttpEntity<>(authHelper.cocAdminHeaders()),
                new ParameterizedTypeReference<>() {});

        assertThat(response.getStatusCode())
                .as("COC_ADMIN reading their own tenant's config MUST return 200. "
                        + "If this fails with 403, SecurityConfig's specific "
                        + "tenants-config exception rule has been removed or narrowed; "
                        + "the catch-all /api/v1/tenants/** rule short-circuits the "
                        + "controller's @PreAuthorize. This regression broke the "
                        + "slice 4 admin ReservationSettings panel (load-failed banner "
                        + "rendering instead of the editor).")
                .isEqualTo(HttpStatus.OK);
    }

    @Test
    @DisplayName("COC_ADMIN PUT -- write path must also work end-to-end")
    void cocAdmin_putConfig_returns200() {
        Map<String, Object> body = Map.of("custom_setting", "v", "feature_x", true);

        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/tenants/" + tenantId + "/config",
                HttpMethod.PUT,
                new HttpEntity<>(body, authHelper.cocAdminHeaders()),
                new ParameterizedTypeReference<>() {});

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody())
                .as("PUT response echoes the saved config")
                .containsEntry("custom_setting", "v")
                .containsEntry("feature_x", true);
    }

    // ---- Keys that have their own endpoint are never changed by the general write ----

    /** The stored document these tests start from: every guarded key set, plus two general keys. */
    private Map<String, Object> seedGuarded() {
        Map<String, Object> stored = new LinkedHashMap<>();
        stored.put("dv_address_visibility", "ADMIN_AND_ASSIGNED");
        stored.put("dv_policy_enabled", true);
        stored.put("contact", new LinkedHashMap<>(Map.of("email", "help@example.test", "phone", "555-0100")));
        stored.put("hold_duration_minutes", 120);
        stored.put("observability", new LinkedHashMap<>(Map.of("temperature_threshold_f", 32.0, "noaa_station_id", "KRDU")));
        stored.put("general_a", "one");
        stored.put("general_b", "two");
        tenantService.updateConfig(tenantId, stored);
        return stored;
    }

    private ResponseEntity<Map<String, Object>> put(Map<String, Object> body) {
        return restTemplate.exchange(
                "/api/v1/tenants/" + tenantId + "/config",
                HttpMethod.PUT,
                new HttpEntity<>(body, authHelper.cocAdminHeaders()),
                new ParameterizedTypeReference<>() {});
    }

    private long auditRows(String where, Object... args) {
        Long n = TenantContext.callWithContext(tenantId, true,
                () -> jdbc.queryForObject(
                        "SELECT COUNT(*) FROM audit_events WHERE action = 'TENANT_CONFIG_UPDATED' "
                                + "AND details ->> 'via' = 'general_config_put' AND " + where,
                        Long.class, args));
        return n == null ? 0 : n;
    }

    @ParameterizedTest(name = "changing {0} is refused and nothing is written")
    @ValueSource(strings = {"dv_address_visibility", "dv_policy_enabled", "contact.email", "hold_duration_minutes", "observability.temperature_threshold_f"})
    @DisplayName("COC_ADMIN PUT cannot change a key that has its own endpoint")
    @SuppressWarnings("unchecked")
    void put_changingGuardedKey_is400_andStoredUnchanged(String key) {
        Map<String, Object> before = seedGuarded();
        Map<String, Object> body = new LinkedHashMap<>(tenantService.getConfig(tenantId));
        switch (key) {
            case "dv_address_visibility" -> body.put("dv_address_visibility", "ALL_DV_ACCESS");
            case "dv_policy_enabled" -> body.put("dv_policy_enabled", false);
            case "contact.email" -> ((Map<String, Object>) body.get("contact")).put("email", "other@example.test");
            case "hold_duration_minutes" -> body.put("hold_duration_minutes", 480);
            default -> ((Map<String, Object>) body.get("observability")).put("temperature_threshold_f", 99.0);
        }
        body.put("general_a", "changed-in-the-same-request");

        ResponseEntity<Map<String, Object>> response = put(body);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(String.valueOf(response.getBody()))
                .contains(ErrorCodes.TENANT_CONFIG_KEY_HAS_DEDICATED_ENDPOINT)
                .contains(key);
        Map<String, Object> after = tenantService.getConfig(tenantId);
        assertThat(after.get("dv_address_visibility")).isEqualTo(before.get("dv_address_visibility"));
        assertThat(after.get("dv_policy_enabled")).isEqualTo(true);
        assertThat(((Map<String, Object>) after.get("contact")).get("email")).isEqualTo("help@example.test");
        assertThat(after.get("hold_duration_minutes")).isEqualTo(120);
        assertThat(((Map<String, Object>) after.get("observability")).get("temperature_threshold_f")).isEqualTo(32.0);
        assertThat(after.get("general_a"))
                .as("a refused request writes nothing, including its general keys")
                .isEqualTo("one");
        assertThat(auditRows("details ->> 'outcome' = 'rejected' AND details ->> 'config_key' = ? AND details ->> 'rejection_code' = ?",
                key, ErrorCodes.TENANT_CONFIG_KEY_HAS_DEDICATED_ENDPOINT)).isEqualTo(1);
    }

    @Test
    @DisplayName("COC_ADMIN PUT cannot set a guarded key that was never stored")
    void put_settingAbsentGuardedKey_is400() {
        ResponseEntity<Map<String, Object>> response = put(Map.of("dv_address_visibility", "ALL_DV_ACCESS"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(tenantService.getConfig(tenantId)).doesNotContainKey("dv_address_visibility");
    }

    @Test
    @DisplayName("COC_ADMIN PUT that leaves the guarded keys out keeps them, and still replaces the general keys")
    @SuppressWarnings("unchecked")
    void put_omittingGuardedKeys_keepsThem_andReplacesGeneralKeys() {
        seedGuarded();

        ResponseEntity<Map<String, Object>> response = put(Map.of("general_a", "new", "general_c", "three"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        Map<String, Object> after = tenantService.getConfig(tenantId);
        assertThat(after)
                .containsEntry("dv_address_visibility", "ADMIN_AND_ASSIGNED")
                .containsEntry("dv_policy_enabled", true)
                .containsEntry("hold_duration_minutes", 120)
                .containsEntry("general_a", "new")
                .containsEntry("general_c", "three")
                .doesNotContainKey("general_b");
        assertThat(((Map<String, Object>) after.get("contact")).get("email")).isEqualTo("help@example.test");
        assertThat(((Map<String, Object>) after.get("contact")))
                .as("only contact.email is guarded; its unguarded sibling follows the request")
                .doesNotContainKey("phone");
        assertThat(((Map<String, Object>) after.get("observability")).get("temperature_threshold_f")).isEqualTo(32.0);
    }

    @Test
    @DisplayName("COC_ADMIN PUT that sends the guarded keys back unchanged is accepted (read, merge, write)")
    void put_echoingGuardedKeysUnchanged_is200_andAudited() {
        seedGuarded();
        Map<String, Object> body = new LinkedHashMap<>(tenantService.getConfig(tenantId));
        body.put("hold_duration_minutes", 120.0); // a JSON client may send 120 as 120.0
        body.put("general_a", "new");
        body.remove("general_b");
        body.put("hmis_vendors", List.of(Map.of("type", "CLARITY", "apiKey", "not-a-real-secret")));

        ResponseEntity<Map<String, Object>> response = put(body);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(tenantService.getConfig(tenantId)).containsEntry("hold_duration_minutes", 120);
        assertThat(auditRows("details ->> 'outcome' = 'applied' "
                + "AND details -> 'keys_changed' @> '[\"general_a\"]'::jsonb "
                + "AND details -> 'keys_removed' @> '[\"general_b\"]'::jsonb "
                + "AND details -> 'keys_added' @> '[\"hmis_vendors\"]'::jsonb")).isEqualTo(1);
        assertThat(auditRows("details::text LIKE '%not-a-real-secret%'"))
                .as("the audit row carries key names, never values")
                .isZero();
    }

    @Test
    @DisplayName("COORDINATOR GET -- 403 (method-level @PreAuthorize forbids non-COC_ADMIN)")
    void coordinator_getConfig_returns403() {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/tenants/" + tenantId + "/config",
                HttpMethod.GET,
                new HttpEntity<>(authHelper.coordinatorHeaders()),
                new ParameterizedTypeReference<>() {});

        assertThat(response.getStatusCode())
                .as("COORDINATOR is admitted by the URL rule "
                        + "(/api/v1/tenants/*/config -> COC_ADMIN means anyone with "
                        + "lower role gets 403 from the URL rule itself, but the "
                        + "intent of the role hierarchy means the method gate is "
                        + "the authoritative reason for rejection).")
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("OUTREACH_WORKER GET -- 403")
    void outreachWorker_getConfig_returns403() {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/tenants/" + tenantId + "/config",
                HttpMethod.GET,
                new HttpEntity<>(authHelper.outreachWorkerHeaders()),
                new ParameterizedTypeReference<>() {});

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    @DisplayName("unauthenticated GET -- 401")
    void unauthenticated_getConfig_returns401() {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/tenants/" + tenantId + "/config",
                HttpMethod.GET,
                HttpEntity.EMPTY,
                new ParameterizedTypeReference<>() {});

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }
}
