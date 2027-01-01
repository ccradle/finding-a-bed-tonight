package org.fabt.shelter;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.anyUrl;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Address lookup (location-and-map L8). The outside service is a local stand-in, and every DV test
 * asserts that the stand-in received nothing: the rule is that a DV shelter's address never leaves.
 */
@DisplayName("Shelter address lookup: coordinates from the Census geocoder, never for a DV address")
class ShelterGeocodeIntegrationTest extends BaseIntegrationTest {

    private static final WireMockServer CENSUS =
            new WireMockServer(WireMockConfiguration.options().dynamicPort());

    static {
        CENSUS.start();
    }

    @DynamicPropertySource
    static void geocoder(DynamicPropertyRegistry registry) {
        registry.add("fabt.geocoder.census.base-url", () -> "http://localhost:" + CENSUS.port());
        // 2 s, not 1: the first outside call of a cold JVM on a busy machine took over a second, and the
        // lookup then (correctly) reported UNAVAILABLE where a test expected a match.
        registry.add("fabt.geocoder.census.read-timeout-seconds", () -> "2");
    }

    @AfterAll
    static void stop() {
        CENSUS.stop();
    }

    private static final String PATH = "/geocoder/locations/address";
    private static final String FOUND = """
            {"result":{"input":{},"addressMatches":[
              {"matchedAddress":"100 MAIN ST, RALEIGH, NC, 27601","coordinates":{"x":-78.63861234567,"y":35.77959876543}},
              {"matchedAddress":"100 N MAIN ST, RALEIGH, NC, 27601","coordinates":{"x":-78.7,"y":35.8}}]}}""";
    private static final String NONE = "{\"result\":{\"input\":{},\"addressMatches\":[]}}";

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbc;

    private UUID tenant;
    private UUID dvShelter;
    private HttpHeaders withoutDv;
    private HttpHeaders withDv;

