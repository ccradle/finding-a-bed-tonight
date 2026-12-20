package org.fabt.availability;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.reservation.service.ReservationService;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.api.ShelterResponse;
import org.fabt.testsupport.WithTenantContext;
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
 * shelter-facts-in-answers task 3.4, design D1: {@code count_reported_at} is
 * set to now only by a person's report, copied forward by every other write,
 * and NULL for a group nobody has reported.
 */
@DisplayName("count_reported_at: only a report makes a count fresh")
class CountReportedAtIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private ReservationService reservationService;

    private UUID tenantId;
    private UUID shelterId;
    private UUID coordinatorId;

    @BeforeEach
    void setUp() {
        tenantId = authHelper.setupTestTenant().getId();
        authHelper.setupAdminUser();
        authHelper.setupCocAdminUser();
        coordinatorId = authHelper.setupCoordinatorUser().getId();
        authHelper.setupOutreachWorkerUser();
        shelterId = createShelter(authHelper.cocAdminHeaders(), "[\"SINGLE_ADULT\", \"FAMILY_WITH_CHILDREN\"]",
                "{\"populationType\": \"SINGLE_ADULT\", \"bedsTotal\": 20}, "
                        + "{\"populationType\": \"FAMILY_WITH_CHILDREN\", \"bedsTotal\": 6}");
        restTemplate.exchange("/api/v1/shelters/" + shelterId + "/coordinators", HttpMethod.POST,
                new HttpEntity<>("{\"userId\": \"" + coordinatorId + "\"}", json(authHelper.cocAdminHeaders())),
                Void.class);
    }

    @Test
    @DisplayName("New shelter from the form: no report, age unknown")
    void newShelter_isNotReported() {
        assertThat(latest("SINGLE_ADULT").reportedAt()).isNull();
        assertThat(latest("FAMILY_WITH_CHILDREN").reportedAt()).isNull();
    }

    @Test
    @DisplayName("Coordinator update is a report: reported at = the row's time")
    void coordinatorUpdate_isReport() {
        report("SINGLE_ADULT", 20, 5);
        Row row = latest("SINGLE_ADULT");
        assertThat(row.reportedAt()).isNotNull();
        assertThat(row.reportedAt()).isEqualTo(row.snapshotTs());
    }

    @Test
    @DisplayName("Hold placed and cancelled: new rows carry the earlier report")
    void holdEvents_carryForward() {
        report("SINGLE_ADULT", 20, 5);
        Instant reported = latest("SINGLE_ADULT").reportedAt();

        String holdId = createHold("SINGLE_ADULT");
        Row afterHold = latest("SINGLE_ADULT");
        assertThat(afterHold.onHold()).isEqualTo(1);
        assertThat(afterHold.snapshotTs()).isAfter(reported);
        assertThat(afterHold.reportedAt()).as("hold placed is not a report").isEqualTo(reported);

        ResponseEntity<String> cancel = restTemplate.exchange("/api/v1/reservations/" + holdId + "/cancel",
                HttpMethod.PATCH, new HttpEntity<>(authHelper.outreachWorkerHeaders()), String.class);
        assertThat(cancel.getStatusCode()).isEqualTo(HttpStatus.OK);
        Row afterCancel = latest("SINGLE_ADULT");
        assertThat(afterCancel.onHold()).isZero();
        assertThat(afterCancel.reportedAt()).as("hold cancelled is not a report").isEqualTo(reported);
    }

    @Test
    @DisplayName("Hold on a never-reported group stays unknown")
    void holdOnUnreportedGroup_staysNull() {
        report("SINGLE_ADULT", 20, 5);
        createHold("SINGLE_ADULT");
        // The family group was never reported; recompute on it must not invent a time.
        TenantContext.runWithContext(tenantId, true, () ->
                reservationService.recomputeBedsOnHold(shelterId, "FAMILY_WITH_CHILDREN",
                        "test", "system:reconciliation"));
        assertThat(latest("FAMILY_WITH_CHILDREN").reportedAt()).isNull();
    }

    @Test
    @DisplayName("Reconciliation recompute carries the report forward")
    void reconciliation_carriesForward() {
        report("SINGLE_ADULT", 20, 5);
        Instant reported = latest("SINGLE_ADULT").reportedAt();
        TenantContext.runWithContext(tenantId, true, () ->
                reservationService.recomputeBedsOnHold(shelterId, "SINGLE_ADULT",
                        "reconciliation: drift corrected", "system:reconciliation"));
        Row row = latest("SINGLE_ADULT");
        assertThat(row.updatedBy()).isEqualTo("system:reconciliation");
        assertThat(row.reportedAt()).isEqualTo(reported);
    }

    @Test
    @DisplayName("Shelter details saved: count not reported, earlier report carried")
    void detailsSave_carriesForward() {
        report("SINGLE_ADULT", 20, 5);
        Instant reported = latest("SINGLE_ADULT").reportedAt();
        ResponseEntity<String> put = restTemplate.exchange("/api/v1/shelters/" + shelterId, HttpMethod.PUT,
                new HttpEntity<>("{\"capacities\": [{\"populationType\": \"SINGLE_ADULT\", \"bedsTotal\": 22}]}",
                        json(authHelper.cocAdminHeaders())), String.class);
        assertThat(put.getStatusCode()).isEqualTo(HttpStatus.OK);
        Row row = latest("SINGLE_ADULT");
        assertThat(row.total()).isEqualTo(22);
        assertThat(row.occupied()).as("form save keeps the occupied number").isEqualTo(5);
        assertThat(row.updatedBy()).isEqualTo("shelter-update");
        assertThat(row.reportedAt()).as("details save is not a report").isEqualTo(reported);
    }

    @Test
    @DisplayName("Import with occupied 0 is a report and sets occupied to 0")
    void importWithZeroOccupied_isReport() {
        report("SINGLE_ADULT", 20, 5);
        Instant before = latest("SINGLE_ADULT").reportedAt();
        ResponseEntity<String> put = restTemplate.exchange("/api/v1/shelters/" + shelterId, HttpMethod.PUT,
                new HttpEntity<>("{\"capacities\": [{\"populationType\": \"SINGLE_ADULT\", \"bedsTotal\": 20, "
                        + "\"bedsOccupied\": 0}]}", json(authHelper.cocAdminHeaders())), String.class);
        assertThat(put.getStatusCode()).isEqualTo(HttpStatus.OK);
        Row row = latest("SINGLE_ADULT");
        assertThat(row.occupied()).as("an explicit 0 is no longer ignored").isZero();
        assertThat(row.reportedAt()).isAfter(before);
        assertThat(row.reportedAt()).isEqualTo(row.snapshotTs());
    }

    @Test
    @DisplayName("New shelter with an occupied number (import) is a report")
    void newShelterWithOccupied_isReport() {
        UUID imported = createShelter(authHelper.cocAdminHeaders(), "[\"SINGLE_ADULT\"]",
                "{\"populationType\": \"SINGLE_ADULT\", \"bedsTotal\": 10, \"bedsOccupied\": 4}");
        Row row = latestOf(imported, "SINGLE_ADULT");
        assertThat(row.occupied()).isEqualTo(4);
        assertThat(row.reportedAt()).isEqualTo(row.snapshotTs());
    }

    @Test
    @DisplayName("Groups are independent: a report on one does not refresh the other")
    void twoGroups_independent() {
        report("FAMILY_WITH_CHILDREN", 6, 1);
        Instant familyReported = latest("FAMILY_WITH_CHILDREN").reportedAt();
        report("SINGLE_ADULT", 20, 5);
        createHold("SINGLE_ADULT");
        assertThat(latest("FAMILY_WITH_CHILDREN").reportedAt()).isEqualTo(familyReported);
        assertThat(latest("SINGLE_ADULT").reportedAt()).isAfter(familyReported);
    }

    // ------------------------------------------------------------------ helpers

    private record Row(int total, int occupied, int onHold, Instant snapshotTs, Instant reportedAt, String updatedBy) {}

    private Row latest(String populationType) {
        return latestOf(shelterId, populationType);
    }

    private Row latestOf(UUID shelter, String populationType) {
        return WithTenantContext.readAs(tenantId, () -> jdbcTemplate.queryForObject(
                "SELECT beds_total, beds_occupied, beds_on_hold, snapshot_ts, count_reported_at, updated_by "
                        + "FROM bed_availability WHERE shelter_id = ? AND population_type = ? "
                        + "ORDER BY snapshot_ts DESC LIMIT 1",
                (rs, n) -> {
                    Timestamp reported = rs.getTimestamp("count_reported_at");
                    return new Row(rs.getInt("beds_total"), rs.getInt("beds_occupied"), rs.getInt("beds_on_hold"),
                            rs.getTimestamp("snapshot_ts").toInstant(),
                            reported != null ? reported.toInstant() : null, rs.getString("updated_by"));
                },
                shelter, populationType));
    }

    private void report(String populationType, int total, int occupied) {
        String body = """
                {"populationType": "%s", "bedsTotal": %d, "bedsOccupied": %d, "bedsOnHold": 0, "acceptingNewGuests": true}
                """.formatted(populationType, total, occupied);
        ResponseEntity<Map<String, Object>> r = restTemplate.exchange("/api/v1/shelters/" + shelterId + "/availability",
                HttpMethod.PATCH, new HttpEntity<>(body, json(authHelper.coordinatorHeaders())),
                new ParameterizedTypeReference<>() {});
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    private String createHold(String populationType) {
        String body = """
                {"shelterId": "%s", "populationType": "%s", "notes": "CountReportedAtIntegrationTest"}
                """.formatted(shelterId, populationType);
        ResponseEntity<Map<String, Object>> created = restTemplate.exchange("/api/v1/reservations", HttpMethod.POST,
                new HttpEntity<>(body, json(authHelper.outreachWorkerHeaders())), new ParameterizedTypeReference<>() {});
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return (String) created.getBody().get("id");
    }

    private UUID createShelter(HttpHeaders headers, String populations, String capacities) {
        String body = """
                {
                    "name": "Count Reported At %s",
                    "addressStreet": "1 Report Way", "addressCity": "Raleigh", "addressState": "NC",
                    "addressZip": "27601", "phone": "919-555-0101",
                    "latitude": 35.7796, "longitude": -78.6382, "dvShelter": false,
                    "constraints": {
                        "sobrietyRequired": false, "idRequired": false, "referralRequired": false,
                        "petsAllowed": true, "wheelchairAccessible": true,
                        "populationTypesServed": %s
                    },
                    "capacities": [ %s ]
                }
                """.formatted(UUID.randomUUID().toString().substring(0, 8), populations, capacities);
        ResponseEntity<ShelterResponse> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, json(headers)), ShelterResponse.class);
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
