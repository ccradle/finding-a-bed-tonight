package org.fabt.notification;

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
import org.springframework.http.ResponseEntity;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * #418: POST /api/v1/metrics/notification-deeplink-click counts a click. Both body fields become
 * metric label values, so the server accepts only the values the frontend sends.
 */
@DisplayName("Notification link click count")
class DeepLinkClickMetricTest extends BaseIntegrationTest {

    private static final String COUNTER = "fabt.notification.deeplink.click.count";

    @Autowired private TestAuthHelper authHelper;
    @Autowired private MeterRegistry registry;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        authHelper.setupCoordinatorUser();
    }

    @Test
    @DisplayName("each kind of link the frontend reports is counted")
    void knownTypesAreCounted() {
        for (String type : new String[] {"referral-deeplink", "shelter-deeplink", "reservation-deeplink", "admin-escalation-deeplink"}) {
            double before = count(type);
            assertThat(report(authHelper.coordinatorHeaders(), type, "success").getStatusCode().value()).as(type).isEqualTo(204);
            assertThat(count(type) - before).as(type).isEqualTo(1.0);
        }
    }

    @Test
    @DisplayName("a type or outcome outside the lists is refused and creates no series")
    void unknownValuesAreRefused() {
        int seriesBefore = registry.find(COUNTER).counters().size();

        assertThat(report(authHelper.coordinatorHeaders(), "made-up-" + System.nanoTime(), "success").getStatusCode().value()).isEqualTo(400);
        assertThat(report(authHelper.coordinatorHeaders(), "referral-deeplink ", "success").getStatusCode().value()).isEqualTo(400);
        assertThat(report(authHelper.coordinatorHeaders(), "referral-deeplink", "clicked").getStatusCode().value()).isEqualTo(400);

        assertThat(registry.find(COUNTER).counters()).hasSize(seriesBefore);
        assertThat(registry.find(COUNTER).counters())
                .allSatisfy(c -> assertThat(c.getId().getTag("type")).doesNotStartWith("made-up"));
    }

    @Test
    @DisplayName("a caller who is not signed in is refused")
    void anonymousIsRefused() {
        HttpHeaders headers = new HttpHeaders();
        headers.set("Content-Type", "application/json");
        assertThat(report(headers, "referral-deeplink", "success").getStatusCode().value()).isEqualTo(401);
    }

    private ResponseEntity<String> report(HttpHeaders headers, String type, String outcome) {
        return restTemplate.exchange("/api/v1/metrics/notification-deeplink-click", HttpMethod.POST,
                new HttpEntity<>("{\"type\":\"" + type + "\",\"outcome\":\"" + outcome + "\"}", headers), String.class);
    }

    private double count(String type) {
        return registry.find(COUNTER).tag("type", type).counters().stream().mapToDouble(c -> c.count()).sum();
    }
}
