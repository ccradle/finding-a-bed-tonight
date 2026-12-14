package org.fabt.reservation;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.testsupport.WithTenantContext;
import org.fabt.auth.domain.User;
import org.fabt.reservation.repository.ReservationRepository;
import org.fabt.shelter.api.ShelterResponse;
import org.junit.jupiter.api.BeforeEach;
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
 * Bed Maintenance (OpenSpec {@code bed-maintenance}, #101): the COC_ADMIN list
 * and release endpoints under {@code /api/v1/admin/bed-holds}.
 *
 * <p>Pins the design contract: release = cancel the backing hold through the
 * recompute path (snapshot {@code beds_on_hold} equals the HELD count after
 * every mutation); attribution columns set only on admin release; one
 * {@code BED_HOLD_FORCE_RELEASED} audit row per release; creator notified;
 * COORDINATOR / OUTREACH_WORKER get 403; other-tenant ids read as 404.</p>
 */
class AdminBedHoldsIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private ReservationRepository reservationRepository;
    @Autowired private MeterRegistry meterRegistry;

    private UUID tenantId;
    private UUID shelterId;
    private UUID coordinatorId;
    private UUID outreachWorkerId;
    private UUID cocAdminId;

    @BeforeEach
    void setUp() {
        tenantId = authHelper.setupTestTenant().getId();
        authHelper.setupAdminUser();
        cocAdminId = authHelper.setupCocAdminUser().getId();
        coordinatorId = authHelper.setupCoordinatorUser().getId();
        outreachWorkerId = authHelper.setupOutreachWorkerUser().getId();
        shelterId = createTestShelter(authHelper.cocAdminHeaders());
        assignCoordinator(shelterId, coordinatorId);
        submitAvailability(shelterId, authHelper.coordinatorHeaders(), "SINGLE_ADULT", 50, 10, 0);
    }

    // ---------------------------------------------------------------- list

    @Test
    void list_shows_held_rows_and_pairs_with_states() {
        String reservationId = createHold();

        ResponseEntity<Map<String, Object>> response = get(authHelper.cocAdminHeaders());
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        List<Map<String, Object>> holds = list(response.getBody(), "holds");
        List<Map<String, Object>> pairs = list(response.getBody(), "pairs");

        Map<String, Object> hold = holds.stream()
                .filter(h -> reservationId.equals(h.get("reservationId"))).findFirst().orElseThrow();
        assertThat(hold.get("state")).isEqualTo("ACTIVE");
        assertThat(hold.get("createdByUserId")).isEqualTo(outreachWorkerId.toString());
        assertThat(hold.get("createdByDisplayName")).isNotNull();
        assertThat(hold.get("shelterName")).asString().contains("Admin Bed Holds Test Shelter");
        assertThat(hold.get("source")).isEqualTo("api");
        assertThat(hold).doesNotContainKeys("heldForClientName", "holdNotes", "clientName");

        Map<String, Object> pair = pairs.stream()
                .filter(p -> shelterId.toString().equals(p.get("shelterId"))).findFirst().orElseThrow();
        assertThat(pair.get("state")).isEqualTo("CONSISTENT");
        assertThat(pair.get("bedsOnHold")).isEqualTo(1);
        assertThat(pair.get("heldCount")).isEqualTo(1);
    }

    @Test
    void list_marks_overdue_when_expires_at_is_past() {
        String reservationId = createHold();
        WithTenantContext.doAs(tenantId, () -> jdbcTemplate.update(
                "UPDATE reservation SET expires_at = NOW() - INTERVAL '2 minutes' WHERE id = ?::uuid", reservationId));

        Map<String, Object> hold = holdFromList(reservationId);
        assertThat(hold.get("state")).isEqualTo("OVERDUE");
    }

    @Test
    void list_marks_pair_unbacked_when_snapshot_disagrees() {
        createHold();
        // Simulate a stale snapshot the reconciliation job has not yet corrected.
        WithTenantContext.doAs(tenantId, () -> jdbcTemplate.update(
                "UPDATE bed_availability SET beds_on_hold = 3 WHERE shelter_id = ? AND population_type = 'SINGLE_ADULT'",
                shelterId));

        ResponseEntity<Map<String, Object>> response = get(authHelper.cocAdminHeaders());
        Map<String, Object> pair = list(response.getBody(), "pairs").stream()
                .filter(p -> shelterId.toString().equals(p.get("shelterId"))).findFirst().orElseThrow();
        assertThat(pair.get("state")).isEqualTo("UNBACKED");
        assertThat(pair.get("bedsOnHold")).isEqualTo(3);
        assertThat(pair.get("heldCount")).isEqualTo(1);
    }

    @Test
    void list_forbidden_for_coordinator_and_outreach_worker() {
        assertThat(get(authHelper.coordinatorHeaders()).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(get(authHelper.outreachWorkerHeaders()).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    // ------------------------------------------------------------- release

    @Test
    void release_cancels_hold_sets_attribution_audits_and_recomputes() {
        String reservationId = createHold();
        int auditBefore = auditCount();
        double counterBefore = counter("single");

        ResponseEntity<Map<String, Object>> response = release(authHelper.cocAdminHeaders(), reservationId,
                "{\"reason\": \"Worker left for the day; bed needed tonight\"}");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().get("status")).isEqualTo("CANCELLED");
        assertThat(response.getBody().get("cancelledByUserId")).isEqualTo(cocAdminId.toString());
        assertThat(response.getBody().get("cancellationReason")).isEqualTo("Worker left for the day; bed needed tonight");

        Map<String, Object> row = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForMap(
                "SELECT status, cancelled_at, cancelled_by_user_id, cancellation_reason FROM reservation WHERE id = ?::uuid",
                reservationId));
        assertThat(row.get("status")).isEqualTo("CANCELLED");
        assertThat(row.get("cancelled_at")).isNotNull();
        assertThat(row.get("cancelled_by_user_id")).isEqualTo(cocAdminId);
        assertThat(row.get("cancellation_reason")).isEqualTo("Worker left for the day; bed needed tonight");

        assertInvariantHolds("after admin release");
        assertThat(auditCount() - auditBefore).as("exactly one BED_HOLD_FORCE_RELEASED row").isEqualTo(1);
        String details = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT details::text FROM audit_events WHERE action = 'BED_HOLD_FORCE_RELEASED' ORDER BY timestamp DESC LIMIT 1",
                String.class));
        assertThat(details).contains("\"release_mode\"").contains("single")
                .contains("\"state_at_release\"").contains("ACTIVE")
                .contains("\"created_by_user_id\"").contains(outreachWorkerId.toString())
                .contains("\"reason\"");
        assertThat(counter("single") - counterBefore).isEqualTo(1.0);

        // Creator notified with the reason.
        Integer notified = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM notification WHERE recipient_id = ? AND type = 'bed_hold.released_by_admin' "
                        + "AND payload::text LIKE '%Worker left for the day%'",
                Integer.class, outreachWorkerId));
        assertThat(notified).isEqualTo(1);

        // Released hold disappears from the list.
        ResponseEntity<Map<String, Object>> after = get(authHelper.cocAdminHeaders());
        assertThat(list(after.getBody(), "holds")).noneMatch(h -> reservationId.equals(h.get("reservationId")));
    }

    @Test
    void creator_cancel_leaves_attribution_columns_null() {
        String reservationId = createHold();
        restTemplate.exchange("/api/v1/reservations/" + reservationId + "/cancel", HttpMethod.PATCH,
                new HttpEntity<>(authHelper.outreachWorkerHeaders()),
                new ParameterizedTypeReference<Map<String, Object>>() {});

        Map<String, Object> row = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForMap(
                "SELECT status, cancelled_by_user_id, cancellation_reason FROM reservation WHERE id = ?::uuid", reservationId));
        assertThat(row.get("status")).isEqualTo("CANCELLED");
        assertThat(row.get("cancelled_by_user_id")).isNull();
        assertThat(row.get("cancellation_reason")).isNull();
    }

    @Test
    void release_validation_and_state_errors() {
        String reservationId = createHold();

        assertThat(release(authHelper.cocAdminHeaders(), reservationId, "{\"reason\": \"\"}").getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(release(authHelper.cocAdminHeaders(), reservationId, "{\"reason\": \"" + "x".repeat(501) + "\"}")
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        assertThat(release(authHelper.cocAdminHeaders(), reservationId, "{\"reason\": \"first\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        assertThat(release(authHelper.cocAdminHeaders(), reservationId, "{\"reason\": \"second\"}").getStatusCode())
                .as("already CANCELLED → 409").isEqualTo(HttpStatus.CONFLICT);

        assertThat(release(authHelper.cocAdminHeaders(), UUID.randomUUID().toString(), "{\"reason\": \"nope\"}")
                .getStatusCode()).as("unknown id → 404").isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void release_forbidden_for_coordinator_and_outreach_worker() {
        String reservationId = createHold();
        assertThat(release(authHelper.coordinatorHeaders(), reservationId, "{\"reason\": \"x\"}").getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(release(authHelper.outreachWorkerHeaders(), reservationId, "{\"reason\": \"x\"}").getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(reservationRepository.countActiveByShelterId(shelterId, "SINGLE_ADULT")).isEqualTo(1);
    }

    @Test
    void release_other_tenants_hold_reads_as_not_found() {
        String reservationId = createHold();
        UUID otherTenantId = authHelper.setupSecondaryTenant("bedmaint-other-" + UUID.randomUUID().toString().substring(0, 8)).getId();
        User otherAdmin = authHelper.createUserInTenant(otherTenantId, "other-admin-" + UUID.randomUUID() + "@test.local",
                "Other Tenant Admin", new String[] {"COC_ADMIN"}, false);

        ResponseEntity<Map<String, Object>> response = release(authHelper.headersForUser(otherAdmin), reservationId,
                "{\"reason\": \"cross-tenant probe\"}");
        assertThat(response.getStatusCode()).as("cross-tenant id must not leak existence").isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(reservationRepository.countActiveByShelterId(shelterId, "SINGLE_ADULT")).isEqualTo(1);
    }

    // --------------------------------------------------------- release-all

    @Test
    void release_all_releases_every_hold_for_pair_and_notifies_coordinators_once() {
        String a = createHold();
        String b = createHold();
        String c = createHold();
        assertThat(reservationRepository.countActiveByShelterId(shelterId, "SINGLE_ADULT")).isEqualTo(3);
        int auditBefore = auditCount();
        double counterBefore = counter("all");
        int summariesBefore = summaryCount();

        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/admin/bed-holds/shelters/" + shelterId + "/SINGLE_ADULT/release-all",
                HttpMethod.POST,
                new HttpEntity<>("{\"reason\": \"Shelter closed early tonight\"}", json(authHelper.cocAdminHeaders())),
                new ParameterizedTypeReference<>() {});

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().get("released")).isEqualTo(3);
        assertThat((List<?>) response.getBody().get("failed")).isEmpty();
        assertThat(reservationRepository.countActiveByShelterId(shelterId, "SINGLE_ADULT")).isEqualTo(0);
        assertInvariantHolds("after release-all");
        assertThat(auditCount() - auditBefore).isEqualTo(3);
        assertThat(counter("all") - counterBefore).isEqualTo(3.0);

        for (String id : List.of(a, b, c)) {
            Object by = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                    "SELECT cancelled_by_user_id FROM reservation WHERE id = ?::uuid", UUID.class, id));
            assertThat(by).isEqualTo(cocAdminId);
        }
        // Creator: one ACTION_REQUIRED per hold. Coordinator: exactly one INFO summary.
        // Filter by this test's reason: TestAuthHelper find-or-creates the worker and coordinator by
        // fixed email, so notifications from sibling tests share the recipient and an absolute count
        // depends on method order (CI saw 6 where local saw 3).
        Integer creatorNotes = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM notification WHERE recipient_id = ? AND type = 'bed_hold.released_by_admin' "
                        + "AND payload::text LIKE '%Shelter closed early tonight%'",
                Integer.class, outreachWorkerId));
        assertThat(creatorNotes).isEqualTo(3);
        assertThat(summaryCount() - summariesBefore).as("one summary per release-all call, not per hold").isEqualTo(1);
    }

    @Test
    void release_all_with_no_holds_is_a_noop() {
        int auditBefore = auditCount();
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/admin/bed-holds/shelters/" + shelterId + "/SINGLE_ADULT/release-all",
                HttpMethod.POST,
                new HttpEntity<>("{\"reason\": \"nothing here\"}", json(authHelper.cocAdminHeaders())),
                new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().get("released")).isEqualTo(0);
        assertThat(auditCount() - auditBefore).as("no audit row for an empty pair").isZero();
    }

    // ---------------------------------------------------------------- rbac

    @Test
    void platform_operator_is_forbidden_on_all_three_endpoints() {
        String reservationId = createHold();
        HttpHeaders platform = authHelper.platformOperatorHeaders("bed-maintenance rbac matrix test");
        assertThat(get(platform).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(release(platform, reservationId, "{\"reason\": \"x\"}").getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        ResponseEntity<Map<String, Object>> all = restTemplate.exchange(
                "/api/v1/admin/bed-holds/shelters/" + shelterId + "/SINGLE_ADULT/release-all", HttpMethod.POST,
                new HttpEntity<>("{\"reason\": \"x\"}", json(platform)), new ParameterizedTypeReference<>() {});
        assertThat(all.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(reservationRepository.countActiveByShelterId(shelterId, "SINGLE_ADULT")).isEqualTo(1);
    }

    @Test
    void coordinator_and_outreach_worker_forbidden_on_release_all() {
        for (HttpHeaders h : List.of(authHelper.coordinatorHeaders(), authHelper.outreachWorkerHeaders())) {
            ResponseEntity<Map<String, Object>> all = restTemplate.exchange(
                    "/api/v1/admin/bed-holds/shelters/" + shelterId + "/SINGLE_ADULT/release-all", HttpMethod.POST,
                    new HttpEntity<>("{\"reason\": \"x\"}", json(h)), new ParameterizedTypeReference<>() {});
            assertThat(all.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        }
    }

    // ------------------------------------------------------------------ dv

    @Test
    void dv_shelter_hold_is_hidden_from_admin_without_dv_access_and_release_reads_404() {
        User dvAdmin = authHelper.setupUserWithDvAccess("dvadmin-bedmaint@test.fabt.org", "DV Admin", new String[] {"COC_ADMIN"});
        User dvWorker = authHelper.setupUserWithDvAccess("dvworker-bedmaint@test.fabt.org", "DV Worker", new String[] {"OUTREACH_WORKER"});
        HttpHeaders dvAdminHeaders = authHelper.headersForUser(dvAdmin);
        UUID dvShelterId = createDvShelter(dvAdminHeaders);
        assignCoordinator(dvShelterId, coordinatorId);
        // DV coordinator path for availability: use the dv admin (COC_ADMIN) headers.
        submitAvailability(dvShelterId, dvAdminHeaders, "DV_SURVIVOR", 10, 2, 0);
        String body = """
                {"shelterId": "%s", "populationType": "DV_SURVIVOR", "notes": "dv hold"}
                """.formatted(dvShelterId);
        ResponseEntity<Map<String, Object>> created = restTemplate.exchange("/api/v1/reservations", HttpMethod.POST,
                new HttpEntity<>(body, json(authHelper.headersForUser(dvWorker))), new ParameterizedTypeReference<>() {});
        assertThat(created.getStatusCode()).as("dv worker places a hold on the dv shelter").isEqualTo(HttpStatus.CREATED);
        String dvReservationId = (String) created.getBody().get("id");

        // Plain COC_ADMIN (no dv_access): hold absent from the list, release reads as 404.
        List<Map<String, Object>> holds = list(get(authHelper.cocAdminHeaders()).getBody(), "holds");
        assertThat(holds).noneMatch(h -> dvReservationId.equals(h.get("reservationId")));
        assertThat(release(authHelper.cocAdminHeaders(), dvReservationId, "{\"reason\": \"probe\"}").getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);

        // COC_ADMIN with dv_access sees and can release it.
        List<Map<String, Object>> dvHolds = list(get(dvAdminHeaders).getBody(), "holds");
        assertThat(dvHolds).anyMatch(h -> dvReservationId.equals(h.get("reservationId")));
        assertThat(release(dvAdminHeaders, dvReservationId, "{\"reason\": \"dv admin release\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
    }

    // ------------------------------------------------------------- helpers

    private String createHold() {
        String body = """
                {"shelterId": "%s", "populationType": "SINGLE_ADULT", "notes": "AdminBedHoldsIntegrationTest"}
                """.formatted(shelterId);
        ResponseEntity<Map<String, Object>> created = restTemplate.exchange("/api/v1/reservations", HttpMethod.POST,
                new HttpEntity<>(body, json(authHelper.outreachWorkerHeaders())),
                new ParameterizedTypeReference<>() {});
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return (String) created.getBody().get("id");
    }

    private ResponseEntity<Map<String, Object>> get(HttpHeaders headers) {
        return restTemplate.exchange("/api/v1/admin/bed-holds", HttpMethod.GET, new HttpEntity<>(headers),
                new ParameterizedTypeReference<>() {});
    }

    private ResponseEntity<Map<String, Object>> release(HttpHeaders headers, String reservationId, String body) {
        return restTemplate.exchange("/api/v1/admin/bed-holds/" + reservationId + "/release", HttpMethod.POST,
                new HttpEntity<>(body, json(headers)), new ParameterizedTypeReference<>() {});
    }

    private Map<String, Object> holdFromList(String reservationId) {
        return list(get(authHelper.cocAdminHeaders()).getBody(), "holds").stream()
                .filter(h -> reservationId.equals(h.get("reservationId"))).findFirst().orElseThrow();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Map<String, Object> body, String key) {
        return (List<Map<String, Object>>) body.get(key);
    }

    private static HttpHeaders json(HttpHeaders base) {
        HttpHeaders h = new HttpHeaders();
        h.putAll(base);
        h.setContentType(MediaType.APPLICATION_JSON);
        return h;
    }

    private int summaryCount() {
        return WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM notification WHERE recipient_id = ? AND type = 'bed_hold.released_by_admin.summary'",
                Integer.class, coordinatorId));
    }

    private int auditCount() {
        return WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM audit_events WHERE action = 'BED_HOLD_FORCE_RELEASED'", Integer.class));
    }

    private double counter(String mode) {
        var c = meterRegistry.find("fabt.bed.hold.admin_release.total").tag("mode", mode).counter();
        return c == null ? 0.0 : c.count();
    }

    private void assertInvariantHolds(String label) {
        Integer snapshotHold = WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT beds_on_hold FROM bed_availability WHERE shelter_id = ? AND population_type = 'SINGLE_ADULT' "
                        + "ORDER BY snapshot_ts DESC LIMIT 1", Integer.class, shelterId));
        int actual = reservationRepository.countActiveByShelterId(shelterId, "SINGLE_ADULT");
        assertThat(snapshotHold).as("beds_on_hold must equal HELD count " + label).isEqualTo(actual);
    }

    private UUID createTestShelter(HttpHeaders headers) {
        String body = """
                {
                    "name": "Admin Bed Holds Test Shelter %s",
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
                    "name": "Admin Bed Holds DV Shelter %s",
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
                new HttpEntity<>("{\"userId\": \"" + userId + "\"}", json(authHelper.cocAdminHeaders())), Void.class);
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
