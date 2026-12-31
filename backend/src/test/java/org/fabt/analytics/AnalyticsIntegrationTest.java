package org.fabt.analytics;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.cache.CacheNames;
import org.fabt.shared.cache.TenantScopedCacheService;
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

class AnalyticsIntegrationTest extends BaseIntegrationTest {

    @Autowired
    private TestAuthHelper authHelper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TenantScopedCacheService cacheService;

    private HttpHeaders adminHeaders;
    private HttpHeaders outreachHeaders;
    private UUID tenantId;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        authHelper.setupAdminUser();
        authHelper.setupOutreachWorkerUser();

        var admin = authHelper.setupUserWithDvAccess(
                "analytics-admin@test.fabt.org", "Analytics Admin", new String[]{"COC_ADMIN"});
        adminHeaders = authHelper.headersForUser(admin);
        outreachHeaders = authHelper.outreachWorkerHeaders();

        tenantId = authHelper.getTestTenantId();
        TenantContext.runWithContext(tenantId, true, () -> {
            // Create test shelter and availability data
            createTestShelter("Analytics Test Shelter", false);
        });
    }

    // --- 16.1 Bed search logs events to bed_search_log ---
    @Test
    void bedSearch_logsEvent_toBedSearchLog() {
        // Perform a bed search
        String body = "{\"populationType\": \"SINGLE_ADULT\", \"limit\": 10}";
        restTemplate.exchange(
                "/api/v1/queries/beds",
                HttpMethod.POST,
                new HttpEntity<>(body, outreachHeaders),
                String.class);

        // Verify it was logged
        Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM bed_search_log WHERE tenant_id = ?",
                Long.class, tenantId);
        assertNotNull(count);
        assertTrue(count > 0, "Search should be logged to bed_search_log");
    }

    // --- 16.3 Utilization endpoint returns data ---
    @Test
    void utilizationEndpoint_returnsRatesFromSummaryTable() {
        String url = "/api/v1/analytics/utilization?from=2026-01-01&to=2026-12-31&granularity=daily";
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                url, HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertTrue(response.getBody().containsKey("avgUtilization"));
    }

    // --- 16.4 Demand endpoint ---
    @Test
    void demandEndpoint_includesReservationExpiryRateAndZeroResultCount() {
        String url = "/api/v1/analytics/demand?from=2026-01-01&to=2026-12-31";
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                url, HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        Map<String, Object> body = response.getBody();
        assertNotNull(body);
        assertTrue(body.containsKey("totalSearches"));
        assertTrue(body.containsKey("zeroResultSearches"));
        assertTrue(body.containsKey("reservations"));
    }

    // --- 16.5 Capacity endpoint ---
    @Test
    void capacityEndpoint_showsTotalBedsOverTime() {
        String url = "/api/v1/analytics/capacity?from=2026-01-01&to=2026-12-31";
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                url, HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        assertTrue(response.getBody().containsKey("dailyCapacity"));
    }

    // --- DV in capacity and utilization (#425). One DV shelter is too few to publish, so nobody's
    //     totals contain it, and no DV shelter is ever listed, whoever asked first. ---
    @Test
    @SuppressWarnings("unchecked")
    void capacityAndUtilization_leaveOutADvFigureTooSmallToPublish_forEveryAdmin() {
        DvAnalyticsTenant t = dvAnalyticsTenant();
        UUID open = t.shelter(false, 20, 0);
        UUID dv = t.shelter(true, 7, 0);

        // the admin with dvAccess asks first, so their figures are the ones saved
        for (HttpHeaders who : List.of(t.withDv, t.withoutDv)) {
            var day = ((List<Map<String, Object>>) analytics("/capacity" + t.range, who).get("dailyCapacity")).get(0);
            assertEquals(20L, ((Number) day.get("total_beds")).longValue(), "one DV shelter is never part of a total");
            assertEquals(who == t.withDv ? Boolean.FALSE : null, day.get("dv_included"));
            assertEquals(Set.of(open.toString()), shelterIds(analytics("/utilization" + t.range + "&granularity=daily", who)));
        }
        assertNotNull(dv);
    }

    @Test
    @SuppressWarnings("unchecked")
    void capacity_includesDvBedsForAnAdminWithDvAccess_onlyWhileTheCombinedFigureIsPublishable() {
        DvAnalyticsTenant t = dvAnalyticsTenant();
        UUID open = t.shelter(false, 20, 4);
        List<UUID> dvShelters = List.of(t.shelter(true, 7, 3), t.shelter(true, 6, 2), t.shelter(true, 5, 0));

        var withDv = ((List<Map<String, Object>>) analytics("/capacity" + t.range, t.withDv).get("dailyCapacity")).get(0);
        assertEquals(38L, ((Number) withDv.get("total_beds")).longValue(), "3 DV shelters, 18 beds, 5 people: publishable");
        assertEquals(9L, ((Number) withDv.get("total_occupied")).longValue());
        assertEquals(Boolean.TRUE, withDv.get("dv_included"));

        var withoutDv = ((List<Map<String, Object>>) analytics("/capacity" + t.range, t.withoutDv).get("dailyCapacity")).get(0);
        assertEquals(20L, ((Number) withoutDv.get("total_beds")).longValue());
        assertEquals(4L, ((Number) withoutDv.get("total_occupied")).longValue());
        assertFalse(withoutDv.containsKey("dv_included"), "an admin without DV access is told nothing about DV");

        // even when the combined figure is publishable, no DV shelter is listed on its own
        for (HttpHeaders who : List.of(t.withDv, t.withoutDv)) {
            Map<String, Object> utilization = analytics("/utilization" + t.range + "&granularity=daily", who);
            assertEquals(Set.of(open.toString()), shelterIds(utilization));
            assertEquals(1, ((Number) utilization.get("dataPoints")).intValue());
        }
        assertEquals(3, dvShelters.size());
    }

    @Test
    @SuppressWarnings("unchecked")
    void capacity_leavesOutDvBeds_whenFewerThanFivePeopleAreInDvShelters() {
        DvAnalyticsTenant t = dvAnalyticsTenant();
        t.shelter(false, 20, 4);
        t.shelter(true, 7, 2);
        t.shelter(true, 6, 1);
        t.shelter(true, 5, 0);

        var day = ((List<Map<String, Object>>) analytics("/capacity" + t.range, t.withDv).get("dailyCapacity")).get(0);
        assertEquals(20L, ((Number) day.get("total_beds")).longValue(), "3 people in DV shelters is too few to publish");
        assertEquals(4L, ((Number) day.get("total_occupied")).longValue());
        assertEquals(Boolean.FALSE, day.get("dv_included"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void capacity_hasNoDay_whenTheOnlyFiguresAreDvFiguresHeldBack() {
        DvAnalyticsTenant t = dvAnalyticsTenant();
        t.shelter(true, 7, 0);

        assertTrue(((List<Map<String, Object>>) analytics("/capacity" + t.range, t.withDv).get("dailyCapacity")).isEmpty());
        assertTrue(((List<Map<String, Object>>) analytics("/capacity" + t.range, t.withoutDv).get("dailyCapacity")).isEmpty());
    }

    @SuppressWarnings("unchecked")
    private static Set<String> shelterIds(Map<String, Object> utilization) {
        return ((List<Map<String, Object>>) utilization.get("details")).stream()
                .map(d -> String.valueOf(d.get("shelterId"))).collect(java.util.stream.Collectors.toSet());
    }

    /** A tenant of its own, an admin with DV access and one without, and shelters with one snapshot today. */
    private final class DvAnalyticsTenant {
        final UUID tenant;
        final HttpHeaders withDv;
        final HttpHeaders withoutDv;
        final String range;

        DvAnalyticsTenant(UUID tenant, HttpHeaders withDv, HttpHeaders withoutDv) {
            this.tenant = tenant;
            this.withDv = withDv;
            this.withoutDv = withoutDv;
            java.time.LocalDate today = java.time.LocalDate.now(java.time.ZoneOffset.UTC);
            this.range = "?from=" + today.minusDays(2) + "&to=" + today.plusDays(1);
        }

        UUID shelter(boolean dv, int beds, int occupied) {
            UUID id = UUID.randomUUID();
            String group = dv ? "DV_SURVIVOR" : "SINGLE_ADULT";
            TenantContext.runWithContext(tenant, true, () -> {
                jdbcTemplate.update("INSERT INTO shelter (id, tenant_id, name, dv_shelter, shelter_type, created_at, updated_at) "
                        + "VALUES (?, ?, ?, ?, ?, NOW(), NOW())", id, tenant, "S-" + id, dv, dv ? "DV" : "EMERGENCY");
                jdbcTemplate.update("INSERT INTO bed_availability (id, shelter_id, tenant_id, population_type, beds_total, beds_occupied, "
                        + "beds_on_hold, accepting_new_guests, snapshot_ts, updated_by) VALUES (?, ?, ?, ?, ?, ?, 0, true, NOW(), 'test')",
                        UUID.randomUUID(), id, tenant, group, beds, occupied);
                jdbcTemplate.update("INSERT INTO daily_utilization_summary (tenant_id, shelter_id, population_type, summary_date, "
                        + "avg_utilization, max_occupied, min_available, snapshot_count) VALUES (?, ?, ?, CURRENT_DATE, 0.5, 1, 1, 1)",
                        tenant, id, group);
            });
            return id;
        }
    }

    private DvAnalyticsTenant dvAnalyticsTenant() {
        authHelper.setupTestTenant("analytics-dv-" + UUID.randomUUID().toString().substring(0, 8));
        UUID tenant = authHelper.getTestTenantId();
        HttpHeaders withDv = authHelper.headersForUser(authHelper.setupUserWithDvAccess(
                "dv-" + UUID.randomUUID() + "@test.fabt.org", "Admin With", new String[]{"COC_ADMIN"}));
        authHelper.setupCocAdminUser();
        return new DvAnalyticsTenant(tenant, withDv, authHelper.cocAdminHeaders());
    }

    private Map<String, Object> analytics(String path, HttpHeaders headers) {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange("/api/v1/analytics" + path, HttpMethod.GET,
                new HttpEntity<>(headers), new ParameterizedTypeReference<>() {});
        assertEquals(HttpStatus.OK, response.getStatusCode());
        return response.getBody();
    }

    // --- 16.7 Geographic endpoint excludes DV shelters ---
    @Test
    void geographicEndpoint_excludesDvShelters() {
        // Create a DV shelter
        TenantContext.runWithContext(tenantId, true, () ->
                createTestShelter("DV Analytics Shelter", true));

        ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange(
                "/api/v1/analytics/geographic",
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        List<Map<String, Object>> shelters = response.getBody();
        assertNotNull(shelters);
        // None should be DV
        for (Map<String, Object> shelter : shelters) {
            assertNotEquals("DV Analytics Shelter", shelter.get("name"),
                    "DV shelters must not appear in geographic view");
        }
    }

    // --- 16.8 HIC export matches HUD Inventory.csv schema (FY2024+) ---
    @Test
    void hicExport_hasHudInventoryCsvHeader() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=2026-01-29",
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);
        assertTrue(csv.startsWith("InventoryID,ProjectID,CoCCode,HouseholdType,Availability,"),
                "HIC CSV should match HUD Inventory.csv header");
        // Verify all required columns present
        String header = csv.split("\n")[0];
        assertTrue(header.contains("BedInventory"), "Must have BedInventory column");
        assertTrue(header.contains("VetBedInventory"), "Must have VetBedInventory column");
        assertTrue(header.contains("ESBedType"), "Must have ESBedType column");
        assertTrue(header.contains("InventoryStartDate"), "Must have InventoryStartDate column");
    }

    @Test
    void hicExport_usesIntegerCodes() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=" + java.time.LocalDate.now(),
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);
        String[] lines = csv.split("\n");
        assertTrue(lines.length > 1, "HIC should have at least one data row");

        // Data rows should use integer codes, not strings
        for (int i = 1; i < lines.length; i++) {
            String line = lines[i].trim();
            if (line.isEmpty()) continue;
            // HouseholdType (column 3, 0-indexed) should be 1, 3, or 4
            String[] cols = line.split(",", -1);
            String hhType = cols[3].trim();
            assertTrue(hhType.equals("1") || hhType.equals("3") || hhType.equals("4"),
                    "HouseholdType should be HUD integer (1/3/4) but was '" + hhType + "' in row " + i);
        }
    }

    // --- 16.9 PIT export aggregates DV ---
    @Test
    void pitExport_aggregatesDvShelters() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/pit?date=2026-01-29",
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);
        assertTrue(csv.startsWith("CoCCode,ProjectType,HouseholdType,TotalPersons"),
                "PIT CSV should have correct header");
        // PIT ProjectType should be integer 0 (ES Entry/Exit), not string "ES"
        if (csv.split("\n").length > 1) {
            String firstDataRow = csv.split("\n")[1];
            String[] cols = firstDataRow.split(",", -1);
            assertEquals("0", cols[1].trim(), "PIT ProjectType should be HUD integer code 0 (ES Entry/Exit)");
        }
    }

    // --- CSV injection protection on HIC export ---
    @Test
    void hicExport_sanitizesFormulaInjection() {
        // Create a shelter with a formula-prefix name
        String body = """
                {
                    "name": "=CMD|'/C calc'!A0",
                    "addressStreet": "100 Danger St",
                    "addressCity": "Raleigh",
                    "addressState": "NC",
                    "addressZip": "27601",
                    "dvShelter": false,
                    "capacities": [{"populationType": "SINGLE_ADULT", "bedsTotal": 5}]
                }
                """;
        restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, adminHeaders), String.class);

        // Export HIC — dangerous name should be tab-prefixed per OWASP
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=" + java.time.LocalDate.now(),
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);
        // The dangerous name should NOT appear unsanitized — tab prefix prevents formula execution
        assertFalse(csv.contains(",=CMD"), "CSV must not contain unsanitized formula-prefix cell");
    }

    // --- 16.10 Outreach worker cannot access analytics endpoints ---
    @Test
    void outreachWorker_cannotAccessAnalyticsEndpoints() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/utilization?from=2026-01-01&to=2026-12-31&granularity=daily",
                HttpMethod.GET,
                new HttpEntity<>(outreachHeaders),
                String.class);

        assertEquals(HttpStatus.FORBIDDEN, response.getStatusCode());
    }

    // --- 16.14 Analytics queries use analytics DataSource ---
    @Test
    void analyticsQueries_doNotExhaustOltpPool() {
        // Execute multiple analytics queries — should not block OLTP
        for (int i = 0; i < 5; i++) {
            restTemplate.exchange(
                    "/api/v1/analytics/geographic",
                    HttpMethod.GET,
                    new HttpEntity<>(adminHeaders),
                    String.class);
        }

        // OLTP should still work
        String body = "{\"populationType\": \"SINGLE_ADULT\", \"limit\": 10}";
        ResponseEntity<String> searchResponse = restTemplate.exchange(
                "/api/v1/queries/beds",
                HttpMethod.POST,
                new HttpEntity<>(body, outreachHeaders),
                String.class);
        assertEquals(HttpStatus.OK, searchResponse.getStatusCode(),
                "OLTP bed search should still work after analytics queries");
    }

    // --- Batch job API tests ---

    @Test
    void batchJobsEndpoint_returnsJobList() {
        var platformAdmin = authHelper.setupUserWithDvAccess(
                "batch-admin@test.fabt.org", "Batch Admin", new String[]{"PLATFORM_ADMIN", "COC_ADMIN"});
        HttpHeaders platformHeaders = authHelper.headersForUser(platformAdmin);

        ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange(
                "/api/v1/batch/jobs",
                HttpMethod.GET,
                new HttpEntity<>(platformHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        List<Map<String, Object>> jobs = response.getBody();
        assertNotNull(jobs);
        // Should have at least the registered jobs
        assertTrue(jobs.size() >= 1, "Should have at least one registered batch job");
    }

    // --- D18: Small-cell suppression tests ---

    // 16.15 DV summary suppressed for single-shelter CoC
    @Test
    void dvSummary_suppressedWhenOnlyOneDvShelter() {
        // Clean slate: remove all DV shelters for this tenant, then create exactly 1
        TenantContext.runWithContext(tenantId, true, () -> {
            jdbcTemplate.update(
                    "DELETE FROM bed_availability WHERE shelter_id IN (SELECT id FROM shelter WHERE tenant_id = ? AND dv_shelter = true)",
                    tenantId);
            jdbcTemplate.update(
                    "DELETE FROM shelter_constraints WHERE shelter_id IN (SELECT id FROM shelter WHERE tenant_id = ? AND dv_shelter = true)",
                    tenantId);
            jdbcTemplate.update("DELETE FROM shelter WHERE tenant_id = ? AND dv_shelter = true", tenantId);
            createTestShelter("Single DV Shelter", true);
        });

        // Evict cached DV summary — targeted to this tenant's "latest" slot
        // so we don't touch any other tenant's envelope (D-4.b-2 "latest"
        // constant post-migration). Requires bound TenantContext per wrapper
        // contract.
        TenantContext.runWithContext(tenantId, true, () ->
                cacheService.evict(CacheNames.ANALYTICS_DV_SUMMARY, "latest"));

        var dvAdmin = authHelper.setupUserWithDvAccess(
                "dv-suppress-admin@test.fabt.org", "DV Suppress Admin", new String[]{"COC_ADMIN"});
        HttpHeaders dvHeaders = authHelper.headersForUser(dvAdmin);

        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/analytics/dv-summary",
                HttpMethod.GET,
                new HttpEntity<>(dvHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        Map<String, Object> body = response.getBody();
        assertNotNull(body);
        assertEquals(true, body.get("suppressed"),
                "DV summary must be suppressed when < 3 DV shelters");
        assertNull(body.get("dv_total_beds"),
                "Suppressed summary must not reveal bed counts");
    }

    // 16.16 DV summary NOT suppressed for multi-shelter CoC
    @Test
    void dvSummary_notSuppressedWhenThreeOrMoreDvShelters() {
        // Create enough DV shelters to satisfy the >= 3 threshold (D18)
        TenantContext.runWithContext(tenantId, true, () -> {
            createTestShelter("DV Shelter Alpha", true);
            createTestShelter("DV Shelter Beta", true);
            createTestShelter("DV Shelter Gamma", true);
            createTestShelter("DV Shelter Delta", true);
        });

        // Evict cached DV summary from prior test runs — targeted to this
        // tenant's "latest" slot so we don't touch any other tenant's
        // envelope (D-4.b-2 "latest" constant post-migration). Requires
        // bound TenantContext per wrapper contract.
        TenantContext.runWithContext(tenantId, true, () ->
                cacheService.evict(CacheNames.ANALYTICS_DV_SUMMARY, "latest"));

        var dvAdmin = authHelper.setupUserWithDvAccess(
                "dv-multi-admin@test.fabt.org", "DV Multi Admin", new String[]{"COC_ADMIN"});
        HttpHeaders dvHeaders = authHelper.headersForUser(dvAdmin);

        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/analytics/dv-summary",
                HttpMethod.GET,
                new HttpEntity<>(dvHeaders),
                new ParameterizedTypeReference<>() {});

        assertEquals(HttpStatus.OK, response.getStatusCode());
        Map<String, Object> body = response.getBody();
        assertNotNull(body);
        assertEquals(false, body.get("suppressed"),
                "DV summary should NOT be suppressed when >= 3 DV shelters");
    }

    // #259: a DV shelter that reports no beds is not part of the figure and must not count
    // toward the three-shelter minimum
    @Test
    void dvSummary_suppressedWhenThreeDvSheltersAreFlaggedButOnlyOneHasBeds() {
        TenantContext.runWithContext(tenantId, true, () -> {
            removeAllDvShelters();
            createDvShelterWithBeds("DV With Beds", 20, 12);
            createDvShelterWithBeds("DV Empty One", 0, 0);
            createDvShelterWithBeds("DV Empty Two", 0, 0);
        });

        Map<String, Object> body = dvSummaryFor("dv-259-contributing@test.fabt.org");

        assertEquals(true, body.get("suppressed"),
                "one shelter's figures must not be published as a combined figure: " + body);
        assertEquals("Insufficient DV shelters for safe aggregation", body.get("reason"));
        assertEquals(1, ((Number) body.get("dv_shelter_count")).intValue(),
                "the count is of shelters with beds in the figure");
        assertNull(body.get("dv_total_beds"));
        assertNull(body.get("dv_occupied"));
        assertNull(body.get("dv_available"));
    }

    // #259: a count of people between 1 and 4 is never published, nor the numbers it could be
    // worked out from
    @Test
    void dvSummary_suppressedWhenFewerThanFivePeopleAreInDvShelters() {
        TenantContext.runWithContext(tenantId, true, () -> {
            removeAllDvShelters();
            createDvShelterWithBeds("DV Low A", 10, 2);
            createDvShelterWithBeds("DV Low B", 10, 1);
            createDvShelterWithBeds("DV Low C", 10, 1);
        });

        Map<String, Object> body = dvSummaryFor("dv-259-people@test.fabt.org");

        assertEquals(true, body.get("suppressed"), "four people is a small count: " + body);
        assertEquals("Occupied count below minimum cell size of 5", body.get("reason"));
        assertNull(body.get("dv_total_beds"));
        assertNull(body.get("dv_occupied"));
        assertNull(body.get("dv_available"));
    }

    @Test
    void dvSummary_publishedWhenThreeSheltersHaveBedsAndFivePeople() {
        TenantContext.runWithContext(tenantId, true, () -> {
            removeAllDvShelters();
            createDvShelterWithBeds("DV Ok A", 10, 2);
            createDvShelterWithBeds("DV Ok B", 10, 2);
            createDvShelterWithBeds("DV Ok C", 10, 1);
        });

        Map<String, Object> body = dvSummaryFor("dv-259-ok@test.fabt.org");

        assertEquals(false, body.get("suppressed"), String.valueOf(body));
        assertNull(body.get("reason"));
        assertEquals(3, ((Number) body.get("dv_shelter_count")).intValue());
        assertEquals(30, ((Number) body.get("dv_total_beds")).intValue());
        assertEquals(5, ((Number) body.get("dv_occupied")).intValue());
    }

    private void removeAllDvShelters() {
        jdbcTemplate.update(
                "DELETE FROM bed_availability WHERE shelter_id IN (SELECT id FROM shelter WHERE tenant_id = ? AND dv_shelter = true)",
                tenantId);
        jdbcTemplate.update(
                "DELETE FROM shelter_constraints WHERE shelter_id IN (SELECT id FROM shelter WHERE tenant_id = ? AND dv_shelter = true)",
                tenantId);
        jdbcTemplate.update("DELETE FROM shelter WHERE tenant_id = ? AND dv_shelter = true", tenantId);
    }

    private void createDvShelterWithBeds(String name, int bedsTotal, int bedsOccupied) {
        UUID shelterId = org.fabt.shelter.fixtures.TestShelterFixture.insertShelterWithAddress(
                jdbcTemplate, tenantId, name, true,
                "100 Main St", "Raleigh", "NC", "27601", 35.78, -78.64);
        jdbcTemplate.update(
                "INSERT INTO shelter_constraints (shelter_id, population_types_served) VALUES (?, ARRAY['DV_SURVIVOR']::text[])",
                shelterId);
        jdbcTemplate.update(
                "INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold) "
                        + "VALUES (?, ?, 'DV_SURVIVOR', ?, ?, 0)",
                shelterId, tenantId, bedsTotal, bedsOccupied);
    }

    private Map<String, Object> dvSummaryFor(String email) {
        TenantContext.runWithContext(tenantId, true, () ->
                cacheService.evict(CacheNames.ANALYTICS_DV_SUMMARY, "latest"));
        var dvAdmin = authHelper.setupUserWithDvAccess(email, "DV 259 Admin", new String[]{"COC_ADMIN"});
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/analytics/dv-summary",
                HttpMethod.GET,
                new HttpEntity<>(authHelper.headersForUser(dvAdmin)),
                new ParameterizedTypeReference<>() {});
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertNotNull(response.getBody());
        return response.getBody();
    }

    // 16.17 HMIS transformer suppresses DV aggregate for single-shelter CoC
    @Test
    void hmisTransformer_suppressesDvAggregateForSingleShelterCoC() {
        // Clean slate: remove all DV shelters, then create exactly 1
        TenantContext.runWithContext(tenantId, true, () -> {
            jdbcTemplate.update(
                    "DELETE FROM bed_availability WHERE shelter_id IN (SELECT id FROM shelter WHERE tenant_id = ? AND dv_shelter = true)",
                    tenantId);
            jdbcTemplate.update(
                    "DELETE FROM shelter_constraints WHERE shelter_id IN (SELECT id FROM shelter WHERE tenant_id = ? AND dv_shelter = true)",
                    tenantId);
            jdbcTemplate.update("DELETE FROM shelter WHERE tenant_id = ? AND dv_shelter = true", tenantId);
            createTestShelter("HMIS DV Single", true);
            createTestShelter("HMIS Non-DV", false);
        });

        // Transformer test is covered via the HIC export endpoint which uses same suppression logic
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=2026-01-29",
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);
        // With new HUD Inventory.csv format, DV aggregate row has empty InventoryID and ProjectID
        // If suppression works, no row should start with ",," (empty InventoryID + empty ProjectID)
        String[] lines = csv.split("\n");
        for (int i = 1; i < lines.length; i++) {
            if (lines[i].isBlank()) continue;
            assertFalse(lines[i].startsWith(",,"),
                    "DV aggregate row should be suppressed when < 3 DV shelters, but found row starting with empty IDs: " + lines[i]);
        }
    }

    // --- HIC/PIT Edge Case Tests (T-48 through T-55) ---

    @Test
    void hicExport_unknownPopulationType_returns400() {
        // Create a shelter with an invalid population type via direct DB insert
        UUID badShelterId = UUID.randomUUID();
        TenantContext.runWithContext(tenantId, true, () -> {
            jdbcTemplate.update(
                    "INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, dv_shelter) "
                    + "VALUES (?, ?, 'Bad Pop Type Shelter', '1 Test', 'Raleigh', 'NC', '27601', false)",
                    badShelterId, tenantId);
            jdbcTemplate.update(
                    "INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold) "
                    + "VALUES (?, ?, 'NONEXISTENT_TYPE', 10, 5, 0)",
                    badShelterId, tenantId);
        });

        try {
            ResponseEntity<String> response = restTemplate.exchange(
                    "/api/v1/analytics/hic?date=" + java.time.LocalDate.now(),
                    HttpMethod.GET,
                    new HttpEntity<>(adminHeaders),
                    String.class);

            // Should fail because NONEXISTENT_TYPE can't be mapped
            // IllegalArgumentException → 400 via GlobalExceptionHandler
            assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        } finally {
            // Clean up so subsequent tests aren't poisoned
            TenantContext.runWithContext(tenantId, true, () -> {
                jdbcTemplate.update("DELETE FROM bed_availability WHERE shelter_id = ?", badShelterId);
                jdbcTemplate.update("DELETE FROM shelter WHERE id = ?", badShelterId);
            });
        }
    }

    // --- Riley's thorough HIC/PIT content validation ---
    // "If Marcus hands this to HUD, every column in every row must be correct."

    @Test
    void hicExport_rowByRow_correctColumnsAndValues() {
        // Create a shelter with known data so we can verify exact row content
        UUID knownId = UUID.randomUUID();
        TenantContext.runWithContext(tenantId, true, () -> {
            jdbcTemplate.update(
                    "INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, dv_shelter, created_at) "
                    + "VALUES (?, ?, 'Riley Verification Shelter', '100 Test St', 'Raleigh', 'NC', '27601', false, '2026-01-15T00:00:00Z')",
                    knownId, tenantId);
            // Family beds: 30 total
            jdbcTemplate.update(
                    "INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold) "
                    + "VALUES (?, ?, 'FAMILY_WITH_CHILDREN', 30, 20, 3)", knownId, tenantId);
            // Veteran beds: 10 total
            jdbcTemplate.update(
                    "INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold) "
                    + "VALUES (?, ?, 'VETERAN', 10, 5, 0)", knownId, tenantId);
        });

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=" + java.time.LocalDate.now(),
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);

        // Parse CSV into structured data
        String[] lines = csv.split("\n");
        String[] headers = lines[0].split(",", -1);

        // Map header names to column indices
        java.util.Map<String, Integer> colIndex = new java.util.HashMap<>();
        for (int i = 0; i < headers.length; i++) {
            colIndex.put(headers[i].trim(), i);
        }

        // Verify all HUD required columns exist
        for (String required : List.of("InventoryID", "ProjectID", "CoCCode", "HouseholdType",
                "Availability", "UnitInventory", "BedInventory", "VetBedInventory",
                "OtherBedInventory", "ESBedType", "InventoryStartDate")) {
            assertTrue(colIndex.containsKey(required),
                    "Missing required HUD column: " + required);
        }

        // Find rows for our known shelter (by ProjectID)
        String projectId = knownId.toString();
        java.util.List<String[]> shelterRows = new java.util.ArrayList<>();
        for (int i = 1; i < lines.length; i++) {
            if (lines[i].isBlank()) continue;
            String[] cols = lines[i].split(",", -1);
            if (cols[colIndex.get("ProjectID")].contains(projectId)) {
                shelterRows.add(cols);
            }
        }

        // Should have 2 rows: one for FAMILY_WITH_CHILDREN, one for VETERAN
        assertEquals(2, shelterRows.size(),
                "Riley Verification Shelter should have exactly 2 inventory rows (family + veteran)");

        // Verify family row
        String[] familyRow = shelterRows.stream()
                .filter(r -> "3".equals(r[colIndex.get("HouseholdType")].trim()))
                .findFirst().orElseThrow(() -> new AssertionError("No family household type (3) row found"));

        assertEquals("30", familyRow[colIndex.get("BedInventory")].trim(),
                "Family BedInventory should be 30");
        assertEquals("30", familyRow[colIndex.get("UnitInventory")].trim(),
                "Family UnitInventory should be 30 (= beds for ES)");
        assertEquals("0", familyRow[colIndex.get("VetBedInventory")].trim(),
                "Family row VetBedInventory should be 0");
        assertEquals("30", familyRow[colIndex.get("OtherBedInventory")].trim(),
                "Family row OtherBedInventory should be 30");
        assertEquals("1", familyRow[colIndex.get("Availability")].trim(),
                "Availability should be 1 (Year-round)");
        assertEquals("1", familyRow[colIndex.get("ESBedType")].trim(),
                "ESBedType should be 1 (Facility-based)");
        assertTrue(familyRow[colIndex.get("InventoryStartDate")].trim().startsWith("2026-01-15"),
                "InventoryStartDate should come from shelter createdAt");

        // Verify veteran row
        String[] vetRow = shelterRows.stream()
                .filter(r -> "1".equals(r[colIndex.get("HouseholdType")].trim()))
                .findFirst().orElseThrow(() -> new AssertionError("No veteran household type (1) row found"));

        assertEquals("10", vetRow[colIndex.get("BedInventory")].trim(),
                "Veteran BedInventory should be 10");
        assertEquals("10", vetRow[colIndex.get("VetBedInventory")].trim(),
                "Veteran row VetBedInventory should be 10");
        assertEquals("0", vetRow[colIndex.get("OtherBedInventory")].trim(),
                "Veteran row OtherBedInventory should be 0 (all beds are vet beds)");

        // Verify CoCCode matches tenant slug
        assertFalse(familyRow[colIndex.get("CoCCode")].trim().isEmpty(),
                "CoCCode must be populated");

        // Verify InventoryID is non-empty and deterministic
        assertFalse(familyRow[colIndex.get("InventoryID")].trim().isEmpty(),
                "InventoryID must be populated");
    }

    @Test
    void hicExport_allRows_haveConsistentColumnCount() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=" + java.time.LocalDate.now(),
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);

        String[] lines = csv.split("\n");
        int headerColCount = lines[0].split(",", -1).length;

        for (int i = 1; i < lines.length; i++) {
            if (lines[i].isBlank()) continue;
            int rowColCount = lines[i].split(",", -1).length;
            assertEquals(headerColCount, rowColCount,
                    "Row " + i + " has " + rowColCount + " columns but header has " + headerColCount);
        }
    }

    @Test
    void pitExport_rowByRow_usesIntegerCodes() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/pit?date=" + java.time.LocalDate.now(),
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);

        String[] lines = csv.split("\n");
        assertTrue(lines.length > 1, "PIT should have at least one data row");

        for (int i = 1; i < lines.length; i++) {
            if (lines[i].isBlank()) continue;
            String[] cols = lines[i].split(",", -1);

            // Column 1: ProjectType — should be integer 0 (ES Entry/Exit)
            assertEquals("0", cols[1].trim(),
                    "PIT ProjectType should be HUD integer 0 (ES Entry/Exit) in row " + i);

            // Column 2: HouseholdType — should be integer 1, 3, or 4
            String hhType = cols[2].trim();
            assertTrue(hhType.equals("1") || hhType.equals("3") || hhType.equals("4"),
                    "PIT HouseholdType should be HUD integer (1/3/4) but was '" + hhType + "' in row " + i);

            // Column 3: TotalPersons — should be a non-negative integer
            int persons = Integer.parseInt(cols[3].trim());
            assertTrue(persons >= 0,
                    "PIT TotalPersons should be >= 0 but was " + persons + " in row " + i);
        }
    }

    @Test
    void hicExport_csvParseable_byStandardParser() throws Exception {
        // Riley: "Parse it back. If a CSV library chokes on our output, HUD's system will too."
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/analytics/hic?date=" + java.time.LocalDate.now(),
                HttpMethod.GET,
                new HttpEntity<>(adminHeaders),
                String.class);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        String csv = response.getBody();
        assertNotNull(csv);

        // Parse with Apache Commons CSV — the same library we use for import
        try (var parser = org.apache.commons.csv.CSVFormat.DEFAULT.builder()
                .setHeader().setSkipHeaderRecord(true).setIgnoreEmptyLines(true).build()
                .parse(new java.io.StringReader(csv))) {

            var records = parser.getRecords();
            assertFalse(records.isEmpty(), "CSV should have at least one parseable data record");

            // Every record should have the same number of fields as the header
            int headerSize = parser.getHeaderNames().size();
            for (int i = 0; i < records.size(); i++) {
                assertEquals(headerSize, records.get(i).size(),
                        "Record " + i + " has " + records.get(i).size() + " fields but header has " + headerSize);
            }

            // Verify known header names are present
            assertTrue(parser.getHeaderNames().contains("InventoryID"), "Parsed header must include InventoryID");
            assertTrue(parser.getHeaderNames().contains("BedInventory"), "Parsed header must include BedInventory");
            assertTrue(parser.getHeaderNames().contains("CoCCode"), "Parsed header must include CoCCode");
        }
    }

    // --- Helper ---

    private void createTestShelter(String name, boolean dvShelter) {
        // Use shared fixture so V91 dv_shelter ↔ shelter_type lockstep is enforced centrally.
        UUID shelterId = org.fabt.shelter.fixtures.TestShelterFixture.insertShelterWithAddress(
            jdbcTemplate, tenantId, name, dvShelter,
            "100 Main St", "Raleigh", "NC", "27601",
            35.78, -78.64);
        jdbcTemplate.update(
                "INSERT INTO shelter_constraints (shelter_id, population_types_served) VALUES (?, ARRAY['SINGLE_ADULT']::text[])",
                shelterId);
        jdbcTemplate.update(
                "INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold) "
                        + "VALUES (?, ?, 'SINGLE_ADULT', 20, 10, 2)",
                shelterId, tenantId);
    }
}
