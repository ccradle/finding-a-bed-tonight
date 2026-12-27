package org.fabt.notification;

import java.util.Map;
import java.util.UUID;

import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.notification.service.NotificationService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import static org.assertj.core.api.Assertions.assertThat;

class SseStabilityTest extends BaseIntegrationTest {

    @Autowired
    private TestAuthHelper authHelper;

    @Autowired
    private MeterRegistry meterRegistry;

    @Autowired
    private NotificationService notificationService;

    @AfterEach
    void cleanup() {
        notificationService.completeAll();
    }

    @Test
    @DisplayName("SSE emitter created with no timeout (-1L) registers successfully")
    void test_sseEmitter_registers() {
        UUID userId = UUID.randomUUID();
        UUID tenantId = authHelper.getTestTenantId();

        SseEmitter emitter = notificationService.register(
                userId, tenantId, new String[]{"OUTREACH_WORKER"}, false, null);
        assertThat(emitter).isNotNull();
    }

    @Test
    @DisplayName("#404: a second stream for the same user leaves the first open")
    void test_secondStream_keepsTheFirst() {
        UUID userId = UUID.randomUUID();
        UUID tenantId = authHelper.getTestTenantId();

        SseEmitter emitter1 = notificationService.register(
                userId, tenantId, new String[]{"OUTREACH_WORKER"}, false, null);
        SseEmitter emitter2 = notificationService.register(
                userId, tenantId, new String[]{"OUTREACH_WORKER"}, false, null);

        assertThat(emitter1).isNotSameAs(emitter2);
        assertThat(notificationService.streamsOf(userId))
                .extracting(NotificationService.EmitterEntry::emitter)
                .containsExactly(emitter1, emitter2);
    }

    @Test
    @DisplayName("#404: one stream over the limit closes that user's oldest, and nobody else's")
    void test_overTheLimit_closesTheOldest() {
        UUID userId = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        UUID tenantId = authHelper.getTestTenantId();
        String[] roles = {"OUTREACH_WORKER"};
        double before = meterRegistry.find("fabt.sse.connections.active").gauge().value();

        SseEmitter othersStream = notificationService.register(other, tenantId, roles, false, null);
        SseEmitter first = notificationService.register(userId, tenantId, roles, false, null);
        for (int i = 1; i < NotificationService.MAX_STREAMS_PER_USER; i++) {
            notificationService.register(userId, tenantId, roles, false, null);
        }
        assertThat(notificationService.streamsOf(userId)).hasSize(NotificationService.MAX_STREAMS_PER_USER);

        SseEmitter newest = notificationService.register(userId, tenantId, roles, false, null);

        assertThat(notificationService.streamsOf(userId))
                .hasSize(NotificationService.MAX_STREAMS_PER_USER)
                .extracting(NotificationService.EmitterEntry::emitter)
                .doesNotContain(first)
                .endsWith(newest);
        assertThat(notificationService.streamsOf(other))
                .extracting(NotificationService.EmitterEntry::emitter).containsExactly(othersStream);
        assertThat(meterRegistry.find("fabt.sse.connections.active").gauge().value())
                .isEqualTo(before + NotificationService.MAX_STREAMS_PER_USER + 1);
    }

    @Test
    @DisplayName("#404: closing a user's streams closes all of them")
    void test_completeEmitter_closesEveryStreamOfTheUser() {
        UUID userId = UUID.randomUUID();
        UUID tenantId = authHelper.getTestTenantId();
        notificationService.register(userId, tenantId, new String[]{"COORDINATOR"}, true, null);
        notificationService.register(userId, tenantId, new String[]{"COORDINATOR"}, true, null);

        notificationService.completeEmitter(userId);

        assertThat(notificationService.streamsOf(userId)).isEmpty();
    }

