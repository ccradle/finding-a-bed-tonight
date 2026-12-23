package org.fabt.reservation;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.testsupport.WithTenantContext;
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
 * chat-task-coverage D8: who may confirm an arrival for a hold, what is recorded, and the
 * holds list that carries nothing about the client.
 */
@DisplayName("staff confirm an arrival (chat-task-coverage D8)")
class StaffConfirmArrivalIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;

    private UUID tenantId;
    private UUID shelterId;

    @BeforeEach
    void setUp() {
        String slug = "staff-confirm-" + UUID.randomUUID().toString().substring(0, 8);
        tenantId = authHelper.setupTestTenant(slug).getId();
        authHelper.enableReentryMode(tenantId);
        authHelper.setupCocAdminUser();
        authHelper.setupCoordinatorUser();
        authHelper.setupOutreachWorkerUser();
        shelterId = createShelter();
        assignCoordinator(shelterId);
        submitAvailability(shelterId);
    }

    private ResponseEntity<Map<String, Object>> confirm(UUID reservationId, HttpHeaders headers) {
        return restTemplate.exchange("/api/v1/reservations/" + reservationId + "/confirm", HttpMethod.PATCH,
                new HttpEntity<>(headers), new ParameterizedTypeReference<>() {});
    }

    private int staffConfirmRows(UUID reservationId) {
        // audit rows are read inside the tenant, as row-level security requires
        Integer n = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM audit_events WHERE action = 'BED_HOLD_CONFIRMED_BY_STAFF' AND details->>'reservation_id' = ?",
                Integer.class, reservationId.toString()));
        return n == null ? 0 : n;
    }

    private Map<String, Object> latest() {
        return jdbcTemplate.queryForMap(
                "SELECT beds_occupied, beds_on_hold FROM bed_availability WHERE shelter_id = ? AND population_type = 'SINGLE_ADULT' ORDER BY snapshot_ts DESC LIMIT 1",
                shelterId);
    }

    @Test
    @DisplayName("an assigned coordinator confirms another user's hold: counts move, and the confirmer is recorded")
    void assignedCoordinatorConfirms() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        int occupiedBefore = ((Number) latest().get("beds_occupied")).intValue();

        ResponseEntity<Map<String, Object>> response = confirm(reservationId, authHelper.coordinatorHeaders());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().get("status")).isEqualTo("CONFIRMED");
        assertThat(((Number) latest().get("beds_occupied")).intValue()).isEqualTo(occupiedBefore + 1);
        assertThat(((Number) latest().get("beds_on_hold")).intValue()).isZero();
        assertThat(staffConfirmRows(reservationId)).isEqualTo(1);
        Map<String, Object> row = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForMap(
                "SELECT actor_user_id, target_user_id, details->>'confirmed_as' AS confirmed_as, details->>'shelter_id' AS shelter_id "
                        + "FROM audit_events WHERE action = 'BED_HOLD_CONFIRMED_BY_STAFF' AND details->>'reservation_id' = ?",
                reservationId.toString()));
        assertThat(row.get("actor_user_id")).isEqualTo(authHelper.setupCoordinatorUser().getId());
        assertThat(row.get("target_user_id")).isEqualTo(authHelper.setupOutreachWorkerUser().getId());
        assertThat(row.get("confirmed_as")).isEqualTo("COORDINATOR");
        assertThat(row.get("shelter_id")).isEqualTo(shelterId.toString());
    }

    @Test
    @DisplayName("a CoC admin who did not place the hold gets 403 and nothing changes")
    void cocAdminRefused() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        assertThat(confirm(reservationId, authHelper.cocAdminHeaders()).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM reservation WHERE id = ?", String.class, reservationId)).isEqualTo("HELD");
        assertThat(staffConfirmRows(reservationId)).isZero();
    }

    @Test
    @DisplayName("the creator confirming their own hold writes no staff row")
    void creatorConfirmsAsBefore() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        // the count can tell a row from none: a staff confirm of another hold is counted
        UUID other = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        assertThat(confirm(other, authHelper.coordinatorHeaders()).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(staffConfirmRows(other)).isEqualTo(1);

        assertThat(confirm(reservationId, authHelper.outreachWorkerHeaders()).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(staffConfirmRows(reservationId)).isZero();
    }

    @Test
    @DisplayName("a coordinator not assigned to the hold's shelter gets 403 and nothing changes")
    void unassignedCoordinatorRefused() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        jdbcTemplate.update("DELETE FROM coordinator_assignment WHERE shelter_id = ?", shelterId);

        assertThat(confirm(reservationId, authHelper.coordinatorHeaders()).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM reservation WHERE id = ?", String.class, reservationId)).isEqualTo("HELD");
        assertThat(staffConfirmRows(reservationId)).isZero();
    }

    @Test
    @DisplayName("a coordinator of another tenant gets 404, as for a hold that does not exist")
    void otherTenantRefused() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        HttpHeaders coordinator = authHelper.coordinatorHeaders();
        // a second tenant, whose users replace the helper's current ones
        authHelper.setupTestTenant("staff-confirm-other-" + UUID.randomUUID().toString().substring(0, 8));
        authHelper.setupCocAdminUser();
        authHelper.setupCoordinatorUser();

        assertThat(confirm(reservationId, authHelper.cocAdminHeaders()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(confirm(reservationId, authHelper.coordinatorHeaders()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(confirm(UUID.randomUUID(), coordinator).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM reservation WHERE id = ?", String.class, reservationId)).isEqualTo("HELD");
    }

    @Test
    @DisplayName("the holds lists and release-all of a shelter in another tenant are 404, and nothing is read or released")
    void otherTenantCannotListOrReleaseHolds() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        Integer readsBefore = piiReads();
        // the lists do answer for the shelter's own tenant, so a 404 below is the tenant check and not a broken route
        assertThat(restTemplate.exchange("/api/v1/shelters/" + shelterId + "/reservations/summary", HttpMethod.GET,
                new HttpEntity<>(authHelper.cocAdminHeaders()), String.class).getBody()).contains(reservationId.toString());

        // a second tenant, whose users replace the helper's current ones
        authHelper.setupTestTenant("staff-list-other-" + UUID.randomUUID().toString().substring(0, 8));
        authHelper.setupCocAdminUser();
        HttpHeaders otherAdmin = authHelper.cocAdminHeaders();

        for (String path : List.of("/reservations/summary", "/reservations")) {
            ResponseEntity<String> response = restTemplate.exchange("/api/v1/shelters/" + shelterId + path, HttpMethod.GET,
                    new HttpEntity<>(otherAdmin), String.class);
            assertThat(response.getStatusCode()).as(path).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(response.getBody()).as(path).doesNotContain(reservationId.toString());
        }
        HttpHeaders json = new HttpHeaders();
        json.addAll(otherAdmin);
        json.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        ResponseEntity<String> release = restTemplate.exchange(
                "/api/v1/admin/bed-holds/shelters/" + shelterId + "/SINGLE_ADULT/release-all", HttpMethod.POST,
                new HttpEntity<>("{\"reason\": \"cross-tenant probe\"}", json), String.class);
        assertThat(release.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM reservation WHERE id = ?", String.class, reservationId)).isEqualTo("HELD");
        assertThat(piiReads()).isEqualTo(readsBefore);
    }

    @Test
    @DisplayName("a hold that already ended answers 409 to staff, and writes no row")
    void endedHoldRefused() {
        UUID reservationId = postHoldWithAttribution("Probe-" + UUID.randomUUID());
        assertThat(confirm(reservationId, authHelper.coordinatorHeaders()).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(confirm(reservationId, authHelper.coordinatorHeaders()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(staffConfirmRows(reservationId)).isEqualTo(1);
    }

    @Test
    @DisplayName("the summary list carries id, group and times only, and writes no PII-read row")
    void summaryHasNoClientDetails() {
        String name = "Probe-" + UUID.randomUUID();
        UUID reservationId = postHoldWithAttribution(name);
        // the full list does write the row, so the count below can tell the two reads apart
        restTemplate.exchange("/api/v1/shelters/" + shelterId + "/reservations", HttpMethod.GET, new HttpEntity<>(authHelper.cocAdminHeaders()), String.class);
        Integer before = piiReads();
        assertThat(before).isGreaterThan(0);

        ResponseEntity<String> raw = restTemplate.exchange("/api/v1/shelters/" + shelterId + "/reservations/summary",
                HttpMethod.GET, new HttpEntity<>(authHelper.coordinatorHeaders()), String.class);
        ResponseEntity<List<Map<String, Object>>> rows = restTemplate.exchange("/api/v1/shelters/" + shelterId + "/reservations/summary",
                HttpMethod.GET, new HttpEntity<>(authHelper.cocAdminHeaders()), new ParameterizedTypeReference<>() {});

        assertThat(raw.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(raw.getBody()).contains(reservationId.toString()).doesNotContain(name, "1990", "navigator", "test reservation");
        assertThat(rows.getBody()).hasSize(1);
        assertThat(rows.getBody().get(0).keySet()).containsExactlyInAnyOrder("id", "populationType", "createdAt", "expiresAt");
        assertThat(piiReads()).isEqualTo(before);
    }

    private Integer piiReads() {
        return WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM audit_events WHERE action = 'RESERVATION_PII_DECRYPTED_ON_READ'", Integer.class));
    }

    @Test
    @DisplayName("the summary list is refused to an unassigned coordinator and to an outreach worker")
    void summaryAccess() {
        UUID other = createShelter();
        assertThat(restTemplate.exchange("/api/v1/shelters/" + other + "/reservations/summary", HttpMethod.GET,
                new HttpEntity<>(authHelper.coordinatorHeaders()), String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(restTemplate.exchange("/api/v1/shelters/" + shelterId + "/reservations/summary", HttpMethod.GET,
                new HttpEntity<>(authHelper.outreachWorkerHeaders()), String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    private UUID createShelter() {
        String body = """
                {
                    "name": "Holds Test Shelter %s",
                    "addressStreet": "1 Test St",
                    "addressCity": "Raleigh",
                    "addressState": "NC",
                    "addressZip": "27601",
                    "phone": "919-555-0500",
                    "dvShelter": false,
                    "constraints": {
                        "sobrietyRequired": false,
                        "idRequired": false,
                        "referralRequired": false,
                        "petsAllowed": false,
                        "wheelchairAccessible": true,
                        "populationTypesServed": ["SINGLE_ADULT"]
                    },
                    "capacities": [{"populationType": "SINGLE_ADULT", "bedsTotal": 50}]
                }
                """.formatted(UUID.randomUUID().toString().substring(0, 8));

        ResponseEntity<ShelterResponse> response = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, authHelper.cocAdminHeaders()),
                ShelterResponse.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return response.getBody().id();
    }

    private void assignCoordinator(UUID id) {
        UUID coordinatorId = authHelper.setupCoordinatorUser().getId();
        restTemplate.exchange(
                "/api/v1/shelters/" + id + "/coordinators",
                HttpMethod.POST,
                new HttpEntity<>("{\"userId\":\"" + coordinatorId + "\"}",
                        authHelper.cocAdminHeaders()),
                Void.class);
    }

    private void submitAvailability(UUID id) {
        String body = """
                {
                    "populationType": "SINGLE_ADULT",
                    "bedsTotal": 50,
                    "bedsOccupied": 0,
                    "bedsOnHold": 0,
                    "acceptingNewGuests": true
                }
                """;
        restTemplate.exchange(
                "/api/v1/shelters/" + id + "/availability",
                HttpMethod.PATCH,
                new HttpEntity<>(body, authHelper.coordinatorHeaders()),
                new ParameterizedTypeReference<Map<String, Object>>() {});
    }

    private UUID postHoldWithAttribution(String name) {
        String body = """
                {
                    "shelterId": "%s",
                    "populationType": "SINGLE_ADULT",
                    "notes": "test reservation",
                    "heldForClientName": "%s",
                    "heldForClientDob": "1990-01-01",
                    "holdNotes": "navigator hand-off pending"
                }
                """.formatted(shelterId, name);

        HttpHeaders headers = new HttpHeaders();
        headers.addAll(authHelper.outreachWorkerHeaders());
        headers.set("Content-Type", "application/json");

        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/reservations",
                HttpMethod.POST,
                new HttpEntity<>(body, headers),
                new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return UUID.fromString((String) response.getBody().get("id"));
    }
}
