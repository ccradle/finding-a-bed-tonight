package org.fabt.availability.service;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.fabt.availability.domain.BedAvailability;
import org.fabt.availability.repository.BedAvailabilityRepository;
import org.fabt.shared.audit.AuditEventEntity;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.audit.repository.AuditEventRepository;
import org.fabt.shared.cache.AvailabilityCacheKeys;
import org.fabt.shared.cache.CacheNames;
import org.fabt.shared.cache.TenantScopedCacheService;
import org.fabt.shared.config.JsonString;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.service.ShelterService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.ObjectMapper;

/**
 * Demo count refresh (shelter-facts-in-answers D11).
 *
 * <p>Since a count's age is when a person last reported it, the demo tenants,
 * which nobody staffs, would show every count as days old. On a schedule this
 * job re-reports each demo shelter's counts unchanged, so the demo reads as a
 * community whose coordinators keep their counts current.</p>
 *
 * <p>Safety: it acts only on tenant ids listed in
 * {@code fabt.demo-count-refresh.tenant-ids} (empty by default, never a real
 * community), never changes a number, skips inactive shelters, publishes no
 * availability event (nothing changed), and writes one audit row per tenant
 * per run. Rows are attributed to {@value #UPDATED_BY}.</p>
 */
@Service
public class DemoCountRefreshService {

    public static final String UPDATED_BY = "demo-refresh";

    private static final Logger log = LoggerFactory.getLogger(DemoCountRefreshService.class);

    private final List<UUID> tenantIds;
    private final BedAvailabilityRepository repository;
    private final ShelterService shelterService;
    private final TenantScopedCacheService cacheService;
    private final AuditEventRepository auditEventRepository;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate tx;

    public DemoCountRefreshService(
            @Value("${fabt.demo-count-refresh.tenant-ids:}") List<UUID> tenantIds,
            BedAvailabilityRepository repository,
            ShelterService shelterService,
            TenantScopedCacheService cacheService,
            AuditEventRepository auditEventRepository,
            ObjectMapper objectMapper,
            PlatformTransactionManager transactionManager) {
        this.tenantIds = tenantIds == null ? List.of() : List.copyOf(tenantIds);
        this.repository = repository;
        this.shelterService = shelterService;
        this.cacheService = cacheService;
        this.auditEventRepository = auditEventRepository;
        this.objectMapper = objectMapper;
        this.tx = new TransactionTemplate(transactionManager);
        if (!this.tenantIds.isEmpty()) {
            log.info("Demo count refresh is ON for {} tenant(s)", this.tenantIds.size());
        }
    }

    @Scheduled(cron = "${fabt.demo-count-refresh.cron:0 0 9 * * *}", zone = "${fabt.demo-count-refresh.zone:UTC}")
    public void scheduledRefresh() {
        if (tenantIds.isEmpty()) {
            return;
        }
        refresh(tenantIds);
    }

    /**
     * Re-reports unchanged counts for the given tenants.
     *
     * @return rows written per tenant id
     */
    public Map<UUID, Integer> refresh(List<UUID> tenants) {
        Map<UUID, Integer> written = new HashMap<>();
        for (UUID tenantId : tenants) {
            try {
                // dvAccess=true: the demo's DV shelters are refreshed too; under RLS
                // they are invisible without it.
                int rows = TenantContext.callWithContext(tenantId, true, () -> refreshTenant(tenantId));
                written.put(tenantId, rows);
            } catch (RuntimeException e) {
                log.error("Demo count refresh failed for tenant {}: {}", tenantId, e.getMessage(), e);
                written.put(tenantId, 0);
            }
        }
        return written;
    }

    private int refreshTenant(UUID tenantId) {
        List<BedAvailability> latest = repository.findLatestByTenantId(tenantId);
        Set<UUID> shelterIds = latest.stream().map(BedAvailability::getShelterId).collect(Collectors.toSet());
        Set<UUID> active = shelterService.findAllById(shelterIds).stream()
                .filter(Shelter::isActive)
                .map(Shelter::getId)
                .collect(Collectors.toSet());

        int rows = 0;
        for (BedAvailability group : latest) {
            if (!active.contains(group.getShelterId())) {
                continue;
            }
            // One short transaction per group: reportUnchanged takes the hold advisory lock.
            BedAvailability saved = tx.execute(status ->
                    repository.reportUnchanged(group.getShelterId(), group.getPopulationType(), UPDATED_BY));
            if (saved != null) {
                rows++;
            }
        }
        if (rows > 0) {
            AvailabilityCacheKeys.evictAll(cacheService);
            cacheService.evict(CacheNames.SHELTER_LIST, "latest");
        }
        writeAuditRow(tenantId, active.size(), rows);
        log.info("Demo count refresh: tenant={} shelters={} rows={}", tenantId, active.size(), rows);
        return rows;
    }

    private void writeAuditRow(UUID tenantId, int shelters, int rows) {
        try {
            Map<String, Object> details = new HashMap<>();
            details.put("shelters", shelters);
            details.put("rows", rows);
            // Direct repository write, as in BedHoldsReconciliationJobConfig: a system
            // job has no actor, and the row is attributed to the bound tenant.
            auditEventRepository.save(new AuditEventEntity(tenantId, null, null,
                    AuditEventType.DEMO_COUNTS_REFRESHED.name(),
                    new JsonString(objectMapper.writeValueAsString(details)), null));
        } catch (Exception e) {
            log.error("Failed to write DEMO_COUNTS_REFRESHED audit row: {}", e.getMessage(), e);
        }
    }
}
