package org.fabt.shared.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.service.ApiKeyService;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.TestPropertySource;

/**
 * Negative half of the trusted-proxy contract (edge-identity-and-rate-limits,
 * design D6): when the TCP peer is NOT in {@code server.tomcat.remoteip.internal-proxies},
 * Tomcat's RemoteIpValve leaves {@code getRemoteAddr()} alone and a forged
 * {@code X-Forwarded-For} changes nothing.
 *
 * <p>The integration test client is always loopback, so this context sets the
 * trusted CIDR to a documentation range that cannot match it. Observable: two
 * requests with different forged addresses land in the SAME API-key bucket (the
 * peer's), whereas {@code ApiKeyRateLimitTest} proves they get separate buckets
 * when loopback is trusted.</p>
 */
@DisplayName("Trusted proxy: forged X-Forwarded-For from an untrusted peer is ignored")
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "fabt.api-key.rate-limit=3"
)
@TestPropertySource(properties = "server.tomcat.remoteip.internal-proxies=203.0.113.0/24")
class TrustedProxyUntrustedPeerTest extends BaseIntegrationTest {

    @Autowired
    private TestAuthHelper authHelper;

    @Autowired
    private ApiKeyService apiKeyService;

    @Autowired
    private ApiKeyAuthenticationFilter apiKeyFilter;

    private String validApiKey;

    @BeforeEach
    void setUp() {
        apiKeyFilter.clearRateLimits();
        authHelper.setupTestTenant();
        authHelper.setupAdminUser();
        UUID tenantId = authHelper.getTestTenantId();
        ApiKeyService.ApiKeyCreateResult result = TenantContext.callWithContext(tenantId, false,
                () -> apiKeyService.create(null, "Untrusted Peer Test Key"));
        validApiKey = result.plaintextKey();
    }

    @Test
    @DisplayName("Forged addresses share the peer's bucket when the peer is not a trusted proxy")
    void forgedForwardedFor_isIgnored_fromUntrustedPeer() {
        // Budget is 3. Spend it under three different forged addresses; if the
        // header were honoured each would have its own bucket and all would pass.
        for (int i = 0; i < 3; i++) {
            ResponseEntity<String> resp = restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                    new HttpEntity<>(headersFrom("198.51.100." + (10 + i))), String.class);
            assertThat(resp.getStatusCode()).as("request " + (i + 1)).isEqualTo(HttpStatus.OK);
        }
        ResponseEntity<String> fourth = restTemplate.exchange("/api/v1/users", HttpMethod.GET,
                new HttpEntity<>(headersFrom("198.51.100.99")), String.class);
        assertThat(fourth.getStatusCode())
                .as("4th request with yet another forged address still hits the shared (peer) bucket")
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    private HttpHeaders headersFrom(String forgedAddress) {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-API-Key", validApiKey);
        headers.set("X-Forwarded-For", forgedAddress);
        return headers;
    }
}
