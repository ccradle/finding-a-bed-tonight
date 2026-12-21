package org.fabt.availability;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shelter.api.ShelterResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@code alsoPopulationTypes} on {@code POST /api/v1/queries/beds}
 * (chat-natural-questions D6, task 4.2; spec bed-availability-query).
 *
 * <p>One search may ask for more than one population type: "beds for a woman"
 * is women-only beds and single adult beds. A shelter matches when it serves
 * any requested type, only requested types are returned, and the search is
 * one demand row under the primary type.
 *
 * <p>A fresh tenant per test keeps the tenant-scoped availability cache and
 * the search log free of other tests' rows. DV visibility is covered in
 * {@code DvShelterConcurrentIsolationTest}, where row-level security is set up.
 */
@DisplayName("Bed search across additional population types")
class BedSearchAlsoPopulationTypesIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;

    private UUID tenantId;
    private UUID womenOnly;
    private UUID singleAdult;
    private UUID both;
    private UUID family;

    @BeforeEach
    void setUp() {
        String slug = "also-pop-" + UUID.randomUUID().toString().substring(0, 8);
        tenantId = authHelper.setupTestTenant(slug).getId();
        authHelper.setupCocAdminUser();
        authHelper.setupOutreachWorkerUser();

        womenOnly = createShelter("Women Only House", "WOMEN_ONLY");
        singleAdult = createShelter("Single Adult House", "SINGLE_ADULT");
        both = createShelter("Mixed House", "WOMEN_ONLY", "SINGLE_ADULT", "VETERAN");
        family = createShelter("Family House", "FAMILY_WITH_CHILDREN");
    }

    @Test
    @DisplayName("Two types: shelters serving either are returned, each with only the requested types")
    void twoTypes_unionOfShelters_onlyRequestedTypesReturned() {
        List<Map<String, Object>> results = search(Map.of(
                "populationType", "WOMEN_ONLY",
                "alsoPopulationTypes", List.of("SINGLE_ADULT")));

        assertThat(ids(results)).containsExactlyInAnyOrder(womenOnly, singleAdult, both);
        assertThat(typesOf(results, womenOnly)).containsExactly("WOMEN_ONLY");
        assertThat(typesOf(results, singleAdult)).containsExactly("SINGLE_ADULT");
        assertThat(typesOf(results, both))
                .as("the veteran beds of the mixed shelter were not asked for")
                .containsExactlyInAnyOrder("WOMEN_ONLY", "SINGLE_ADULT");
    }

    @Test
    @DisplayName("Field omitted or empty: the single-type search of before")
    void fieldOmitted_behavesAsBefore() {
        List<Map<String, Object>> omitted = search(Map.of("populationType", "WOMEN_ONLY"));
        assertThat(ids(omitted)).containsExactlyInAnyOrder(womenOnly, both);
        assertThat(typesOf(omitted, both)).containsExactly("WOMEN_ONLY");

        List<Map<String, Object>> empty = search(Map.of(
                "populationType", "WOMEN_ONLY", "alsoPopulationTypes", List.of()));
        assertThat(ids(empty)).containsExactlyInAnyOrder(womenOnly, both);

        assertThat(ids(search(Map.of())))
                .as("no population filter still returns every shelter")
                .contains(womenOnly, singleAdult, both, family);
    }

    @Test
    @DisplayName("Repeating the primary type changes nothing")
    void primaryRepeated_noDuplicates() {
        List<Map<String, Object>> results = search(Map.of(
                "populationType", "WOMEN_ONLY",
                "alsoPopulationTypes", List.of("WOMEN_ONLY", "WOMEN_ONLY")));
        assertThat(ids(results)).containsExactlyInAnyOrder(womenOnly, both);
        assertThat(typesOf(results, both)).containsExactly("WOMEN_ONLY");
    }

    @Test
    @DisplayName("Unknown type, or the field without populationType: 400")
    void invalidUse_returns400() {
        ResponseEntity<Map<String, Object>> unknown = post(Map.of(
                "populationType", "WOMEN_ONLY", "alsoPopulationTypes", List.of("NOT_A_TYPE")));
        assertThat(unknown.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        @SuppressWarnings("unchecked")
        Map<String, Object> ctx = (Map<String, Object>) unknown.getBody().get("context");
        assertThat(ctx.get("detail")).asString().contains("NOT_A_TYPE").contains("SINGLE_ADULT");

        ResponseEntity<Map<String, Object>> noPrimary = post(Map.of(
                "alsoPopulationTypes", List.of("SINGLE_ADULT")));
        assertThat(noPrimary.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        List<String> withNull = new ArrayList<>();
        withNull.add(null);
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("populationType", "WOMEN_ONLY");
        body.put("alsoPopulationTypes", withNull);
        assertThat(post(body).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        assertThat(logRows())
                .as("a rejected search is not logged as demand")
                .isEmpty();
    }

    @Test
    @DisplayName("One demand row, under the primary type, with the combined result count")
    void oneLogRow_primaryType_combinedCount() {
        search(Map.of("populationType", "WOMEN_ONLY", "alsoPopulationTypes", List.of("SINGLE_ADULT")));

        List<Map<String, Object>> rows = logRows();
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).get("population_type")).isEqualTo("WOMEN_ONLY");
        assertThat(rows.get(0).get("results_count")).isEqualTo(3);
    }

    @Test
    @DisplayName("Unmet only when nothing was found in either type")
    void zeroResults_onlyWhenNeitherTypeFound() {
        // Nobody serves youth here; single adult beds exist.
        search(Map.of("populationType", "YOUTH_18_24", "alsoPopulationTypes", List.of("SINGLE_ADULT")));
        search(Map.of("populationType", "YOUTH_18_24", "alsoPopulationTypes", List.of("YOUTH_UNDER_18")));

        List<Map<String, Object>> rows = logRows();
        assertThat(rows).hasSize(2);
        assertThat(rows).extracting(r -> r.get("population_type")).containsOnly("YOUTH_18_24");
        assertThat(rows).extracting(r -> r.get("results_count"))
                .as("the first search found single adult beds, so it is not unmet demand; the second found nothing")
                .containsExactlyInAnyOrder(2, 0);
    }

    // ---------------------------------------------------------------------

    private UUID createShelter(String name, String... populationTypes) {
        Map<String, Object> constraints = new java.util.HashMap<>();
        constraints.put("sobrietyRequired", false);
        constraints.put("idRequired", false);
        constraints.put("referralRequired", false);
        constraints.put("petsAllowed", false);
        constraints.put("wheelchairAccessible", true);
        constraints.put("populationTypesServed", populationTypes);

        List<Map<String, Object>> capacities = new ArrayList<>();
        for (String pt : populationTypes) {
            capacities.add(Map.of("populationType", pt, "bedsTotal", 10));
        }

        Map<String, Object> body = new java.util.HashMap<>();
        body.put("name", name);
        body.put("addressStreet", "1 Test St");
        body.put("addressCity", "TestCity");
        body.put("addressState", "NC");
        body.put("addressZip", "27000");
        body.put("phone", "919-555-0000");
        body.put("dvShelter", false);
        body.put("constraints", constraints);
        body.put("capacities", capacities);
        body.put("county", "Wake");
        body.put("shelterType", "EMERGENCY");

        ResponseEntity<ShelterResponse> response = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, authHelper.cocAdminHeaders()), ShelterResponse.class);
        assertThat(response.getStatusCode()).as("create shelter '%s'", name).isEqualTo(HttpStatus.CREATED);
        UUID id = response.getBody().id();

        for (String pt : populationTypes) {
            ResponseEntity<Map<String, Object>> patched = restTemplate.exchange(
                    "/api/v1/shelters/" + id + "/availability", HttpMethod.PATCH,
                    new HttpEntity<>(Map.of(
                            "populationType", pt, "bedsTotal", 10, "bedsOccupied", 2,
                            "bedsOnHold", 0, "acceptingNewGuests", true), authHelper.cocAdminHeaders()),
                    new ParameterizedTypeReference<>() {});
            assertThat(patched.getStatusCode()).as("availability %s for '%s'", pt, name).isEqualTo(HttpStatus.OK);
        }
        return id;
    }

    private ResponseEntity<Map<String, Object>> post(Map<String, Object> body) {
        return restTemplate.exchange(
                "/api/v1/queries/beds", HttpMethod.POST,
                new HttpEntity<>(body, authHelper.outreachWorkerHeaders()),
                new ParameterizedTypeReference<>() {});
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> search(Map<String, Object> body) {
        ResponseEntity<Map<String, Object>> response = post(body);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return (List<Map<String, Object>>) response.getBody().get("results");
    }

    private static List<UUID> ids(List<Map<String, Object>> results) {
        return results.stream().map(r -> UUID.fromString((String) r.get("shelterId"))).toList();
    }

    @SuppressWarnings("unchecked")
    private static List<String> typesOf(List<Map<String, Object>> results, UUID shelterId) {
        Map<String, Object> shelter = results.stream()
                .filter(r -> shelterId.toString().equals(r.get("shelterId")))
                .findFirst().orElseThrow();
        return ((List<Map<String, Object>>) shelter.get("availability")).stream()
                .map(a -> (String) a.get("populationType")).toList();
    }

    /** Demand rows of this test's tenant. setUp sends no search, so every row is the test's own. */
    private List<Map<String, Object>> logRows() {
        return jdbcTemplate.queryForList(
                "SELECT population_type, results_count FROM bed_search_log WHERE tenant_id = ?", tenantId);
    }
}
