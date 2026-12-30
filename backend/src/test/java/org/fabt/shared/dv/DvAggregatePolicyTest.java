package org.fabt.shared.dv;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.fabt.shared.dv.DvAggregatePolicy.Decision;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class DvAggregatePolicyTest {

    @ParameterizedTest(name = "{0} shelters, {1} beds -> {2}")
    @CsvSource({
            "0, 0,  TOO_FEW_SHELTERS",
            "1, 1,  TOO_FEW_SHELTERS",
            "1, 40, TOO_FEW_SHELTERS",
            "2, 40, TOO_FEW_SHELTERS",
            "3, 3,  TOO_FEW_BEDS",
            "3, 4,  TOO_FEW_BEDS",
            "3, 5,  PUBLISH",
            "7, 90, PUBLISH",
    })
    void inventory(long shelters, long beds, Decision expected) {
        assertEquals(expected, DvAggregatePolicy.forInventory(shelters, beds));
    }

    @ParameterizedTest(name = "{0} shelters, {1} beds, {2} occupied -> {3}")
    @CsvSource({
            "1, 1,  1,  TOO_FEW_SHELTERS",
            "2, 40, 30, TOO_FEW_SHELTERS",
            "3, 4,  4,  TOO_FEW_BEDS",
            "3, 30, 1,  SMALL_PERSON_COUNT",
            "3, 30, 4,  SMALL_PERSON_COUNT",
            "3, 30, 0,  PUBLISH",
            "3, 30, 5,  PUBLISH",
            "3, 30, 30, PUBLISH",
    })
    void occupancy(long shelters, long beds, long occupied, Decision expected) {
        assertEquals(expected, DvAggregatePolicy.forOccupancy(shelters, beds, occupied));
    }

    @Test
    void theShelterRuleIsCheckedBeforeTheOthers() {
        // one shelter, one bed, one person: the case the issue was filed for
        assertEquals(Decision.TOO_FEW_SHELTERS, DvAggregatePolicy.forOccupancy(1, 1, 1));
    }

    @Test
    void onlyAHeldBackFigureHasAReason() {
        assertTrue(Decision.PUBLISH.publish());
        assertNull(Decision.PUBLISH.reason());
        for (Decision d : Decision.values()) {
            if (d != Decision.PUBLISH) {
                assertFalse(d.publish());
                assertNotNull(d.reason());
            }
        }
    }
}
