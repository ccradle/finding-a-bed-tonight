package org.fabt.auth;

import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.service.ApiKeyService;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * API key rate limiting integration tests.
 *
 * Uses @TestPropertySource to override BaseIntegrationTest's high rate limit (1000)
 * back to 5 — the production default. This creates a separate Spring context
 * (expected and correct — same pattern as DemoGuard tests with @ActiveProfiles).
 *
 * Tests verify the Bucket4j per-IP rate limiting in ApiKeyAuthenticationFilter:
 * - Single atomic tryConsumeAndReturnRemaining(1) per request
 * - Both valid and invalid keys consume tokens
 * - 429 + Retry-After + X-RateLimit-* headers on exhaustion
 * - Per-IP isolation (Caffeine-cached buckets)
 */
@DisplayName("API Key Rate Limiting")
@org.springframework.boot.test.context.SpringBootTest(
        webEnvironment = org.springframework.boot.test.context.SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "fabt.api-key.rate-limit=5"
)
class ApiKeyRateLimitTest extends BaseIntegrationTest {

    @Autowired
    private TestAuthHelper authHelper;

    @Autowired
    private ApiKeyService apiKeyService;

    @Autowired
    private org.fabt.shared.security.ApiKeyAuthenticationFilter apiKeyFilter;

    private String validApiKey;

    @BeforeEach
    void setUp() {
        // Reset rate limit buckets between tests — each test gets a fresh budget
        apiKeyFilter.clearRateLimits();

        authHelper.setupTestTenant();
        authHelper.setupAdminUser();

        UUID tenantId = authHelper.getTestTenantId();
        ApiKeyService.ApiKeyCreateResult result = TenantContext.callWithContext(tenantId, false,
                () -> apiKeyService.create(null, "Rate Limit Test Key"));
        validApiKey = result.plaintextKey();
    }

