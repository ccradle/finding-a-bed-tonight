package org.fabt.availability;

import java.util.ArrayList;
import java.util.HashMap;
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
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * shelter-match-rules D13 (#319): distance in bed search, and the rule that a
 * DV shelter cannot be placed through it.
 */
@DisplayName("Bed search distance: radius, order, and DV shelters")
class BedSearchDistanceIntegrationTest extends BaseIntegrationTest {

    private static final double[] HERE = {35.5951, -82.5515};
    private static final double[] TWO_MILES = {35.6240, -82.5515};
    private static final double[] FAR = {35.7796, -78.6382};
    private static final double[][] STARTING_POINTS = {HERE, TWO_MILES, FAR, {-35.5951, 97.4485}, {0.0, 0.0}};
    private static final Double[] RADII = {null, 0.1, 1.0, 5.0, 250.0, 500.0};

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;

    private HttpHeaders dvAdminHeaders;
    private UUID near;
    private UUID twoMiles;
    private UUID far;
    private UUID noCoordinates;
    private UUID dvNextDoor;
    private UUID dvFar;

    @BeforeEach
    void setUp() {
        // A fresh tenant per test: search results are cached per tenant for 60 s.
        authHelper.setupTestTenant("dist-it-" + UUID.randomUUID().toString().substring(0, 8));
        authHelper.setupCocAdminUser();
        authHelper.setupOutreachWorkerUser();
        var dvAdmin = authHelper.setupUserWithDvAccess(
                "dvadmin-dist-" + UUID.randomUUID().toString().substring(0, 8) + "@test.fabt.org",
                "DV Admin", new String[]{"COC_ADMIN"});
        dvAdminHeaders = authHelper.headersForUser(dvAdmin);

        far = createShelter("Far", false, FAR, authHelper.cocAdminHeaders());
        twoMiles = createShelter("Two Miles", false, TWO_MILES, authHelper.cocAdminHeaders());
        near = createShelter("Near", false, HERE, authHelper.cocAdminHeaders());
        noCoordinates = createShelter("No Coordinates", false, null, authHelper.cocAdminHeaders());
        dvNextDoor = createShelter("DV Next Door", true, HERE, dvAdminHeaders);
        dvFar = createShelter("DV Far", true, FAR, dvAdminHeaders);
    }

    @Test
    @DisplayName("with a starting point: distances, located shelters nearest first, a shelter without one keeps its place")
    void order() {
        List<UUID> plain = ids(search(authHelper.outreachWorkerHeaders(), "{}"));
        List<Map<String, Object>> results = search(authHelper.outreachWorkerHeaders(), location(HERE, null));

        assertThat(located(results)).containsExactly(near, twoMiles, far);
        assertThat(ids(results).indexOf(noCoordinates)).isEqualTo(plain.indexOf(noCoordinates));
        Map<UUID, Map<String, Object>> byId = byId(results);
        assertThat(byId.get(near)).containsEntry("distanceMiles", 0.0);
        assertThat((Double) byId.get(twoMiles).get("distanceMiles")).isBetween(1.9, 2.1);
        assertThat((Double) byId.get(far).get("distanceMiles")).isBetween(215.0, 225.0);
        // The API leaves null fields out of its JSON.
        assertThat(byId.get(noCoordinates)).doesNotContainKey("distanceMiles");
    }

    @Test
    @DisplayName("a radius leaves out located shelters beyond it, and keeps a shelter with no coordinates")
    void radius() {
        List<Map<String, Object>> results = search(authHelper.outreachWorkerHeaders(), location(HERE, 5.0));

        assertThat(located(results)).containsExactly(near, twoMiles);
        assertThat(ids(results)).containsExactlyInAnyOrder(near, twoMiles, noCoordinates);
        // the radius is compared with the exact distance, not the one shown: about 2.0 miles away
        assertThat(located(search(authHelper.outreachWorkerHeaders(), location(HERE, 1.9)))).containsExactly(near);
        assertThat(located(search(authHelper.outreachWorkerHeaders(), location(HERE, 2.1)))).containsExactly(near, twoMiles);
    }

    @Test
    @DisplayName("a full shelter stays after the shelters with an open bed, however near it is")
    void openBedsBeforeDistance() {
        var full = restTemplate.exchange("/api/v1/shelters/" + near + "/availability", HttpMethod.PATCH,
                new HttpEntity<>(Map.of("populationType", "SINGLE_ADULT", "bedsTotal", 10, "bedsOccupied", 10,
                        "bedsOnHold", 0, "acceptingNewGuests", true), authHelper.cocAdminHeaders()), String.class);
        assertThat(full.getStatusCode().is2xxSuccessful()).as(full.getBody()).isTrue();

        List<UUID> order = ids(search(authHelper.outreachWorkerHeaders(), location(HERE, null)));

        assertThat(order.indexOf(near)).isEqualTo(order.size() - 1);
        assertThat(order.indexOf(twoMiles)).isLessThan(order.indexOf(far));
    }

    @Test
    @DisplayName("without a starting point, or with an empty one, nothing changes: same order, no distance")
    void noStartingPoint() {
        List<Map<String, Object>> results = search(authHelper.outreachWorkerHeaders(), "{}");

        assertThat(ids(results)).containsExactlyInAnyOrder(near, twoMiles, far, noCoordinates);
        assertThat(results).allSatisfy(r -> assertThat(r).doesNotContainKey("distanceMiles"));
        assertThat(search(authHelper.outreachWorkerHeaders(), "{\"location\":{}}")).isEqualTo(results);
        assertThat(search(authHelper.outreachWorkerHeaders(), "{\"location\":null}")).isEqualTo(results);
    }

    @Test
    @DisplayName("attack: no starting point or radius moves, removes or measures a DV shelter")
    void dvShelterCannotBePlaced() {
        assertThat(storedDvCoordinates()).as("DV shelters with stored coordinates").isEqualTo(2);
        List<UUID> plain = ids(search(dvAdminHeaders, "{}"));

        for (double[] from : STARTING_POINTS) {
            for (Double radius : RADII) {
                String probe = "from " + from[0] + "," + from[1] + " radius " + radius;
                Map<String, Object> body = searchBody(dvAdminHeaders, location(from, radius));
                List<Map<String, Object>> results = results(body);

                for (Map<String, Object> r : results) {
                    if (Boolean.TRUE.equals(r.get("dvShelter"))) {
                        assertThat(r).as(probe).doesNotContainKeys("distanceMiles", "latitude", "longitude", "address");
                    }
                }
                // both DV shelters, every time, in the order of a search with no starting point
                List<UUID> withoutDistance = ids(results.stream().filter(r -> !r.containsKey("distanceMiles")).toList());
                assertThat(withoutDistance).as(probe)
                        .isEqualTo(plain.stream().filter(id -> List.of(dvNextDoor, dvFar, noCoordinates).contains(id)).toList());
                // the count is the located shelters inside the radius plus the three without a distance
                assertThat(body.get("totalCount")).as(probe).isEqualTo(located(results).size() + 3);
                if (radius == null) {
                    // nothing is left out, so every shelter without a distance is exactly where it was
                    for (UUID id : withoutDistance) {
                        assertThat(ids(results).indexOf(id)).as(probe).isEqualTo(plain.indexOf(id));
                    }
                }
                // a page limit cuts the same list, and counts the same total
                for (int limit : new int[]{1, 2, 4}) {
                    Map<String, Object> page = searchBody(dvAdminHeaders, location(from, radius).replace("{\"location\"", "{\"limit\":" + limit + ",\"location\""));
                    assertThat(results(page)).as(probe + " limit " + limit).isEqualTo(results.subList(0, Math.min(limit, results.size())));
                    assertThat(page.get("totalCount")).as(probe + " limit " + limit).isEqualTo(body.get("totalCount"));
                }
            }
        }
    }

    @Test
    @DisplayName("attack: moving a DV shelter changes no response to any probe")
    void movingADvShelterChangesNothing() {
        List<Map<String, Object>> before = allProbes();

        // Swap where the two DV shelters are, then put one on the far side of the globe.
        org.fabt.shared.web.TenantContext.runWithContext(authHelper.getTestTenantId(), true, () -> {
            assertThat(jdbcTemplate.update("UPDATE shelter SET latitude = ?, longitude = ? WHERE id = ?", FAR[0], FAR[1], dvNextDoor)).isEqualTo(1);
            assertThat(jdbcTemplate.update("UPDATE shelter SET latitude = ?, longitude = ? WHERE id = ?", -35.5951, 97.4485, dvFar)).isEqualTo(1);
        });
        assertThat(storedDvCoordinates()).isEqualTo(2);

        assertThat(allProbes()).isEqualTo(before);
    }

    @Test
    @DisplayName("a caller without DV access gets no DV shelter, whatever the starting point")
    void withoutDvAccess() {
        for (double[] from : new double[][]{HERE, FAR}) {
            for (Double radius : new Double[]{null, 1.0, 500.0}) {
                assertThat(ids(search(authHelper.outreachWorkerHeaders(), location(from, radius))))
                        .doesNotContain(dvNextDoor, dvFar);
            }
        }
    }

    @Test
    @DisplayName("half a starting point, coordinates off the globe and a bad radius: 400")
    void invalid() {
        for (String body : List.of(
                "{\"location\":{\"latitude\":35.5}}",
                "{\"location\":{\"longitude\":-82.5}}",
                "{\"location\":{\"radiusMiles\":5}}",
                "{\"location\":{\"latitude\":91,\"longitude\":-82.5}}",
                "{\"location\":{\"latitude\":35.5,\"longitude\":181}}",
                "{\"location\":{\"latitude\":35.5,\"longitude\":-82.5,\"radiusMiles\":0}}",
                "{\"location\":{\"latitude\":35.5,\"longitude\":-82.5,\"radiusMiles\":501}}",
                "{\"location\":{\"latitude\":35.5,\"longitude\":-82.5,\"radiusMiles\":-3}}",
                "{\"location\":{\"latitude\":1e999,\"longitude\":-82.5}}",
                "{\"location\":{\"latitude\":\"35.5951N\",\"longitude\":-82.5}}",
                "{\"location\":[35.5,-82.5]}")) {
            ResponseEntity<String> response = restTemplate.exchange("/api/v1/queries/beds", HttpMethod.POST,
                    new HttpEntity<>(body, authHelper.outreachWorkerHeaders()), String.class);
            assertThat(response.getStatusCode()).as(body).isEqualTo(HttpStatus.BAD_REQUEST);
        }
    }

    @Test
    @DisplayName("the starting point is not kept: the search log has no column that could hold it")
    void startingPointIsNotLogged() {
        search(authHelper.outreachWorkerHeaders(), location(HERE, 5.0));

        assertThat(jdbcTemplate.queryForList(
                "SELECT column_name FROM information_schema.columns WHERE table_name = 'bed_search_log'", String.class))
                .containsExactlyInAnyOrder("id", "tenant_id", "population_type", "results_count", "search_ts");
    }

    // ---- helpers ----

    private static String location(double[] from, Double radius) {
        return "{\"location\":{\"latitude\":" + from[0] + ",\"longitude\":" + from[1]
                + (radius == null ? "" : ",\"radiusMiles\":" + radius) + "}}";
    }

    private static List<UUID> ids(List<Map<String, Object>> results) {
        return results.stream().map(r -> UUID.fromString((String) r.get("shelterId"))).toList();
    }

    /** The shelters that carry a distance, in the order returned. */
    private static List<UUID> located(List<Map<String, Object>> results) {
        return ids(results.stream().filter(r -> r.containsKey("distanceMiles")).toList());
    }

    private static Map<UUID, Map<String, Object>> byId(List<Map<String, Object>> results) {
        Map<UUID, Map<String, Object>> byId = new HashMap<>();
        results.forEach(r -> byId.put(UUID.fromString((String) r.get("shelterId")), r));
        return byId;
    }

    /** Every probe's whole response as a caller with DV access, less the age of the counts, which moves with the clock. */
    private List<Map<String, Object>> allProbes() {
        List<Map<String, Object>> all = new ArrayList<>();
        for (double[] from : STARTING_POINTS) {
            for (Double radius : RADII) {
                Map<String, Object> body = searchBody(dvAdminHeaders, location(from, radius));
                results(body).forEach(r -> r.remove("dataAgeSeconds"));
                all.add(body);
            }
        }
        return all;
    }

    /** Read as a caller with DV access: row-level security hides these rows otherwise. */
    private int storedDvCoordinates() {
        Integer[] stored = new Integer[1];
        org.fabt.shared.web.TenantContext.runWithContext(authHelper.getTestTenantId(), true, () ->
                stored[0] = jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM shelter WHERE id IN (?, ?) AND latitude IS NOT NULL AND longitude IS NOT NULL",
                        Integer.class, dvNextDoor, dvFar));
        return stored[0];
    }

    private List<Map<String, Object>> search(HttpHeaders headers, String body) {
        return results(searchBody(headers, body));
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> results(Map<String, Object> body) {
        return (List<Map<String, Object>>) body.get("results");
    }

    private Map<String, Object> searchBody(HttpHeaders headers, String body) {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/queries/beds", HttpMethod.POST, new HttpEntity<>(body, headers),
                new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).as(body).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private UUID createShelter(String name, boolean dv, double[] at, HttpHeaders headers) {
        String group = dv ? "DV_SURVIVOR" : "SINGLE_ADULT";
        Map<String, Object> body = new HashMap<>();
        body.put("name", name + " " + UUID.randomUUID().toString().substring(0, 6));
        body.put("addressStreet", "1 Test St");
        body.put("addressCity", "TestCity");
        body.put("addressState", "NC");
        body.put("addressZip", "27000");
        body.put("phone", "919-555-0000");
        body.put("dvShelter", dv);
        if (at != null) {
            body.put("latitude", at[0]);
            body.put("longitude", at[1]);
        }
        body.put("capacities", List.of(Map.of("populationType", group, "bedsTotal", 10)));

        ResponseEntity<ShelterResponse> response = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.POST, new HttpEntity<>(body, headers), ShelterResponse.class);
        assertThat(response.getStatusCode()).as("create shelter '%s'", name).isEqualTo(HttpStatus.CREATED);
        return response.getBody().id();
    }
}
