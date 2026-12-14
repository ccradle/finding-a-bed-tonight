package org.fabt.auth;

import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.TestPropertySource;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Volumetric backstop (auth-brute-force-and-refresh-rotation design D6; spec
 * auth-rate-limiting). bucket4j is re-enabled for this context; addresses are
 * simulated with X-Forwarded-For (loopback is a trusted proxy in the test
 * profile) and every method uses its own documentation-range address because
 * the bucket4j cache is shared across the Spring context. Requests are sent
 * sequentially: the starter estimates then consumes, so the cap is soft under
 * concurrency by design.
 */
@TestPropertySource(properties = "bucket4j.enabled=true")
@DisplayName("Auth rate-limit backstop (bucket4j)")
class AuthRateLimitingTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private MeterRegistry meterRegistry;
    @Autowired private Environment environment;

    private String slug;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        authHelper.setupAdminUser();
        slug = authHelper.getTestTenantSlug();
    }

    private ResponseEntity<String> post(String path, String json, String address) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-Forwarded-For", address);
        return restTemplate.exchange(path, HttpMethod.POST, new HttpEntity<>(json, headers), String.class);
    }

    private ResponseEntity<String> login(String email, String password, String address) {
        return post("/api/v1/auth/login", """
                {"tenantSlug":"%s","email":"%s","password":"%s"}
                """.formatted(slug, email, password), address);
    }

    @Test
    @DisplayName("30 successful logins from one address are not limited (failures-only counting)")
    void successesDoNotConsume() {
        for (int i = 0; i < 30; i++) {
            ResponseEntity<String> r = login(TestAuthHelper.ADMIN_EMAIL, TestAuthHelper.TEST_PASSWORD, "198.51.100.10");
            assertThat(r.getStatusCode()).as("login #" + (i + 1)).isEqualTo(HttpStatus.OK);
        }
    }

    @Test
    @DisplayName("21st sequential failed login from one address is 429 with both retry headers and the rate_limited body")
    void sequentialFailuresExhaustMinuteWindow() {
        for (int i = 0; i < 20; i++) {
            ResponseEntity<String> r = login("ghost@test.fabt.org", "wrong", "198.51.100.20");
            assertThat(r.getStatusCode()).as("failure #" + (i + 1)).isEqualTo(HttpStatus.UNAUTHORIZED);
        }
        ResponseEntity<String> limited = login("ghost@test.fabt.org", "wrong", "198.51.100.20");
        assertThat(limited.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(limited.getBody()).contains("\"error\":\"rate_limited\"");
        assertThat(limited.getHeaders().getFirst("Retry-After")).isEqualTo("60");
        assertThat(limited.getHeaders().getFirst("X-Rate-Limit-Retry-After-Seconds")).isNotNull();
    }

    @Test
    @DisplayName("independent addresses: an exhausted address does not affect another")
    void independentAddresses() {
        for (int i = 0; i < 21; i++) login("ghost@test.fabt.org", "wrong", "198.51.100.30");
        assertThat(login("ghost@test.fabt.org", "wrong", "198.51.100.30").getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(login("ghost@test.fabt.org", "wrong", "198.51.100.31").getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("forgot-password keeps its all-attempts limit: 4th request in an hour is 429 despite 200s")
    void forgotPasswordKeepsOwnLimit() {
        String json = """
                {"tenantSlug":"%s","email":"nobody@test.fabt.org"}
                """.formatted(slug);
        for (int i = 0; i < 3; i++) {
            assertThat(post("/api/v1/auth/forgot-password", json, "198.51.100.40").getStatusCode()).isEqualTo(HttpStatus.OK);
        }
        assertThat(post("/api/v1/auth/forgot-password", json, "198.51.100.40").getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    @DisplayName("platform login URL is not matched by the login|refresh filter (own 5/15min filter)")
    void platformLoginNotMatchedByLoginRefreshFilter() {
        // 6 failures on platform login: the platform filter (5 per 15 min) fires on the 6th, which
        // proves the request was NOT consumed by the login|refresh filter's 20/min budget first.
        for (int i = 0; i < 5; i++) {
            ResponseEntity<String> r = post("/api/v1/auth/platform/login",
                    "{\"email\":\"nobody@example.test\",\"password\":\"wrong\"}", "198.51.100.50");
            assertThat(r.getStatusCode()).as("platform attempt #" + (i + 1)).isNotEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        }
        ResponseEntity<String> sixth = post("/api/v1/auth/platform/login",
                "{\"email\":\"nobody@example.test\",\"password\":\"wrong\"}", "198.51.100.50");
        assertThat(sixth.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(sixth.getBody()).contains("platform login");
    }

    @Test
    @DisplayName("configuration declares two bandwidths (20/1min, 100/1h) on the login|refresh filter")
    void hourBandwidthConfigured() {
        assertThat(environment.getProperty("bucket4j.filters[0].url")).isEqualTo("/api/v1/auth/(login|refresh)");
        assertThat(environment.getProperty("bucket4j.filters[0].rate-limits[0].bandwidths[0].capacity")).isEqualTo("20");
        assertThat(environment.getProperty("bucket4j.filters[0].rate-limits[0].bandwidths[0].unit")).isEqualTo("minutes");
        assertThat(environment.getProperty("bucket4j.filters[0].rate-limits[0].bandwidths[0].refill-speed"))
                .as("interval refill so 21 sequential failures within a minute always trip (greedy refills 1 token per 3 s)").isEqualTo("interval");
        assertThat(environment.getProperty("bucket4j.filters[0].rate-limits[0].bandwidths[1].capacity")).isEqualTo("100");
        assertThat(environment.getProperty("bucket4j.filters[0].rate-limits[0].bandwidths[1].unit")).isEqualTo("hours");
        assertThat(environment.getProperty("bucket4j.filters[0].rate-limits[0].post-execute-condition")).as("binds on the rate-limit entry, not the filter").isEqualTo("getStatus() ge 400");
    }

    @Test
    @DisplayName("bucket4j metrics meter exists after a rejection (name recorded for the alert rules)")
    void metricsMeterRecorded() {
        for (int i = 0; i < 21; i++) login("ghost@test.fabt.org", "wrong", "198.51.100.60");
        List<String> names = meterRegistry.getMeters().stream()
                .map(Meter::getId).map(Meter.Id::getName)
                .filter(n -> n.toLowerCase().contains("bucket4j") || n.toLowerCase().contains("rate_limit") || n.toLowerCase().contains("ratelimit"))
                .distinct().sorted().toList();
        // bucket4j-spring-boot-starter 0.14.0 registers "bucket4j_summary_tokens" (and *_rejected) when
        // filters[].metrics.enabled is true. Recorded here so docs/alerts can reference the real name.
        System.out.println("bucket4j meters: " + names);
        assertThat(names).as("a bucket4j metrics meter is registered").isNotEmpty();
    }
}