    @Test
    @DisplayName("#404: removing a person's DV access closes the streams they opened with it")
    void test_accessChange_closesTheUsersStreams() {
        authHelper.setupAdminUser();
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        org.fabt.auth.domain.User user = authHelper.setupUserWithDvAccess(
                "stream-" + suffix + "@test.fabt.org", "Stream User", new String[]{"COORDINATOR"});
        UUID tenantId = authHelper.getTestTenantId();
        notificationService.register(user.getId(), tenantId, new String[]{"COORDINATOR"}, true, null);
        notificationService.register(user.getId(), tenantId, new String[]{"COORDINATOR"}, true, null);

        // A change that leaves access alone leaves the streams alone.
        org.springframework.http.ResponseEntity<String> rename = restTemplate.exchange(
                "/api/v1/users/" + user.getId(), org.springframework.http.HttpMethod.PUT,
                new org.springframework.http.HttpEntity<>("{\"displayName\":\"Stream User 2\"}", authHelper.adminHeaders()),
                String.class);
        assertThat(rename.getStatusCode().is2xxSuccessful()).as(rename.getBody()).isTrue();
        assertThat(notificationService.streamsOf(user.getId())).hasSize(2);

        org.springframework.http.ResponseEntity<String> revoke = restTemplate.exchange(
                "/api/v1/users/" + user.getId(), org.springframework.http.HttpMethod.PUT,
                new org.springframework.http.HttpEntity<>("{\"dvAccess\":false}", authHelper.adminHeaders()),
                String.class);
        assertThat(revoke.getStatusCode().is2xxSuccessful()).as(revoke.getBody()).isTrue();
        assertThat(notificationService.streamsOf(user.getId()))
                .as("a stream keeps the access it was opened with, so it must end with that access")
                .isEmpty();
    }

    @Test
    @DisplayName("Last-Event-ID with unknown ID sends refresh (no crash)")
    void test_lastEventId_unknownId_sendsRefresh() {
        UUID userId = UUID.randomUUID();
        UUID tenantId = authHelper.getTestTenantId();

        // Register with a lastEventId that doesn't exist in the buffer
        SseEmitter emitter = notificationService.register(
                userId, tenantId, new String[]{"OUTREACH_WORKER"}, false, 999999L);
        assertThat(emitter).isNotNull();
    }

    @Test
    @DisplayName("SSE metrics are registered and accessible")
    void test_metrics_registered() {
        assertThat(meterRegistry.find("fabt.sse.connections.active").gauge()).isNotNull();
        assertThat(meterRegistry.find("sse.send.failures.total").counter()).isNotNull();
        assertThat(meterRegistry.find("sse.event.delivery.duration").timer()).isNotNull();
    }

    /**
     * Regression guard for the SseCatchupDeliversUnreadNotifications flake.
     *
     * <p>Pre-fix shape of the bug: each {@code register()} captured a {@code Runnable
     * cleanup} closure that called {@code emitters.remove(userId)} (by KEY only). When
     * a user reconnected, the previous emitter's {@code complete()} scheduled its
     * onCompletion callback to fire async via Spring's DeferredResult lifecycle. If
     * the new {@code register()} put a new entry under the same key BEFORE that stale
     * callback fired, the callback would still {@code remove(userId)} — evicting the
     * newer entry. The next {@code pushNotification(userId, ...)} then silently
     * no-op'd (entry == null path), the catch-up never delivered, and the latch in
     * {@code SseNotificationIntegrationTest.sseCatchupDeliversUnreadNotifications}
     * timed out at exactly 5.020s.
     *
     * <p>The fix routes all three lifecycle callbacks through
     * {@link NotificationService#removeEmitterIfMatches(UUID, NotificationService.EmitterEntry)},
     * which uses {@code ConcurrentHashMap.remove(key, value)}. This test invokes the
     * stale-callback path directly — no async timing required.
     */
    @Test
    @DisplayName("A lifecycle callback removes its own stream and no other (GH SSE flake fix)")
    void test_staleCleanupCallback_doesNotEvictNewerEmitter() {
        UUID userId = UUID.randomUUID();
        UUID tenantId = authHelper.getTestTenantId();
        String[] roles = new String[]{"COORDINATOR"};

        // Two streams for the same user
        notificationService.register(userId, tenantId, roles, false, null);
        notificationService.register(userId, tenantId, roles, false, null);
        NotificationService.EmitterEntry entry1 = notificationService.streamsOf(userId).get(0);
        NotificationService.EmitterEntry entry2 = notificationService.streamsOf(userId).get(1);
        assertThat(entry2).isNotEqualTo(entry1);

        // entry1's lifecycle callback fires: it removes entry1 and only entry1.
        assertThat(notificationService.removeEmitterIfMatches(userId, entry1)).isTrue();
        assertThat(notificationService.streamsOf(userId)).containsExactly(entry2);

        // A second callback for the same stream (onCompletion after onError) does nothing.
        assertThat(notificationService.removeEmitterIfMatches(userId, entry1))
                .as("a late callback for a stream that is gone must not remove another").isFalse();
        assertThat(notificationService.streamsOf(userId)).containsExactly(entry2);

        assertThat(notificationService.removeEmitterIfMatches(userId, entry2)).isTrue();
        assertThat(notificationService.streamsOf(userId)).isEmpty();
    }

