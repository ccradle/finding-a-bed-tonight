package org.fabt.shelter.api;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import jakarta.validation.Valid;
import org.fabt.availability.service.AvailabilityService;
import org.fabt.availability.service.AvailabilityService.AvailabilitySnapshot;
import org.fabt.shelter.domain.DeactivationReason;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.repository.CoordinatorAssignmentRepository;
import org.fabt.shelter.domain.DvAddressPolicy;
import org.fabt.shelter.service.DvAddressRedactionHelper;
import org.fabt.shelter.service.ShelterHsdsMapper;
import org.fabt.shelter.service.ShelterService;
import org.fabt.shelter.service.ShelterService.DeactivationResult;
import org.fabt.shelter.service.ShelterService.ShelterDetail;
import org.fabt.shelter.service.ShelterService.ShelterFilterCriteria;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/shelters")
public class ShelterController {

    private final ShelterService shelterService;
    private final ShelterHsdsMapper hsdsMapper;
    private final CoordinatorAssignmentRepository coordinatorAssignmentRepository;
    private final AvailabilityService availabilityService;
    private final DvAddressRedactionHelper redactionHelper;

    public ShelterController(ShelterService shelterService,
                             ShelterHsdsMapper hsdsMapper,
                             CoordinatorAssignmentRepository coordinatorAssignmentRepository,
                             AvailabilityService availabilityService,
                             DvAddressRedactionHelper redactionHelper) {
        this.shelterService = shelterService;
        this.hsdsMapper = hsdsMapper;
        this.coordinatorAssignmentRepository = coordinatorAssignmentRepository;
        this.availabilityService = availabilityService;
        this.redactionHelper = redactionHelper;
    }

