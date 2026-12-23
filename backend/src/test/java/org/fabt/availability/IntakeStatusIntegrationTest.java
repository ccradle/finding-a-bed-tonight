package org.fabt.availability;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Timestamp;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.web.TenantContext;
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
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * OpenSpec {@code chat-task-coverage} D7a: a group switched to "not accepting new
 * guests" offers no bed in search, takes no new hold and no new screening request,
 * and stays that way through every other write.
 */
@DisplayName("Accepting new guests: search, holds, screening requests, carry-forward")
class IntakeStatusIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;

    private UUID tenantId;
    private HttpHeaders admin;
    private HttpHeaders worker;
    private HttpHeaders dvWorker;
    private UUID shelter;

    @BeforeEach
    void setUp() {
        // A fresh tenant per test: search results are cached per tenant.
        tenantId = authHelper.setupTestTenant("intake-it-" + UUID.randomUUID().toString().substring(0, 8)).getId();
        authHelper.setupCocAdminUser();
        authHelper.setupOutreachWorkerUser();
        admin = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "admin-intake@test.fabt.org", "Intake Admin", new String[] {"COC_ADMIN"}));
        worker = authHelper.outreachWorkerHeaders();
        dvWorker = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "dvworker-intake@test.fabt.org", "Intake DV Worker", new String[] {"OUTREACH_WORKER"}));
        shelter = createShelter(false, "SINGLE_ADULT", "FAMILY_WITH_CHILDREN");
        patch(shelter, "SINGLE_ADULT", 10, 4, true, 0);
        patch(shelter, "FAMILY_WITH_CHILDREN", 6, 1, true, 0);
    }

    @Test
    void search_shows_no_bed_for_the_group_switched_off_and_keeps_the_other() {
        assertThat(open(worker, shelter)).containsEntry("SINGLE_ADULT", 6).containsEntry("FAMILY_WITH_CHILDREN", 5);
        patch(shelter, "SINGLE_ADULT", 10, 4, false, 0);
        Map<String, Integer> after = open(worker, shelter);
        assertThat(after).containsEntry("SINGLE_ADULT", 0).containsEntry("FAMILY_WITH_CHILDREN", 5);
        assertThat(accepting(worker, shelter)).containsEntry("SINGLE_ADULT", false).containsEntry("FAMILY_WITH_CHILDREN", true);
        // the shelter's own view keeps the real number
        assertThat(detailOpen(admin, shelter)).containsEntry("SINGLE_ADULT", 6);
        patch(shelter, "SINGLE_ADULT", 10, 4, true, 0);
        assertThat(open(worker, shelter)).containsEntry("SINGLE_ADULT", 6);
    }

    @Test
    void temporary_beds_are_not_offered_either() {
        patch(shelter, "SINGLE_ADULT", 10, 10, false, 5);
        Map<String, Object> group = group(worker, shelter, "SINGLE_ADULT");
        assertThat(group.get("bedsAvailable")).isEqualTo(0);
        assertThat(group.get("overflowBeds")).isEqualTo(0);
    }

    @Test
    void a_new_hold_is_refused_and_one_placed_before_can_still_be_confirmed() {
        ResponseEntity<Map<String, Object>> before = hold(worker, shelter, "SINGLE_ADULT");
        assertThat(before.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        patch(shelter, "SINGLE_ADULT", 10, 4, false, 0);
        int rows = reservations();

        ResponseEntity<Map<String, Object>> refused = hold(worker, shelter, "SINGLE_ADULT");
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(String.valueOf(refused.getBody().get("context"))).isEqualTo("{errorCode=shelter.notAcceptingNewGuests}");
        assertThat(reservations()).isEqualTo(rows);
        // the other group is untouched
        assertThat(hold(worker, shelter, "FAMILY_WITH_CHILDREN").getStatusCode()).isEqualTo(HttpStatus.CREATED);

        ResponseEntity<String> confirmed = restTemplate.exchange(
                "/api/v1/reservations/" + before.getBody().get("id") + "/confirm", HttpMethod.PATCH,
                new HttpEntity<>(json(worker)), String.class);
        assertThat(confirmed.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void holds_and_their_end_carry_the_switch_forward() {
        patch(shelter, "SINGLE_ADULT", 10, 4, true, 0);
        String id = (String) hold(worker, shelter, "SINGLE_ADULT").getBody().get("id");
        patch(shelter, "SINGLE_ADULT", 10, 4, false, 0);
        restTemplate.exchange("/api/v1/reservations/" + id + "/cancel", HttpMethod.PATCH,
                new HttpEntity<>(json(worker)), String.class);
        assertThat(latest(shelter, "SINGLE_ADULT").get("accepting_new_guests")).isEqualTo(false);
        assertThat(open(worker, shelter)).containsEntry("SINGLE_ADULT", 0);
    }

    @Test
    void the_switch_alone_is_not_a_count_report_but_the_same_counts_sent_again_are() throws Exception {
        Timestamp reported = (Timestamp) latest(shelter, "SINGLE_ADULT").get("count_reported_at");
        assertThat(reported).isNotNull();
        Thread.sleep(20);
        patch(shelter, "SINGLE_ADULT", 10, 4, false, 0);
        assertThat(latest(shelter, "SINGLE_ADULT").get("count_reported_at")).isEqualTo(reported);
        Thread.sleep(20);
        patch(shelter, "SINGLE_ADULT", 10, 4, true, 0);
        assertThat(latest(shelter, "SINGLE_ADULT").get("count_reported_at")).isEqualTo(reported);
        // "counts are still right": same numbers, same switch
        Thread.sleep(20);
        patch(shelter, "SINGLE_ADULT", 10, 4, true, 0);
        assertThat(((Timestamp) latest(shelter, "SINGLE_ADULT").get("count_reported_at")).after(reported)).isTrue();
        // a new number with the switch is a report
        Timestamp second = (Timestamp) latest(shelter, "SINGLE_ADULT").get("count_reported_at");
        Thread.sleep(20);
        patch(shelter, "SINGLE_ADULT", 10, 5, false, 0);
        assertThat(((Timestamp) latest(shelter, "SINGLE_ADULT").get("count_reported_at")).after(second)).isTrue();
    }

    @Test
    void a_screening_request_is_refused_for_a_dv_shelter_that_is_not_accepting() {
        UUID dv = createShelter(true, "DV_SURVIVOR");
        patch(dv, "DV_SURVIVOR", 8, 2, false, 0);
        assertThat(open(dvWorker, dv)).containsEntry("DV_SURVIVOR", 0);
        ResponseEntity<String> refused = referral(dvWorker, dv);
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(refused.getBody()).contains("shelter.notAcceptingNewGuests");
        // naming a group the shelter does not list does not get round a shelter that is closed to everyone
        assertThat(referral(dvWorker, dv, "SINGLE_ADULT").getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        patch(dv, "DV_SURVIVOR", 8, 2, true, 0);
        assertThat(referral(dvWorker, dv).getStatusCode()).isEqualTo(HttpStatus.CREATED);
    }

    @Test
    void the_shelter_list_counts_no_open_bed_for_a_group_switched_off() {
        int before = listTotal(admin, shelter);
        assertThat(before).isGreaterThan(0);
        int family = open(admin, shelter).get("FAMILY_WITH_CHILDREN");
        assertThat(family).isGreaterThan(0);
        patch(shelter, "FAMILY_WITH_CHILDREN", 6, 1, false, 0);
        assertThat(listTotal(admin, shelter)).isEqualTo(before - family);
    }

    @Test
    void the_shelter_list_marks_a_shelter_with_a_group_switched_off() {
        assertThat(listFlag(admin, shelter)).isEqualTo(false);
        patch(shelter, "FAMILY_WITH_CHILDREN", 6, 1, false, 0);
        assertThat(listFlag(admin, shelter)).isEqualTo(true);
    }

    // ------------------------------------------------------------- helpers

    private Map<String, Object> result(HttpHeaders caller, UUID shelterId) {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange("/api/v1/queries/beds", HttpMethod.POST,
                new HttpEntity<>("{}", json(caller)), new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> results = (List<Map<String, Object>>) response.getBody().get("results");
        return results.stream().filter(r -> shelterId.toString().equals(r.get("shelterId"))).findFirst().orElseThrow();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> groups(HttpHeaders caller, UUID shelterId) {
        return (List<Map<String, Object>>) result(caller, shelterId).get("availability");
    }

    private Map<String, Object> group(HttpHeaders caller, UUID shelterId, String type) {
        return groups(caller, shelterId).stream().filter(g -> type.equals(g.get("populationType"))).findFirst().orElseThrow();
    }

    private Map<String, Integer> open(HttpHeaders caller, UUID shelterId) {
        Map<String, Integer> out = new java.util.HashMap<>();
        groups(caller, shelterId).forEach(g -> out.put((String) g.get("populationType"), (Integer) g.get("bedsAvailable")));
        return out;
    }

    private Map<String, Boolean> accepting(HttpHeaders caller, UUID shelterId) {
        Map<String, Boolean> out = new java.util.HashMap<>();
        groups(caller, shelterId).forEach(g -> out.put((String) g.get("populationType"), (Boolean) g.get("acceptingNewGuests")));
        return out;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Integer> detailOpen(HttpHeaders caller, UUID shelterId) {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange("/api/v1/shelters/" + shelterId, HttpMethod.GET,
                new HttpEntity<>(json(caller)), new ParameterizedTypeReference<>() {});
        Map<String, Integer> out = new java.util.HashMap<>();
        ((List<Map<String, Object>>) response.getBody().get("availability"))
                .forEach(g -> out.put((String) g.get("populationType"), (Integer) g.get("bedsAvailable")));
        return out;
    }

    @SuppressWarnings("unchecked")
    private Object listFlag(HttpHeaders caller, UUID shelterId) {
        ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.GET,
                new HttpEntity<>(json(caller)), new ParameterizedTypeReference<>() {});
        return response.getBody().stream()
                .filter(r -> shelterId.toString().equals(((Map<String, Object>) r.get("shelter")).get("id")))
                .map(r -> ((Map<String, Object>) r.get("availabilitySummary")).get("anyNotAccepting"))
                .findFirst().orElseThrow();
    }

    private ResponseEntity<Map<String, Object>> hold(HttpHeaders caller, UUID shelterId, String populationType) {
        return restTemplate.exchange("/api/v1/reservations", HttpMethod.POST, new HttpEntity<>("""
                {"shelterId": "%s", "populationType": "%s"}
                """.formatted(shelterId, populationType), json(caller)), new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<String> referral(HttpHeaders caller, UUID shelterId) {
        return referral(caller, shelterId, "DV_SURVIVOR");
    }

    private ResponseEntity<String> referral(HttpHeaders caller, UUID shelterId, String populationType) {
        return restTemplate.exchange("/api/v1/dv-referrals", HttpMethod.POST, new HttpEntity<>("""
                {"shelterId": "%s", "householdSize": 2, "populationType": "%s", "urgency": "URGENT",
                 "specialNeeds": null, "callbackNumber": "919-555-0099"}
                """.formatted(shelterId, populationType), json(caller)), String.class);
    }

    private int listTotal(HttpHeaders caller, UUID shelterId) {
        ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.GET,
                new HttpEntity<>(json(caller)), new ParameterizedTypeReference<>() {});
        return response.getBody().stream()
                .filter(r -> shelterId.toString().equals(((Map<String, Object>) r.get("shelter")).get("id")))
                .map(r -> (Integer) ((Map<String, Object>) r.get("availabilitySummary")).get("totalBedsAvailable"))
                .findFirst().orElseThrow();
    }

    private void patch(UUID shelterId, String populationType, int total, int occupied, boolean accepting, int overflow) {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/shelters/" + shelterId + "/availability", HttpMethod.PATCH,
                new HttpEntity<>("""
                        {"populationType": "%s", "bedsTotal": %d, "bedsOccupied": %d, "bedsOnHold": 0,
                         "acceptingNewGuests": %s, "overflowBeds": %d}
                        """.formatted(populationType, total, occupied, accepting, overflow), json(admin)), String.class);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
    }

    private Map<String, Object> latest(UUID shelterId, String populationType) {
        return TenantContext.callWithContext(tenantId, true, () -> jdbcTemplate.queryForMap(
                "SELECT accepting_new_guests, count_reported_at FROM bed_availability "
                        + "WHERE shelter_id = ? AND population_type = ? ORDER BY snapshot_ts DESC LIMIT 1",
                shelterId, populationType));
    }

    private int reservations() {
        return TenantContext.callWithContext(tenantId, true, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM reservation WHERE shelter_id = ?", Integer.class, shelter));
    }

    private UUID createShelter(boolean dv, String... types) {
        String served = String.join(", ", java.util.Arrays.stream(types).map(t -> "\"" + t + "\"").toList());
        String capacities = String.join(", ", java.util.Arrays.stream(types)
                .map(t -> "{\"populationType\": \"" + t + "\", \"bedsTotal\": 10}").toList());
        String body = """
                {
                    "name": "Intake Test Shelter %s",
                    "addressStreet": "3 Intake Way", "addressCity": "Raleigh", "addressState": "NC", "addressZip": "27601",
                    "phone": "919-555-0103", "latitude": 35.7796, "longitude": -78.6382,
                    "dvShelter": %s,
                    "constraints": {
                        "sobrietyRequired": false, "idRequired": false, "referralRequired": false,
                        "petsAllowed": true, "wheelchairAccessible": true,
                        "populationTypesServed": [%s]
                    },
                    "capacities": [ %s ]
                }
                """.formatted(UUID.randomUUID().toString().substring(0, 8), dv, served, capacities);
        ResponseEntity<ShelterResponse> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, json(admin)), ShelterResponse.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return response.getBody().id();
    }

    private static HttpHeaders json(HttpHeaders base) {
        HttpHeaders h = new HttpHeaders();
        h.putAll(base);
        h.setContentType(MediaType.APPLICATION_JSON);
        return h;
    }
}
