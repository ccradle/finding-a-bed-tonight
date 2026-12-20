package org.fabt.reservation;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.reservation.service.ReservationService;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.api.ShelterResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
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
 * OpenSpec {@code dv-hold-server-rule}: the general hold endpoint refuses DV shelters,
 * whose beds go through a screening request. Staff holds and existing holds continue.
 */
class DvHoldRuleIntegrationTest extends BaseIntegrationTest {

    private static final String CLIENT = "Zebulon Testperson";

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;

    private UUID tenantId;
    private HttpHeaders dvAdmin;
    private HttpHeaders dvWorker;
    private UUID dvCoordinatorId;
    private HttpHeaders dvCoordinator;
    private UUID dvShelterId;

    @BeforeEach
    void setUp() {
        tenantId = authHelper.setupTestTenant().getId();
        authHelper.setupCocAdminUser();
        authHelper.setupOutreachWorkerUser();
        dvAdmin = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "dvadmin-holdrule@test.fabt.org", "DV Admin", new String[] {"COC_ADMIN"}));
        dvWorker = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "dvworker-holdrule@test.fabt.org", "DV Worker", new String[] {"OUTREACH_WORKER"}));
        var coordinator = authHelper.setupUserWithDvAccess(
                "dvcoord-holdrule@test.fabt.org", "DV Coordinator", new String[] {"COORDINATOR"});
        dvCoordinatorId = coordinator.getId();
        dvCoordinator = authHelper.headersForUser(coordinator);
        dvShelterId = createDvShelter(dvAdmin);
        assignCoordinator(dvShelterId, dvCoordinatorId);
        submitAvailability(dvShelterId, dvAdmin, "DV_SURVIVOR", 10, 2, 0);
    }

    @Test
    void every_role_with_dv_access_is_refused_and_nothing_is_stored() {
        int snapshots = snapshotCount();
        for (HttpHeaders caller : List.of(dvWorker, dvCoordinator, dvAdmin)) {
            assertThat(hold(caller, dvShelterId, "DV_SURVIVOR").getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        }
        assertThat(reservationCount()).isZero();
        assertThat(snapshotCount()).as("no availability row is written").isEqualTo(snapshots);
    }

    @Test
    void refusal_returns_and_logs_no_name_and_no_client_detail() {
        String shelterName = TenantContext.callWithContext(tenantId, true, () -> jdbcTemplate.queryForObject(
                "SELECT name FROM shelter WHERE id = ?", String.class, dvShelterId));
        Logger root = (Logger) LoggerFactory.getLogger("org.fabt");
        ListAppender<ILoggingEvent> log = new ListAppender<>();
        log.start();
        root.addAppender(log);
        ResponseEntity<String> refused;
        try {
            refused = restTemplate.exchange("/api/v1/reservations", HttpMethod.POST, new HttpEntity<>("""
                    {"shelterId": "%s", "populationType": "DV_SURVIVOR", "notes": "%s", "heldForClientName": "%s",
                     "heldForClientDob": "1987-06-05", "holdNotes": "%s"}
                    """.formatted(dvShelterId, CLIENT, CLIENT, CLIENT), json(dvWorker)), String.class);
        } finally {
            root.detachAppender(log);
        }
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        String logged = String.join("\n", log.list.stream().map(ILoggingEvent::getFormattedMessage).toList());
        assertThat(logged).as("the refusal was captured").contains("Conflict");
        for (String text : List.of(refused.getBody(), logged)) {
            assertThat(text).doesNotContain(CLIENT, "1987", shelterName);
        }
        assertThat(reservationCount()).isZero();
    }

    @Test
    void caller_without_dv_access_gets_the_answer_for_a_shelter_that_does_not_exist() {
        UUID none = UUID.randomUUID();
        for (HttpHeaders caller : List.of(authHelper.outreachWorkerHeaders(), authHelper.cocAdminHeaders())) {
            ResponseEntity<Map<String, Object>> dv = hold(caller, dvShelterId, "DV_SURVIVOR");
            ResponseEntity<Map<String, Object>> missing = hold(caller, none, "DV_SURVIVOR");
            assertThat(dv.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(comparable(dv, dvShelterId)).isEqualTo(comparable(missing, none));
        }
    }

    @Test
    void answer_does_not_depend_on_how_full_the_shelter_is_the_group_or_whether_it_is_open() {
        String open = comparable(hold(dvWorker, dvShelterId, "DV_SURVIVOR"), dvShelterId);
        assertThat(comparable(hold(dvWorker, dvShelterId, "SINGLE_ADULT"), dvShelterId)).isEqualTo(open);
        submitAvailability(dvShelterId, dvAdmin, "DV_SURVIVOR", 10, 10, 0);
        assertThat(comparable(hold(dvWorker, dvShelterId, "DV_SURVIVOR"), dvShelterId)).isEqualTo(open);
        TenantContext.runWithContext(tenantId, true, () -> jdbcTemplate.update(
                "UPDATE shelter SET active = false WHERE id = ?", dvShelterId));
        assertThat(comparable(hold(dvWorker, dvShelterId, "DV_SURVIVOR"), dvShelterId)).isEqualTo(open);
    }

    @Test
    void other_shelters_behave_as_before_for_a_user_with_dv_access() {
        UUID openShelter = createTestShelter(authHelper.cocAdminHeaders());
        submitAvailability(openShelter, authHelper.cocAdminHeaders(), "SINGLE_ADULT", 5, 1, 0);
        assertThat(hold(dvWorker, openShelter, "SINGLE_ADULT").getStatusCode()).isEqualTo(HttpStatus.CREATED);
    }

    @Test
    void staff_hold_is_created_and_can_be_released() {
        ResponseEntity<Map<String, Object>> created = manualHold(dvCoordinator);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        ResponseEntity<String> released = restTemplate.exchange(
                "/api/v1/reservations/" + created.getBody().get("id") + "/cancel", HttpMethod.PATCH,
                new HttpEntity<>(json(dvCoordinator)), String.class);
        assertThat(released.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void hold_placed_before_the_rule_can_be_released_and_confirmed() {
        for (String action : List.of("cancel", "confirm")) {
            // A worker's own hold at a DV shelter can no longer be made through the API, so hand one over.
            String id = (String) manualHold(dvAdmin).getBody().get("id");
            TenantContext.runWithContext(tenantId, true, () -> jdbcTemplate.update(
                    "UPDATE reservation SET user_id = (SELECT id FROM app_user WHERE email = 'dvworker-holdrule@test.fabt.org' AND tenant_id = ?), "
                            + "idempotency_key = NULL WHERE id = ?::uuid", tenantId, id));
            ResponseEntity<String> done = restTemplate.exchange("/api/v1/reservations/" + id + "/" + action,
                    HttpMethod.PATCH, new HttpEntity<>(json(dvWorker)), String.class);
            assertThat(done.getStatusCode()).as(action).isEqualTo(HttpStatus.OK);
        }
    }

    /** The rule lives in createReservation. Any other way in has to be added here on purpose. */
    @Test
    void only_the_checked_method_and_the_staff_hold_can_create_a_reservation() {
        assertThat(Arrays.stream(ReservationService.class.getDeclaredMethods())
                .filter(m -> !m.isSynthetic() && !Modifier.isPrivate(m.getModifiers()) && m.getName().toLowerCase().contains("create"))
                .map(m -> m.getName() + "/" + m.getParameterCount()))
                .containsExactlyInAnyOrder("createReservation/8", "createManualHold/4");
    }

    // ------------------------------------------------------------- helpers

    private ResponseEntity<Map<String, Object>> hold(HttpHeaders caller, UUID shelterId, String populationType) {
        return restTemplate.exchange("/api/v1/reservations", HttpMethod.POST, new HttpEntity<>("""
                {"shelterId": "%s", "populationType": "%s"}
                """.formatted(shelterId, populationType), json(caller)), new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<Map<String, Object>> manualHold(HttpHeaders caller) {
        return restTemplate.exchange("/api/v1/shelters/" + dvShelterId + "/manual-hold", HttpMethod.POST,
                new HttpEntity<>("{\"populationType\": \"DV_SURVIVOR\", \"reason\": \"phone\"}", json(caller)),
                new ParameterizedTypeReference<>() {});
    }

    /** Status and body, without the id the caller sent and the time of the answer. */
    private static String comparable(ResponseEntity<Map<String, Object>> r, UUID id) {
        Map<String, Object> body = new java.util.TreeMap<>(r.getBody());
        body.remove("timestamp");
        return r.getStatusCode() + " " + body.toString().replace(id.toString(), "{id}");
    }

    private int reservationCount() {
        return TenantContext.callWithContext(tenantId, true, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM reservation WHERE shelter_id = ?", Integer.class, dvShelterId));
    }

    private int snapshotCount() {
        return TenantContext.callWithContext(tenantId, true, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM bed_availability WHERE shelter_id = ?", Integer.class, dvShelterId));
    }

    private static HttpHeaders json(HttpHeaders base) {
        HttpHeaders h = new HttpHeaders();
        h.putAll(base);
        h.setContentType(MediaType.APPLICATION_JSON);
        return h;
    }

    private UUID createTestShelter(HttpHeaders headers) {
        String body = """
                {
                    "name": "Hold Rule Open Shelter %s",
                    "addressStreet": "1 Maintenance Way",
                    "addressCity": "Raleigh",
                    "addressState": "NC",
                    "addressZip": "27601",
                    "phone": "919-555-0101",
                    "latitude": 35.7796,
                    "longitude": -78.6382,
                    "dvShelter": false,
                    "constraints": {
                        "sobrietyRequired": false, "idRequired": false, "referralRequired": false,
                        "petsAllowed": true, "wheelchairAccessible": true,
                        "populationTypesServed": ["SINGLE_ADULT"]
                    },
                    "capacities": [ {"populationType": "SINGLE_ADULT", "bedsTotal": 50} ]
                }
                """.formatted(UUID.randomUUID().toString().substring(0, 8));
        ResponseEntity<ShelterResponse> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, json(headers)), ShelterResponse.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return response.getBody().id();
    }

    private UUID createDvShelter(HttpHeaders headers) {
        String body = """
                {
                    "name": "Hold Rule DV Shelter %s",
                    "addressStreet": "2 Maintenance Way",
                    "addressCity": "Raleigh",
                    "addressState": "NC",
                    "addressZip": "27601",
                    "phone": "919-555-0102",
                    "latitude": 35.7796,
                    "longitude": -78.6382,
                    "dvShelter": true,
                    "constraints": {
                        "sobrietyRequired": false, "idRequired": false, "referralRequired": false,
                        "petsAllowed": true, "wheelchairAccessible": true,
                        "populationTypesServed": ["DV_SURVIVOR"]
                    },
                    "capacities": [ {"populationType": "DV_SURVIVOR", "bedsTotal": 10} ]
                }
                """.formatted(UUID.randomUUID().toString().substring(0, 8));
        ResponseEntity<ShelterResponse> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, json(headers)), ShelterResponse.class);
        assertThat(response.getStatusCode()).as("dv shelter create").isEqualTo(HttpStatus.CREATED);
        return response.getBody().id();
    }

    private void assignCoordinator(UUID shelterId, UUID userId) {
        restTemplate.exchange("/api/v1/shelters/" + shelterId + "/coordinators", HttpMethod.POST,
                new HttpEntity<>("{\"userId\": \"" + userId + "\"}", json(dvAdmin)), Void.class);
    }

    private void submitAvailability(UUID shelterId, HttpHeaders headers, String populationType,
                                    int bedsTotal, int bedsOccupied, int bedsOnHold) {
        String body = """
                {"populationType": "%s", "bedsTotal": %d, "bedsOccupied": %d, "bedsOnHold": %d, "acceptingNewGuests": true}
                """.formatted(populationType, bedsTotal, bedsOccupied, bedsOnHold);
        restTemplate.exchange("/api/v1/shelters/" + shelterId + "/availability", HttpMethod.PATCH,
                new HttpEntity<>(body, json(headers)), new ParameterizedTypeReference<Map<String, Object>>() {});
    }
}
