package org.fabt.availability;

import java.util.List;

import org.fabt.availability.service.PlaceLookupService;
import org.fabt.availability.service.PlaceLookupService.Place;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PlaceLookupServiceTest {

    private final PlaceLookupService places = new PlaceLookupService(List.of("NC"));

    @Test
    void zipCode_byPrefix_threeDigitsOrMore() {
        assertThat(places.find("28801")).extracting(Place::name).containsExactly("28801");
        assertThat(places.find("288")).isNotEmpty().allSatisfy(p -> assertThat(p.name()).startsWith("288"));
        assertThat(places.find("277")).hasSize(PlaceLookupService.MAX_MATCHES);
        assertThat(places.find("28")).isEmpty();
        assertThat(places.find("99999")).isEmpty();
        assertThat(places.find("288011")).isEmpty();
    }

    @Test
    void cityAndCounty_exactNameFirst_punctuationAndCaseIgnored() {
        assertThat(places.find("asheville").get(0).name()).isEqualTo("Asheville, NC");
        assertThat(places.find("  WINSTON salem ").get(0).name()).isEqualTo("Winston-Salem, NC");
        assertThat(places.find("Asheville, NC").get(0).name()).isEqualTo("Asheville, NC");
        assertThat(places.find("buncombe").get(0)).satisfies(p -> {
            assertThat(p.name()).isEqualTo("Buncombe County, NC");
            assertThat(p.kind()).isEqualTo("COUNTY");
        });
        assertThat(places.find("ashe")).extracting(Place::name).contains("Asheville, NC", "Ashe County, NC");
        assertThat(places.find("salem")).extracting(Place::name).contains("Winston-Salem, NC");
    }

    @Test
    void zipInsideOtherText_andUsualAbbreviations() {
        assertThat(places.find("28801-1234")).extracting(Place::name).containsExactly("28801");
        assertThat(places.find("Asheville 28801")).extracting(Place::name).containsExactly("28801");
        assertThat(places.find("saint pauls").get(0).name()).isEqualTo("St. Pauls, NC");
        assertThat(places.find("st pauls").get(0).name()).isEqualTo("St. Pauls, NC");
        assertThat(places.find("mt airy").get(0).name()).isEqualTo("Mount Airy, NC");
    }

    @Test
    void placesThatShareAName_canBeToldApart() {
        List<Place> fairviews = places.find("fairview");
        assertThat(fairviews).hasSizeGreaterThanOrEqualTo(2);
        assertThat(fairviews).extracting(Place::name).doesNotHaveDuplicates()
                .allSatisfy(n -> assertThat(n).startsWith("Fairview, NC (near "));
    }

    @Test
    void noStates_failsAtStart() {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new PlaceLookupService(List.of()))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void pointsAreOnTheGlobe_andCoarse() {
        Place asheville = places.find("asheville").get(0);
        assertThat(asheville.latitude()).isBetween(35.4, 35.7);
        assertThat(asheville.longitude()).isBetween(-82.7, -82.4);
    }

    @Test
    void nothingForEmptyShortLongOrStrangeText() {
        assertThat(places.find(null)).isEmpty();
        assertThat(places.find("")).isEmpty();
        assertThat(places.find("a")).isEmpty();
        assertThat(places.find("x".repeat(61))).isEmpty();
        assertThat(places.find("%' OR 1=1 --")).isEmpty();
        assertThat(places.find("zzzzqq")).isEmpty();
        assertThat(places.find("nc")).hasSizeLessThanOrEqualTo(PlaceLookupService.MAX_MATCHES);
    }
}
