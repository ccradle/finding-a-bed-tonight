package org.fabt.availability.api;

import java.time.Duration;
import java.time.Instant;
import java.util.Collection;

/**
 * The age of the counts a person is looking at (shelter-facts-in-answers, D2).
 *
 * <p>The age is that of the <em>oldest</em> report among the groups shown, never
 * the newest, so an old family count cannot hide behind a fresh single-adult
 * count. If any group shown was never reported, or there are no groups, the age
 * is unknown ({@code null}). The shelter's last edit is never used.</p>
 *
 * <p>Every reader of a count's age (search, shelter lists, shelter details, the
 * stale monitor) goes through this class so they cannot disagree.</p>
 */
public final class CountAge {

    private CountAge() {
    }

    /**
     * @param reportedAts {@code count_reported_at} of each group shown; a null
     *                    element means that group was never reported
     * @return age in seconds of the oldest report, or null when unknown
     */
    public static Long ageSeconds(Collection<Instant> reportedAts, Instant now) {
        if (reportedAts == null || reportedAts.isEmpty()) {
            return null;
        }
        Instant oldest = null;
        for (Instant reported : reportedAts) {
            if (reported == null) {
                return null;
            }
            if (oldest == null || reported.isBefore(oldest)) {
                oldest = reported;
            }
        }
        return Math.max(0L, Duration.between(oldest, now).getSeconds());
    }

    /** The oldest report among the groups, or null when any is unknown or there are none. */
    public static Instant oldestReport(Collection<Instant> reportedAts) {
        if (reportedAts == null || reportedAts.isEmpty()) {
            return null;
        }
        Instant oldest = null;
        for (Instant reported : reportedAts) {
            if (reported == null) {
                return null;
            }
            if (oldest == null || reported.isBefore(oldest)) {
                oldest = reported;
            }
        }
        return oldest;
    }
}
