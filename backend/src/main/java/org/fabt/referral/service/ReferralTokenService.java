package org.fabt.referral.service;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.UUID;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import org.fabt.auth.service.UserService;
import org.fabt.availability.service.AvailabilityService;
import org.fabt.observability.ObservabilityMetrics;
import org.fabt.referral.api.PendingReferralCountResponse;
import org.fabt.referral.api.ReassignReferralRequest;
import org.fabt.referral.domain.ReferralToken;
import org.fabt.referral.repository.ReferralTokenRepository;
import org.fabt.notification.service.EscalationPolicyService;
import org.fabt.notification.service.NotificationPersistenceService;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.event.DomainEvent;
import org.fabt.shared.event.EventBus;
import org.fabt.shared.web.TenantContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.access.AccessDeniedException;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.repository.CoordinatorAssignmentRepository;
import org.fabt.shelter.service.ShelterService;
import org.fabt.tenant.service.TenantService;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.fabt.shared.security.TenantUnscoped;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * DV opaque referral token lifecycle.
 * Zero client PII — tokens contain only operational data.
 * Terminal tokens are hard-deleted within 24 hours.
 */
@Service
public class ReferralTokenService {

    private static final Logger log = LoggerFactory.getLogger(ReferralTokenService.class);
    private static final int DEFAULT_EXPIRY_MINUTES = 240;

    private final ReferralTokenRepository repository;
    private final ShelterService shelterService;
    private final TenantService tenantService;
    private final UserService userService;
    private final EscalationPolicyService escalationPolicyService;
    private final NotificationPersistenceService notificationPersistenceService;
    private final CoordinatorAssignmentRepository coordinatorAssignmentRepository;
    private final ApplicationEventPublisher eventPublisher;
    private final EventBus eventBus;
    private final MeterRegistry meterRegistry;
    private final ObservabilityMetrics observabilityMetrics;
    private final ObjectMapper objectMapper;

    /**
     * How long a CoC admin's soft-lock claim lasts before auto-release.
     * Configurable so on-call rotations with longer triage windows can
     * lengthen it without a code change. Default 10 minutes matches the
     * spec (V41 SQL comment) and the PagerDuty acknowledge convention.
     */
    private final int claimDurationMinutes;

    private final AvailabilityService availabilityService;

    public ReferralTokenService(ReferralTokenRepository repository,
                                ShelterService shelterService,
                                AvailabilityService availabilityService,
                                TenantService tenantService,
                                UserService userService,
                                EscalationPolicyService escalationPolicyService,
                                NotificationPersistenceService notificationPersistenceService,
                                CoordinatorAssignmentRepository coordinatorAssignmentRepository,
                                ApplicationEventPublisher eventPublisher,
                                EventBus eventBus,
                                MeterRegistry meterRegistry,
                                ObservabilityMetrics observabilityMetrics,
                                ObjectMapper objectMapper,
                                @Value("${fabt.dv-referral.claim-duration-minutes:10}")
                                int claimDurationMinutes) {
        this.repository = repository;
        this.availabilityService = availabilityService;
        this.shelterService = shelterService;
        this.tenantService = tenantService;
        this.userService = userService;
        this.escalationPolicyService = escalationPolicyService;
        this.notificationPersistenceService = notificationPersistenceService;
        this.coordinatorAssignmentRepository = coordinatorAssignmentRepository;
        this.eventPublisher = eventPublisher;
        this.eventBus = eventBus;
        this.meterRegistry = meterRegistry;
        this.observabilityMetrics = observabilityMetrics;
        this.objectMapper = objectMapper;
        this.claimDurationMinutes = claimDurationMinutes;

        // Gauge for current pending referral count — queried on each Prometheus scrape
        Gauge.builder("fabt.dv.referral.pending", repository, r -> {
            double[] result = {0.0};
            TenantContext.runWithContext(TenantContext.getTenantId(), true, () -> {
                Integer count = r.countAllPending();
                result[0] = count != null ? count.doubleValue() : 0.0;
            });
            return result[0];
        }).description("Current count of pending DV referral tokens")
          .register(meterRegistry);
    }

