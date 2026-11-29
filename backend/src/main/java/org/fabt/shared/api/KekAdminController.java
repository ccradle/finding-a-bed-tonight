package org.fabt.shared.api;

import java.util.UUID;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.fabt.auth.platform.PlatformAdminOnly;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.security.KekRewrapService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Platform-operator surface for the master-KEK rotation window
 * (master-kek-dual-key-accept design D4). Lives in {@code shared.api} because
 * platform-admin controllers sit in their owning module and the KEK belongs
 * to {@code shared.security}. Guarded exactly like
 * {@code TenantKeyRotationController}: {@code PLATFORM_OPERATOR} role plus
 * {@link PlatformAdminOnly} (platform-admin access-log aspect).
 *
 * <p>Responses carry generations and counts only — never key material.
 *
 * <p>Audit shape for {@code POST /rewrap}: the {@code PlatformAdminLogger} aspect
 * writes the platform-admin access-log row (actor, justification, {@code emits}) and
 * {@link KekRewrapService} publishes the {@code MASTER_KEK_REWRAP} event with the
 * counts. Two rows per operator-triggered run is intentional: who/why, and what happened.
 */
@RestController
@RequestMapping("/api/v1/admin/kek")
@Tag(name = "Platform Admin — master KEK rotation",
     description = "Status and on-demand re-wrap of tenant_dek rows during a master-KEK rotation window.")
public class KekAdminController {

    private static final Logger log = LoggerFactory.getLogger(KekAdminController.class);

    private final KekRewrapService kekRewrapService;

    public KekAdminController(KekRewrapService kekRewrapService) {
        this.kekRewrapService = kekRewrapService;
    }

    @Operation(summary = "Master-KEK rotation status",
            description = "Current KEK generation, whether FABT_ENCRYPTION_KEY_PREVIOUS is configured "
                    + "(rotation window open), and how many tenant_dek rows are still wrapped under an older "
                    + "generation. Platform operators only.")
    @GetMapping("/status")
    @PreAuthorize("hasRole('PLATFORM_OPERATOR')")
    // Read-only: platform GET endpoints (e.g. PlatformObservabilityController) carry
    // @PreAuthorize alone; @PlatformAdminOnly is for state-changing platform actions.
    public ResponseEntity<KekRewrapService.Status> status() {
        return ResponseEntity.ok(kekRewrapService.status());
    }

    @Operation(summary = "Re-wrap tenant_dek rows under the current master-KEK generation",
            description = "Idempotent. Re-wraps every tenant_dek row whose kek_generation is below the "
                    + "current generation, one row per transaction under that row's tenant context. "
                    + "Requires FABT_ENCRYPTION_KEY_PREVIOUS to be configured for rows one generation back; "
                    + "rows further back are refused and left pending. Emits MASTER_KEK_REWRAP with counts. "
                    + "Returns 202 with {fromGeneration, toGeneration, rowsRewrapped, rowsPending}.")
    @PostMapping("/rewrap")
    @PreAuthorize("hasRole('PLATFORM_OPERATOR')")
    @PlatformAdminOnly(
            reason = "Master-KEK re-wrap touches every tenant's wrapped DEK; platform authority required",
            emits = AuditEventType.MASTER_KEK_REWRAP)
    public ResponseEntity<KekRewrapService.RewrapResult> rewrap(Authentication auth) {
        UUID actor = parseActorOrNull(auth);
        log.info("PLATFORM_OPERATOR-triggered master-KEK re-wrap: actor={}", actor);
        KekRewrapService.RewrapResult result = kekRewrapService.rewrapAll(actor);
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(result);
    }

    private static UUID parseActorOrNull(Authentication auth) {
        if (auth == null || auth.getName() == null) return null;
        try {
            return UUID.fromString(auth.getName());
        } catch (IllegalArgumentException notAUuid) {
            return null;
        }
    }
}