    @Operation(
            summary = "Register a new shelter within the authenticated tenant",
            description = "Creates a shelter record scoped to the caller's tenant. Required fields " +
                    "include name and address. Optional fields include phone, latitude/longitude " +
                    "coordinates, and the dvShelter flag. Shelters marked as dvShelter=true are " +
                    "domestic violence shelters — their records are hidden from users who do not " +
                    "have dvAccess=true on their user profile. Returns 201 with the created shelter " +
                    "including its generated UUID. Returns 400 if validation fails. " +
                    "Requires COC_ADMIN role."
    )
    @PostMapping
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<ShelterResponse> create(@Valid @RequestBody CreateShelterRequest request,
                                                  Authentication authentication) {
        Shelter shelter = shelterService.create(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(responseFor(shelter, authentication));
    }

    /**
     * A shelter as this caller may see it. The response to a change follows the same DV address
     * policy as a read: a caller who may not read a DV shelter's address and coordinates is not
     * sent them back after saving, deactivating or reactivating it.
     */
    private ShelterResponse responseFor(Shelter shelter, Authentication authentication) {
        ShelterResponse response = ShelterResponse.from(shelter);
        if (!shelter.isDvShelter()) {
            return response;
        }
        DvAddressPolicy policy = shelterService.getDvAddressPolicy(
                org.fabt.shared.web.TenantContext.getTenantId());
        return redactionHelper.shouldRedact(shelter, authentication, policy)
                ? DvAddressRedactionHelper.redactAddress(response) : response;
    }

    @Operation(
            summary = "List shelters with optional constraint filters",
            description = "Returns shelters within the authenticated tenant. Each result wraps the " +
                    "shelter record with an availabilitySummary containing totalBedsAvailable (sum " +
                    "of beds_available across all population types), populationTypesServed count, " +
                    "lastUpdated (most recent snapshot_ts), dataAgeSeconds, and dataFreshness " +
                    "(FRESH/AGING/STALE/UNKNOWN). All filter parameters are optional — omit all " +
                    "filters to retrieve every shelter. When one or more filters are provided, only " +
                    "shelters whose constraints match ALL specified filters are returned (AND logic). " +
                    "DV shelters are automatically excluded for users without dvAccess. Supports " +
                    "optional pagination: pass page (0-indexed) and size (default 20) to receive a " +
                    "paginated response with content array, page, size, totalElements, and totalPages. " +
                    "Omit page to receive the full unpaginated array. " +
                    "Pass mine=true for only the shelters the caller may update: for a coordinator, " +
                    "the assigned ones; administrators still receive all. " +
                    "Requires any authenticated role."
    )
    @GetMapping
    public ResponseEntity<?> list(
            @Parameter(description = "Only shelters the caller may update. A coordinator receives the assigned shelters.")
            @RequestParam(required = false, defaultValue = "false") boolean mine,
            @Parameter(description = "Filter to shelters that allow pets. Omit to not filter on this constraint.")
            @RequestParam(required = false) Boolean petsAllowed,
            @Parameter(description = "Filter to wheelchair-accessible shelters. Omit to not filter on this constraint.")
            @RequestParam(required = false) Boolean wheelchairAccessible,
            @Parameter(description = "Filter to shelters that require sobriety. Omit to not filter on this constraint.")
            @RequestParam(required = false) Boolean sobrietyRequired,
            @Parameter(description = "Filter by population type served (e.g., 'FAMILIES', 'SINGLE_MEN', 'SINGLE_WOMEN', 'YOUTH'). Omit to not filter on this constraint.")
            @RequestParam(required = false) String populationType,
            @Parameter(description = "Page number (0-indexed). Omit for all results.")
            @RequestParam(required = false) Integer page,
            @Parameter(description = "Page size. Defaults to 20 when page is specified.")
            @RequestParam(required = false, defaultValue = "20") int size,
            Authentication authentication) {
        boolean hasFilters = petsAllowed != null || wheelchairAccessible != null
                || sobrietyRequired != null || populationType != null;

        List<Shelter> shelterList;
        if (hasFilters) {
            ShelterFilterCriteria criteria = new ShelterFilterCriteria(
                    petsAllowed, wheelchairAccessible, sobrietyRequired, populationType);
            shelterList = shelterService.findFiltered(criteria);
        } else {
            shelterList = shelterService.findByTenantId();
        }
        // Same rule as the availability update: only a coordinator without an administrator role is limited (#356).
        if (mine && isCoordinatorOnly(authentication)) {
            Set<UUID> assigned = Set.copyOf(
                    coordinatorAssignmentRepository.findShelterIdsByUserId(UUID.fromString(authentication.getName())));
            shelterList = shelterList.stream().filter(s -> assigned.contains(s.getId())).toList();
        }

        // Build availability summaries from latest snapshots
        List<AvailabilitySnapshot> allSnapshots = availabilityService.getLatestByTenantId(
                org.fabt.shared.web.TenantContext.getTenantId());
        Map<UUID, List<AvailabilitySnapshot>> snapshotsByShelter = allSnapshots.stream()
                .collect(java.util.stream.Collectors.groupingBy(AvailabilitySnapshot::shelterId));

        // DV address redaction policy
        DvAddressPolicy policy = shelterService.getDvAddressPolicy(
                org.fabt.shared.web.TenantContext.getTenantId());

        List<ShelterListResponse> responses = shelterList.stream()
                .map(s -> {
                    List<AvailabilitySnapshot> shelterSnapshots = snapshotsByShelter.get(s.getId());
                    ShelterListResponse.AvailabilitySummary summary = buildAvailabilitySummary(shelterSnapshots);
                    ShelterListResponse resp = ShelterListResponse.from(s, summary);
                    // Redact DV shelter address per policy (FVPSA)
                    if (redactionHelper.shouldRedact(s, authentication, policy)) {
                        resp = new ShelterListResponse(
                                DvAddressRedactionHelper.redactAddress(resp.shelter()), resp.availabilitySummary());
                    }
                    return resp;
                })
                .toList();

        // Apply pagination if page parameter is provided
        if (page != null) {
            int totalCount = responses.size();
            int totalPages = (totalCount + size - 1) / size;
            int fromIndex = Math.min(page * size, totalCount);
            int toIndex = Math.min(fromIndex + size, totalCount);
            List<ShelterListResponse> pageContent = responses.subList(fromIndex, toIndex);
            return ResponseEntity.ok(Map.of(
                    "content", pageContent,
                    "page", page,
                    "size", size,
                    "totalElements", totalCount,
                    "totalPages", totalPages
            ));
        }

        return ResponseEntity.ok(responses);
    }

    private boolean isCoordinatorOnly(Authentication authentication) {
        return hasRole(authentication, "ROLE_COORDINATOR")
                && !hasRole(authentication, "ROLE_COC_ADMIN")
                && !hasRole(authentication, "ROLE_PLATFORM_ADMIN");
    }

    private ShelterListResponse.AvailabilitySummary buildAvailabilitySummary(
            List<AvailabilitySnapshot> snapshots) {
        if (snapshots == null || snapshots.isEmpty()) {
            return new ShelterListResponse.AvailabilitySummary(
                    null, 0, null, null, "UNKNOWN", false);
        }
        // a group that is not accepting new guests has no bed to offer, as in bed search (chat-task-coverage D7a)
        int totalAvail = snapshots.stream().filter(AvailabilitySnapshot::acceptingNewGuests).mapToInt(AvailabilitySnapshot::bedsAvailable).sum();
        java.time.Instant latest = snapshots.stream()
                .map(AvailabilitySnapshot::snapshotTs)
                .filter(ts -> ts != null)
                .max(java.time.Instant::compareTo)
                .orElse(null);
        // Age of the oldest report among the groups (shelter-facts D2), not the newest row.
        Long ageSeconds = org.fabt.availability.api.CountAge.ageSeconds(
                snapshots.stream().map(AvailabilitySnapshot::countReportedAt).toList(), java.time.Instant.now());
        String freshness = org.fabt.observability.DataFreshness.fromAgeSeconds(ageSeconds).name();
        return new ShelterListResponse.AvailabilitySummary(
                totalAvail, snapshots.size(), latest, ageSeconds, freshness,
                snapshots.stream().anyMatch(s -> !s.acceptingNewGuests()));
    }

    @Operation(
            summary = "Get full shelter details including constraints and capacity",
            description = "Returns comprehensive details for a single shelter: basic info (name, " +
                    "address, phone, coordinates), constraint profile (sobriety required, pets " +
                    "allowed, wheelchair accessible, ID required, referral required, curfew time, " +
                    "max stay days, population types served), and bed capacity breakdown by " +
                    "population type. Pass format=hsds to receive the response in HSDS 3.0 " +
                    "(Human Services Data Specification) JSON format instead of the native format — " +
                    "useful for interoperability with other HMIS systems. Returns 404 if the shelter " +
                    "does not exist within the caller's tenant. Requires any authenticated role."
    )
    @GetMapping("/{id}")
    public ResponseEntity<?> getById(
            @Parameter(description = "UUID of the shelter to retrieve") @PathVariable UUID id,
            @Parameter(description = "Response format. Omit for native format. Set to 'hsds' for HSDS 3.0 JSON output.")
            @RequestParam(required = false) String format,
            Authentication authentication) {
        ShelterDetail detail = shelterService.getDetail(id);

        // Enrich with availability data
        List<AvailabilitySnapshot> snapshots = availabilityService.getLatestByShelterId(id);
        List<ShelterDetailResponse.AvailabilityDto> availDtos = snapshots.stream()
                .map(s -> new ShelterDetailResponse.AvailabilityDto(
                        s.populationType(), s.bedsTotal(), s.bedsOccupied(), s.bedsOnHold(),
                        s.bedsAvailable(), s.acceptingNewGuests(), s.overflowBeds(),
                        s.snapshotTs(), s.dataAgeSeconds(), s.dataFreshness()
                ))
                .toList();
        ShelterDetail enriched = new ShelterDetail(
                detail.shelter(), detail.constraints(), detail.capacities(), availDtos);

        // DV address redaction (FVPSA) — policy-based per tenant
        DvAddressPolicy policy = shelterService.getDvAddressPolicy(
                org.fabt.shared.web.TenantContext.getTenantId());

        if ("hsds".equalsIgnoreCase(format)) {
            Map<String, Object> hsds = hsdsMapper.toHsds(enriched);
            // Redact HSDS physical_address for DV shelters if policy restricts
            if (redactionHelper.shouldRedact(detail.shelter(), authentication, policy)) {
                @SuppressWarnings("unchecked")
                Map<String, Object> location = (Map<String, Object>) hsds.get("location");
                if (location != null) {
                    location.remove("physical_address");
                    location.put("latitude", null);
                    location.put("longitude", null);
                }
            }
            return ResponseEntity.ok(hsds);
        }

        ShelterDetailResponse response = ShelterDetailResponse.from(enriched);
        if (redactionHelper.shouldRedact(detail.shelter(), authentication, policy)) {
            // Redact the shelter sub-object's address fields
            response = new ShelterDetailResponse(
                    DvAddressRedactionHelper.redactAddress(response.shelter()),
                    response.constraints(), response.capacities(), response.availability());
        }
        return ResponseEntity.ok(response);
    }

    @Operation(
            summary = "Update a shelter's profile information",
            description = "Updates the specified shelter's mutable fields (name, address, phone, " +
                    "coordinates, dvShelter flag, constraints, capacity). Coordinators can only " +
                    "update shelters they are explicitly assigned to — attempting to update an " +
                    "unassigned shelter returns 403 AccessDeniedException. COC_ADMIN and " +
                    "PLATFORM_ADMIN can update any shelter in the tenant. Returns the updated " +
                    "shelter record. Returns 404 if the shelter does not exist. " +
                    "Requires COORDINATOR (assigned only), COC_ADMIN, or PLATFORM_ADMIN role."
    )
    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('COORDINATOR', 'COC_ADMIN')")
    public ResponseEntity<ShelterResponse> update(
            @Parameter(description = "UUID of the shelter to update") @PathVariable UUID id,
            @Valid @RequestBody UpdateShelterRequest request,
            Authentication authentication) {
        boolean isCoordinatorOnly = isCoordinatorOnly(authentication);

        // Coordinators must be assigned to this shelter
        if (isCoordinatorOnly) {
            UUID userId = UUID.fromString(authentication.getName());
            if (!coordinatorAssignmentRepository.isAssigned(userId, id)) {
                throw new AccessDeniedException("Coordinator is not assigned to this shelter");
            }
        }

        // DV flag changes require COC_ADMIN+ — coordinators cannot change dvShelter
        if (request.dvShelter() != null && isCoordinatorOnly) {
            // Check if the value is actually changing
            Shelter existing = shelterService.findById(id)
                    .orElseThrow(() -> new java.util.NoSuchElementException("Shelter not found: " + id));
            if (request.dvShelter() != existing.isDvShelter()) {
                throw new AccessDeniedException("Coordinator cannot change DV shelter status");
            }
        }

        // A caller the DV address policy does not allow to see this shelter's location cannot
        // change it either: their form holds blanks, not the address.
        Shelter current = shelterService.findById(id)
                .orElseThrow(() -> new java.util.NoSuchElementException("Shelter not found: " + id));
        if (current.isDvShelter() && redactionHelper.shouldRedact(current, authentication,
                shelterService.getDvAddressPolicy(org.fabt.shared.web.TenantContext.getTenantId()))) {
            // Removing DV status would publish the location they may not see.
            if (Boolean.FALSE.equals(request.dvShelter())) {
                throw new AccessDeniedException(
                        "The DV address policy does not allow this account to remove DV status");
            }
            request = request.withoutLocation();
        }

        UUID actorUserId = UUID.fromString(authentication.getName());
        Shelter shelter = shelterService.update(id, request, actorUserId);
        return ResponseEntity.ok(responseFor(shelter, authentication));
    }

    @Operation(
            summary = "List coordinators assigned to a shelter",
            description = "Returns the user IDs of coordinators assigned to the specified shelter. " +
                    "Requires COC_ADMIN role."
    )
    @GetMapping("/{id}/coordinators")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<List<java.util.UUID>> listCoordinators(
            @Parameter(description = "UUID of the shelter") @PathVariable java.util.UUID id) {
        shelterService.findById(id)
                .orElseThrow(() -> new java.util.NoSuchElementException("Shelter not found: " + id));
        return ResponseEntity.ok(coordinatorAssignmentRepository.findUserIdsByShelterId(id));
    }

    @Operation(
            summary = "Assign a coordinator user to a shelter",
            description = "Creates an assignment linking a user (who should have the COORDINATOR role) " +
                    "to the specified shelter. Once assigned, the coordinator can update that shelter's " +
                    "profile via PUT /api/v1/shelters/{id}. The shelter must exist within the caller's " +
                    "tenant — returns 404 if not found. The request body must include the userId of the " +
                    "user to assign. Assigning an already-assigned coordinator is idempotent. " +
                    "Returns 200 on success. Requires COC_ADMIN role."
    )
    @PostMapping("/{id}/coordinators")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<Void> assignCoordinator(
            @Parameter(description = "UUID of the shelter to assign the coordinator to") @PathVariable UUID id,
            @Valid @RequestBody AssignCoordinatorRequest request) {
        // Verify shelter exists and belongs to tenant
        shelterService.findById(id)
                .orElseThrow(() -> new java.util.NoSuchElementException("Shelter not found: " + id));

        // the user must be in the caller's tenant too
        shelterService.requireUserInTenant(request.userId());
        coordinatorAssignmentRepository.assign(request.userId(), id);
        return ResponseEntity.ok().build();
    }

    @Operation(
            summary = "Remove a coordinator assignment from a shelter",
            description = "Removes the assignment linking the specified user to the specified shelter. " +
                    "After removal, the user can no longer update this shelter (unless they also hold " +
                    "COC_ADMIN role). The shelter must exist within the caller's " +
                    "tenant — returns 404 if not found. Removing a non-existent assignment is " +
                    "idempotent and returns 204. Requires COC_ADMIN role."
    )
    @DeleteMapping("/{id}/coordinators/{userId}")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<Void> unassignCoordinator(
            @Parameter(description = "UUID of the shelter") @PathVariable UUID id,
            @Parameter(description = "UUID of the coordinator user to unassign") @PathVariable UUID userId) {
        // Verify shelter exists and belongs to tenant
        shelterService.findById(id)
                .orElseThrow(() -> new java.util.NoSuchElementException("Shelter not found: " + id));

        coordinatorAssignmentRepository.unassign(userId, id);
        return ResponseEntity.noContent().build();
    }

    @Operation(
            summary = "Deactivate a shelter",
            description = "Deactivates a shelter, making it invisible in bed search. Active holds are " +
                    "cancelled and outreach workers are notified. For DV shelters with pending referrals, " +
                    "a confirmation is required. Requires COC_ADMIN role."
    )
    @PatchMapping("/{id}/deactivate")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<?> deactivate(
            @Parameter(description = "UUID of the shelter to deactivate") @PathVariable UUID id,
            @Valid @RequestBody DeactivateShelterRequest request,
            Authentication authentication) {
        UUID actorUserId = UUID.fromString(authentication.getName());

        DeactivationReason reason;
        try {
            reason = DeactivationReason.valueOf(request.reason());
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(
                    Map.of("error", "INVALID_REASON",
                            "message", "Invalid deactivation reason. Valid values are: TEMPORARY_CLOSURE, SEASONAL_END, PERMANENT_CLOSURE, CODE_VIOLATION, FUNDING_LOSS, OTHER"));
        }

        DeactivationResult result = shelterService.deactivate(id, reason, request.confirmDv(), actorUserId);

        return switch (result) {
            case DeactivationResult.ConfirmationRequired confirmation ->
                    ResponseEntity.status(HttpStatus.CONFLICT).body(
                            Map.of("error", "DV_CONFIRMATION_REQUIRED",
                                    "confirmationRequired", true,
                                    "message", "This DV shelter has " + confirmation.pendingDvReferrals()
                                            + " pending referrals. Confirm to proceed.",
                                    "pendingDvReferrals", confirmation.pendingDvReferrals()));
            case DeactivationResult.Success success ->
                    ResponseEntity.ok(responseFor(success.shelter(), authentication));
        };
    }

    @Operation(
            summary = "Reactivate a shelter",
            description = "Reactivates a previously deactivated shelter, making it visible in bed search " +
                    "again. Clears all deactivation metadata. Requires COC_ADMIN role."
    )
    @PatchMapping("/{id}/reactivate")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<ShelterResponse> reactivate(
            @Parameter(description = "UUID of the shelter to reactivate") @PathVariable UUID id,
            Authentication authentication) {
        UUID actorUserId = UUID.fromString(authentication.getName());

        Shelter shelter = shelterService.reactivate(id, actorUserId);
        return ResponseEntity.ok(responseFor(shelter, authentication));
    }

    private boolean hasRole(Authentication authentication, String role) {
        return authentication.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .anyMatch(a -> a.equals(role));
    }
}
