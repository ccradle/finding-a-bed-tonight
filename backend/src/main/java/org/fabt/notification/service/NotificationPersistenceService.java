package org.fabt.notification.service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

import org.fabt.notification.domain.Notification;
import org.fabt.notification.repository.NotificationRepository;
import org.fabt.observability.ObservabilityMetrics;
import org.fabt.shared.web.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;

/**
 * Write-through notification service (Design D5).
 * Writes to PostgreSQL AND pushes to SSE emitter in the same method call.
 * If the user is connected, they get real-time SSE. If not, the DB row
 * waits for catch-up on next login.
 */
@Service
public class NotificationPersistenceService {

    private static final Logger log = LoggerFactory.getLogger(NotificationPersistenceService.class);
    private static final int CLEANUP_RETENTION_DAYS = 90;

    private final NotificationRepository notificationRepository;
    private final NotificationService notificationService;
    private final ObservabilityMetrics metrics;

    public NotificationPersistenceService(NotificationRepository notificationRepository,
                                          NotificationService notificationService,
                                          ObservabilityMetrics metrics) {
        this.notificationRepository = notificationRepository;
        this.notificationService = notificationService;
        this.metrics = metrics;
    }

    /**
     * Create a persistent notification and push via SSE if recipient is connected.
     * This is the single entry point for all notification creation.
     *
     * <p>Design D11 (URL-path-sink class): {@code tenantId} is sourced from
     * {@link TenantContext#getTenantId()} internally. Every caller already
     * wraps in {@code TenantContext.runWithContext(tenantId, ...)} before
     * invoking — the parameter was redundant and a D11 shape flag.</p>
     */
    @Transactional
    public Notification send(UUID recipientId, String type, String severity, String payload) {
        UUID tenantId = TenantContext.getTenantId();
        Notification notification = new Notification(tenantId, recipientId, type, severity, payload);
        Notification saved = notificationRepository.save(notification);

        // Push to SSE if user is connected (best-effort, non-blocking)
        try {
            notificationService.pushNotification(recipientId, saved);
        } catch (Exception e) {
            // SSE push failure is non-fatal — notification is persisted in DB.
            // User will receive it via catch-up on next SSE connect.
            log.debug("SSE push failed for notification {} to user {} — will deliver via catch-up",
                    saved.getId(), recipientId, e);
        }

        log.info("Notification created: id={}, type={}, severity={}, recipient={}",
                saved.getId(), type, severity, recipientId);
        return saved;
    }

    /**
     * Send to multiple recipients (e.g., surge activation to all coordinators).
     * Uses batch INSERT (single SQL round-trip) then fans out SSE pushes.
     * Scales to hundreds of recipients without N+1 INSERT overhead.
     *
     * <p><b>SSE push uses a synthetic notification ID</b> (UUID.randomUUID()) because
     * the batch INSERT generates IDs server-side and doesn't return them. The frontend
     * deduplicates by SSE event ID (monotonic counter), not by notification ID, so
     * this is safe. When the user reconnects, catch-up delivers the real DB-generated
     * IDs via {@link #findUnreadForCatchup}.</p>
     */
    @Transactional
    public void sendToAll(List<UUID> recipientIds, String type, String severity, String payload) {
        if (recipientIds.isEmpty()) return;

        // D11: tenantId sourced from TenantContext internally. See send() Javadoc.
        UUID tenantId = TenantContext.getTenantId();

        // Single batch INSERT — O(1) SQL round-trip regardless of recipient count
        UUID[] ids = recipientIds.toArray(UUID[]::new);
        int inserted = notificationRepository.batchInsert(tenantId, ids, type, severity, payload);

        log.info("Batch notification created: type={}, severity={}, recipients={}, inserted={}",
                type, severity, recipientIds.size(), inserted);

        // Fan out SSE pushes to connected recipients (best-effort, non-blocking).
        // Notifications are persisted — disconnected users get them via catch-up.
        for (UUID recipientId : recipientIds) {
            try {
                // Build a lightweight Notification for SSE push (no DB round-trip).
                // Synthetic ID is fine — frontend deduplicates by SSE event ID, not notification ID.
                // The real DB-generated ID will arrive via catch-up if the user reconnects.
                Notification stub = new Notification(tenantId, recipientId, type, severity, payload);
                stub.setId(UUID.randomUUID());
                notificationService.pushNotification(recipientId, stub);
            } catch (Exception e) {
                log.debug("SSE push failed for recipient {} — will deliver via catch-up", recipientId, e);
            }
        }
    }

    /**
     * Fetch unread notifications for SSE catch-up on login.
     * Ordered by severity (CRITICAL first) then most recent.
     */
    @Transactional(readOnly = true)
    public List<Notification> findUnreadForCatchup(UUID recipientId, int limit) {
        return notificationRepository.findUnreadByRecipientId(recipientId, limit, 0);
    }

    @Transactional(readOnly = true)
    public int countUnread(UUID recipientId) {
        return notificationRepository.countUnreadByRecipientId(recipientId);
    }

