package org.fabt.notification;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.notification.domain.Notification;
import org.fabt.notification.service.NotificationPersistenceService;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * #403: POST /api/v1/notifications/mark marks the caller's own notifications about one referral,
 * hold or shelter, among all of their notifications, and nobody else's.
 */
@DisplayName("Mark my notifications about one referral, hold or shelter")
class MarkBySubjectTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private NotificationPersistenceService notifications;
    @Autowired private JdbcTemplate jdbc;

    private User coordinator;
    private User admin;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        coordinator = authHelper.setupCoordinatorUser();
        admin = authHelper.setupCocAdminUser();
        jdbc.update("DELETE FROM notification WHERE recipient_id IN (?, ?)", coordinator.getId(), admin.getId());
    }

    @Test
    @DisplayName("finds the match behind 60 critical notifications, in one call, and leaves everyone else's alone")
    void marksOwnRowsBeyondTheFirstPage() {
        UUID referral = UUID.randomUUID();
        for (int i = 0; i < 60; i++) {
            send(coordinator, "surge.activated", "CRITICAL", "{\"surgeEventId\":\"" + UUID.randomUUID() + "\"}");
        }
        UUID request = send(coordinator, "referral.requested", "ACTION_REQUIRED", payload("referralId", referral));
        UUID escalation = send(coordinator, "escalation.1h", "ACTION_REQUIRED", payload("referralId", referral));
        UUID otherReferral = send(coordinator, "referral.requested", "ACTION_REQUIRED", payload("referralId", UUID.randomUUID()));
        UUID adminsCopy = send(admin, "escalation.1h", "CRITICAL", payload("referralId", referral));

        ResponseEntity<Map<String, List<String>>> response = mark(authHelper.coordinatorHeaders(),
                "{\"field\":\"referralId\",\"value\":\"" + referral + "\",\"outcome\":\"acted\"}");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody().get("ids"))
                .containsExactlyInAnyOrder(request.toString(), escalation.toString());
        assertThat(actedAt(request)).isNotNull();
        assertThat(readAt(request)).isNotNull();
        assertThat(actedAt(escalation)).isNotNull();
        assertThat(actedAt(otherReferral)).as("another referral's notification").isNull();
        assertThat(actedAt(adminsCopy)).as("someone else's notification about the same referral").isNull();
        assertThat(readAt(adminsCopy)).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notification WHERE recipient_id = ? AND acted_at IS NOT NULL",
                Integer.class, coordinator.getId())).isEqualTo(2);

        // A second call changes nothing.
        assertThat(mark(authHelper.coordinatorHeaders(),
                "{\"field\":\"referralId\",\"value\":\"" + referral + "\",\"outcome\":\"acted\"}")
                .getBody().get("ids")).isEmpty();
    }

    @Test
    @DisplayName("stale marks read without marking acted; holds and shelters are found the same way")
    void staleOutcomeAndOtherFields() {
        UUID reservation = UUID.randomUUID();
        UUID shelter = UUID.randomUUID();
        UUID hold = send(coordinator, "HOLD_CANCELLED_SHELTER_DEACTIVATED", "ACTION_REQUIRED", payload("reservationId", reservation));
        UUID deactivated = send(coordinator, "SHELTER_DEACTIVATED", "CRITICAL", payload("shelterId", shelter));

        assertThat(mark(authHelper.coordinatorHeaders(),
                "{\"field\":\"reservationId\",\"value\":\"" + reservation + "\",\"outcome\":\"stale\"}")
                .getBody().get("ids")).containsExactly(hold.toString());
        assertThat(readAt(hold)).isNotNull();
        assertThat(actedAt(hold)).isNull();

        // outcome defaults to acted
        assertThat(mark(authHelper.coordinatorHeaders(),
                "{\"field\":\"shelterId\",\"value\":\"" + shelter + "\"}")
                .getBody().get("ids")).containsExactly(deactivated.toString());
        assertThat(actedAt(deactivated)).isNotNull();
    }

    @Test
    @DisplayName("an unknown field or outcome, or a value that is not an id, is refused with 400")
    void refusesBadRequests() {
        UUID referral = UUID.randomUUID();
        UUID row = send(coordinator, "referral.requested", "ACTION_REQUIRED", payload("referralId", referral));
        for (String body : List.of(
                "{\"field\":\"type\",\"value\":\"" + referral + "\"}",
                "{\"field\":\"referralId\",\"value\":\"" + referral + "\",\"outcome\":\"deleted\"}",
                "{\"field\":\"referralId\",\"value\":\"%\"}",
                "{\"field\":\"referralId\"}")) {
            ResponseEntity<String> response = restTemplate.exchange("/api/v1/notifications/mark", HttpMethod.POST,
                    new HttpEntity<>(body, json(authHelper.coordinatorHeaders())), String.class);
            assertThat(response.getStatusCode().value()).as(body).isEqualTo(400);
        }
        assertThat(readAt(row)).isNull();
    }

    @Test
    @DisplayName("without a sign-in the call is refused")
    void requiresSignIn() {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/notifications/mark", HttpMethod.POST,
                new HttpEntity<>("{\"field\":\"referralId\",\"value\":\"" + UUID.randomUUID() + "\"}", json(new HttpHeaders())),
                String.class);
        assertThat(response.getStatusCode().value()).isEqualTo(401);
    }

    private ResponseEntity<Map<String, List<String>>> mark(HttpHeaders headers, String body) {
        return restTemplate.exchange("/api/v1/notifications/mark", HttpMethod.POST,
                new HttpEntity<>(body, json(headers)), new ParameterizedTypeReference<>() {});
    }

    private static HttpHeaders json(HttpHeaders headers) {
        HttpHeaders copy = new HttpHeaders();
        copy.addAll(headers);
        copy.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        return copy;
    }

    private UUID send(User to, String type, String severity, String payload) {
        Notification n = TenantContext.callWithContext(authHelper.getTestTenantId(), false,
                () -> notifications.send(to.getId(), type, severity, payload));
        return n.getId();
    }

    private static String payload(String field, UUID value) {
        return "{\"" + field + "\":\"" + value + "\"}";
    }

    private java.sql.Timestamp actedAt(UUID id) {
        return jdbc.queryForObject("SELECT acted_at FROM notification WHERE id = ?", java.sql.Timestamp.class, id);
    }

    private java.sql.Timestamp readAt(UUID id) {
        return jdbc.queryForObject("SELECT read_at FROM notification WHERE id = ?", java.sql.Timestamp.class, id);
    }
}