    /**
     * Create a referral token for a DV shelter. Validates dvShelter=true and no existing PENDING token.
     */
    @Transactional
    public ReferralToken createToken(UUID shelterId, UUID userId, int householdSize,
                                     String populationType, String urgency,
                                     String specialNeeds, String callbackNumber) {
        UUID tenantId = TenantContext.getTenantId();

        if (!TenantContext.getDvAccess()) {
            throw new AccessDeniedException("DV access required for referral operations");
        }

        Shelter shelter = shelterService.findById(shelterId)
                .orElseThrow(() -> new NoSuchElementException("Shelter not found: " + shelterId));

        if (!shelter.isDvShelter()) {
            throw new IllegalArgumentException("Referral tokens are only for DV shelters");
        }

        // The shelter switched this group off: no new screening request (chat-task-coverage D7a).
        // The group is free text from the request, so a group with no count row here is judged by
        // the shelter as a whole: refused when the shelter lists groups and none is accepting.
        var latest = availabilityService.getLatestByShelterId(shelterId);
        boolean listed = latest.stream().anyMatch(a -> a.populationType().equals(populationType));
        boolean notAccepting = listed
                ? latest.stream().anyMatch(a -> a.populationType().equals(populationType) && !a.acceptingNewGuests())
                : !latest.isEmpty() && latest.stream().noneMatch(a -> a.acceptingNewGuests());
        if (notAccepting) {
            throw new org.fabt.shared.errors.NotAcceptingGuestsException();
        }

        List<ReferralToken> existing = repository.findPendingByShelterId(shelterId);
        if (existing.stream().anyMatch(t -> t.getReferringUserId().equals(userId))) {
            throw new IllegalStateException(
                    "You already have a pending referral for this shelter. " +
                    "Please wait for a response or let it expire before submitting another.");
        }

        int expiryMinutes = getDvReferralExpiryMinutes(tenantId);
        Instant expiresAt = Instant.now().plus(Duration.ofMinutes(expiryMinutes));

        ReferralToken token = new ReferralToken(
                shelterId, shelter.getName(), tenantId, userId,
                householdSize, populationType, urgency,
                specialNeeds, callbackNumber, expiresAt);

        escalationPolicyService.getCurrentForTenant(tenantId, "dv-referral")
                .ifPresent(policy -> token.setEscalationPolicyId(policy.id()));

        ReferralToken saved = repository.insert(token);

        Map<String, Object> payload = new HashMap<>();
        payload.put("token_id", saved.getId().toString());
        payload.put("shelter_id", shelterId.toString());
        payload.put("tenant_id", tenantId.toString());
        payload.put("referring_user_id", userId.toString());
        payload.put("urgency", urgency);
        payload.put(RESPONDER_USER_IDS, respondersFor(tenantId, shelterId).stream().map(UUID::toString).toList());
        eventBus.publish(new DomainEvent("dv-referral.requested", tenantId, payload));

        dvReferralCounter("requested").increment();

        log.info("DV referral token created: tokenId={}, shelterId={}, urgency={}",
                saved.getId(), shelterId, urgency);

        return saved;
    }

    /**
     * Accept a pending referral token. Returns the token with shelter phone for warm handoff.
     */
    @Transactional
    public ReferralToken acceptToken(UUID tokenId, UUID respondedBy) {
        ReferralToken token = findForResponder(tokenId, respondedBy);

        if (!token.isPending()) {
            throw new IllegalStateException("Token is not pending: " + token.getStatus());
        }
        if (token.isExpired()) {
            throw new IllegalStateException("Token has expired");
        }

        repository.updateStatus(tokenId, "ACCEPTED", respondedBy, null);
        token.setStatus("ACCEPTED");
        token.setRespondedAt(Instant.now());
        token.setRespondedBy(respondedBy);

        // Casey Drummond — chain of custody: the audit type differs by actor role.
        // CoC admins acting on a referral are recorded as ADMIN_ACCEPTED so the
        // audit trail distinguishes "coordinator screened normally" from "admin
        // intervened on the queue."
        AuditEventType auditAction = isAdminActor(respondedBy)
                ? AuditEventType.DV_REFERRAL_ADMIN_ACCEPTED
                : AuditEventType.DV_REFERRAL_ACCEPTED;
        publishAudit(respondedBy, tokenId, auditAction,
                Map.of("shelter_id", token.getShelterId().toString()));

        // Restore referring_user_id in the payload so downstream listeners
        // (notification fan-out to the outreach worker) can target the right
        // user. Removed accidentally during Session 3 refactor.
        Map<String, Object> payload = new HashMap<>();
        payload.put("token_id", tokenId.toString());
        payload.put("shelter_id", token.getShelterId().toString());
        payload.put("referring_user_id", token.getReferringUserId().toString());
        payload.put("status", "ACCEPTED");
        eventBus.publish(new DomainEvent("dv-referral.responded", token.getTenantId(), payload));
        eventBus.publish(new DomainEvent("referral.queue-changed", token.getTenantId(), payload));

        dvReferralCounter("accepted").increment();
        recordResponseTime(token);

        log.info("DV referral accepted: tokenId={}, shelterId={}, audit={}",
                tokenId, token.getShelterId(), auditAction);

        return token;
    }

    /**
     * Reject a pending referral token with a reason.
     */
    @Transactional
    public ReferralToken rejectToken(UUID tokenId, UUID respondedBy, String rejectionReason) {
        if (rejectionReason == null || rejectionReason.isBlank()) {
            throw new IllegalArgumentException("Rejection reason is required");
        }

        ReferralToken token = findForResponder(tokenId, respondedBy);

        if (!token.isPending()) {
            throw new IllegalStateException("Token is not pending: " + token.getStatus());
        }
        if (token.isExpired()) {
            throw new IllegalStateException("Token has expired");
        }

        repository.updateStatus(tokenId, "REJECTED", respondedBy, rejectionReason);
        token.setStatus("REJECTED");
        token.setRespondedAt(Instant.now());
        token.setRespondedBy(respondedBy);
        token.setRejectionReason(rejectionReason);

        AuditEventType auditAction = isAdminActor(respondedBy)
                ? AuditEventType.DV_REFERRAL_ADMIN_REJECTED
                : AuditEventType.DV_REFERRAL_REJECTED;
        publishAudit(respondedBy, tokenId, auditAction,
                Map.of("shelter_id", token.getShelterId().toString(), "reason", rejectionReason));

        Map<String, Object> payload = new HashMap<>();
        payload.put("token_id", tokenId.toString());
        payload.put("shelter_id", token.getShelterId().toString());
        payload.put("referring_user_id", token.getReferringUserId().toString());
        payload.put("status", "REJECTED");
        eventBus.publish(new DomainEvent("dv-referral.responded", token.getTenantId(), payload));
        eventBus.publish(new DomainEvent("referral.queue-changed", token.getTenantId(), payload));

        dvReferralCounter("rejected").increment();
        recordResponseTime(token);

        log.info("DV referral rejected: tokenId={}, shelterId={}, reason={}, audit={}",
                tokenId, token.getShelterId(), rejectionReason, auditAction);

        return token;
    }

