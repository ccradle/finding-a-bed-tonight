package org.fabt.availability.service;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.fabt.availability.domain.BedSearchResult;
import org.fabt.availability.domain.BedSearchResult.PopulationAvailability;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("Distance order: located shelters nearest first, shelters without a distance do not move")
class DistanceOrderTest {

    @Test
    @DisplayName("a shelter without a distance keeps its place; the others fill the remaining places nearest first")
    void placesAreKept() {
        List<BedSearchResult> ranked = new ArrayList<>(List.of(
                r("far", 9.0, 5), r("none-1", null, 5), r("near", 1.0, 5), r("mid", 4.0, 5), r("none-2", null, 5)));

        BedSearchService.orderLocatedByDistance(ranked, false);

        assertThat(names(ranked)).containsExactly("near", "none-1", "mid", "far", "none-2");
    }

    @Test
    @DisplayName("a full shelter stays after every shelter with an open bed, however near it is")
    void openBedsFirst() {
        List<BedSearchResult> ranked = new ArrayList<>(List.of(
                r("open-far", 9.0, 2), r("open-none", null, 2), r("open-near", 3.0, 2),
                r("full-none", null, 0), r("full-far", 8.0, 0), r("full-next-door", 0.1, 0)));

        BedSearchService.orderLocatedByDistance(ranked, false);

        assertThat(names(ranked)).containsExactly(
                "open-near", "open-none", "open-far", "full-none", "full-next-door", "full-far");
    }

    @Test
    @DisplayName("equal distances keep their rank; no located shelter, one shelter and none at all are left alone")
    void edges() {
        List<BedSearchResult> ties = new ArrayList<>(List.of(r("a", 2.0, 1), r("b", 2.0, 1), r("c", 1.0, 1)));
        BedSearchService.orderLocatedByDistance(ties, false);
        assertThat(names(ties)).containsExactly("c", "a", "b");

        List<BedSearchResult> none = new ArrayList<>(List.of(r("x", null, 1), r("y", null, 0)));
        BedSearchService.orderLocatedByDistance(none, false);
        assertThat(names(none)).containsExactly("x", "y");

        List<BedSearchResult> empty = new ArrayList<>();
        BedSearchService.orderLocatedByDistance(empty, false);
        assertThat(empty).isEmpty();
    }

    @Test
    @DisplayName("during a surge, temporary beds count as open")
    void surge() {
        List<BedSearchResult> ranked = new ArrayList<>(List.of(overflowOnly("overflow-far", 9.0), overflowOnly("overflow-near", 1.0)));
        BedSearchService.orderLocatedByDistance(ranked, true);
        assertThat(names(ranked)).containsExactly("overflow-near", "overflow-far");
    }

    private static List<String> names(List<BedSearchResult> results) {
        return results.stream().map(BedSearchResult::shelterName).toList();
    }

    private static BedSearchResult r(String name, Double distance, int open) {
        return result(name, distance, new PopulationAvailability("SINGLE_ADULT", 10, 10 - open, 0, open, true, 0));
    }

    private static BedSearchResult overflowOnly(String name, Double distance) {
        return result(name, distance, new PopulationAvailability("SINGLE_ADULT", 10, 10, 0, 0, true, 3));
    }

    private static BedSearchResult result(String name, Double distance, PopulationAvailability availability) {
        return new BedSearchResult(UUID.randomUUID(), name, null, null, null, null, List.of(availability),
                0L, "FRESH", distance, null, false, false, "EMERGENCY", null, false);
    }
}
