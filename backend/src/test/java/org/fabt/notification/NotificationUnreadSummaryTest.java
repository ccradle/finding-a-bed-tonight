package org.fabt.notification;

import java.util.Map;
import java.util.UUID;

import tools.jackson.databind.ObjectMapper;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.notification.service.NotificationPersistenceService;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * GET /api/v1/notifications/count reports on every unread notification, not on a page (#307).
 * The critical banner read its numbers from the first page of 20, so more than 20 newer
 * CRITICAL rows of another type hid the escalation link.
 */
class NotificationUnreadSummaryTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private NotificationPersistenceService notificationPersistenceService;
    @Autowired private JdbcTemplate jdbcTemplate;

    private final ObjectMapper objectMapper = new ObjectMapper();
    private User coordinator;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        coordinator = authHelper.setupCoordinatorUser();
        jdbcTemplate.update("DELETE FROM notification WHERE recipient_id = ?", coordinator.getId());
    }

    private void send(String type, String severity, String payload) {
        TenantContext.runWithContext(authHelper.getTestTenantId(), false, () ->
                notificationPersistenceService.send(coordinator.getId(), type, severity, payload));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> count() throws Exception {
        ResponseEntity<String> resp = restTemplate.exchange("/api/v1/notifications/count", HttpMethod.GET,
                new HttpEntity<>(authHelper.coordinatorHeaders()), String.class);
        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.OK);
        return objectMapper.readValue(resp.getBody(), Map.class);
    }

    @Test
    @DisplayName("Escalations older than 25 newer CRITICAL rows of another type are still counted")
    void escalationsBehindTheFirstPageAreCounted() throws Exception {
        String oldest = UUID.randomUUID().toString();
        String newer = UUID.randomUUID().toString();
        send("escalation.2h", "CRITICAL", "{\"referralId\": \"" + oldest + "\"}");
        send("escalation.2h", "CRITICAL", "{\"referralId\": \"" + newer + "\"}");
        // make the two escalations clearly the oldest rows
        jdbcTemplate.update("UPDATE notification SET created_at = created_at - interval '2 days' "
                + "WHERE recipient_id = ? AND payload ->> 'referralId' = ?", coordinator.getId(), oldest);
        jdbcTemplate.update("UPDATE notification SET created_at = created_at - interval '1 day' "
                + "WHERE recipient_id = ? AND payload ->> 'referralId' = ?", coordinator.getId(), newer);
        for (int i = 0; i < 25; i++) {
            send("SHELTER_DEACTIVATED", "CRITICAL", "{\"index\": " + i + "}");
        }
        send("reservation.expired", "ACTION_REQUIRED", "{}");
        send("test.info", "INFO", "{}");

        // the defect's precondition: the first page holds no escalation at all
        ResponseEntity<String> page = restTemplate.exchange("/api/v1/notifications?unread=true&page=0&size=20",
                HttpMethod.GET, new HttpEntity<>(authHelper.coordinatorHeaders()), String.class);
        assertThat(page.getBody()).doesNotContain("escalation.2h");

        Map<String, Object> c = count();
        assertThat(c.get("unread")).isEqualTo(29);
        assertThat(c.get("critical")).isEqualTo(27);
        assertThat(c.get("criticalEscalations")).isEqualTo(2);
        assertThat(c.get("oldestEscalationReferralId")).isEqualTo(oldest);
    }

    @Test
    @DisplayName("Read escalations drop out; no escalation gives zero and a null referral")
    void readRowsAreNotCounted() throws Exception {
        send("escalation.2h", "CRITICAL", "{\"referralId\": \"" + UUID.randomUUID() + "\"}");
        send("SHELTER_DEACTIVATED", "CRITICAL", "{}");
        jdbcTemplate.update("UPDATE notification SET read_at = NOW() WHERE recipient_id = ? AND type = 'escalation.2h'",
                coordinator.getId());

        Map<String, Object> c = count();
        assertThat(c.get("unread")).isEqualTo(1);
        assertThat(c.get("critical")).isEqualTo(1);
        assertThat(c.get("criticalEscalations")).isEqualTo(0);
        // null fields are left out of the JSON (the application's Jackson setting)
        assertThat(c.get("oldestEscalationReferralId")).isNull();
    }

    @Test
    @DisplayName("Another user's escalations are never counted")
    void otherUsersRowsAreNotCounted() throws Exception {
        User other = authHelper.setupOutreachWorkerUser();
        jdbcTemplate.update("DELETE FROM notification WHERE recipient_id = ?", other.getId());
        TenantContext.runWithContext(authHelper.getTestTenantId(), false, () ->
                notificationPersistenceService.send(other.getId(), "escalation.2h", "CRITICAL",
                        "{\"referralId\": \"" + UUID.randomUUID() + "\"}"));

        Map<String, Object> c = count();
        assertThat(c.get("critical")).isEqualTo(0);
        assertThat(c.get("criticalEscalations")).isEqualTo(0);
        assertThat(c.get("oldestEscalationReferralId")).isNull();
    }
}
