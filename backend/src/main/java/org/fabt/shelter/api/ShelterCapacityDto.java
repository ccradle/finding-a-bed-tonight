package org.fabt.shelter.api;

/**
 * Capacity per population type for API requests and responses.
 * Backed by bed_availability snapshots (single source of truth — D10).
 *
 * <p>Issue #65: added {@code bedsOccupied} so CSV import can set current
 * occupancy at onboarding time (Marcus Okafor: "day one shouldn't show
 * 100% availability"). Defaults to 0 for backward compat — existing
 * callers that construct with 2 args use the convenience constructor.</p>
 *
 * <p>shelter-facts-in-answers D1: {@code bedsOccupied} is null when no number
 * was reported. Only imports send it; the shelter form never does. Null keeps
 * the group's current occupied number and is not a report. Any value,
 * including 0, is a report and makes the count fresh.</p>
 */
public record ShelterCapacityDto(
        String populationType,
        int bedsTotal,
        Integer bedsOccupied
) {
    /** Capacity without a reported occupied number (form saves, detail responses). */
    public ShelterCapacityDto(String populationType, int bedsTotal) {
        this(populationType, bedsTotal, null);
    }
}