    /**
     * Expire pending tokens past their expiry time. Called by @Scheduled every 60 seconds.
     *
     * <p><b>Phase B checkpoint-2 warroom note (Marcus M4):</b> this method
     * wraps in {@code runWithContext(TenantContext.getTenantId(), true, ...)}
     * where {@code getTenantId()} is null on the scheduler thread. This
     * LOOKS like the same bug fixed in {@link #autoReleaseClaims()}, but
     * it isn't — the targeted table {@code referral_token} has its RLS
     * policy (V21) gated on {@code app.dv_access}, NOT {@code app.tenant_id},
     * so the null tenant binding is irrelevant. The method also publishes
     * only DomainEvents (not AuditEventRecord), so it does not write to any
     * Phase B RLS'd table. Left as-is intentionally.</p>
     */
    @TenantUnscoped("60-second PENDING→EXPIRED transition runs platform-wide")
    @Scheduled(fixedRate = 60_000)
    public void expireTokens() {
        TenantContext.runWithContext(TenantContext.getTenantId(), true, () -> {
            if (!TenantContext.getDvAccess()) {
                throw new IllegalStateException("expireTokens requires dvAccess=true");
            }
            List<UUID> expiredIds = repository.expirePendingTokensReturningIds();
            if (!expiredIds.isEmpty()) {
                expiredIds.forEach(id -> {
                    dvReferralCounter("expired").increment();
                    eventBus.publish(new DomainEvent("referral.queue-changed", 
                            TenantContext.getTenantId(), Map.of("token_id", id.toString(), "status", "EXPIRED")));
                });

                Map<String, Object> payload = new HashMap<>();
                payload.put("token_ids", expiredIds.stream().map(UUID::toString).toList());
                eventBus.publish(new DomainEvent("dv-referral.expired",
                        TenantContext.getTenantId(), payload));

                log.info("Expired {} DV referral tokens: {}", expiredIds.size(), expiredIds);
            }
        });
    }

    /**
     * Pending referrals for one shelter. The shelter must be in the caller's tenant (404 otherwise:
     * row-level security on {@code referral_token} covers DV visibility, not the tenant), and a
     * caller who is only a coordinator must be assigned to it.
     */
    @Transactional(readOnly = true)
    public List<ReferralToken> getPendingByShelterId(UUID shelterId, UUID userId, boolean coordinatorOnly) {
        if (shelterService.findById(shelterId).isEmpty()) {
            throw new NoSuchElementException("Shelter not found: " + shelterId);
        }
        if (coordinatorOnly && !coordinatorAssignmentRepository.isAssigned(userId, shelterId)) {
            throw new AccessDeniedException("Coordinator is not assigned to this shelter");
        }
        return repository.findPendingByShelterId(shelterId);
    }

    /**
     * Single-token lookup for notification deep-linking (Issue #106).
     *
     * <p><b>Tenant scoping (Marcus Webb D10 + N-4, tasks 8.5 / 8.6,
     * closed 2026-04-14):</b> the query includes an explicit
     * {@code tenant_id = ?} predicate against {@link TenantContext#getTenantId()}.
     * A referral from another tenant returns {@link Optional#empty()} — which
     * the caller throws as {@link NoSuchElementException}, which the global
     * exception handler maps to 404. Callers receive a single "stale referral"
     * surface regardless of whether the UUID is invalid OR belongs to another
     * tenant (no information leak).</p>
     *
     * <p>Before 8.5 landed, the underlying repository query had NO tenant_id
     * predicate and the {@code referral_token} RLS policy only checks that a
     * shelter row exists (not that it belongs to the caller's tenant). A
     * dv-access COORDINATOR in Tenant A could fetch ANY DV referral in ANY
     * other tenant by UUID. The integration test
     * {@code tc_getById_crossTenant_returns404_notForbidden} pins the fix.</p>
     */
    @Transactional(readOnly = true)
    public ReferralToken findById(UUID tokenId, UUID userId) {
        return findForResponder(tokenId, userId);
    }

    /** Payload key of {@code dv-referral.requested}: the users who are told about the referral. */
    public static final String RESPONDER_USER_IDS = "responder_user_ids";