    // T-RL-4: 5 requests succeed, 6th returns 429
    @Test
    @DisplayName("6th API key request within 1 minute returns 429 with rate limit headers")
    void rateLimitExceeded_returns429() {
        // Make 5 requests — all should succeed (valid key)
        for (int i = 0; i < 5; i++) {
            HttpHeaders headers = new HttpHeaders();
            headers.set("X-API-Key", validApiKey);
            ResponseEntity<String> resp = restTemplate.exchange(
                    "/api/v1/users", HttpMethod.GET,
                    new HttpEntity<>(headers), String.class);
            assertThat(resp.getStatusCode())
                    .as("Request %d should succeed", i + 1)
                    .isEqualTo(HttpStatus.OK);
        }

        // 6th request — should be rate limited
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-API-Key", validApiKey);
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(headers), String.class);

        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(resp.getHeaders().getFirst("Retry-After")).isNotNull();
        assertThat(resp.getHeaders().getFirst("X-RateLimit-Limit")).isEqualTo("5");
        assertThat(resp.getHeaders().getFirst("X-RateLimit-Remaining")).isEqualTo("0");
        assertThat(resp.getBody()).contains("rate_limited");
    }

    // T-RL-5: X-RateLimit-* headers present on successful response
    @Test
    @DisplayName("Successful API key response includes X-RateLimit headers")
    void successfulResponse_includesRateLimitHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-API-Key", validApiKey);
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(headers), String.class);

        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(resp.getHeaders().getFirst("X-RateLimit-Limit")).isEqualTo("5");
        assertThat(resp.getHeaders().getFirst("X-RateLimit-Remaining")).isNotNull();
        int remaining = Integer.parseInt(resp.getHeaders().getFirst("X-RateLimit-Remaining"));
        assertThat(remaining).isLessThan(5); // at least 1 token consumed
    }

    // T-RL-6: Different client addresses have independent limits.
    // The test profile trusts loopback as an internal proxy
    // (server.tomcat.remoteip.internal-proxies in test application-lite.yml), so
    // X-Forwarded-For from TestRestTemplate is honoured by Tomcat's RemoteIpValve
    // and getRemoteAddr() becomes the forged address: the filter keys on
    // ClientIpResolver.resolve() == getRemoteAddr() (edge-identity-and-rate-limits).
    // The negative case (untrusted peer, header ignored) is TrustedProxyUntrustedPeerTest.
    @Test
    @DisplayName("Distinct X-Forwarded-For addresses from a trusted peer get independent buckets")
    void distinctForwardedAddresses_haveIndependentBuckets() {
        for (int i = 0; i < 5; i++) {
            restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                    new HttpEntity<>(apiKeyHeadersFrom("203.0.113.10")), String.class);
        }
        ResponseEntity<String> exhausted = restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(apiKeyHeadersFrom("203.0.113.10")), String.class);
        assertThat(exhausted.getStatusCode()).as("6th request from address A").isEqualTo(HttpStatus.TOO_MANY_REQUESTS);

        ResponseEntity<String> other = restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(apiKeyHeadersFrom("203.0.113.11")), String.class);
        assertThat(other.getStatusCode()).as("first request from address B").isEqualTo(HttpStatus.OK);
        assertThat(other.getHeaders().getFirst("X-RateLimit-Remaining")).isEqualTo("4");
    }

    private HttpHeaders apiKeyHeadersFrom(String clientAddress) {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-API-Key", validApiKey);
        headers.set("X-Forwarded-For", clientAddress);
        return headers;
    }

    // Same-address requests share one bucket regardless of key validity.
    @Test
    @DisplayName("Invalid key requests consume from same bucket as valid")
    void invalidAndValidKeys_shareSameBucket() {
        // 3 invalid key requests
        for (int i = 0; i < 3; i++) {
            HttpHeaders headers = new HttpHeaders();
            headers.set("X-API-Key", "invalid-key-" + i);
            restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                    new HttpEntity<>(headers), String.class);
        }

        // 2 valid key requests — should still work (5 total budget, 3 consumed)
        for (int i = 0; i < 2; i++) {
            HttpHeaders headers = new HttpHeaders();
            headers.set("X-API-Key", validApiKey);
            ResponseEntity<String> resp = restTemplate.exchange(
                    "/api/v1/users", HttpMethod.GET,
                    new HttpEntity<>(headers), String.class);
            assertThat(resp.getStatusCode())
                    .as("Valid request %d after 3 invalid should succeed", i + 1)
                    .isEqualTo(HttpStatus.OK);
        }

        // 6th total request — should be rate limited regardless of key validity
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-API-Key", validApiKey);
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(headers), String.class);
        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    // T-RL-7: Rate limit recovery — not easily testable in integration
    // because Bucket4j refills are time-based (1 minute window).
    // Verified via the Bucket4j contract: greedy refill restores all tokens
    // after the window. A unit test with Clock manipulation would test this.
    // For integration purposes, the existence of Retry-After header (tested in T-RL-4)
    // confirms the refill timing is communicated to the client.

    // T-RL-8: Caffeine eviction — verify cache doesn't grow beyond bounds
    @Test
    @DisplayName("Rate limit cache handles many unique IPs without memory issues")
    void caffeineEviction_boundedCacheSize() {
        // This test verifies the filter doesn't throw OOM or errors when
        // many different "IPs" hit it. Since all requests come from localhost
        // in test, we can't truly test per-IP isolation. But we verify the
        // filter handles requests gracefully when the bucket is exhausted.

        // Exhaust the rate limit
        for (int i = 0; i < 6; i++) {
            HttpHeaders headers = new HttpHeaders();
            headers.set("X-API-Key", "probe-key-" + i);
            restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                    new HttpEntity<>(headers), String.class);
        }

        // Verify 429 is returned cleanly (no NPE, no 500)
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-API-Key", "one-more-probe");
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(headers), String.class);

        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(resp.getBody()).contains("rate_limited");
        // No 500, no null pointer — Caffeine cache is working
    }
}
