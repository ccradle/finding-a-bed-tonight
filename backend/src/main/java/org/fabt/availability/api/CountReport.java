package org.fabt.availability.api;

/**
 * How a new {@code bed_availability} row relates to a person's report of the
 * count (shelter-facts-in-answers, design D1).
 *
 * <p>Every writer must pass one explicitly. There is deliberately no default,
 * so a new caller cannot make a system event look like a fresh report by
 * omission.</p>
 */
public enum CountReport {

    /**
     * A person reported the count now: coordinator or administrator update,
     * an API-key client, or an import row that carried an occupied number.
     * {@code count_reported_at} = the insert time.
     */
    REPORTED_NOW,

    /**
     * The numbers changed or were rewritten without anyone reporting them:
     * hold placed, arrived, cancelled, expired or released; reconciliation;
     * shelter deactivation; shelter details saved. {@code count_reported_at}
     * is the group's latest report, read inside the INSERT statement.
     */
    CARRY_FORWARD,

    /**
     * A new shelter or new group whose count nobody has reported.
     * {@code count_reported_at} = NULL, which reads as "unknown".
     */
    NOT_REPORTED
}