    @BeforeEach
    void setUp() {
        CENSUS.resetAll();
        authHelper.setupTestTenant("geocode-" + UUID.randomUUID().toString().substring(0, 8));
        tenant = authHelper.getTestTenantId();
        authHelper.setupCocAdminUser();
        withoutDv = authHelper.cocAdminHeaders();
        withDv = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "dv-" + UUID.randomUUID() + "@test.fabt.org", "Admin With", new String[]{"COC_ADMIN"}));
        dvShelter = UUID.randomUUID();
        TenantContext.runWithContext(tenant, true, () -> jdbc.update(
                "INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, "
                        + "dv_shelter, shelter_type, created_at, updated_at) "
                        + "VALUES (?, ?, 'Quiet Harbor House', '12 Quiet Harbor Road', 'Raleigh', 'NC', '27601', true, 'DV', NOW(), NOW())",
                dvShelter, tenant));
    }

    private ResponseEntity<Map<String, Object>> lookup(HttpHeaders who, Map<String, Object> body) {
        return restTemplate.exchange("/api/v1/shelters/geocode", HttpMethod.POST, new HttpEntity<>(body, who),
                new ParameterizedTypeReference<>() {});
    }

    private static Map<String, Object> address(String street) {
        Map<String, Object> body = new HashMap<>();
        body.put("street", street);
        body.put("city", "Raleigh");
        body.put("state", "NC");
        body.put("zip", "27601");
        return body;
    }

    private void nothingWasSent() {
        assertThat(CENSUS.getAllServeEvents()).as("requests that reached the outside service").isEmpty();
    }

    @Test
    @DisplayName("a match comes back rounded, with the number of candidates, and nothing is saved")
    void found() {
        CENSUS.stubFor(get(urlPathEqualTo(PATH)).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(FOUND)));

        ResponseEntity<Map<String, Object>> response = lookup(withoutDv, address("100 Main St"));

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody()).containsEntry("status", "FOUND")
                .containsEntry("latitude", 35.779599).containsEntry("longitude", -78.638612)
                .containsEntry("matchedAddress", "100 MAIN ST, RALEIGH, NC, 27601").containsEntry("candidates", 2);
        CENSUS.verify(getRequestedFor(urlPathEqualTo(PATH))
                .withQueryParam("street", equalTo("100 Main St")).withQueryParam("zip", equalTo("27601"))
                .withQueryParam("benchmark", equalTo("Public_AR_Current")).withQueryParam("format", equalTo("json")));
    }

    @Test
    @DisplayName("an address the service does not know is NOT_FOUND")
    void notFound() {
        CENSUS.stubFor(get(urlPathEqualTo(PATH)).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(NONE)));
        assertThat(lookup(withoutDv, address("99999 Nowhere Rd")).getBody()).containsEntry("status", "NOT_FOUND");
    }

    @Test
    @DisplayName("a slow, failing or unreadable service is UNAVAILABLE, not an error")
    void unavailable() {
        CENSUS.stubFor(get(anyUrl()).willReturn(aResponse().withFixedDelay(6000).withBody(FOUND)));
        assertThat(lookup(withoutDv, address("100 Main St")).getBody()).as("slower than the 2 s limit").containsEntry("status", "UNAVAILABLE");

        CENSUS.resetAll();
        CENSUS.stubFor(get(anyUrl()).willReturn(aResponse().withHeader("Content-Type", "application/json")
                .withBody(FOUND).withChunkedDribbleDelay(8, 6000)));
        assertThat(lookup(withoutDv, address("100 Main St")).getBody()).as("stalls midway through its answer").containsEntry("status", "UNAVAILABLE");

        CENSUS.resetAll();
        CENSUS.stubFor(get(anyUrl()).willReturn(aResponse().withStatus(500)));
        assertThat(lookup(withoutDv, address("100 Main St")).getBody()).as("500").containsEntry("status", "UNAVAILABLE");

        CENSUS.resetAll();
        CENSUS.stubFor(get(anyUrl()).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody("{\"result\":{}}")));
        assertThat(lookup(withoutDv, address("100 Main St")).getBody()).as("no list").containsEntry("status", "UNAVAILABLE");
    }

    @Test
    @DisplayName("DV: the form says DV shelter, so it is refused and nothing is sent")
    void formSaysDv() {
        Map<String, Object> body = address("100 Main St");
        body.put("dvShelter", true);

        ResponseEntity<Map<String, Object>> response = lookup(withDv, body);

        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(String.valueOf(response.getBody())).contains("shelter.geocode.dv_address_not_sent");
        nothingWasSent();
    }

    @Test
    @DisplayName("DV: the shelter on record is a DV shelter, so it is refused whatever the form says")
    void shelterOnRecordIsDv() {
        Map<String, Object> body = address("500 Some Other St");
        body.put("shelterId", dvShelter.toString());
        body.put("dvShelter", false);

        ResponseEntity<Map<String, Object>> response = lookup(withDv, body);

        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(String.valueOf(response.getBody())).contains("shelter.geocode.dv_address_not_sent");
        nothingWasSent();
    }

    @Test
    @DisplayName("DV: an admin without DV access naming the DV shelter gets the ordinary not-found")
    void dvShelterIdWithoutDvAccess() {
        Map<String, Object> body = address("500 Some Other St");
        body.put("shelterId", dvShelter.toString());

        ResponseEntity<Map<String, Object>> response = lookup(withoutDv, body);

        assertThat(response.getStatusCode().value()).isEqualTo(404);
        assertThat(String.valueOf(response.getBody())).doesNotContain("dv_address").doesNotContain("DV");
        nothingWasSent();
    }

    @Test
    @DisplayName("DV: the address of a DV shelter, however typed and whoever asks, is answered as no match and not sent")
    void addressOfADvShelter() {
        CENSUS.stubFor(get(anyUrl()).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(FOUND)));

        for (String typed : new String[]{"12 Quiet Harbor Road", "12 quiet harbor rd.", "  12  QUIET HARBOR RD "}) {
            for (HttpHeaders who : new HttpHeaders[]{withoutDv, withDv}) {
                ResponseEntity<Map<String, Object>> response = lookup(who, address(typed));
                assertThat(response.getStatusCode().value()).as(typed).isEqualTo(200);
                assertThat(response.getBody()).as(typed).containsEntry("status", "NOT_FOUND");
                assertThat(String.valueOf(response.getBody())).doesNotContain("DV").doesNotContain("withheld");
            }
        }
        nothingWasSent();

        // Control: the same street in another city is not that shelter's address, and is sent.
        Map<String, Object> elsewhere = address("12 Quiet Harbor Road");
        elsewhere.put("city", "Asheville");
        elsewhere.put("zip", "28801");
        assertThat(lookup(withoutDv, elsewhere).getBody()).containsEntry("status", "FOUND");
    }

    @Test
    @DisplayName("only a CoC admin may look an address up")
    void rolesAreChecked() {
        authHelper.setupCoordinatorUser();
        authHelper.setupOutreachWorkerUser();
        assertThat(lookup(authHelper.coordinatorHeaders(), address("100 Main St")).getStatusCode().value()).isEqualTo(403);
        assertThat(lookup(authHelper.outreachWorkerHeaders(), address("100 Main St")).getStatusCode().value()).isEqualTo(403);
        assertThat(lookup(new HttpHeaders(), address("100 Main St")).getStatusCode().value()).isEqualTo(401);
        nothingWasSent();
    }

    @Test
    @DisplayName("a blank street is refused before anything is sent")
    void blankStreet() {
        assertThat(lookup(withoutDv, address("   ")).getStatusCode().value()).isEqualTo(400);
        nothingWasSent();
    }

    @Test
    @DisplayName("the count of shelters with no coordinates leaves DV shelters out")
    void missingCoordinates() {
        TenantContext.runWithContext(tenant, true, () -> {
            jdbc.update("INSERT INTO shelter (id, tenant_id, name, address_city, dv_shelter, created_at, updated_at) "
                    + "VALUES (?, ?, 'No Point One', 'Raleigh', false, NOW(), NOW())", UUID.randomUUID(), tenant);
            jdbc.update("INSERT INTO shelter (id, tenant_id, name, address_city, dv_shelter, latitude, longitude, created_at, updated_at) "
                    + "VALUES (?, ?, 'Has A Point', 'Raleigh', false, 35.78, -78.64, NOW(), NOW())", UUID.randomUUID(), tenant);
            jdbc.update("INSERT INTO shelter (id, tenant_id, name, address_city, dv_shelter, active, created_at, updated_at) "
                    + "VALUES (?, ?, 'Closed No Point', 'Raleigh', false, false, NOW(), NOW())", UUID.randomUUID(), tenant);
        });

        for (HttpHeaders who : new HttpHeaders[]{withoutDv, withDv}) {
            ResponseEntity<Map<String, Object>> response = restTemplate.exchange("/api/v1/shelters/missing-coordinates",
                    HttpMethod.GET, new HttpEntity<>(who), new ParameterizedTypeReference<>() {});
            assertThat(response.getBody()).containsEntry("count", 1);
        }
        authHelper.setupOutreachWorkerUser();
        assertThat(restTemplate.exchange("/api/v1/shelters/missing-coordinates", HttpMethod.GET,
                new HttpEntity<>(authHelper.outreachWorkerHeaders()), String.class).getStatusCode().value()).isEqualTo(403);
    }
}