    /**
     * The people who answer referrals for a shelter: its assigned coordinators who have DV access.
     * When there are none, the CoC admins, so a referral is not left unseen until escalation.
     */
    @Transactional(readOnly = true)
    public List<UUID> respondersFor(UUID tenantId, UUID shelterId) {
        List<UUID> assigned = coordinatorAssignmentRepository.findUserIdsByShelterId(shelterId);
        List<UUID> responders = userService.findDvCoordinatorIds(tenantId).stream()
                .filter(assigned::contains).toList();
        if (!responders.isEmpty()) {
            return responders;
        }
        log.warn("DV shelter {} has no assigned coordinator with DV access; its referrals go to the CoC admins",
                shelterId);
        return userService.findActiveUserIdsByRole(tenantId, "COC_ADMIN");
    }

    /** A CoC admin, or a coordinator assigned to the shelter. */
    private boolean mayRespond(UUID userId, UUID shelterId) {
        return isAdminActor(userId) || coordinatorAssignmentRepository.isAssigned(userId, shelterId);
    }

    /**
     * The referral, for someone who may answer it. Anyone else gets the same "not found" as for an
     * unknown id, so the answer does not say whether the referral exists.
     */
    private ReferralToken findForResponder(UUID tokenId, UUID userId) {
        ReferralToken token = findByIdOrThrow(tokenId);
        if (!mayRespond(userId, token.getShelterId())) {
            throw new NoSuchElementException("Referral token not found: " + tokenId);
        }
        return token;
    }

    /**
     * Tenant-scoped single-token lookup used by every state-mutating path
     * in this service ({@code acceptToken}, {@code rejectToken},
     * {@code claimToken}, {@code releaseClaim}, {@code reassignToken},
     * plus the public {@link #findById(UUID, UUID)}). Pulls the caller's
     * {@code tenant_id} from {@link TenantContext} and delegates to
     * {@link ReferralTokenRepository#findByIdAndTenantId(UUID, UUID)}.
     * Throws {@link NoSuchElementException} on empty — mapped to 404 by
     * {@code GlobalExceptionHandler}. All call sites go through this
     * helper so the tenant-scoping invariant cannot be forgotten at one
     * site while the others are hardened.
     */
    private ReferralToken findByIdOrThrow(UUID tokenId) {
        return repository.findByIdAndActiveTenantId(tokenId, TenantContext.getTenantId())
                .orElseThrow(() -> new NoSuchElementException("Referral token not found: " + tokenId));
    }

    @Transactional(readOnly = true)
    public List<ReferralToken> getByUserId(UUID userId) {
        return repository.findByUserId(userId);
    }

    @Transactional(readOnly = true)
    public List<ReferralToken> findAllPending() {
        return repository.findAllPending();
    }

    /**
     * Bounded pending lookup for the escalation tasklet (R6 guardrail).
     * Caps the result set so a runaway pending queue cannot OOM the
     * scheduled thread. The caller logs if the cap is hit.
     */
    @Transactional(readOnly = true)
    public List<ReferralToken> findAllPending(int limit) {
        return repository.findAllPending(limit);
    }

    /**
     * Delete PENDING DV referrals for the given tenant whose
     * {@code created_at} is older than the cutoff. Returns the number of
     * rows deleted. Used by {@code DvReferralDemoCleanupJobConfig} (G-4.5
     * §6.10). Caller is responsible for binding {@code TenantContext} with
     * the target tenant + {@code dvAccess=true} before invoking; this
     * method does not validate the binding because the batch job is the
     * only legitimate caller.
     */
    @Transactional
    public int deleteStalePendingForTenant(UUID tenantId, Instant olderThan) {
        return repository.deleteStalePendingForTenant(tenantId, olderThan);
    }

    @Transactional(readOnly = true)
    public int countPendingByShelterIds(List<UUID> shelterIds) {
        return repository.countPendingByShelterIds(shelterIds);
    }

    /**
     * Find the oldest PENDING referral across the supplied shelter set. Pure
     * domain method — returns the full {@link ReferralToken} for callers that
     * need more than just routing identifiers. The notification-deep-linking
     * count endpoint uses the thin wrapper
     * {@link #findFirstPendingRoutingHint(List)} below, which maps this into
     * the banner's DTO and keeps the controller free of domain-type knowledge.
     *
     * <p><b>Authorization scoping (N-4, task 8.6):</b> this method has no
     * awareness of the caller — scoping lives entirely in the {@code
     * shelterIds} list that the controller assembles via
     * {@link org.fabt.shelter.repository.CoordinatorAssignmentRepository#findShelterIdsByUserId}.
     * If task 8.6 ever tightens coordinator-shelter assignment checks on
     * {@code accept}/{@code reject}, the same tightening must reach the
     * controller that calls this method; the method itself is agnostic.</p>
     */
    @Transactional(readOnly = true)
    public Optional<ReferralToken> findOldestPendingByShelterIds(List<UUID> shelterIds) {
        return repository.findOldestPendingByShelterIds(shelterIds);
    }

