package org.fabt.shared.security;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.audit.DetachedAuditPersister;
import org.fabt.shared.web.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Re-wraps {@code tenant_dek} rows under the current master-KEK generation
 * (master-kek-dual-key-accept design D4). This is the only piece of code that
 * moves a row from {@code kek_generation = N-1} to {@code N}; data envelopes
 * are untouched because they reference the DEK by kid, not the KEK.
 *
 * <h2>Two-phase loop, shaped by RLS</h2>
 * <ol>
 *   <li><b>Phase 1 — list.</b> {@code SELECT kid, tenant_id ... WHERE kek_generation < current}
 *       under {@link TenantContext#SYSTEM_TENANT_ID}. The {@code tenant_dek}
 *       SELECT policy is PERMISSIVE, so the list is global; binding the system
 *       sentinel (rather than leaving the context unbound) keeps
 *       {@code fabt.rls.tenant_context.empty.count} and the Phase B
 *       {@code FabtPhaseBTenantContextEmpty} alert quiet.</li>
 *   <li><b>Phase 2 — per row.</b> Each row is re-wrapped in its own short
 *       transaction under {@code callWithContext(rowTenant)} so
 *       {@code RlsAwareDataSource} binds {@code app.tenant_id} and the
 *       RESTRICTIVE UPDATE policy admits the write. {@link TenantDekService#rewrapRow}
 *       locks the row ({@code FOR UPDATE SKIP LOCKED}) and updates optimistically.</li>
 * </ol>
 * The loop ends when phase 1 returns nothing, or when a full pass makes no
 * progress (every listed row was locked by another worker) — in that case the
 * remaining count is reported as pending rather than spun on.
 *
 * <h2>Triggers</h2>
 * {@link KekRewrapStartupRunner} (an {@code ApplicationRunner}, before readiness)
 * when {@code FABT_ENCRYPTION_KEY_PREVIOUS} is configured; and the platform-only
 * {@code POST /api/v1/admin/kek/rewrap}. Idempotent: a run with nothing pending
 * re-wraps nothing.
 *
 * <h2>Observability</h2>
 * Gauges {@code fabt.kek.generation}, {@code fabt.kek.previous_configured} (0/1)
 * and {@code fabt.kek.rows_pending_rewrap}; one {@link AuditEventType#MASTER_KEK_REWRAP}
 * row per run (via {@link DetachedAuditPersister}, SYSTEM tenant) with counts only (OWASP Key Management: rotation events are logged
 * with timestamp, operator and authorization). Never logs key material.
 */
@Service
public class KekRewrapService {

    private static final Logger log = LoggerFactory.getLogger(KekRewrapService.class);

    static final int BATCH_SIZE = 100;

    private final TenantDekService tenantDekService;
    private final MasterKekProvider masterKekProvider;
    private final TransactionTemplate perRowTx;
    private final MeterRegistry meterRegistry;                    // may be null
    private final DetachedAuditPersister detachedAuditPersister;  // may be null

    private final AtomicLong pendingGauge = new AtomicLong(-1);

    public KekRewrapService(TenantDekService tenantDekService,
                            MasterKekProvider masterKekProvider,
                            PlatformTransactionManager transactionManager,
                            ObjectProvider<MeterRegistry> meterRegistryProvider,
                            ObjectProvider<DetachedAuditPersister> detachedAuditPersisterProvider) {
        this.tenantDekService = tenantDekService;
        this.masterKekProvider = masterKekProvider;
        this.perRowTx = new TransactionTemplate(transactionManager);
        this.meterRegistry = meterRegistryProvider == null ? null : meterRegistryProvider.getIfAvailable();
        this.detachedAuditPersister = detachedAuditPersisterProvider == null ? null : detachedAuditPersisterProvider.getIfAvailable();
    }

    @PostConstruct
    void registerGauges() {
        if (meterRegistry == null) {
            return;
        }
        Gauge.builder("fabt.kek.generation", masterKekProvider, p -> p.currentGeneration())
                .description("Current master-KEK generation (FABT_ENCRYPTION_KEK_GENERATION)")
                .register(meterRegistry);
        Gauge.builder("fabt.kek.previous_configured", masterKekProvider, p -> p.hasPreviousKey() ? 1 : 0)
                .description("1 while FABT_ENCRYPTION_KEY_PREVIOUS is configured (rotation window open)")
                .register(meterRegistry);
        Gauge.builder("fabt.kek.rows_pending_rewrap", pendingGauge, AtomicLong::doubleValue)
                .description("tenant_dek rows wrapped under a generation below the current one; -1 before first poll")
                .register(meterRegistry);
    }

    /** Outcome of one {@link #rewrapAll} run — counts only, safe to log and return. */
    public record RewrapResult(int fromGeneration, int toGeneration, long rowsRewrapped, long rowsPending) {}

    /** Current state for {@code GET /api/v1/admin/kek/status}. */
    public record Status(int generation, boolean previousConfigured, long rowsPending) {}

    public Status status() {
        long pending = refreshPendingGauge();
        return new Status(masterKekProvider.currentGeneration(), masterKekProvider.hasPreviousKey(), pending);
    }

    /**
     * Re-wraps every pending row under the current generation.
     *
     * @param actorUserId platform operator who triggered the run; null for the startup runner
     */
    public RewrapResult rewrapAll(UUID actorUserId) {
        int to = masterKekProvider.currentGeneration();
        long rewrapped = 0;
        while (true) {
            List<TenantDekService.PendingRewrap> batch = TenantContext.callWithContext(
                    TenantContext.SYSTEM_TENANT_ID, false,
                    () -> tenantDekService.listPendingRewrap(BATCH_SIZE));
            if (batch.isEmpty()) {
                break;
            }
            long progress = 0;
            for (TenantDekService.PendingRewrap row : batch) {
                Boolean done = TenantContext.callWithContext(row.tenantId(), false,
                        () -> perRowTx.execute(status -> tenantDekService.rewrapRow(row.kid())));
                if (Boolean.TRUE.equals(done)) {
                    progress++;
                }
            }
            rewrapped += progress;
            if (progress == 0) {
                // Every listed row was skipped (locked elsewhere or already done by a
                // concurrent worker). Report the remainder as pending instead of spinning.
                break;
            }
        }
        long pending = refreshPendingGauge();
        RewrapResult result = new RewrapResult(to - 1, to, rewrapped, pending);
        log.info("MASTER_KEK_REWRAP generation {} -> {}: rowsRewrapped={} rowsPending={} actor={}",
                result.fromGeneration(), result.toGeneration(), rewrapped, pending, actorUserId);
        publishAudit(result, actorUserId);
        return result;
    }

    /** Recomputes the pending count (cheap: tenant_dek is small) and updates the gauge. */
    @Scheduled(fixedDelay = 300_000L, initialDelay = 30_000L)
    public long refreshPendingGauge() {
        long pending = TenantContext.callWithContext(TenantContext.SYSTEM_TENANT_ID, false,
                tenantDekService::countRowsPendingRewrap);
        pendingGauge.set(pending);
        return pending;
    }

    private void publishAudit(RewrapResult result, UUID actorUserId) {
        if (detachedAuditPersister == null) {
            return;
        }
        Map<String, Object> details = new HashMap<>();
        details.put("fromGeneration", result.fromGeneration());
        details.put("toGeneration", result.toGeneration());
        details.put("rowsRewrapped", result.rowsRewrapped());
        details.put("rowsPending", result.rowsPending());
        details.put("actorUserId", actorUserId == null ? "startup" : actorUserId.toString());
        // Platform-level event: persisted under the SYSTEM tenant sentinel in its own
        // REQUIRES_NEW transaction (same pattern as the tenant-lifecycle platform tombstone).
        detachedAuditPersister.persistDetached(TenantContext.SYSTEM_TENANT_ID,
                new AuditEventRecord(actorUserId, null, AuditEventType.MASTER_KEK_REWRAP, details, null));
    }
}
