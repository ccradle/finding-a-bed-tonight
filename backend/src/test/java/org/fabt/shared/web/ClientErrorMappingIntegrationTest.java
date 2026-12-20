package org.fabt.shared.web;

import static org.assertj.core.api.Assertions.assertThat;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/**
 * Client mistakes must come back as 4xx, not as an ERROR log plus HTTP 500.
 *
 * <p>Prod evidence, 2026-12-19/20: a crawler sent GET to the POST-only
 * {@code /api/v1/auth/*} endpoints and produced 138 "Unhandled exception" ERROR
 * lines and 138 HTTP 500s. Issue #268: a numeric notification id sent to the
 * {@code UUID} mark-read path did the same. Each case here goes through the real
 * filter chain and dispatcher, not a handler method called directly.
 */
@DisplayName("Client errors map to 4xx, not ERROR + 500")
class ClientErrorMappingIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private MeterRegistry meterRegistry;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        authHelper.setupOutreachWorkerUser();
    }

    private double unhandledCount() {
        return meterRegistry.find("fabt.error.unhandled.count").counters().stream()
                .mapToDouble(Counter::count).sum();
    }

    @Test
    @DisplayName("GET on POST-only login answers 405 with an Allow header")
    void wrongMethodOnLogin_is405() {
        double before = unhandledCount();

        ResponseEntity<String> res = restTemplate.getForEntity("/api/v1/auth/login", String.class);

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
        assertThat(res.getHeaders().getAllow()).contains(HttpMethod.POST);
        assertThat(res.getBody()).contains("\"error\":\"method_not_allowed\"").contains("\"status\":405");
        assertThat(unhandledCount()).as("no catch-all ERROR path").isEqualTo(before);
    }

    @Test
    @DisplayName("#268: numeric notification id on mark-read answers 400")
    void nonUuidPathVariable_is400() {
        double before = unhandledCount();
        HttpHeaders headers = authHelper.outreachWorkerHeaders();

        ResponseEntity<String> res = restTemplate.exchange("/api/v1/notifications/3221/read",
                HttpMethod.PATCH, new HttpEntity<>(headers), String.class);

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(res.getBody()).contains("\"error\":\"bad_request\"").contains("'id'").doesNotContain("3221");
        assertThat(unhandledCount()).as("no catch-all ERROR path").isEqualTo(before);
    }

    @Test
    @DisplayName("Malformed JSON body on login answers 400")
    void malformedJson_is400() {
        double before = unhandledCount();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);

        ResponseEntity<String> res = restTemplate.exchange("/api/v1/auth/login",
                HttpMethod.POST, new HttpEntity<>("{not json", headers), String.class);

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(res.getBody()).contains("\"error\":\"bad_request\"");
        assertThat(unhandledCount()).as("no catch-all ERROR path").isEqualTo(before);
    }

    @Test
    @DisplayName("Unsupported content type on login answers 415")
    void unsupportedMediaType_is415() {
        double before = unhandledCount();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.TEXT_PLAIN);

        ResponseEntity<String> res = restTemplate.exchange("/api/v1/auth/login",
                HttpMethod.POST, new HttpEntity<>("hello", headers), String.class);

        assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(unhandledCount()).as("no catch-all ERROR path").isEqualTo(before);
    }
}
