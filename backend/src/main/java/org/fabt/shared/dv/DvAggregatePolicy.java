package org.fabt.shared.dv;

/**
 * The small-count rule for DV figures that are combined across shelters (#259).
 *
 * <p>A combined DV figure is only useful as protection if it cannot be traced back to one
 * shelter or to a handful of people. Every output that publishes one (the HMIS push and its
 * preview, the HIC and PIT exports, the analytics DV summary) asks this class, so the rule is
 * the same everywhere:</p>
 * <ul>
 *   <li>at least {@value #MIN_SHELTERS} DV shelters must actually contribute beds to the
 *       figure. A shelter that is flagged DV but reports no beds does not count: with one
 *       contributing shelter the "combined" figure is that shelter's own.</li>
 *   <li>the combined bed total must be at least {@value #MIN_CELL}.</li>
 *   <li>a count of people (occupied beds) between 1 and {@code MIN_CELL - 1} is never
 *       published. Zero is not a count of anyone and is allowed.</li>
 * </ul>
 *
 * <p>When the rule says no, the caller leaves the whole DV figure out. It never rounds and
 * never publishes part of it, because a total next to a missing part gives the part away.</p>
 */
public final class DvAggregatePolicy {

    /** Fewest DV shelters that must contribute beds before a combined figure is published. */
    public static final int MIN_SHELTERS = 3;

    /** Smallest bed total, and smallest non-zero count of people, that is published. */
    public static final int MIN_CELL = 5;

    public enum Decision {
        PUBLISH(null),
        TOO_FEW_SHELTERS("Insufficient DV shelters for safe aggregation"),
        TOO_FEW_BEDS("Below minimum cell size of " + MIN_CELL),
        SMALL_PERSON_COUNT("Occupied count below minimum cell size of " + MIN_CELL);

        private final String reason;

        Decision(String reason) {
            this.reason = reason;
        }

        public boolean publish() {
            return this == PUBLISH;
        }

        /** Why the figure is held back, in words safe to show an admin; null when published. */
        public String reason() {
            return reason;
        }
    }

    private DvAggregatePolicy() {
    }

    /**
     * For a figure that carries bed totals only (the HIC inventory row).
     *
     * @param contributingShelters DV shelters with at least one bed in the figure
     * @param totalBeds            combined bed total
     */
    public static Decision forInventory(long contributingShelters, long totalBeds) {
        if (contributingShelters < MIN_SHELTERS) {
            return Decision.TOO_FEW_SHELTERS;
        }
        if (totalBeds < MIN_CELL) {
            return Decision.TOO_FEW_BEDS;
        }
        return Decision.PUBLISH;
    }

    /**
     * For a figure that also carries a count of people (HMIS record, PIT row, DV summary).
     *
     * @param occupied combined occupied beds, which is a count of people
     */
    public static Decision forOccupancy(long contributingShelters, long totalBeds, long occupied) {
        Decision inventory = forInventory(contributingShelters, totalBeds);
        if (!inventory.publish()) {
            return inventory;
        }
        if (occupied > 0 && occupied < MIN_CELL) {
            return Decision.SMALL_PERSON_COUNT;
        }
        return Decision.PUBLISH;
    }
}
