package org.fabt.availability;

import org.fabt.availability.domain.BedSearchRequest.LocationFilter;
import org.fabt.availability.service.SearchDistance;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("Search distance: great-circle miles and the starting point's limits")
class SearchDistanceTest {

    @Test
    @DisplayName("Asheville to Raleigh is about 222 miles; the same point is 0.0")
    void miles() {
        LocationFilter asheville = new LocationFilter(35.5951, -82.5515, null);
        assertThat(SearchDistance.milesTo(asheville, 35.7796, -78.6382)).isBetween(219.0, 225.0);
        assertThat(SearchDistance.milesTo(asheville, 35.5951, -82.5515)).isZero();
    }

    @Test
    @DisplayName("one decimal place, and the far side of the globe does not fail")
    void roundedAndBounded() {
        LocationFilter from = new LocationFilter(0.0, 0.0, null);
        double oneDegree = SearchDistance.milesTo(from, 0.0, 1.0);
        assertThat(oneDegree).isBetween(69.0, 69.2);
        assertThat(SearchDistance.shown(oneDegree)).isEqualTo(69.1);
        assertThat(SearchDistance.shown(0.049)).isEqualTo(0.0);
        assertThat(SearchDistance.milesTo(from, 0.0, 180.0)).isBetween(12430.0, 12440.0);
    }

    @Test
    @DisplayName("no location, a whole starting point, and one with a radius are accepted")
    void accepted() {
        assertThatCode(() -> SearchDistance.validate(null)).doesNotThrowAnyException();
        assertThatCode(() -> SearchDistance.validate(new LocationFilter(null, null, null))).doesNotThrowAnyException();
        assertThatCode(() -> SearchDistance.validate(new LocationFilter(-90.0, 180.0, null))).doesNotThrowAnyException();
        assertThatCode(() -> SearchDistance.validate(new LocationFilter(35.0, -80.0, 500.0))).doesNotThrowAnyException();
        assertThat(SearchDistance.hasStartingPoint(new LocationFilter(null, null, null))).isFalse();
        assertThat(SearchDistance.hasStartingPoint(new LocationFilter(35.0, -80.0, null))).isTrue();
    }

    @Test
    @DisplayName("half a starting point, coordinates off the globe and a bad radius are refused, without echoing the value")
    void refused() {
        LocationFilter[] bad = {
                new LocationFilter(35.0, null, null), new LocationFilter(null, -80.0, null),
                new LocationFilter(null, null, 5.0),
                new LocationFilter(90.01, -80.0, null), new LocationFilter(-91.0, -80.0, null),
                new LocationFilter(35.0, 180.5, null), new LocationFilter(35.0, -181.0, null),
                new LocationFilter(Double.NaN, -80.0, null), new LocationFilter(35.0, Double.POSITIVE_INFINITY, null),
                new LocationFilter(35.0, -80.0, 0.0), new LocationFilter(35.0, -80.0, -1.0),
                new LocationFilter(35.0, -80.0, 500.1), new LocationFilter(35.0, -80.0, Double.NaN),
        };
        for (LocationFilter location : bad) {
            assertThatThrownBy(() -> SearchDistance.validate(location)).as(location.toString())
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageStartingWith("location")
                    .hasMessageNotContaining("35.0").hasMessageNotContaining("80.0");
        }
    }
}
