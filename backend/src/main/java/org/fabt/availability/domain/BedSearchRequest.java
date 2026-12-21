package org.fabt.availability.domain;

import java.util.List;

public record BedSearchRequest(
        String populationType,
        ConstraintFilters constraints,
        LocationFilter location,
        Integer limit,
        // transitional-reentry-support task 4.1 (slice 2B). All optional /
        // null = no filter. Three new shelter-level filters:
        //
        //   shelterTypes — restrict to a set of `shelter_type` enum values
        //                  (e.g. ["TRANSITIONAL", "REENTRY_TRANSITIONAL"]).
        //                  null/empty = no restriction.
        //   county       — case-insensitive county exact match. null = any.
        //   acceptsFelonies — when Boolean.TRUE, apply the three-way logic
        //                     (design D1, warroom H1) over each shelter's
        //                     eligibility_criteria + requires_verification_call:
        //                       (a) explicit false → EXCLUDE
        //                       (b) explicit true  → INCLUDE
        //                       (c) any-null path  → INCLUDE if
        //                           requires_verification_call=true, else EXCLUDE
        //                     null = no filter.
        List<String> shelterTypes,
        String county,
        Boolean acceptsFelonies,
        // chat-natural-questions D6. Further population types for the same
        // search: a shelter matches if it serves the primary type or any of
        // these, and only requested types are returned. Needs populationType.
        // null/empty = the single-type search of before. populationType stays
        // the primary type and is the only one logged, so one question is one
        // demand row.
        List<String> alsoPopulationTypes
) {
    /** The request shape of before {@code alsoPopulationTypes} existed. */
    public BedSearchRequest(String populationType, ConstraintFilters constraints, LocationFilter location,
                            Integer limit, List<String> shelterTypes, String county, Boolean acceptsFelonies) {
        this(populationType, constraints, location, limit, shelterTypes, county, acceptsFelonies, null);
    }

    /**
     * Every population type this search asks for, primary first. Empty when
     * the search has no population filter.
     */
    public java.util.Set<String> requestedPopulationTypes() {
        java.util.Set<String> types = new java.util.LinkedHashSet<>();
        if (populationType != null && !populationType.isBlank()) {
            types.add(populationType);
            if (alsoPopulationTypes != null) {
                types.addAll(alsoPopulationTypes);
            }
        }
        return types;
    }

    public record ConstraintFilters(
            Boolean petsAllowed,
            Boolean wheelchairAccessible,
            Boolean sobrietyRequired,
            Boolean idRequired,
            Boolean referralRequired
    ) {}

    public record LocationFilter(
            Double latitude,
            Double longitude,
            Double radiusMiles
    ) {}

    public int limitOrDefault() {
        return limit != null && limit > 0 ? limit : 20;
    }
}
