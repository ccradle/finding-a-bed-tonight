package org.fabt.availability.service;

import org.fabt.availability.domain.BedSearchRequest.LocationFilter;

/**
 * Distance from a search's starting point to a shelter (shelter-match-rules D13).
 *
 * <p>The starting point is where a person is. It is used for the one request
 * and is never logged, counted or stored: nothing here writes it anywhere.</p>
 *
 * <p>Callers must not ask for the distance to a DV shelter. {@code BedSearchService}
 * does not call {@link #milesTo} for one, so that a DV shelter's coordinates never
 * take part in a filter, a distance or an order.</p>
 */
public final class SearchDistance {

    public static final double MAX_RADIUS_MILES = 500.0;
    private static final double EARTH_RADIUS_MILES = 3958.7613;

    private SearchDistance() {
    }

    /** True when the search carries a starting point. Call {@link #validate} first. */
    public static boolean hasStartingPoint(LocationFilter location) {
        return location != null && location.latitude() != null && location.longitude() != null;
    }

    /**
     * Refuses half a starting point, coordinates off the globe, and a radius that
     * is not above 0 and at most {@value #MAX_RADIUS_MILES} miles. The messages name the field
     * and the limits, never the value sent.
     */
    public static void validate(LocationFilter location) {
        if (location == null) return;
        Double lat = location.latitude();
        Double lng = location.longitude();
        Double radius = location.radiusMiles();
        if ((lat == null) != (lng == null)) {
            throw new IllegalArgumentException("location needs both latitude and longitude");
        }
        if (lat == null) {
            if (radius != null) {
                throw new IllegalArgumentException("location.radiusMiles needs latitude and longitude");
            }
            return;
        }
        if (!Double.isFinite(lat) || lat < -90.0 || lat > 90.0) {
            throw new IllegalArgumentException("location.latitude must be between -90 and 90");
        }
        if (!Double.isFinite(lng) || lng < -180.0 || lng > 180.0) {
            throw new IllegalArgumentException("location.longitude must be between -180 and 180");
        }
        if (radius != null && !(Double.isFinite(radius) && radius > 0.0 && radius <= MAX_RADIUS_MILES)) {
            throw new IllegalArgumentException("location.radiusMiles must be above 0 and at most 500");
        }
    }

    /** Great-circle miles from the starting point. Compare this with a radius; {@link #shown} is for display. */
    public static double milesTo(LocationFilter from, double latitude, double longitude) {
        double lat1 = Math.toRadians(from.latitude());
        double lat2 = Math.toRadians(latitude);
        double dLat = lat2 - lat1;
        double dLng = Math.toRadians(longitude - from.longitude());
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1.0, Math.sqrt(a)));
    }

    /** A distance as it is sent: one decimal place. */
    public static double shown(double miles) {
        return Math.round(miles * 10.0) / 10.0;
    }
}
