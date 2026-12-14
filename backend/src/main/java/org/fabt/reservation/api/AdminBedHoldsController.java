package org.fabt.reservation.api;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.fabt.availability.domain.BedAvailability;
import org.fabt.availability.repository.BedAvailabilityRepository;
import org.fabt.reservation.domain.Reservation;
import org.fabt.reservation.repository.ReservationRepository.HeldRow;
import org.fabt.reservation.service.ReservationService;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.service.ShelterService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Bed Maintenance (OpenSpec {@code bed-maintenance}, #101): COC_ADMIN-only view
 * of every live hold in the tenant plus admin release of one hold or all holds
 * for a shelter+population.
 *
 * <p>Authority is {@code COC_ADMIN} only (founder decision 2026-12-13). No
 * {@code PLATFORM_ADMIN} alias reference (#170) and no platform-operator view:
 * hold maintenance is a tenant concern. Tenant scoping comes from RLS plus the
 * explicit tenant predicate in the repository; cross-tenant ids and DV holds
 * invisible to the caller surface as 404, never 403, so a probe learns nothing.</p>
 *
 * <p>{@code beds_on_hold} is never written here. Release cancels the backing
 * reservation(s) through {@link ReservationService#releaseHeldByAdmin}, which
 * recomputes the cache (design D1). Release-all loops in this controller so each
 * hold is its own transaction through the Spring proxy (design D2).</p>
 *
 * <p>Both POST endpoints are intentionally absent from the DemoGuard allowlist
 * (fail-secure) and carry a friendly block message there.</p>
 */
@RestController
@RequestMapping("/api/v1/admin/bed-holds")
public class AdminBedHoldsController {

    private static final Logger log = LoggerFactory.getLogger(AdminBedHoldsController.class);

    private final ReservationService reservationService;
    private final BedAvailabilityRepository availabilityRepository;
    private final ShelterService shelterService;

    public AdminBedHoldsController(ReservationService reservationService,
                                   BedAvailabilityRepository availabilityRepository,
                                   ShelterService shelterService) {
        this.reservationService = reservationService;
        this.availabilityRepository = availabilityRepository;
        this.shelterService = shelterService;
    }

    public record ReleaseRequest(
            @Schema(description = "Why the hold is being released. Operational text; do not include client details.",
                    minLength = 1, maxLength = 500)
            @NotBlank @Size(min = 1, max = 500) String reason) {}

    public record HoldView(UUID reservationId, UUID shelterId, String shelterName, String populationType,
                           UUID createdByUserId, String createdByDisplayName, Instant createdAt,
                           Instant expiresAt, long ageSeconds, String source, String state) {}

    public record PairView(UUID shelterId, String shelterName, String populationType, int bedsOnHold,
                           int heldCount, Instant snapshotTs, String updatedBy, String state) {}

    public record BedHoldsResponse(Instant generatedAt, List<HoldView> holds, List<PairView> pairs) {}

    public record ReleaseFailure(UUID reservationId, String error) {}

    public record ReleaseAllResponse(int released, List<ReleaseFailure> failed) {}

    @Operation(summary = "List every live bed hold in the tenant (COC_ADMIN)",
            description = "Every HELD reservation with who placed it, when it expires and a diagnostic state "
                    + "(ACTIVE | OVERDUE), plus the latest beds_on_hold snapshot per shelter+population with "
                    + "CONSISTENT | UNBACKED. DV shelters appear only for callers with dv_access. "
                    + "Encrypted client fields are never returned.")
    @GetMapping
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<BedHoldsResponse> list() {
        Instant now = Instant.now();
        UUID tenantId = TenantContext.getTenantId();
        List<HeldRow> rows = reservationService.findHeldRowsForTenant();
        List<BedAvailability> latest = availabilityRepository.findLatestByTenantId(tenantId);

        Set<UUID> shelterIds = new java.util.HashSet<>();
        rows.forEach(r -> shelterIds.add(r.shelterId()));
        latest.stream().filter(ba -> ba.getBedsOnHold() > 0).forEach(ba -> shelterIds.add(ba.getShelterId()));
        Map<UUID, String> shelterNames = shelterIds.isEmpty() ? Map.of()
                : shelterService.findAllById(shelterIds).stream()
                        .collect(Collectors.toMap(Shelter::getId, Shelter::getName, (a, b) -> a));

        Map<String, Integer> heldCounts = new HashMap<>();
        List<HoldView> holds = new ArrayList<>(rows.size());
        for (HeldRow r : rows) {
            heldCounts.merge(pairKey(r.shelterId(), r.populationType()), 1, Integer::sum);
            String source = r.notes() != null && r.notes().startsWith("Manual offline hold") ? "manual"
                    : r.hasClientAttribution() ? "navigator" : "api";
            String state = r.expiresAt().isBefore(now) ? "OVERDUE" : "ACTIVE";
            holds.add(new HoldView(r.reservationId(), r.shelterId(), shelterNames.get(r.shelterId()),
                    r.populationType(), r.createdByUserId(), r.createdByDisplayName(), r.createdAt(),
                    r.expiresAt(), Math.max(0, Duration.between(r.createdAt(), now).getSeconds()), source, state));
        }

        List<PairView> pairs = new ArrayList<>();
        Set<String> seen = new java.util.HashSet<>();
        for (BedAvailability ba : latest) {
            String key = pairKey(ba.getShelterId(), ba.getPopulationType());
            int held = heldCounts.getOrDefault(key, 0);
            if (ba.getBedsOnHold() == 0 && held == 0) continue;
            seen.add(key);
            String state = ba.getBedsOnHold() == held ? "CONSISTENT" : "UNBACKED";
            pairs.add(new PairView(ba.getShelterId(), shelterNames.get(ba.getShelterId()), ba.getPopulationType(),
                    ba.getBedsOnHold(), held, ba.getSnapshotTs(), ba.getUpdatedBy(), state));
        }
        // A HELD row whose pair has no snapshot yet (should not happen; surfaced rather than hidden).
        for (Map.Entry<String, Integer> e : heldCounts.entrySet()) {
            if (seen.contains(e.getKey())) continue;
            String[] parts = e.getKey().split("\\|", 2);
            UUID sid = UUID.fromString(parts[0]);
            pairs.add(new PairView(sid, shelterNames.get(sid), parts[1], 0, e.getValue(), null, null, "UNBACKED"));
        }
        return ResponseEntity.ok(new BedHoldsResponse(now, holds, pairs));
    }

    @Operation(summary = "Release one bed hold (COC_ADMIN)",
            description = "Cancels the HELD reservation with the given reason, recomputes beds_on_hold, writes a "
                    + "BED_HOLD_FORCE_RELEASED audit row and notifies the hold's creator. 400 bad reason, "
                    + "404 unknown/other tenant/DV without access, 409 not HELD.")
    @PostMapping("/{reservationId}/release")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<ReservationResponse> release(
            @Parameter(description = "Reservation id") @PathVariable UUID reservationId,
            @Valid @RequestBody ReleaseRequest request,
            Authentication authentication) {
        UUID actor = UUID.fromString(authentication.getName());
        Reservation released = reservationService.releaseHeldByAdmin(reservationId, actor, request.reason(), "single");
        return ResponseEntity.ok(ReservationResponse.from(released));
    }

    @Operation(summary = "Release every bed hold for a shelter and population (COC_ADMIN)",
            description = "Fetches the HELD reservations for the pair at call time and releases each as its own "
                    + "transaction, continuing past per-row failures. Holds created after the fetch are untouched. "
                    + "Coordinators receive one summary notification per call.")
    @PostMapping("/shelters/{shelterId}/{populationType}/release-all")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<ReleaseAllResponse> releaseAll(
            @PathVariable UUID shelterId,
            @PathVariable String populationType,
            @Valid @RequestBody ReleaseRequest request,
            Authentication authentication) {
        UUID actor = UUID.fromString(authentication.getName());
        List<Reservation> held = reservationService.findHeldByShelterAndPopulation(shelterId, populationType);
        int released = 0;
        List<ReleaseFailure> failed = new ArrayList<>();
        List<UUID> creators = new ArrayList<>();
        for (Reservation r : held) {
            try {
                reservationService.releaseHeldByAdmin(r.getId(), actor, request.reason(), "all");
                released++;
                creators.add(r.getUserId());
            } catch (RuntimeException e) {
                log.warn("Admin release-all: hold {} at {} failed: {}", r.getId(), shelterId, e.getMessage());
                failed.add(new ReleaseFailure(r.getId(), e.getMessage()));
            }
        }
        if (released > 0) {
            reservationService.publishAdminReleaseSummary(shelterId, populationType, actor,
                    request.reason().trim(), released, creators);
        }
        return ResponseEntity.ok(new ReleaseAllResponse(released, failed));
    }

    private static String pairKey(UUID shelterId, String populationType) {
        return shelterId + "|" + populationType;
    }
}
