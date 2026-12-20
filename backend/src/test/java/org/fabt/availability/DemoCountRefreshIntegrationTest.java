package org.fabt.availability;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.availability.service.DemoCountRefreshService;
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
 * shelter-facts-in-answers task 3.9, design D11: the demo count refresh re-reports
 * unchanged counts for listed tenants only.
 */
@DisplayName("Demo count refresh: listed tenants only, numbers unchanged")
class DemoCountRefreshIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private DemoCountRefreshService service;

    private UUID tenantId;
    private UUID shelterId;

    @BeforeEach
    void setUp() {
        tenantId = authHelper.setupTestTenant().getId();
        authHelper.setupAdminUser();
        authHelper.setupCocAdminUser();
        UUID coordinatorId = authHelper.setupCoordinatorUser().getId();
        authHelper.setupOutreachWorkerUser();
        shelterId = createShelter();
        restTemplate.exchange("/api/v1/shelters/" + shelterId + "/coordinators", HttpMethod.POST,
                new HttpEntity<>("{\"userId\": \"" + coordinatorId + "\"}", json(authHelper.cocAdminHeaders())),
                Void.class);
        report("SINGLE_ADULT", 20, 7);
    }

    @Test
    @DisplayName("Listed tenant: same numbers, fresh report time, holds kept, one audit row")
    void listedTenant_isRefreshed() {
        createHold();
        Instant old = Instant.now().minus(3, ChronoUnit.DAYS);
        inTenant(tenantId, () -> jdbcTemplate.update(
                "UPDATE bed_availability SET count_reported_at = ? WHERE shelter_id = ?", Timestamp.from(old), shelterId));
        int auditBefore = auditCount(tenantId);

        Map<UUID, Integer> written = service.refresh(List.of(tenantId));

        Map<String, Object> row = latest(tenantId, shelterId, "SINGLE_ADULT");
        assertThat(row.get("updated_by")).isEqualTo(DemoCountRefreshService.UPDATED_BY);
        assertThat(row.get("beds_total")).isEqualTo(20);
        assertThat(row.get("beds_occupied")).isEqualTo(7);
        assertThat(row.get("beds_on_hold")).as("the active hold is kept").isEqualTo(1);
        assertThat(((Timestamp) row.get("count_reported_at")).toInstant()).isAfter(old.plus(2, ChronoUnit.DAYS));
        assertThat(row.get("count_reported_at")).isEqualTo(row.get("snapshot_ts"));
        // The never-reported family group is reported too (D11: every group of an active shelter).
        assertThat(latest(tenantId, shelterId, "FAMILY_WITH_CHILDREN").get("count_reported_at")).isNotNull();
        assertThat(written.get(tenantId)).isGreaterThanOrEqualTo(2);
        assertThat(auditCount(tenantId)).isEqualTo(auditBefore + 1);
    }

    @Test
    @DisplayName("A tenant that is not listed is never touched")
    void unlistedTenant_isNeverTouched() {
        UUID other = authHelper.setupSecondaryTenant("demo-refresh-other-" + UUID.randomUUID().toString().substring(0, 8)).getId();
        UUID otherShelter = UUID.randomUUID();
        inTenant(other, () -> {
            jdbcTemplate.update("INSERT INTO shelter (id, tenant_id, name, dv_shelter, created_at, updated_at) "
                    + "VALUES (?, ?, 'Unlisted Tenant Shelter', false, NOW(), NOW())", otherShelter, other);
            jdbcTemplate.update("INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, "
                    + "beds_occupied, beds_on_hold, accepting_new_guests, snapshot_ts, updated_by) "
                    + "VALUES (?, ?, 'SINGLE_ADULT', 10, 2, 0, true, NOW() - INTERVAL '5 days', 'seed')", otherShelter, other);
        });

        service.refresh(List.of(tenantId));

        assertThat(rowCount(other, otherShelter)).isEqualTo(1);
        assertThat(latest(other, otherShelter, "SINGLE_ADULT").get("count_reported_at")).isNull();
        assertThat(auditCount(other)).isZero();
    }

    @Test
    @DisplayName("Off by default: the scheduled run writes nothing when no tenant is listed")
    void scheduledRun_isOffByDefault() {
        int before = rowCount(tenantId, shelterId);
        service.scheduledRefresh();
        assertThat(rowCount(tenantId, shelterId)).isEqualTo(before);
    }

    @Test
    @DisplayName("Inactive shelters are skipped")
    void inactiveShelter_isSkipped() {
        ResponseEntity<String> off = restTemplate.exchange("/api/v1/shelters/" + shelterId + "/deactivate",
                HttpMethod.PATCH, new HttpEntity<>("{\"reason\": \"TEMPORARY_CLOSURE\"}", json(authHelper.cocAdminHeaders())),
                String.class);
        assertThat(off.getStatusCode().is2xxSuccessful()).as("deactivate: %s", off.getBody()).isTrue();
        int before = rowCount(tenantId, shelterId);
        service.refresh(List.of(tenantId));
        assertThat(rowCount(tenantId, shelterId)).isEqualTo(before);
    }

    // ------------------------------------------------------------------ helpers

    private void inTenant(UUID tenant, Runnable action) {
        TenantContext.runWithContext(tenant, true, action);
    }

    private <T> T readInTenant(UUID tenant, Supplier<T> supplier) {
        AtomicReference<T> out = new AtomicReference<>();
        inTenant(tenant, () -> out.set(supplier.get()));
        return out.get();
    }

    private Map<String, Object> latest(UUID tenant, UUID shelter, String populationType) {
        return readInTenant(tenant, () -> jdbcTemplate.queryForMap(
                "SELECT * FROM bed_availability WHERE shelter_id = ? AND population_type = ? "
                        + "ORDER BY snapshot_ts DESC LIMIT 1", shelter, populationType));
    }

    private int rowCount(UUID tenant, UUID shelter) {
        return readInTenant(tenant, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM bed_availability WHERE shelter_id = ?", Integer.class, shelter));
    }

    private int auditCount(UUID tenant) {
        return readInTenant(tenant, () -> jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM audit_events WHERE tenant_id = ? AND action = 'DEMO_COUNTS_REFRESHED'",
                Integer.class, tenant));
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

    private void createHold() {
        String body = """
                {"shelterId": "%s", "populationType": "SINGLE_ADULT", "notes": "DemoCountRefreshIntegrationTest"}
                """.formatted(shelterId);
        ResponseEntity<Map<String, Object>> created = restTemplate.exchange("/api/v1/reservations", HttpMethod.POST,
                new HttpEntity<>(body, json(authHelper.outreachWorkerHeaders())), new ParameterizedTypeReference<>() {});
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
    }

    private UUID createShelter() {
        String body = """
                {
                    "name": "Demo Refresh %s",
                    "addressStreet": "1 Refresh Way", "addressCity": "Raleigh", "addressState": "NC",
                    "addressZip": "27601", "phone": "919-555-0101",
                    "latitude": 35.7796, "longitude": -78.6382, "dvShelter": false,
                    "constraints": {
                        "sobrietyRequired": false, "idRequired": false, "referralRequired": false,
                        "petsAllowed": true, "wheelchairAccessible": true,
                        "populationTypesServed": ["SINGLE_ADULT", "FAMILY_WITH_CHILDREN"]
                    },
                    "capacities": [ {"populationType": "SINGLE_ADULT", "bedsTotal": 20},
                                    {"populationType": "FAMILY_WITH_CHILDREN", "bedsTotal": 6} ]
                }
                """.formatted(UUID.randomUUID().toString().substring(0, 8));
        ResponseEntity<ShelterResponse> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, json(authHelper.cocAdminHeaders())), ShelterResponse.class);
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