    /**
     * Unread counts over ALL of a user's unread notifications, not a page of them. The critical
     * banner needs these: a page holds 20 rows, so with more than 20 newer CRITICAL rows of
     * another type the banner under-counted and lost its escalation link (#307).
     */
    @Transactional(readOnly = true)
    public UnreadSummary unreadSummary(UUID recipientId) {
        return new UnreadSummary(
                notificationRepository.countUnreadByRecipientId(recipientId),
                notificationRepository.countUnreadCriticalByRecipientId(recipientId),
                notificationRepository.countUnreadCriticalEscalationsByRecipientId(recipientId),
                notificationRepository.findOldestUnreadEscalationReferralId(recipientId));
    }

    /**
     * @param unread                     every unread notification
     * @param critical                   unread with severity CRITICAL
     * @param criticalEscalations        unread CRITICAL whose type starts with {@code escalation.}
     * @param oldestEscalationReferralId referral of the oldest of those, or null
     */
    public record UnreadSummary(int unread, int critical, int criticalEscalations, String oldestEscalationReferralId) {}

    @Transactional(readOnly = true)
    public List<Notification> findByRecipientId(UUID recipientId, boolean unreadOnly, int limit) {
        return findByRecipientId(recipientId, unreadOnly, limit, 0);
    }

    @Transactional(readOnly = true)
    public List<Notification> findByRecipientId(UUID recipientId, boolean unreadOnly, int limit, int offset) {
        if (unreadOnly) {
            return notificationRepository.findUnreadByRecipientId(recipientId, limit, offset);
        }
        return notificationRepository.findByRecipientId(recipientId, limit, offset);
    }

    @Transactional
    public void markRead(UUID id, UUID recipientId) {
        int updated = notificationRepository.markRead(id, recipientId);
        if (updated == 0) {
            log.debug("markRead no-op: notification {} not found or not owned by user {}", id, recipientId);
        }
    }

    @Transactional
    public void markActed(UUID id, UUID recipientId) {
        // Phase 4 task 9a.2 — record time-from-notification-to-action in the
        // fabt.notification.time_to_action.seconds histogram, tagged by
        // notification type. This is the primary success metric for the
        // deep-linking change (target: median < 30s, baseline 2-5 min per
        // coordinator self-report). Look up the notification BEFORE the
        // markActed UPDATE so the createdAt read is not racing the acted_at
        // write on the same row.
        Notification n = notificationRepository.findById(id).orElse(null);
        int updated = notificationRepository.markActed(id, recipientId);
        if (updated == 0) {
            log.debug("markActed no-op: notification {} not found or not owned by user {}", id, recipientId);
            return;
        }
        if (n != null && n.getCreatedAt() != null && recipientId.equals(n.getRecipientId())) {
            // Guard: only record if the found notification belongs to the
            // acting user. Prevents a cross-user metric poisoning if the
            // pre-update findById ever races a delete. Defense-in-depth
            // (notification table has no RLS — service-layer is the guard
            // per design D1).
            Duration elapsed = Duration.between(n.getCreatedAt(), Instant.now());
            metrics.notificationTimeToActionTimer(n.getType()).record(elapsed);
        }
    }

    /** The payload fields a notification can be found by. */
    public static final java.util.Set<String> SUBJECT_FIELDS = java.util.Set.of("referralId", "reservationId", "shelterId");

    /**
     * Marks the signed-in person's own notifications about one referral, hold or shelter: acted
     * on after a completed action, or only read when they arrived too late to act. Looks at all
     * of that person's notifications, not a page of them (#403), and never at anyone else's.
     *
     * @return the ids that changed
     */
    @Transactional
    public List<UUID> markBySubject(UUID recipientId, String field, String value, boolean acted) {
        if (!SUBJECT_FIELDS.contains(field)) {
            throw new IllegalArgumentException("field must be one of referralId, reservationId, shelterId");
        }
        List<Notification> rows = acted
                ? notificationRepository.findUnactedBySubject(recipientId, field, value)
                : notificationRepository.findUnreadBySubject(recipientId, field, value);
        List<UUID> changed = new java.util.ArrayList<>();
        for (Notification n : rows) {
            int updated = acted
                    ? notificationRepository.markActed(n.getId(), recipientId)
                    : notificationRepository.markRead(n.getId(), recipientId);
            if (updated == 0) continue;
            changed.add(n.getId());
            if (acted && n.getCreatedAt() != null) {
                metrics.notificationTimeToActionTimer(n.getType())
                        .record(Duration.between(n.getCreatedAt(), Instant.now()));
            }
        }
        return changed;
    }

    @Transactional
    public void markAllRead(UUID recipientId) {
        int updated = notificationRepository.markAllRead(recipientId);
        log.debug("markAllRead: {} notifications marked read for user {} (CRITICAL excluded)",
                updated, recipientId);
    }

    /**
     * Cleanup: delete read notifications older than 90 days.
     * Unread CRITICAL notifications are never auto-deleted (Design D8).
     * NOTE: For multi-instance deployments, add ShedLock.
     */
    @Scheduled(fixedRate = 86_400_000) // daily
    public void cleanupOldNotifications() {
        java.sql.Timestamp cutoff = java.sql.Timestamp.from(
                Instant.now().minus(CLEANUP_RETENTION_DAYS, ChronoUnit.DAYS));
        int deleted = notificationRepository.deleteOldRead(cutoff);
        log.info("Notification cleanup: deleted {} read notifications older than {} days", deleted, CLEANUP_RETENTION_DAYS);
    }
}
