package org.fabt.tenant.api;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.errors.ErrorCodes;
import org.fabt.shared.errors.StructuredErrorException;
import org.fabt.shared.web.TenantPathGuard;
import org.fabt.tenant.service.TenantService;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/tenants/{tenantId}/config")
@PreAuthorize("hasRole('COC_ADMIN')")
public class TenantConfigController {

    private final TenantService tenantService;
    private final ApplicationEventPublisher eventPublisher;

    public TenantConfigController(TenantService tenantService, ApplicationEventPublisher eventPublisher) {
        this.tenantService = tenantService;
        this.eventPublisher = eventPublisher;
    }

    @Operation(
            summary = "Get tenant configuration key-value pairs",
            description = "Returns the full configuration map for the specified tenant. Configuration " +
                    "is stored as an arbitrary JSON object (Map<String, Object>) and may include keys " +
                    "such as feature flags, display preferences, or integration settings. Returns an " +
                    "empty map if no configuration has been set. Returns 404 if the tenant does not " +
                    "exist. Requires COC_ADMIN role."
    )
    @GetMapping
    public ResponseEntity<Map<String, Object>> getConfig(
            @Parameter(description = "UUID of the tenant whose configuration to retrieve") @PathVariable UUID tenantId) {
        TenantPathGuard.requireMatchingTenant(tenantId);
        Map<String, Object> config = tenantService.getConfig(tenantId);
        return ResponseEntity.ok(config);
    }

    @Operation(
            summary = "Replace the general tenant configuration",
            description = "Overwrites the configuration map for the specified tenant with the provided " +
                    "JSON object: keys omitted from the request body are removed. Keys that have their " +
                    "own endpoint are the exception and are never changed here: dv_address_visibility, " +
                    "dv_policy_enabled, contact.email, hold_duration_minutes and " +
                    "observability.temperature_threshold_f keep their stored value whether or not the " +
                    "body includes them. Sending one of them back unchanged is accepted (the read, " +
                    "merge, write flow does that); sending a different value returns 400 with " +
                    "errorCode tenant.config.keyHasDedicatedEndpoint and nothing is written. Every " +
                    "call writes an audit row with the names (not the values) of the keys added, " +
                    "removed and changed. Returns the saved configuration. Returns 404 if the tenant " +
                    "does not exist. Requires COC_ADMIN role."
    )
    @PutMapping
    public ResponseEntity<Map<String, Object>> updateConfig(
            @Parameter(description = "UUID of the tenant whose configuration to replace") @PathVariable UUID tenantId,
            @RequestBody Map<String, Object> config,
            Authentication authentication) {
        TenantPathGuard.requireMatchingTenant(tenantId);
        UUID actor = parseUserId(authentication);
        TenantService.ConfigChange change;
        try {
            change = tenantService.replaceGeneralConfig(tenantId, config);
        } catch (TenantService.GuardedConfigKeyException e) {
            // Audit first, then refuse: the row would be lost if the throw came first.
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("config_key", e.key());
            details.put("via", "general_config_put");
            details.put("outcome", "rejected");
            details.put("rejection_code", ErrorCodes.TENANT_CONFIG_KEY_HAS_DEDICATED_ENDPOINT);
            eventPublisher.publishEvent(new AuditEventRecord(actor, null, AuditEventType.TENANT_CONFIG_UPDATED, details, null));
            throw new StructuredErrorException(
                    ErrorCodes.TENANT_CONFIG_KEY_HAS_DEDICATED_ENDPOINT,
                    "The key " + e.key() + " has its own endpoint and cannot be changed here.",
                    Map.of("config_key", e.key()));
        }
        // Key names only. Values may hold credentials (hmis_vendors).
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("config_key", "*");
        details.put("via", "general_config_put");
        details.put("keys_added", change.added());
        details.put("keys_removed", change.removed());
        details.put("keys_changed", change.changed());
        details.put("value_changed", !(change.added().isEmpty() && change.removed().isEmpty() && change.changed().isEmpty()));
        details.put("outcome", "applied");
        eventPublisher.publishEvent(new AuditEventRecord(actor, null, AuditEventType.TENANT_CONFIG_UPDATED, details, null));
        return ResponseEntity.ok(tenantService.getConfig(tenantId));
    }

    private static UUID parseUserId(Authentication authentication) {
        if (authentication == null || authentication.getName() == null) return null;
        try {
            return UUID.fromString(authentication.getName());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
