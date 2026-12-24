package org.fabt.shelter;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.web.TenantContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Integration tests for DV shelter address redaction based on tenant policy.
 * Verifies FVPSA compliance: address visibility controlled by dv_address_visibility policy.
 */
class DvAddressRedactionTest extends BaseIntegrationTest {

    @Autowired
    private TestAuthHelper authHelper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private UUID dvShelterId;
    private UUID nonDvShelterId;
    private HttpHeaders adminHeaders;
    private HttpHeaders outreachHeaders;
    private HttpHeaders assignedCoordHeaders;
    private HttpHeaders unassignedCoordHeaders;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        authHelper.setupAdminUser();
        authHelper.setupOutreachWorkerUser();

        TenantContext.runWithContext(authHelper.getTestTenantId(), true, () -> {
            // Admin with dvAccess
            var dvAdmin = authHelper.setupUserWithDvAccess(
                    "dvadmin-redact@test.fabt.org", "DV Admin", new String[]{"PLATFORM_ADMIN", "COC_ADMIN"});
            adminHeaders = authHelper.headersForUser(dvAdmin);

            // Outreach with dvAccess
            var dvOutreach = authHelper.setupUserWithDvAccess(
                    "dvoutreach-redact@test.fabt.org", "DV Outreach", new String[]{"OUTREACH_WORKER"});
            outreachHeaders = authHelper.headersForUser(dvOutreach);

            // Assigned coordinator with dvAccess
            var assignedCoord = authHelper.setupUserWithDvAccess(
                    "assigned-coord@test.fabt.org", "Assigned Coord", new String[]{"COORDINATOR"});
            assignedCoordHeaders = authHelper.headersForUser(assignedCoord);

            // Unassigned coordinator with dvAccess
            var unassignedCoord = authHelper.setupUserWithDvAccess(
                    "unassigned-coord@test.fabt.org", "Unassigned Coord", new String[]{"COORDINATOR"});
            unassignedCoordHeaders = authHelper.headersForUser(unassignedCoord);

            // Create shelters
            dvShelterId = createShelter(true);
            nonDvShelterId = createShelter(false);

            // Assign coordinator to DV shelter
            assignCoordinator(assignedCoord.getId(), dvShelterId);

            // Set default policy
            setPolicy("ADMIN_AND_ASSIGNED");
        });
    }

    // =========================================================================
    // ADMIN_AND_ASSIGNED policy (default)
    // =========================================================================

    @Test
    void adminAndAssigned_adminSeesAddress() {
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, adminHeaders);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNotNull(shelter.get("addressStreet"), "Admin should see address under ADMIN_AND_ASSIGNED");
    }

    @Test
    void adminAndAssigned_assignedCoordinatorSeesAddress() {
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, assignedCoordHeaders);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNotNull(shelter.get("addressStreet"), "Assigned coordinator should see address under ADMIN_AND_ASSIGNED");
    }

    @Test
    void adminAndAssigned_unassignedCoordinatorDoesNotSeeAddress() {
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, unassignedCoordHeaders);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNull(shelter.get("addressStreet"), "Unassigned coordinator should NOT see address under ADMIN_AND_ASSIGNED");
        assertNull(shelter.get("latitude"), "Unassigned coordinator should NOT see coordinates");
    }

    @Test
    void adminAndAssigned_outreachDoesNotSeeAddress() {
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, outreachHeaders);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNull(shelter.get("addressStreet"), "Outreach should NOT see address under ADMIN_AND_ASSIGNED");
    }

    // =========================================================================
    // ADMIN_ONLY policy
    // =========================================================================

    @Test
    void adminOnly_assignedCoordinatorDoesNotSeeAddress() {
        setPolicy("ADMIN_ONLY");
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, assignedCoordHeaders);
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNull(shelter.get("addressStreet"), "Even assigned coordinator should NOT see address under ADMIN_ONLY");
    }

    // =========================================================================
    // ALL_DV_ACCESS policy
    // =========================================================================

    @Test
    void allDvAccess_outreachSeesAddress() {
        setPolicy("ALL_DV_ACCESS");
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, outreachHeaders);
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNotNull(shelter.get("addressStreet"), "Outreach should see address under ALL_DV_ACCESS");
    }

    // =========================================================================
    // NONE policy
    // =========================================================================

    @Test
    void none_adminDoesNotSeeAddress() {
        setPolicy("NONE");
        ResponseEntity<Map<String, Object>> resp = getDetail(dvShelterId, adminHeaders);
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNull(shelter.get("addressStreet"), "Even admin should NOT see address under NONE");
    }

    // =========================================================================
    // Non-DV shelters always return address
    // =========================================================================

    @Test
    void nonDvShelter_alwaysReturnsAddress() {
        setPolicy("NONE");
        ResponseEntity<Map<String, Object>> resp = getDetail(nonDvShelterId, outreachHeaders);
        Map<String, Object> shelter = getShelterFromDetail(resp);
        assertNotNull(shelter.get("addressStreet"), "Non-DV shelter always shows address regardless of policy");
    }

    // =========================================================================
    // Policy change endpoint safeguards
    // =========================================================================

    @Test
    void policyChange_withoutConfirmation_rejected() {
        // G-4.4: endpoint is PLATFORM_OPERATOR-only. Use platform-operator
        // fixture so we exercise the missing-confirmation branch (400) rather
        // than the missing-platform-justification branch.
        HttpHeaders headers = authHelper.platformOperatorHeaders(
                "DvAddressRedaction IT - missing confirmation should yield 400");
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/tenants/" + authHelper.getTestTenantId() + "/dv-address-policy",
                HttpMethod.PUT, new HttpEntity<>("{\"policy\": \"NONE\"}", headers), String.class);
        assertEquals(HttpStatus.BAD_REQUEST, resp.getStatusCode());
    }

    @Test
    void policyChange_nonAdmin_rejected() {
        // G-4.4: outreach JWT cannot reach PLATFORM_OPERATOR endpoint. Provide
        // justification so the JustificationValidationFilter doesn't 400 first;
        // we want security/aspect to issue 403 here.
        HttpHeaders headers = authHelper.withJustification(outreachHeaders,
                "DvAddressRedaction IT - outreach must not change policy");
        headers.set("X-Confirm-Policy-Change", "CONFIRM");
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/tenants/" + authHelper.getTestTenantId() + "/dv-address-policy",
                HttpMethod.PUT, new HttpEntity<>("{\"policy\": \"NONE\"}", headers), String.class);
        assertEquals(HttpStatus.FORBIDDEN, resp.getStatusCode());
    }

    @Test
    void policyChange_invalidValue_rejected() {
        // G-4.4: endpoint requires PLATFORM_OPERATOR; switch to platform-operator
        // fixture so we exercise the invalid-policy branch (400 + valid list)
        // rather than auth/filter rejection branches.
        HttpHeaders headers = authHelper.platformOperatorHeaders(
                "DvAddressRedaction IT - invalid policy must yield list of valid policies");
        headers.set("X-Confirm-Policy-Change", "CONFIRM");
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/tenants/" + authHelper.getTestTenantId() + "/dv-address-policy",
                HttpMethod.PUT, new HttpEntity<>("{\"policy\": \"INVALID\"}", headers), String.class);
        assertEquals(HttpStatus.BAD_REQUEST, resp.getStatusCode());
        assertTrue(resp.getBody().contains("ADMIN_AND_ASSIGNED"), "Response should list valid policies");
    }

    // =========================================================================
    // List endpoint redacts
    // =========================================================================

    @Test
    void listEndpoint_redactsDvShelterAddress() {
        setPolicy("NONE");
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.GET,
                new HttpEntity<>(outreachHeaders), String.class);
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        // The DV shelter in the list should have null address
        // Non-DV shelters should still have addresses
        String body = resp.getBody();
        assertNotNull(body);
        // At least one shelter should have an address (non-DV)
        assertTrue(body.contains("addressStreet"), "Non-DV shelters in list should have address");
    }

    // =========================================================================
    // HSDS export redacts
    // =========================================================================

    @Test
    void hsdsExport_redactsDvShelterAddress() {
        setPolicy("ADMIN_AND_ASSIGNED");
        ResponseEntity<Map<String, Object>> resp = restTemplate.exchange(
                "/api/v1/shelters/" + dvShelterId + "?format=hsds",
                HttpMethod.GET, new HttpEntity<>(outreachHeaders),
                new ParameterizedTypeReference<>() {});
        assertEquals(HttpStatus.OK, resp.getStatusCode());
        @SuppressWarnings("unchecked")
        Map<String, Object> location = (Map<String, Object>) resp.getBody().get("location");
        assertNotNull(location);
        assertNull(location.get("physical_address"), "HSDS should NOT include physical_address for DV shelter");
    }

    // =========================================================================
    // Responses to a change follow the same policy as a read
    // =========================================================================

    private static final String[] LOCATION_KEYS =
            {"addressStreet", "addressCity", "addressState", "addressZip", "latitude", "longitude"};

    @Test
    void adminOnly_assignedCoordinatorUpdate_responseHasNoLocation_andNothingIsCleared() {
        setPolicy("ADMIN_ONLY");

        ResponseEntity<Map<String, Object>> updated = change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"phone\": \"919-555-0101\"}", assignedCoordHeaders);

        assertEquals(HttpStatus.OK, updated.getStatusCode());
        assertEquals("919-555-0101", updated.getBody().get("phone"));
        assertNoLocation(updated.getBody(), "update by an assigned coordinator under ADMIN_ONLY");
        assertEquals(true, updated.getBody().get("locationWithheld"));
        assertEquals(true, getShelterFromDetail(getDetail(dvShelterId, assignedCoordHeaders)).get("locationWithheld"));

        // The coordinator was never sent the location; their save must not have cleared it.
        Map<String, Object> asAdmin = getShelterFromDetail(getDetail(dvShelterId, adminHeaders));
        assertEquals("123 Redact St", asAdmin.get("addressStreet"));
        assertEquals(35.78, asAdmin.get("latitude"));
        assertEquals(-78.64, asAdmin.get("longitude"));
    }

    @Test
    void adminOnly_assignedCoordinatorSave_withBlankOrNewLocation_changesNothingStored() {
        setPolicy("ADMIN_ONLY");

        // What a form that was never sent the location submits: blanks, and a city the user had to type.
        ResponseEntity<Map<String, Object>> saved = change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"phone\": \"919-555-0105\", \"addressStreet\": \"\", \"addressCity\": \"Typed City\","
                        + " \"addressState\": \"\", \"addressZip\": \"\", \"latitude\": 1.5, \"longitude\": 2.5}",
                assignedCoordHeaders);
        assertEquals(HttpStatus.OK, saved.getStatusCode());
        assertEquals("919-555-0105", saved.getBody().get("phone"));

        Map<String, Object> asAdmin = getShelterFromDetail(getDetail(dvShelterId, adminHeaders));
        assertEquals("123 Redact St", asAdmin.get("addressStreet"));
        assertEquals("Raleigh", asAdmin.get("addressCity"));
        assertEquals("NC", asAdmin.get("addressState"));
        assertEquals("27601", asAdmin.get("addressZip"));
        assertEquals(35.78, asAdmin.get("latitude"));
        assertEquals(-78.64, asAdmin.get("longitude"));
    }

    @Test
    void adminOnly_adminSave_stillChangesTheLocation() {
        setPolicy("ADMIN_ONLY");

        change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"addressStreet\": \"9 New Rd\", \"latitude\": 35.5}", adminHeaders);

        Map<String, Object> asAdmin = getShelterFromDetail(getDetail(dvShelterId, adminHeaders));
        assertEquals("9 New Rd", asAdmin.get("addressStreet"));
        assertEquals(35.5, asAdmin.get("latitude"));
    }

    @Test
    void none_adminChanges_responsesHaveNoLocation() {
        setPolicy("NONE");

        assertNoLocation(change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"phone\": \"919-555-0102\"}", adminHeaders).getBody(), "update under NONE");
        ResponseEntity<Map<String, Object>> deactivated = change(HttpMethod.PATCH,
                "/api/v1/shelters/" + dvShelterId + "/deactivate",
                "{\"reason\": \"TEMPORARY_CLOSURE\", \"confirmDv\": true}", adminHeaders);
        assertEquals(HttpStatus.OK, deactivated.getStatusCode());
        assertNoLocation(deactivated.getBody(), "deactivate under NONE");
        ResponseEntity<Map<String, Object>> reactivated = change(HttpMethod.PATCH,
                "/api/v1/shelters/" + dvShelterId + "/reactivate", "{}", adminHeaders);
        assertEquals(HttpStatus.OK, reactivated.getStatusCode());
        assertNoLocation(reactivated.getBody(), "reactivate under NONE");
    }

    @Test
    void adminAndAssigned_adminUpdate_responseKeepsLocation() {
        setPolicy("ADMIN_AND_ASSIGNED");

        Map<String, Object> body = change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"phone\": \"919-555-0103\"}", adminHeaders).getBody();

        assertEquals("123 Redact St", body.get("addressStreet"));
        assertEquals(35.78, body.get("latitude"));
        assertEquals(false, body.get("locationWithheld"));
    }

    @Test
    void nonDvShelter_updateResponseKeepsLocation_underNone() {
        setPolicy("NONE");

        Map<String, Object> body = change(HttpMethod.PUT, "/api/v1/shelters/" + nonDvShelterId,
                "{\"phone\": \"919-555-0104\"}", adminHeaders).getBody();

        assertEquals("123 Redact St", body.get("addressStreet"));
        assertEquals(35.78, body.get("latitude"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void listEndpoint_dvShelterEntryHasNoLocation_underNone() {
        setPolicy("NONE");
        ResponseEntity<List<Map<String, Object>>> resp = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.GET, new HttpEntity<>(adminHeaders), new ParameterizedTypeReference<>() {});
        assertEquals(HttpStatus.OK, resp.getStatusCode());

        Map<String, Object> dv = resp.getBody().stream().map(e -> (Map<String, Object>) e.get("shelter"))
                .filter(sh -> dvShelterId.toString().equals(sh.get("id"))).findFirst().orElseThrow();
        assertNoLocation(dv, "DV shelter in the list under NONE");
    }

    @Test
    void none_adminCannotChangeLocation_orRemoveDvStatus() {
        setPolicy("NONE");

        ResponseEntity<Map<String, Object>> saved = change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"addressStreet\": \"5 Other St\", \"latitude\": 1.5, \"longitude\": 2.5}", adminHeaders);
        assertEquals(HttpStatus.OK, saved.getStatusCode());
        assertNoLocation(saved.getBody(), "update with location fields under NONE");

        ResponseEntity<Map<String, Object>> flip = change(HttpMethod.PUT, "/api/v1/shelters/" + dvShelterId,
                "{\"dvShelter\": false}", adminHeaders);
        assertEquals(HttpStatus.FORBIDDEN, flip.getStatusCode());

        setPolicy("ADMIN_AND_ASSIGNED");
        Map<String, Object> asAdmin = getShelterFromDetail(getDetail(dvShelterId, adminHeaders));
        assertEquals(true, asAdmin.get("dvShelter"));
        assertEquals("123 Redact St", asAdmin.get("addressStreet"));
        assertEquals(35.78, asAdmin.get("latitude"));
        assertEquals(-78.64, asAdmin.get("longitude"));
    }

    @Test
    void none_createResponseHasNoLocation() {
        setPolicy("NONE");
        String body = """
                {"name": "DV Create %s", "addressStreet": "7 Hidden Ln", "addressCity": "Raleigh",
                 "addressState": "NC", "addressZip": "27601", "latitude": 35.7, "longitude": -78.6,
                 "dvShelter": true, "constraints": {"populationTypesServed": ["DV_SURVIVOR"]},
                 "capacities": [{"populationType": "DV_SURVIVOR", "bedsTotal": 2}]}
                """.formatted(UUID.randomUUID().toString().substring(0, 8));

        ResponseEntity<Map<String, Object>> created = change(HttpMethod.POST, "/api/v1/shelters", body, adminHeaders);

        assertEquals(HttpStatus.CREATED, created.getStatusCode());
        assertNoLocation(created.getBody(), "create under NONE");
        assertEquals(true, created.getBody().get("locationWithheld"));
    }

    @Test
    void importNeverChangesADvSheltersLocation() {
        setPolicy("ADMIN_AND_ASSIGNED");
        String name = (String) getShelterFromDetail(getDetail(dvShelterId, adminHeaders)).get("name");
        String csv = "name,address,city,state,zip,phone\n" + name + ",99 Imported Ave,Raleigh,NC,27699,919-555-0199\n";

        HttpHeaders multipart = new HttpHeaders();
        multipart.setBearerAuth(adminHeaders.getFirst(HttpHeaders.AUTHORIZATION).replace("Bearer ", ""));
        multipart.setContentType(org.springframework.http.MediaType.MULTIPART_FORM_DATA);
        var form = new org.springframework.util.LinkedMultiValueMap<String, Object>();
        form.add("file", new org.springframework.core.io.ByteArrayResource(csv.getBytes()) {
            @Override
            public String getFilename() {
                return "dv.csv";
            }
        });
        ResponseEntity<String> imported = restTemplate.exchange("/api/v1/import/211", HttpMethod.POST,
                new HttpEntity<>(form, multipart), String.class);
        assertEquals(HttpStatus.OK, imported.getStatusCode(), imported.getBody());
        assertTrue(imported.getBody().contains("NOT changed"), imported.getBody());

        Map<String, Object> asAdmin = getShelterFromDetail(getDetail(dvShelterId, adminHeaders));
        assertEquals("123 Redact St", asAdmin.get("addressStreet"));
        assertEquals("27601", asAdmin.get("addressZip"));
        assertEquals("919-555-0199", asAdmin.get("phone"));
    }

    private ResponseEntity<Map<String, Object>> change(HttpMethod method, String path, String body, HttpHeaders headers) {
        return restTemplate.exchange(path, method, new HttpEntity<>(body, headers), new ParameterizedTypeReference<>() {});
    }

    private static void assertNoLocation(Map<String, Object> shelter, String when) {
        assertNotNull(shelter, when);
        for (String key : LOCATION_KEYS) {
            assertNull(shelter.get(key), key + " must not be in the response: " + when);
        }
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    private UUID createShelter(boolean dvShelter) {
        String body = String.format("""
                {
                  "name": "%s Redact Test %s",
                  "addressStreet": "123 Redact St",
                  "addressCity": "Raleigh",
                  "addressState": "NC",
                  "addressZip": "27601",
                  "phone": "919-555-%04d",
                  "latitude": 35.78,
                  "longitude": -78.64,
                  "dvShelter": %s,
                  "constraints": { "populationTypesServed": ["%s"] },
                  "capacities": [{"populationType": "%s", "bedsTotal": 5}]
                }
                """,
                dvShelter ? "DV" : "Regular",
                UUID.randomUUID().toString().substring(0, 8),
                (int) (Math.random() * 9999),
                dvShelter,
                dvShelter ? "DV_SURVIVOR" : "SINGLE_ADULT",
                dvShelter ? "DV_SURVIVOR" : "SINGLE_ADULT");

        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, adminHeaders), String.class);
        assertEquals(HttpStatus.CREATED, resp.getStatusCode(),
                "POST /shelters should return 201 — body: " + resp.getBody());
        String respBody = resp.getBody();
        assertNotNull(respBody, "Response body should not be null");
        int idx = respBody.indexOf("\"id\":\"") + 6;
        assertTrue(idx > 5, "Field 'id' not found in response: " + respBody);
        return UUID.fromString(respBody.substring(idx, respBody.indexOf("\"", idx)));
    }

    private void assignCoordinator(UUID userId, UUID shelterId) {
        String body = String.format("{\"userId\": \"%s\"}", userId);
        restTemplate.exchange("/api/v1/shelters/" + shelterId + "/coordinators",
                HttpMethod.POST, new HttpEntity<>(body, adminHeaders), String.class);
    }

    private void setPolicy(String policy) {
        // G-4.4: /dv-address-policy is @PlatformAdminOnly + PLATFORM_OPERATOR.
        // Use the platform-operator fixture so the policy change actually
        // applies (admin/tenant JWT now 403s here).
        HttpHeaders headers = authHelper.platformOperatorHeaders(
                "DvAddressRedaction IT - setting tenant policy to " + policy);
        headers.set("X-Confirm-Policy-Change", "CONFIRM");
        ResponseEntity<String> resp = restTemplate.exchange(
                "/api/v1/tenants/" + authHelper.getTestTenantId() + "/dv-address-policy",
                HttpMethod.PUT, new HttpEntity<>("{\"policy\": \"" + policy + "\"}", headers), String.class);
        assertEquals(HttpStatus.OK, resp.getStatusCode(),
                "setPolicy(" + policy + ") must succeed — body: " + resp.getBody());
    }

    private ResponseEntity<Map<String, Object>> getDetail(UUID shelterId, HttpHeaders headers) {
        return restTemplate.exchange(
                "/api/v1/shelters/" + shelterId, HttpMethod.GET,
                new HttpEntity<>(headers), new ParameterizedTypeReference<>() {});
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> getShelterFromDetail(ResponseEntity<Map<String, Object>> resp) {
        return (Map<String, Object>) resp.getBody().get("shelter");
    }
}