    /**
     * Build the {@code firstPending} routing hint for the coordinator
     * banner's count-endpoint response (Issue #106, design decision D-BP).
     * Wraps {@link #findOldestPendingByShelterIds(List)} and maps the
     * resulting {@link ReferralToken} into the wire DTO so the controller
     * doesn't need to know {@code ReferralToken}'s shape. Returns
     * {@link Optional#empty()} when either no shelters are assigned or no
     * pending referrals exist across the assigned set — the controller
     * {@code .orElse(null)}s this into the DTO's nullable field.
     *
     * <p><b>Performance (Elena Vasquez, task 16.1.5 open gate):</b> the
     * underlying query uses {@code idx_referral_token_shelter_status} for
     * the WHERE filter and an engine-side sort on {@code created_at}. At
     * pilot scale (1-5 pending per coordinator) this is negligible. At NYC
     * pilot scale (200+ pending across 10+ shelters) a composite partial
     * index {@code (shelter_id, created_at) WHERE status = 'PENDING'} may
     * be warranted — decision is gated on EXPLAIN ANALYZE output per task
     * 16.1.5.</p>
     */
    @Transactional(readOnly = true)
    public Optional<PendingReferralCountResponse.FirstPending> findFirstPendingRoutingHint(
            List<UUID> shelterIds) {
        return findOldestPendingByShelterIds(shelterIds)
                .map(token -> new PendingReferralCountResponse.FirstPending(
                        token.getId(), token.getShelterId()));
    }

    @Transactional(readOnly = true)
    public int countPendingByShelterId(UUID shelterId) {
        return repository.countPendingByShelterId(shelterId);
    }

