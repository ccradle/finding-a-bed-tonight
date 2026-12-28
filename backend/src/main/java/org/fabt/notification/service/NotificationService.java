package org.fabt.notification.service;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
// ObservabilityMetrics import removed — tenantTag() moved to TenantContext (shared.web)
import org.fabt.shared.event.DomainEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import jakarta.annotation.PreDestroy;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Manages SSE connections and dispatches domain events to connected clients.
 * A user may hold several streams at once (two windows, a phone and a computer), up to
 * {@link #MAX_STREAMS_PER_USER}; opening one more closes that user's oldest. Each stream carries
 * the access details of the sign-in that opened it, and every event is checked against them.
 *
 * Spring #33421: onCompletion/onTimeout/onError callbacks registered to prevent deadlock.
 * No server-side timeout (-1L) — dead connections detected by 20-second heartbeat failures.
 */
@Service
public class NotificationService {

    private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
    private static final long EMITTER_TIMEOUT_MS = -1L; // No timeout — dead connections detected by heartbeat failure

    private static final int MAX_BUFFER_SIZE = 100;
    private static final long MAX_BUFFER_AGE_MS = 5 * 60 * 1000L; // 5 minutes

    /** The most streams one user may hold. One more closes that user's oldest. */
    public static final int MAX_STREAMS_PER_USER = 10;

    /** Each user's open streams, oldest first. The lists are immutable and replaced whole. */
    private final ConcurrentHashMap<UUID, List<EmitterEntry>> emitters = new ConcurrentHashMap<>();
    private final AtomicLong connectionCounter = new AtomicLong(0);
    private final ConcurrentLinkedDeque<BufferedEvent> eventBuffer = new ConcurrentLinkedDeque<>();
    private final AtomicInteger activeConnections = new AtomicInteger(0);
    private final AtomicLong eventIdCounter = new AtomicLong(0);
    private final MeterRegistry meterRegistry;
    // D16: SSE send-failure counter changed from constructor-cached to
    // on-the-fly to support per-tenant tagging. Micrometer deduplicates
    // by name+tags, so the register() call is a HashMap lookup, not a
    // new counter each time.
    private final Timer eventDeliveryTimer;

    /**
     * Buffered event for Last-Event-ID replay. Stored once per event, with the rule that decided
     * who received it live. Replay applies the same rule to the person reconnecting, so it can
     * neither widen who sees an event nor lose one that arrived while they were away.
     */
    public record BufferedEvent(long id, String eventType, Object data, UUID tenantId,
                                Predicate<EmitterEntry> audience, Instant timestamp) {}

    public NotificationService(MeterRegistry meterRegistry) {
        this.meterRegistry = meterRegistry;
        meterRegistry.gauge("fabt.sse.connections.active", activeConnections);
        // Seed the counter so it's visible in metrics registries at startup
        // (SseStabilityTest asserts it exists). Per-tenant variants are created
        // on-the-fly when sseSendFailures() is called with a real TenantContext.
        Counter.builder("sse.send.failures.total")
                .description("SSE send failures (dead connection detection)")
                .tag("tenant_id", "system")
                .register(meterRegistry);
        this.eventDeliveryTimer = Timer.builder("sse.event.delivery.duration")
                .description("Time to deliver an event to all connected clients")
                .publishPercentiles(0.5, 0.95, 0.99)
                .register(meterRegistry);
    }

    /**
     * Metadata stored alongside each emitter for event filtering.
     */
    public record EmitterEntry(
            SseEmitter emitter,
            UUID userId,
            UUID tenantId,
            String[] roles,
            boolean dvAccess,
            long connectionId
    ) {}

    /** Adds a stream and returns the streams of that user it pushed over the limit. */
    private List<EmitterEntry> add(EmitterEntry entry) {
        List<EmitterEntry> evicted = new ArrayList<>();
        emitters.compute(entry.userId(), (id, current) -> {
            List<EmitterEntry> next = new ArrayList<>(current == null ? List.of() : current);
            next.add(entry);
            while (next.size() > MAX_STREAMS_PER_USER) {
                evicted.add(next.remove(0));
            }
            return List.copyOf(next);
        });
        activeConnections.addAndGet(1 - evicted.size());
        return evicted;
    }

    /** Removes one stream. False when it was already gone, so a second caller does nothing. */
    private boolean remove(EmitterEntry entry) {
        boolean[] removed = {false};
        emitters.computeIfPresent(entry.userId(), (id, current) -> {
            if (!current.contains(entry)) return current;
            removed[0] = true;
            List<EmitterEntry> next = current.stream().filter(e -> !e.equals(entry)).toList();
            return next.isEmpty() ? null : next;
        });
        if (removed[0]) activeConnections.decrementAndGet();
        return removed[0];
    }

    /** The open streams of one user, oldest first. */
    public List<EmitterEntry> streamsOf(UUID userId) {
        return emitters.getOrDefault(userId, List.of());
    }

    private List<EmitterEntry> allStreams() {
        return emitters.values().stream().flatMap(List::stream).toList();
    }

    /**
     * Register a new SSE connection for an authenticated user.
     * @param lastEventId if present, replay missed events from buffer after this ID
     */
    public SseEmitter register(UUID userId, UUID tenantId, String[] roles, boolean dvAccess, Long lastEventId) {
        SseEmitter emitter = new SseEmitter(EMITTER_TIMEOUT_MS);
        EmitterEntry myEntry = new EmitterEntry(emitter, userId, tenantId, roles, dvAccess,
                connectionCounter.incrementAndGet());

        // Spring #33421/#33340: register all three callbacks to prevent deadlock and
        // leaks. Each callback removes its own stream and no other, so a callback that
        // fires late (after the same user has opened another stream) cannot evict the
        // newer one. That was the root cause of the SseCatchupDeliversUnreadNotifications
        // flake.
        emitter.onCompletion(() -> removeEmitterIfMatches(userId, myEntry));
        emitter.onTimeout(() -> {
            log.warn("SSE emitter timed out for user {}", userId);
            removeEmitterIfMatches(userId, myEntry);
        });
        emitter.onError(e -> {
            log.warn("SSE emitter error for user {}: {}", userId, e.getClass().getSimpleName());
            removeEmitterIfMatches(userId, myEntry);
        });

        for (EmitterEntry oldest : add(myEntry)) {
            // Tell the page it was replaced, so it waits longer before reconnecting and a
            // person with more windows than the limit does not have them close each other
            // every few seconds. No id: the page's place in the stream stays where it was.
            try {
                oldest.emitter().send(SseEmitter.event().name("replaced").data("{}"));
            } catch (IOException | IllegalStateException e) {
                log.debug("Could not tell the oldest stream of user {} it was replaced", userId);
            }
            try { oldest.emitter().complete(); } catch (Exception ignored) { /* already completed */ }
            log.debug("User {} is over {} streams; closed the oldest", userId, MAX_STREAMS_PER_USER);
        }

        // Send initial connection event with retry field and monotonic id
        try {
            emitter.send(SseEmitter.event()
                    .id(String.valueOf(eventIdCounter.incrementAndGet()))
                    .name("connected")
                    .data("{\"heartbeatInterval\":20000}")
                    .reconnectTime(5000));
        } catch (IOException e) {
            log.debug("Failed to send initial connection event to user {}", userId);
        }

        // Replay missed events if client reconnects with Last-Event-ID
        if (lastEventId != null) {
            replayFromBuffer(myEntry, lastEventId);
        }

        log.debug("SSE emitter registered for user {} (tenant {})", userId, tenantId);
        return emitter;
    }

    /**
     * Removes one stream of {@code userId}, and only that one. Idempotent: if several lifecycle
     * callbacks (onCompletion + onTimeout + onError) fire for the same stream, only the first
     * changes the active-connections gauge.
     *
     * <p>Public for {@link org.fabt.notification.SseStabilityTest} (sibling package). Production
     * code reaches this only via the lifecycle callbacks wired in {@link #register}.</p>
     */
    public boolean removeEmitterIfMatches(UUID userId, EmitterEntry expectedEntry) {
        if (remove(expectedEntry)) {
            log.debug("SSE emitter removed for user {}", userId);
            return true;
        }
        log.debug("SSE cleanup for user {} ignored — that stream is already gone", userId);
        return false;
    }

    /**
     * Closes every stream of one user. Used when the user is deactivated or their roles or DV
     * access change: a stream keeps the access details it was opened with, so it must not
     * outlive them. The page reconnects with its current sign-in, if that is still valid.
     */
    public void completeEmitter(UUID userId) {
        for (EmitterEntry entry : streamsOf(userId)) {
            if (!remove(entry)) continue;
            try {
                entry.emitter().complete();
                log.debug("SSE emitter completed for user {}", userId);
            } catch (Exception e) {
                log.debug("Error completing emitter for user {}: {}", userId, e.getMessage());
            }
        }
    }

    /**
     * {@link #completeEmitter} once the current transaction has committed, or at once when there
     * is none. Closing earlier would let a page reconnect with a sign-in that is about to end.
     */
    public void completeEmitterAfterCommit(UUID userId) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            completeEmitter(userId);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                completeEmitter(userId);
            }
        });
    }

    /**
     * Complete all active emitters. Called on graceful shutdown to trigger immediate
     * client reconnection to a healthy node, and during test cleanup.
     */
    @PreDestroy
    public void completeAll() {
        // Remove from map FIRST, then complete — prevents heartbeat scheduler
        // from seeing completed emitters during the cleanup window
        var snapshot = allStreams();
        int count = snapshot.size();
        emitters.clear();
        activeConnections.set(0);
        if (count > 0) {
            log.info("Closing {} SSE connections for graceful shutdown", count);
        }
        for (var entry : snapshot) {
            try {
                entry.emitter().complete();
            } catch (Exception e) {
                log.debug("Error completing emitter for user {}: {}", entry.userId(), e.getMessage());
            }
        }
    }

    /**
     * Listens to all DomainEvents published via SpringEventBus and dispatches
     * to relevant connected SSE clients based on event type, tenant, and role.
     */
    @EventListener
    public void onDomainEvent(DomainEvent event) {
        switch (event.type()) {
            case "dv-referral.responded" -> notifyReferralResponse(event);
            case "dv-referral.requested" -> notifyReferralRequest(event);
            case "dv-referral.expired" -> notifyReferralExpired(event);
            case "availability.updated" -> notifyAvailabilityUpdate(event);

            // coc-admin-escalation Session 3-5 (war room round 8 fix): the four
            // admin-queue events were emitted by ReferralTokenService and
            // EscalationPolicyController but had no consumer here, so they
            // were silently dropped. The frontend `useNotifications` hook
            // already has cases ready to receive them — once relayed, the
            // admin queue UI gets real-time updates.
            case "referral.claimed" -> notifyAdminQueueEvent("referral.claimed", event);
            case "referral.released" -> notifyAdminQueueEvent("referral.released", event);
            case "referral.queue-changed" -> notifyAdminQueueEvent("referral.queue-changed", event);
            case "referral.policy-updated" -> notifyAdminQueueEvent("referral.policy-updated", event);

            default -> { /* Other events not pushed via SSE */ }
        }
    }

    /**
     * Send heartbeat as a named event (not a comment) every 20 seconds.
     * Named events advance Last-Event-ID for accurate reconnect replay.
     * Also detects dead connections — IOException triggers immediate cleanup.
     * Per-emitter try-catch: one stuck emitter cannot block heartbeats to others.
     */
    @Scheduled(fixedRate = 20_000)
    public void sendHeartbeat() {
        for (EmitterEntry entry : allStreams()) {
            UUID userId = entry.userId();
            try {
                entry.emitter().send(SseEmitter.event()
                        .id(String.valueOf(eventIdCounter.incrementAndGet()))
                        .name("heartbeat")
                        .data("{}"));
            } catch (IOException e) {
                sseSendFailures().increment();
                // A failed write means the client is gone (AsyncRequestNotUsableException / broken
                // pipe). That is routine, not a fault: INFO, and complete() rather than
                // completeWithError() so Spring does not dispatch the exception back through the
                // DispatcherServlet into the error advice (issue #219).
                log.info("Heartbeat write failed for user {}: {} — client disconnected, removing emitter",
                        userId, e.getClass().getSimpleName());
                // Remove from map FIRST to prevent onError callback race (Design D1)
                remove(entry);
                try { entry.emitter().complete(); } catch (Exception ignored) { /* already completed */ }
            } catch (IllegalStateException e) {
                sseSendFailures().increment();
                log.warn("Heartbeat skipped for user {} (emitter already completed): {}", userId, e.getMessage());
                remove(entry);
            }
        }
    }

    /**
     * dv-referral.responded → only the person who created the referral.
     * Payload: referralId, status, shelterPhone (if accepted), rejectionReason (if rejected).
     * DV safety: NEVER include shelter name or address.
     */
    private void notifyReferralResponse(DomainEvent event) {
        UUID tenantId = event.tenantId();
        Map<String, Object> payload = event.payload();
        String tokenId = (String) payload.get("token_id");
        String status = (String) payload.get("status");

        // Build SSE payload — DV safety: only status + phone (if accepted)
        Map<String, Object> ssePayload = new java.util.LinkedHashMap<>();
        ssePayload.put("referralId", tokenId);
        ssePayload.put("status", status);

        // Note: shelter phone is not in the domain event payload.
        // The client will fetch updated referral list via REST for full details.

        // Only the person who made the referral, and only while they have DV access.
        // An event that does not say who that is goes to nobody.
        Object referrer = payload.get("referring_user_id");
        sendToAudience("dv-referral.responded", ssePayload, tenantId,
                entry -> entry.dvAccess() && entry.userId().toString().equals(referrer));
    }

    /**
     * dv-referral.requested → the shelter's coordinators (the CoC admins when it has none).
     * Payload: referralId, urgency, populationType (no client PII).
     */
    private void notifyReferralRequest(DomainEvent event) {
        UUID tenantId = event.tenantId();
        Map<String, Object> payload = event.payload();

        Map<String, Object> ssePayload = new java.util.LinkedHashMap<>();
        ssePayload.put("referralId", payload.get("token_id"));
        ssePayload.put("urgency", payload.get("urgency"));

        // Only the people chosen when the referral was created; nobody when the event names none.
        List<UUID> responders = NotificationEventListener.responderIds(payload);
        sendToAudience("dv-referral.requested", ssePayload, tenantId,
                entry -> entry.dvAccess() && responders != null && responders.contains(entry.userId()));
    }

    /**
     * dv-referral.expired → coordinators with DV access in same tenant.
     * Payload: list of expired token IDs (no client PII).
     */
    private void notifyReferralExpired(DomainEvent event) {
        UUID tenantId = event.tenantId();
        Map<String, Object> payload = event.payload();

        Map<String, Object> ssePayload = new java.util.LinkedHashMap<>();
        ssePayload.put("tokenIds", payload.get("token_ids"));

        sendToAudience("dv-referral.expired", ssePayload, tenantId,
                entry -> entry.dvAccess() && hasRole(entry.roles(), "COORDINATOR"));
    }

    /**
     * Shared fan-out for the four admin-queue event types (T-44 SSE chain,
     * coc-admin-escalation Session 3-5):
     * <ul>
     *   <li>{@code referral.claimed} — admin claimed a referral</li>
     *   <li>{@code referral.released} — manual or auto-release</li>
     *   <li>{@code referral.queue-changed} — accept/reject/expire/reassign</li>
     *   <li>{@code referral.policy-updated} — escalation policy PATCHed</li>
     * </ul>
     *
     * <p><b>Recipients:</b> all CoC admins (and platform admins) in the tenant
     * with {@code dvAccess=true}. The four events all serve the admin queue
     * surface; non-admin users have no UI for them.</p>
     *
     * <p><b>Payload:</b> forwarded verbatim from the source DomainEvent. The
     * frontend's {@code useDvEscalationQueue} hook does not inspect payload
     * fields — on any of these events it just schedules a debounced REST
     * refetch — so payload reshape is unnecessary.</p>
     *
     * <p>Replay after a reconnect applies the same rule.</p>
     */
    private void notifyAdminQueueEvent(String eventType, DomainEvent event) {
        UUID tenantId = event.tenantId();
        Map<String, Object> ssePayload = event.payload();

        sendToAudience(eventType, ssePayload, tenantId, entry -> entry.dvAccess()
                && (hasRole(entry.roles(), "COC_ADMIN") || hasRole(entry.roles(), "PLATFORM_ADMIN")));
    }

    /**
     * availability.updated → all authenticated users in same tenant; for a DV shelter,
     * only those with DV access, live and on replay.
     */
    private void notifyAvailabilityUpdate(DomainEvent event) {
        UUID tenantId = event.tenantId();
        Map<String, Object> payload = event.payload();

        Map<String, Object> ssePayload = new java.util.LinkedHashMap<>();
        ssePayload.put("shelterId", payload.get("shelter_id"));
        ssePayload.put("shelterName", payload.get("shelter_name"));
        ssePayload.put("populationType", payload.get("population_type"));
        ssePayload.put("bedsAvailable", payload.get("beds_available"));
        ssePayload.put("bedsAvailablePrevious", payload.get("beds_available_previous"));

        boolean requiresDvAccess = event.requiresDvAccess();
        sendToAudience("availability.updated", ssePayload, tenantId, entry -> !requiresDvAccess || entry.dvAccess());
    }

    /**
     * Replay events from the buffer that the client missed (after lastEventId),
     * filtered by tenant and role. If lastEventId is not found in buffer, send a
     * 'refresh' event type so the client does a single bulk refetch.
     */
    private void replayFromBuffer(EmitterEntry entry, long lastEventId) {
        SseEmitter emitter = entry.emitter();
        // Find events after lastEventId
        List<BufferedEvent> missed = new ArrayList<>();
        boolean found = false;
        for (BufferedEvent ev : eventBuffer) {
            if (ev.id() == lastEventId) {
                found = true;
                continue;
            }
            if (found) {
                // The same tenant and audience rule as the live send.
                if (!ev.tenantId().equals(entry.tenantId())) continue;
                if (!ev.audience().test(entry)) continue;
                // Skip heartbeats — client doesn't need them replayed
                if ("heartbeat".equals(ev.eventType())) continue;
                missed.add(ev);
            }
        }

        if (!found) {
            // lastEventId is too stale — send refresh event
            try {
                emitter.send(SseEmitter.event()
                        .id(String.valueOf(eventIdCounter.incrementAndGet()))
                        .name("refresh")
                        .data("{\"reason\":\"event_buffer_expired\"}"));
                meterRegistry.counter("sse.reconnections.total", "type", "stale").increment();
            } catch (IOException e) {
                log.debug("Failed to send refresh event on reconnect");
            }
            return;
        }

        // Replay missed events
        for (BufferedEvent ev : missed) {
            try {
                emitter.send(SseEmitter.event()
                        .id(String.valueOf(ev.id()))
                        .name(ev.eventType())
                        .data(ev.data()));
            } catch (IOException e) {
                log.debug("Failed to replay event {} on reconnect", ev.id());
                break;
            }
        }
        if (!missed.isEmpty()) {
            meterRegistry.counter("sse.reconnections.total", "type", "replayed").increment();
            log.debug("Replayed {} events after lastEventId {}", missed.size(), lastEventId);
        } else {
            meterRegistry.counter("sse.reconnections.total", "type", "no_gap").increment();
        }
    }

    /**
     * Add an event to the replay buffer. Evicts old entries by size and age.
     */
    private void bufferEvent(long id, String eventType, Object data, UUID tenantId, Predicate<EmitterEntry> audience) {
        eventBuffer.addLast(new BufferedEvent(id, eventType, data, tenantId, audience, Instant.now()));
        // Evict by size
        while (eventBuffer.size() > MAX_BUFFER_SIZE) {
            eventBuffer.pollFirst();
        }
        // Evict by age
        Instant cutoff = Instant.now().minusMillis(MAX_BUFFER_AGE_MS);
        while (!eventBuffer.isEmpty() && eventBuffer.peekFirst().timestamp().isBefore(cutoff)) {
            eventBuffer.pollFirst();
        }
    }

    /**
     * Push a persistent notification to a specific user's SSE emitter (Design D5 write-through).
     * Called by NotificationPersistenceService after DB write. Non-fatal if user is not connected.
     */
    public void pushNotification(UUID recipientId, org.fabt.notification.domain.Notification notification) {
        List<EmitterEntry> streams = streamsOf(recipientId);
        if (streams.isEmpty()) {
            return; // User not connected — notification will be delivered via catch-up on next login
        }
        long eventId = eventIdCounter.incrementAndGet();
        Map<String, Object> data = Map.of(
                "notificationId", notification.getId().toString(),
                "type", notification.getType(),
                "severity", notification.getSeverity(),
                "payload", notification.getPayloadValue(),
                "createdAt", notification.getCreatedAt().toString()
        );
        for (EmitterEntry entry : streams) {
            sendEvent(entry, "notification", data, eventId);
        }
    }

    /**
     * Send an event to a specific emitter and buffer it for replay.
     * The eventId is pre-assigned so it's consistent across the buffer and the stream.
     */
    private void sendEvent(EmitterEntry entry, String eventType, Map<String, Object> data, long eventId) {
        eventDeliveryTimer.record(() -> {
            try {
                entry.emitter().send(
                        SseEmitter.event()
                                .id(String.valueOf(eventId))
                                .name(eventType)
                                .data(data)
                );
                eventsSentCounter(eventType).increment();
            } catch (IOException e) {
                sseSendFailures().increment();
                // Client gone mid-event: routine (see sendHeartbeat), complete() not completeWithError() (#219).
                log.info("SSE event write failed for user {}: {} — client disconnected, removing emitter",
                        entry.userId(), e.getClass().getSimpleName());
                // Remove from map FIRST to prevent onError callback race (Design D1)
                remove(entry);
                try { entry.emitter().complete(); } catch (Exception ignored) { /* already completed */ }
            } catch (IllegalStateException e) {
                sseSendFailures().increment();
                log.warn("SSE event skipped for user {} (emitter already completed): {}", entry.userId(), e.getMessage());
                remove(entry);
            }
        });
    }

    /**
     * Sends an event to everyone connected in the tenant whom the audience rule admits, and buffers
     * it once, under one id, with that rule for replay.
     */
    private void sendToAudience(String eventType, Map<String, Object> data, UUID tenantId,
                                Predicate<EmitterEntry> audience) {
        long eventId = eventIdCounter.incrementAndGet();
        bufferEvent(eventId, eventType, data, tenantId, audience);
        for (EmitterEntry entry : allStreams()) {
            if (entry.tenantId().equals(tenantId) && audience.test(entry)) {
                sendEvent(entry, eventType, data, eventId);
            }
        }
    }

    private Counter sseSendFailures() {
        return Counter.builder("sse.send.failures.total")
                .description("SSE send failures (dead connection detection)")
                .tag("tenant_id", org.fabt.shared.web.TenantContext.tenantTag())
                .register(meterRegistry);
    }

    private Counter eventsSentCounter(String eventType) {
        return Counter.builder("fabt.sse.events.sent.count")
                .tag("eventType", eventType)
                .register(meterRegistry);
    }

    private boolean hasRole(String[] roles, String role) {
        if (roles == null) return false;
        for (String r : roles) {
            if (role.equals(r)) return true;
        }
        return false;
    }
}