    // ------------------------------------------------------------------
    // Issue #219 — a disconnected SSE client is routine: complete() (not
    // completeWithError, which dispatches the exception into the error advice),
    // no WARN/ERROR line, emitter evicted, failure counter incremented.
    // ------------------------------------------------------------------
    @Test
    @DisplayName("#219: heartbeat to a disconnected client completes the emitter quietly (no ERROR, no completeWithError)")
    @SuppressWarnings("unchecked")
    void heartbeatToDisconnectedClient_isQuiet() throws Exception {
        ch.qos.logback.classic.Logger svcLogger =
                (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(NotificationService.class);
        ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> captured =
                new ch.qos.logback.core.read.ListAppender<>();
        captured.start();
        svcLogger.addAppender(captured);
        SseEmitter dead = org.mockito.Mockito.mock(SseEmitter.class);
        org.mockito.Mockito.doThrow(new org.springframework.web.context.request.async.AsyncRequestNotUsableException(
                        "ServletResponse failed to flushBuffer: Broken pipe"))
                .when(dead).send(org.mockito.ArgumentMatchers.any(SseEmitter.SseEventBuilder.class));
        UUID userId = UUID.randomUUID();
        Map<UUID, java.util.List<NotificationService.EmitterEntry>> emitters =
                (Map<UUID, java.util.List<NotificationService.EmitterEntry>>) ReflectionTestUtils.getField(notificationService, "emitters");
        java.util.concurrent.atomic.AtomicInteger active =
                (java.util.concurrent.atomic.AtomicInteger) ReflectionTestUtils.getField(notificationService, "activeConnections");
        emitters.put(userId, java.util.List.of(new NotificationService.EmitterEntry(dead, userId, authHelper.getTestTenantId(),
                new String[]{"OUTREACH_WORKER"}, false, 1L)));
        active.incrementAndGet();
        double failuresBefore = meterRegistry.find("sse.send.failures.total").counters().stream()
                .mapToDouble(io.micrometer.core.instrument.Counter::count).sum();
        try {
            notificationService.sendHeartbeat();

            assertThat(emitters).doesNotContainKey(userId);
            org.mockito.Mockito.verify(dead).complete();
            org.mockito.Mockito.verify(dead, org.mockito.Mockito.never()).completeWithError(org.mockito.ArgumentMatchers.any());
            double failuresAfter = meterRegistry.find("sse.send.failures.total").counters().stream()
                    .mapToDouble(io.micrometer.core.instrument.Counter::count).sum();
            assertThat(failuresAfter).isGreaterThan(failuresBefore);
            assertThat(captured.list.stream().filter(e -> e.getLevel().isGreaterOrEqual(ch.qos.logback.classic.Level.WARN)).toList())
                    .as("a client going away must not log at WARN or ERROR")
                    .isEmpty();
            assertThat(captured.list.stream().anyMatch(e -> e.getFormattedMessage().contains("client disconnected")))
                    .as("the INFO line names the cause").isTrue();
        } finally {
            svcLogger.detachAppender(captured);
        }
    }
}
