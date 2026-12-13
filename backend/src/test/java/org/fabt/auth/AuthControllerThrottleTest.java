package org.fabt.auth;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.auth.service.LoginThrottleService;
import org.fabt.auth.service.PasswordService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

/**
 * Design D3: every refusal path returns the same status and body and performs
 * exactly one password-hash comparison (decoy or real), so unknown tenant,
 * unknown email, wrong password, cooldown and disabled are indistinguishable
 * by response and by timing shape. Deactivated keeps its distinct message.
 */
@Import(MutableClockConfig.class)
@DisplayName("Login refusal paths are indistinguishable")
class AuthControllerThrottleTest extends BaseIntegrationTest {

    private static final String GENERIC = "{\"message\":\"Invalid credentials\"}";

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private LoginThrottleService throttle;
    @Autowired private MutableClockConfig.MutableClock clock;
    @MockitoSpyBean private PasswordService passwordService;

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
        victim = authHelper.createUserInTenant(tenantId, "refusal-victim@test.fabt.org", "Refusal Victim",
                new String[]{"OUTREACH_WORKER"}, false);
        throttle.clear(victim.getId(), tenantId);
        jdbc.update("UPDATE app_user SET password_hash = ?, status = 'ACTIVE' WHERE id = ? AND tenant_id = ?",
                authHelper.getPasswordService().hash(TestAuthHelper.TEST_PASSWORD), victim.getId(), tenantId);
        Mockito.clearInvocations(passwordService);
    }

    private ResponseEntity<String> login(String tenantSlug, String email, String password) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-Forwarded-For", "203.0.113.77");
        String body = """
                {"tenantSlug":"%s","email":"%s","password":"%s"}
                """.formatted(tenantSlug, email, password);
        return restTemplate.exchange("/api/v1/auth/login", HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private static void assertGeneric(ResponseEntity<String> r) {
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(r.getBody()).isEqualTo(GENERIC);
        assertThat(r.getHeaders().getFirst("Retry-After")).isNull();
    }

    @Test
    @DisplayName("five-way: unknown tenant, unknown email, wrong password, cooldown, disabled → identical 401 body, one matcher call each")
    void fiveRefusalPathsIdentical() {
        // 1. unknown tenant
        Mockito.clearInvocations(passwordService);
        assertGeneric(login("no-such-tenant", victim.getEmail(), TestAuthHelper.TEST_PASSWORD));
        verify(passwordService, times(1)).matches(anyString(), anyString());

        // 2. unknown email
        Mockito.clearInvocations(passwordService);
        assertGeneric(login(slug, "nobody@test.fabt.org", TestAuthHelper.TEST_PASSWORD));
        verify(passwordService, times(1)).matches(anyString(), anyString());

        // 3. wrong password (the real hash this time)
        Mockito.clearInvocations(passwordService);
        assertGeneric(login(slug, victim.getEmail(), "wrong-password"));
        verify(passwordService, times(1)).matches(anyString(), anyString());

        // 4. cooldown: drive to five evaluated failures, then a CORRECT password inside the window
        for (int i = 0; i < 4; i++) throttle.recordFailure(victim.getId(), tenantId, "203.0.113.77");
        Mockito.clearInvocations(passwordService);
        assertGeneric(login(slug, victim.getEmail(), TestAuthHelper.TEST_PASSWORD));
        verify(passwordService, times(1)).matches(anyString(), anyString());
        Integer count = jdbc.queryForObject("SELECT failed_login_count FROM app_user WHERE id = ? AND tenant_id = ?", Integer.class, victim.getId(), tenantId);
        assertThat(count).as("refused during cooldown: not counted").isEqualTo(5);

        // 5. disabled: push to the ceiling, then a correct password
        clock.advance(Duration.ofHours(1));
        for (int n = 6; n <= 100; n++) throttle.recordFailure(victim.getId(), tenantId, "203.0.113.77");
        Mockito.clearInvocations(passwordService);
        assertGeneric(login(slug, victim.getEmail(), TestAuthHelper.TEST_PASSWORD));
        verify(passwordService, times(1)).matches(anyString(), anyString());
    }

    @Test
    @DisplayName("deactivated account keeps its distinct message (accepted divergence, design D3)")
    void deactivatedKeepsMessage() {
        jdbc.update("UPDATE app_user SET status = 'DEACTIVATED' WHERE id = ? AND tenant_id = ?", victim.getId(), tenantId);
        ResponseEntity<String> r = login(slug, victim.getEmail(), TestAuthHelper.TEST_PASSWORD);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(r.getBody()).isEqualTo("{\"message\":\"Account deactivated. Contact your administrator.\"}");
        jdbc.update("UPDATE app_user SET status = 'ACTIVE' WHERE id = ? AND tenant_id = ?", victim.getId(), tenantId);
    }

    @Test
    @DisplayName("correct password outside any window succeeds and resets the streak")
    void successAfterStreak() {
        for (int i = 0; i < 3; i++) throttle.recordFailure(victim.getId(), tenantId, "203.0.113.77");
        ResponseEntity<String> ok = login(slug, victim.getEmail(), TestAuthHelper.TEST_PASSWORD);
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        Integer count = jdbc.queryForObject("SELECT failed_login_count FROM app_user WHERE id = ? AND tenant_id = ?", Integer.class, victim.getId(), tenantId);
        assertThat(count).isZero();
    }
}