    /**
     * Get the escalated queue for CoC admins (T-13, T-17), scoped to the
     * caller's tenant. Cross-tenant isolation is enforced at the SQL layer
     * because referral_token RLS only checks dvAccess, not tenant.
     */
    @Transactional(readOnly = true)
    public List<ReferralToken> getEscalatedQueue() {
        UUID tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw new AccessDeniedException("Tenant context required to view escalated queue");
        }
        return repository.findEscalatedQueueByTenant(tenantId);
    }

    /**
     * Claim a referral (T-14). Soft-lock for {@code claimDurationMinutes}
     * (default 10). Single atomic {@code UPDATE ... RETURNING *} — concurrent
     * claim attempts cannot both succeed without {@code override=true}, and
     * the winning row comes back in the same DB round-trip (no follow-up
     * SELECT — R1 fix from the Session 3 round-table review).
     */
    @Transactional
    public ReferralToken claimToken(UUID tokenId, UUID adminId, boolean override) {
        // T-53: wall-clock timer tagged by outcome. Default to "error" so any
        // unexpected throwable records as an error sample; the try/catch
        // flips to "success" or "conflict" on the known paths.
        Timer.Sample sample = Timer.start();
        String outcome = "error";
        try {
            Instant claimExpires = Instant.now().plus(Duration.ofMinutes(claimDurationMinutes));

            Optional<ReferralToken> claimed = repository.tryClaim(tokenId, TenantContext.getTenantId(), adminId, claimExpires, override);
            if (claimed.isEmpty()) {
                // Diagnose why for the right error code (404 vs 409). This second
                // read is OFF the hot path — only triggered on contention.
                // Tenant-scoped per 8.5 / 8.6 — cross-tenant tokens return null
                // → 404, consistent with the getById leak fix.
                ReferralToken existing = repository.findByIdAndActiveTenantId(tokenId, TenantContext.getTenantId()).orElse(null);
                if (existing == null) {
                    throw new NoSuchElementException("Referral token not found: " + tokenId);
                }
                if (!existing.isPending()) {
                    throw new IllegalStateException("Only pending referrals can be claimed");
                }
                outcome = "conflict";
                throw new ClaimConflictException(
                        "Referral is already claimed by another admin until " + existing.getClaimExpiresAt());
            }

            ReferralToken token = claimed.get();

            publishAudit(adminId, tokenId, AuditEventType.DV_REFERRAL_CLAIMED,
                    Map.of("claimed_until", claimExpires.toString(),
                           "override", String.valueOf(override)));

            eventBus.publish(new DomainEvent("referral.claimed", token.getTenantId(),
                    Map.of("referralId", tokenId.toString(),
                           "claimedByUserId", adminId.toString(),
                           "claimedUntil", claimExpires.toString())));

            log.info("DV referral claimed by admin: tokenId={}, adminId={}, expires={}, override={}",
                    tokenId, adminId, claimExpires, override);

            outcome = "success";
            return token;
        } finally {
            sample.stop(observabilityMetrics.dvReferralClaimTimer(outcome));
        }
    }

    /**
     * Release a claim manually (T-15). Only the holding admin may release;
     * other admins must pass {@code override=true} (PagerDuty steal pattern).
     *
     * <p>Note on race semantics: between {@code tryRelease} returning 0 and
     * the diagnostic re-read, another admin can newly claim the row. In that
     * case the diagnostic sees a different holder and we throw
     * {@link AccessDeniedException} — which is technically correct ("you do
     * not hold this claim NOW"), but the proximate cause was actually
     * "your release attempt lost the race." The thrown message is
     * deliberately ambiguous so we don't promise diagnostic precision the
     * implementation can't deliver without table-level locking.</p>
     */
    @Transactional
    public void releaseToken(UUID tokenId, UUID adminId, boolean override) {
        int updated = repository.tryRelease(tokenId, TenantContext.getTenantId(), adminId, override);
        if (updated == 0) {
            // Tenant-scoped diagnostic — cross-tenant tokens appear as NOT_FOUND.
            ReferralToken existing = repository.findByIdAndActiveTenantId(tokenId, TenantContext.getTenantId()).orElse(null);
            if (existing == null) {
                throw new NoSuchElementException("Referral token not found: " + tokenId);
            }
            if (existing.getClaimedByAdminId() == null) {
                // Idempotent release: nothing to do, not an error. (This also
                // covers "you held the claim, it auto-released between your
                // page load and your click" — friendlier than a 4xx.)
                return;
            }
            // Either the caller never held the claim, or they did and another
            // admin stole it via override after our tryRelease returned 0. The
            // outcome ("you don't hold this claim now") is the same.
            throw new AccessDeniedException("You do not hold the claim on this referral");
        }

        ReferralToken token = repository.findByIdAndActiveTenantId(tokenId, TenantContext.getTenantId()).orElse(null);
        UUID tenantId = token != null ? token.getTenantId() : TenantContext.getTenantId();

        publishAudit(adminId, tokenId, AuditEventType.DV_REFERRAL_RELEASED,
                Map.of("reason", "manual", "override", String.valueOf(override)));

        eventBus.publish(new DomainEvent("referral.released", tenantId,
                Map.of("referralId", tokenId.toString(), "reason", "manual")));

        log.info("DV referral claim released: tokenId={}, adminId={}, override={}",
                tokenId, adminId, override);
    }

    /**
     * Reassign a pending DV referral to a different recipient set (T-17, D5).
     * Three target types:
     *
     * <ul>
     *   <li>{@code COORDINATOR_GROUP} — fans out a {@code referral.reassigned}
     *       notification (severity ACTION_REQUIRED) to every coordinator
     *       assigned to this referral's shelter via
     *       {@code CoordinatorAssignmentRepository.findUserIdsByShelterId}.
     *       Escalation continues normally afterward.</li>
     *   <li>{@code COC_ADMIN_GROUP} — fans out CRITICAL to every active CoC
     *       admin in the tenant via
     *       {@code userService.findActiveUserIdsByRole(tenantId, "COC_ADMIN")}.
     *       Escalation continues normally.</li>
     *   <li>{@code SPECIFIC_USER} — single notification to {@code targetUserId},
     *       AND sets {@code escalation_chain_broken = true} on the referral
     *       so the batch tasklet stops auto-escalating it. The named user is
     *       now the single thread of accountability (Casey Drummond + Marcus
     *       Okafor design call).</li>
     * </ul>
     *
     * <p><b>Audit:</b> writes one {@code DV_REFERRAL_REASSIGNED} row with
     * details {@code {targetType, targetUserId?, reason, recipientCount}}.
     * The reason is stored verbatim — Marcus Webb's PII discipline applies.</p>
     *
     * <p><b>SSE:</b> publishes {@code referral.queue-changed} so connected
     * admins see the queue refresh.</p>
     *
     * @throws NoSuchElementException if the referral does not exist
     * @throws IllegalStateException  if the referral is not pending
     * @throws IllegalArgumentException if {@code SPECIFIC_USER} target type is
     *         used without a {@code targetUserId}
     */
    @Transactional
    public ReferralToken reassignToken(UUID tokenId, UUID actorUserId, ReassignReferralRequest request) {
        if (request.targetType() == ReassignReferralRequest.TargetType.SPECIFIC_USER
                && request.targetUserId() == null) {
            throw new IllegalArgumentException("targetUserId is required for SPECIFIC_USER reassign");
        }

        ReferralToken token = findByIdOrThrow(tokenId);

        // Marcus Webb #1 (war room round 3): cross-tenant guard. referral_token
        // RLS only checks dvAccess, NOT tenant — so a CoC admin in tenant A
        // could pass a tokenId from tenant B and operate on it. Same class of
        // bug we caught in T-13 (escalated queue). Fail loud, not silently.
        UUID callerTenant = TenantContext.getTenantId();
        if (callerTenant == null || !callerTenant.equals(token.getTenantId())) {
            throw new AccessDeniedException("Referral does not belong to your tenant");
        }

        if (!token.isPending()) {
            throw new IllegalStateException("Only pending referrals can be reassigned");
        }

        UUID tenantId = token.getTenantId();
        List<UUID> recipientIds;
        String severity;
        // Casey Drummond (war room round 5): track whether THIS reassign action
        // resumed a previously broken chain. Recorded explicitly in the audit
        // details so a subpoena reading the trail in sequence sees the
        // transition without having to infer it from adjacent rows.
        boolean chainResumed = false;

        switch (request.targetType()) {
            case COORDINATOR_GROUP -> {
                recipientIds = coordinatorAssignmentRepository.findUserIdsByShelterId(token.getShelterId());
                severity = "ACTION_REQUIRED";
                // Marcus Okafor (war room round 4): if a prior SPECIFIC_USER
                // reassign broke the chain, a subsequent group reassign means
                // the admin is "giving the referral back to the group" — clear
                // the flag so auto-escalation resumes. Without this, the
                // chain-broken state is sticky and silent.
                if (token.isEscalationChainBroken()) {
                    repository.markEscalationChainResumed(tokenId);
                    token.setEscalationChainBroken(false);
                    chainResumed = true;
                }
            }
            case COC_ADMIN_GROUP -> {
                recipientIds = userService.findActiveUserIdsByRole(tenantId, "COC_ADMIN");
                severity = "CRITICAL";
                // Same reasoning as COORDINATOR_GROUP — the admin is broadcasting
                // to a group, so per-user accountability is gone and the system
                // should resume auto-escalation.
                if (token.isEscalationChainBroken()) {
                    repository.markEscalationChainResumed(tokenId);
                    token.setEscalationChainBroken(false);
                    chainResumed = true;
                }
            }
            case SPECIFIC_USER -> {
                // Marcus Webb #2: tenant cross-check on target user. The
                // boundary-clean primitive `existsByIdInCurrentTenant` returns
                // true only if the user exists AND belongs to the caller's
                // tenant. The referral module never imports User.
                if (!userService.existsByIdInCurrentTenant(request.targetUserId())) {
                    throw new NoSuchElementException("Target user not found in tenant: " + request.targetUserId());
                }
                // The named person must be able to open and answer the referral.
                if (!mayRespond(request.targetUserId(), token.getShelterId())) {
                    throw new IllegalArgumentException(
                            "That person is not assigned to this shelter. Assign them to it first, or choose a CoC admin.");
                }
                recipientIds = List.of(request.targetUserId());
                severity = "ACTION_REQUIRED";
                // Break the escalation chain — the named user owns this now,
                // the batch tasklet will skip it.
                repository.markEscalationChainBroken(tokenId);
                token.setEscalationChainBroken(true);
            }
            default -> throw new IllegalArgumentException("Unknown target type: " + request.targetType());
        }

        if (!recipientIds.isEmpty()) {
            // Keisha Thompson (war room round 3): the admin's free-text reason
            // is recorded in the audit row but NOT in the broadcast notification
            // payload. Recipients see neutral notification metadata; the reason
            // is admin-only context that an admin would relay verbally if needed.
            // Reduces the PII risk surface — even if an admin slips PII into the
            // reason despite the modal warning, only the audit_events row sees
            // it, not every recipient's notification table row.
            String payload = toJson(Map.of(
                    "referralId", tokenId.toString(),
                    "targetType", request.targetType().name()));
            notificationPersistenceService.sendToAll(recipientIds,
                    "referral.reassigned", severity, payload);
        } else {
            // Marcus Okafor (war room round 3): zero-recipient fan-out is a
            // configuration smell — the admin paged a group with nobody in it.
            // The audit row still exists with recipientCount=0; this WARN is
            // for ops monitoring.
            log.warn("DV referral reassign produced 0 recipients: tokenId={}, targetType={}, "
                    + "tenantId={} — check group membership / coordinator assignments",
                    tokenId, request.targetType(), tenantId);
        }

        // Casey Drummond #1 + #2 (war room round 3): audit details enriched
        // with shelterId (single-table subpoena queries) and actorRoles
        // (frozen-at-action-time so a later role change doesn't rewrite history).
        // Casey Drummond (war room round 5): chainResumed=true is recorded
        // explicitly when a group reassign cleared a previously broken chain,
        // so the audit row tells the story without needing adjacent-row
        // inference.
        Map<String, Object> auditDetails = new HashMap<>();
        auditDetails.put("targetType", request.targetType().name());
        auditDetails.put("reason", request.reason());
        auditDetails.put("recipientCount", recipientIds.size());
        auditDetails.put("shelterId", token.getShelterId().toString());
        auditDetails.put("actorRoles", userService.getRolesByUserId(actorUserId));
        if (request.targetUserId() != null) {
            auditDetails.put("targetUserId", request.targetUserId().toString());
        }
        if (chainResumed) {
            auditDetails.put("chainResumed", true);
        }
        publishAudit(actorUserId, tokenId, AuditEventType.DV_REFERRAL_REASSIGNED, auditDetails);

        eventBus.publish(new DomainEvent("referral.queue-changed", tenantId,
                Map.of("referralId", tokenId.toString(),
                       "targetType", request.targetType().name(),
                       "recipientCount", recipientIds.size())));

        log.info("DV referral reassigned: tokenId={}, actor={}, targetType={}, recipients={}, chainBroken={}",
                tokenId, actorUserId, request.targetType(), recipientIds.size(),
                token.isEscalationChainBroken());

        return token;
    }

    private String toJson(Map<String, Object> map) {
        try {
            return objectMapper.writeValueAsString(map);
        } catch (Exception e) {
            log.error("Failed to serialize JSON payload: {}", e.getMessage());
            return "{}";
        }
    }

    /**
     * Auto-release expired claims (T-16). Called by @Scheduled every minute.
     *
     * <p><b>Tenant context:</b> the @Scheduled thread inherits no tenant, so
     * we bind tenantId=null, dvAccess=true (matching {@link #expireTokens}).
     * Cross-tenant cleanup is intentional — this is a system task. Per-tenant
     * SSE events are routed using each released claim's own tenant_id, which
     * the repository RETURNs alongside the id (Elena Vasquez fix).</p>
     *
     * <p><b>Defense in depth:</b> if dvAccess context is lost, fail loud
     * rather than silently scanning nothing — referral_token RLS would hide
     * DV-linked rows and the auto-release would silently stop working.</p>
     *
     * <p><b>NOTE: For multi-instance deployments, add ShedLock to prevent
     * duplicate execution.</b> Matches the project convention used by
     * {@code NotificationPersistenceService.cleanupOldNotifications},
     * {@code ApiKeyService}, and {@code SubscriptionService}. Single-instance
     * Oracle Always-Free deploy makes this safe today; horizontal scale-out
     * would race minute-aligned executions across instances. Each individual
     * UPDATE is still atomic so no data corruption — but auto-release audit
     * rows and SSE events would multi-fire.</p>
     */
    @Scheduled(fixedRate = 60_000)
    public void autoReleaseClaims() {
        TenantContext.runWithContext(null, true, () -> {
            if (!TenantContext.getDvAccess()) {
                throw new IllegalStateException(
                        "autoReleaseClaims requires dvAccess=true — DV referral claims would be invisible");
            }
            List<ReferralTokenRepository.ReleasedClaim> released = repository.clearExpiredClaims();
            if (!released.isEmpty()) {
                for (ReferralTokenRepository.ReleasedClaim r : released) {
                    // Phase B task 3.27: bind the release's tenant context BEFORE
                    // publishing the audit event, so AuditEventService attributes
                    // the DV_REFERRAL_RELEASED row to the referral's owning tenant
                    // (not SYSTEM_TENANT_ID — that would flood the sentinel + the
                    // row wouldn't be visible to the tenant's admins under FORCE RLS).
                    TenantContext.runWithContext(r.tenantId(), true, () ->
                        publishAudit(null, r.id(), AuditEventType.DV_REFERRAL_RELEASED,
                                Map.of("reason", "timeout")));
                    eventBus.publish(new DomainEvent("referral.released", r.tenantId(),
                            Map.of("referralId", r.id().toString(), "reason", "timeout")));
                }
                // T-53: increment the auto-release counter by the number of
                // claims released in this sweep. Grafana's rate() over this
                // counter surfaces training/workflow issues (admins claiming
                // but not releasing — Keisha Thompson + Devon Kessler lens).
                observabilityMetrics.dvReferralClaimAutoReleaseCounter().increment(released.size());
                log.info("Auto-released {} expired referral claims", released.size());
            }
        });
    }

    /** Marker exception so the controller can map to 409 Conflict. */
    public static class ClaimConflictException extends RuntimeException {
        public ClaimConflictException(String message) { super(message); }
    }

    @Transactional(readOnly = true)
    public String getShelterPhoneForToken(ReferralToken token) {
        if (!"ACCEPTED".equals(token.getStatus())) {
            return null;
        }
        return shelterService.findById(token.getShelterId())
                .map(Shelter::getPhone)
                .orElse(null);
    }

    /**
     * Publish an audit event using the project-wide
     * {@link ApplicationEventPublisher} pattern. The {@code AuditEventService}
     * picks these up via {@code @EventListener} and writes to {@code audit_events}
     * — the same indirection used by {@code UserService.publishAuditEvent}.
     */
    private void publishAudit(UUID actorUserId, UUID targetId, AuditEventType action, Object details) {
        eventPublisher.publishEvent(new AuditEventRecord(
                actorUserId, targetId, action, details, /* ipAddress */ null));
    }

    /**
     * Determine whether the actor is acting in a CoC-admin (or platform-admin)
     * capacity, so the audit trail can record {@code DV_REFERRAL_ADMIN_ACCEPTED}
     * vs {@code DV_REFERRAL_ACCEPTED}. Casey Drummond's chain-of-custody
     * requirement: a court-bound audit must distinguish coordinator screening
     * from admin intervention.
     *
     * <p>Resolved through {@code UserService.isAdminActor(...)} so the
     * referral module never imports {@code auth.domain.User} (Alex Chen
     * ArchUnit boundary).</p>
     */
    private boolean isAdminActor(UUID actorUserId) {
        return userService.isAdminActor(actorUserId);
    }

    private Counter dvReferralCounter(String status) {
        return Counter.builder("fabt.dv.referral.total")
                .tag("status", status)
                .tag("tenant_id", org.fabt.shared.web.TenantContext.tenantTag())
                .register(meterRegistry);
    }

    private void recordResponseTime(ReferralToken token) {
        if (token.getCreatedAt() != null) {
            long responseMs = java.time.Duration.between(token.getCreatedAt(), Instant.now()).toMillis();
            Timer.builder("fabt.dv.referral.response")
                    .description("Time from referral request to shelter response")
                    .register(meterRegistry)
                    .record(java.time.Duration.ofMillis(responseMs));
        }
    }

    private int getDvReferralExpiryMinutes(UUID tenantId) {
        try {
            return tenantService.findById(tenantId)
                    .filter(t -> t.getConfig() != null && t.getConfig().value() != null)
                    .map(t -> {
                        try {
                            JsonNode node = objectMapper.readTree(t.getConfig().value());
                            JsonNode expiry = node.get("dv_referral_expiry_minutes");
                            return expiry != null ? expiry.asInt(DEFAULT_EXPIRY_MINUTES) : DEFAULT_EXPIRY_MINUTES;
                        } catch (tools.jackson.core.JacksonException e) {
                            log.warn("Failed to read DV referral expiry from tenant config, using default: {}", e.getMessage());
                            return DEFAULT_EXPIRY_MINUTES;
                        }
                    })
                    .orElse(DEFAULT_EXPIRY_MINUTES);
        } catch (Exception e) {
            log.warn("Failed to read DV referral expiry from tenant config, using default: {}", e.getMessage());
            return DEFAULT_EXPIRY_MINUTES;
        }
    }
}
