package org.fabt.availability.api;

import java.util.Arrays;
import java.util.stream.Collectors;

import io.swagger.v3.oas.annotations.Operation;
import org.fabt.availability.domain.BedSearchRequest;
import org.fabt.availability.service.BedSearchService;
import org.fabt.availability.service.BedSearchService.BedSearchResponse;
import org.fabt.shelter.domain.ShelterType;
import org.fabt.surge.service.SurgeEventService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/queries")
public class BedSearchController {

    private final BedSearchService bedSearchService;
    private final SurgeEventService surgeEventService;

    public BedSearchController(BedSearchService bedSearchService, SurgeEventService surgeEventService) {
        this.bedSearchService = bedSearchService;
        this.surgeEventService = surgeEventService;
    }

    @Operation(
            summary = "Search for available shelter beds with constraint filters",
            description = "Searches for shelters with real-time bed availability data, ranked to surface " +
                    "the most actionable placements first. Accepts optional filters: populationType " +
                    "(e.g., SINGLE_ADULT, FAMILY_WITH_CHILDREN), alsoPopulationTypes (further population " +
                    "types for the same search: a shelter matches if it serves populationType or any of " +
                    "them, only requested types are returned, and populationType is required with it; " +
                    "unknown values return 400), constraint filters (petsAllowed, " +
                    "wheelchairAccessible, sobrietyRequired, idRequired, referralRequired), location " +
                    "(latitude and longitude together, optional radiusMiles above 0 and at most 500; " +
                    "otherwise 400), and limit (default 20). With a location, each located shelter carries " +
                    "distanceMiles (great-circle, one decimal place), shelters farther than radiusMiles are " +
                    "left out, and the located shelters are put nearest first among those with an open bed " +
                    "(and again among those with none). A shelter without coordinates has no distance, is " +
                    "not left out, and keeps the place it has in a search with no location. A DV shelter " +
                    "never has a distance, is never included or left out by the radius, and likewise keeps " +
                    "its place, which does not depend on where it is. The location is " +
                    "used for the one request and is not logged or stored. " +
                    "Amenity filters (petsAllowed, wheelchairAccessible): set to true to require the " +
                    "amenity. Barrier filters (sobrietyRequired, idRequired, referralRequired): set to " +
                    "false to exclude shelters with that barrier. Omit any filter for no preference. " +
                    "Results are ranked: (1) shelters with " +
                    "beds_available > 0 appear first, (2) shelters with fewer barriers rank higher, " +
                    "(3) among equal barrier levels, more beds_available ranks higher. Each result " +
                    "includes beds_available (derived: beds_total - beds_occupied - beds_on_hold), " +
                    "data_age_seconds (seconds since a person last reported the count, taken from the " +
                    "oldest report among the groups returned), and data_freshness " +
                    "(FRESH < 2h, AGING 2-8h, STALE > 8h, UNKNOWN if any group was never reported). " +
                    "constraints is absent when the shelter has no stored rules, which does not mean " +
                    "that nothing is required. When present it also carries curfewTime (HH:mm), " +
                    "maxStayDays, intakeHours and documentationRequired if stored; these four are " +
                    "never sent for a DV shelter, and nothing marks that they were left out. " +
                    "DV shelters are " +
                    "excluded via row-level security for users without dvAccess. " +
                    "Requires any authenticated role."
    )
    @PostMapping("/beds")
    public ResponseEntity<BedSearchResponse> searchBeds(@RequestBody(required = false) BedSearchRequest request) {
        if (request == null) {
            request = new BedSearchRequest(null, null, null, null, null, null, null);
        }
        // Validate shelterTypes against the ShelterType enum at the controller
        // boundary (slice 2D verify W2). Unknown values previously matched
        // nothing and silently returned an empty result — confusing UX. The
        // shelter-type-taxonomy "Invalid shelter type value returns 400"
        // spec scenario expects a 400 with a list of valid values; we surface
        // it as IllegalArgumentException → GlobalExceptionHandler 400.
        validateShelterTypes(request.shelterTypes());
        validateAlsoPopulationTypes(request);
        org.fabt.availability.service.SearchDistance.validate(request.location());

        boolean surgeActive = surgeEventService.getActive().isPresent();
        BedSearchResponse response = bedSearchService.search(request, surgeActive);
        return ResponseEntity.ok(response);
    }

    /**
     * chat-natural-questions D6: {@code alsoPopulationTypes} widens a search
     * that already names a primary type, and every value must be a known
     * population type. Anything else is a 400, not a silently empty result.
     */
    private static void validateAlsoPopulationTypes(BedSearchRequest request) {
        java.util.List<String> also = request.alsoPopulationTypes();
        if (also == null || also.isEmpty()) return;
        if (request.populationType() == null || request.populationType().isBlank()) {
            throw new IllegalArgumentException("alsoPopulationTypes needs populationType");
        }
        for (String s : also) {
            boolean known = s != null && Arrays.stream(org.fabt.shelter.domain.PopulationType.values())
                    .anyMatch(p -> p.name().equals(s));
            if (!known) {
                String valid = Arrays.stream(org.fabt.shelter.domain.PopulationType.values())
                        .map(Enum::name)
                        .collect(java.util.stream.Collectors.joining(", "));
                throw new IllegalArgumentException(
                        "Unknown population type in alsoPopulationTypes: '" + s + "'. Valid values: " + valid);
            }
        }
    }

    private static void validateShelterTypes(java.util.List<String> shelterTypes) {
        if (shelterTypes == null || shelterTypes.isEmpty()) return;
        for (String s : shelterTypes) {
            if (s == null || s.isBlank()) continue;
            try {
                ShelterType.valueOf(s);
            } catch (IllegalArgumentException e) {
                String valid = Arrays.stream(ShelterType.values())
                        .map(Enum::name)
                        .collect(Collectors.joining(", "));
                throw new IllegalArgumentException(
                        "Invalid shelterType '" + s + "'; valid values: " + valid);
            }
        }
    }
}
