package org.fabt.availability;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.shared.cache.AvailabilityCacheKeys;
import org.fabt.shared.cache.CacheNames;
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
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * shelter-facts-in-answers 5.1 / 5.2: search results carry curfew, longest
 * stay, intake hours and papers when stored; {@code constraints} is null when
 * no rules are stored; and none of the four is sent for a DV shelter, with
 * nothing to mark that they were left out.
 */
@DisplayName("Bed search results: stored rules, no rules, and DV shelters")
class BedSearchResultFactsIntegrationTest extends BaseIntegrationTest {

    private static final String CRITERIA =
            "{\"intake_hours\": \"Mon-Fri 4pm-8pm\", \"documentation_required\": [\"Photo ID\", \" \", \"TB test\"]}";
    private static final List<String> NEW_KEYS =
            List.of("curfewTime", "maxStayDays", "intakeHours", "documentationRequired");

    @Autowired private TestAuthHelper authHelper;

    @Autowired
    private org.fabt.shared.cache.TenantScopedCacheService cacheService;

    @Autowired
    private org.springframework.transaction.PlatformTransactionManager transactionManager;

    private HttpHeaders dvAdminHeaders;
    private UUID withFacts;
    private UUID noRules;
    private UUID rulesButNoFacts;
    private UUID dvWithFacts;

    @BeforeEach
    void setUp() {
        // A fresh tenant per test: search results are cached per tenant for 60 s.
        authHelper.setupTestTenant("facts-it-" + UUID.randomUUID().toString().substring(0, 8));
        authHelper.setupCocAdminUser();
        authHelper.setupOutreachWorkerUser();
        var dvAdmin = authHelper.setupUserWithDvAccess(
                "dvadmin-facts-" + UUID.randomUUID().toString().substring(0, 8) + "@test.fabt.org",
                "DV Admin", new String[]{"COC_ADMIN"});
        dvAdminHeaders = authHelper.headersForUser(dvAdmin);

        withFacts = createShelter("Facts Stored", false, rules("21:00", 90, CRITERIA), authHelper.cocAdminHeaders());
        noRules = createShelter("No Rules Row", false, null, authHelper.cocAdminHeaders());
        rulesButNoFacts = createShelter("Rules Without Facts", false, rules(null, null, null), authHelper.cocAdminHeaders());
        dvWithFacts = createShelter("DV With Facts", true, rules("20:00", 30, CRITERIA), dvAdminHeaders);
    }

    @Test
    @DisplayName("stored curfew, longest stay, intake hours and papers are in the result")
    @SuppressWarnings("unchecked")
    void storedFacts_areReturned() {
        Map<String, Object> constraints = (Map<String, Object>) search(authHelper.outreachWorkerHeaders()).get(withFacts).get("constraints");

        assertThat(constraints)
                .containsEntry("curfewTime", "21:00")
                .containsEntry("maxStayDays", 90)
                .containsEntry("intakeHours", "Mon-Fri 4pm-8pm")
                .containsEntry("documentationRequired", List.of("Photo ID", "TB test"))
                .containsEntry("wheelchairAccessible", true)
                .containsEntry("idRequired", false);
    }

    @Test
    @DisplayName("a shelter with no rules row has constraints null, and the search still ranks it")
    void noRulesRow_isNull() {
        Map<UUID, Map<String, Object>> results = search(authHelper.outreachWorkerHeaders());

        assertThat(results).containsKey(noRules);
        // The API leaves null fields out of its JSON, so null arrives as an absent key.
        assertThat(results.get(noRules).get("constraints")).isNull();
        assertThat(results.get(noRules)).containsEntry("shelterType", "EMERGENCY");
    }

    @Test
    @DisplayName("rules with none of the four facts stored: the keys are absent, not null")
    @SuppressWarnings("unchecked")
    void rulesWithoutFacts_haveNoNewKeys() {
        Map<String, Object> constraints = (Map<String, Object>) search(authHelper.outreachWorkerHeaders()).get(rulesButNoFacts).get("constraints");

        assertThat(constraints).isNotNull().doesNotContainKeys(NEW_KEYS.toArray(String[]::new));
    }

    @Test
    @DisplayName("a DV shelter: none of the four facts for a user with dvAccess, and nothing marks the omission")
    @SuppressWarnings("unchecked")
    void dvShelter_withDvAccess_hasNoFacts_andLooksLikeAShelterThatStoredNone() {
        Map<UUID, Map<String, Object>> results = search(dvAdminHeaders);
        assertThat(results).as("the user with dvAccess sees the DV shelter").containsKey(dvWithFacts);
        Map<String, Object> dv = (Map<String, Object>) results.get(dvWithFacts).get("constraints");
        Map<String, Object> plain = (Map<String, Object>) results.get(rulesButNoFacts).get("constraints");

        assertThat(dv).isNotNull().doesNotContainKeys(NEW_KEYS.toArray(String[]::new));
        assertThat(dv.keySet())
                .as("same keys as a shelter that stored none of the four")
                .isEqualTo(plain.keySet());
        // A DV result has no address (redacted before this change) and says dvShelter=true.
        // Beyond that, no field on the result marks that rules were left out.
        java.util.Set<String> plainKeys = new java.util.HashSet<>(results.get(rulesButNoFacts).keySet());
        plainKeys.remove("address");
        assertThat(results.get(dvWithFacts).keySet())
                .as("no extra field on the result marks the omission")
                .isEqualTo(plainKeys);
        // The non-DV shelter's facts are still there for the same user.
        assertThat((Map<String, Object>) results.get(withFacts).get("constraints")).containsEntry("curfewTime", "21:00");
    }

    @Test
    @DisplayName("a user without dvAccess does not get the DV shelter at all")
    void dvShelter_withoutDvAccess_isNotReturned() {
        assertThat(search(authHelper.outreachWorkerHeaders())).doesNotContainKey(dvWithFacts);
    }

    @Test
    @DisplayName("a search by a user without dvAccess does not empty the DV shelter's counts for one who has it")
    void countsOfADvShelter_doNotDependOnWhoSearchedFirst() {
        reportCounts(8, 6);
        assertThat(search(authHelper.outreachWorkerHeaders())).doesNotContainKey(dvWithFacts);
        assertThat(openBeds(dvAdminHeaders)).as("after a search without dvAccess filled the cache").containsExactly(2);

        // a new count reaches the user with dvAccess at once: both cache entries are cleared
        reportCounts(8, 3);
        assertThat(openBeds(dvAdminHeaders)).containsExactly(5);

        // and the other way round: with dvAccess first, the other user still gets nothing of it
        assertThat(search(authHelper.outreachWorkerHeaders())).doesNotContainKey(dvWithFacts);
    }

    @Test
    @DisplayName("a search between the count change and its commit does not leave the old counts saved")
    void countsSavedBeforeTheCommit_areClearedByIt() {
        UUID tenant = authHelper.getTestTenantId();
        for (boolean dvAccess : new boolean[]{true, false}) {
            org.fabt.shared.web.TenantContext.runWithContext(tenant, dvAccess, () -> {
                String key = AvailabilityCacheKeys.forCaller();
                new TransactionTemplate(transactionManager).executeWithoutResult(tx -> {
                    AvailabilityCacheKeys.evictAll(cacheService);
                    // what a search on another connection does before this transaction commits
                    cacheService.put(CacheNames.SHELTER_AVAILABILITY, key, List.of(), java.time.Duration.ofSeconds(60));
                });
                assertThat(cacheService.get(CacheNames.SHELTER_AVAILABILITY, key, List.class)).isEmpty();
            });
        }
    }

    @Test
    @DisplayName("a community with no shelters yet gets an empty result, not an error")
    void noShelters_isAnEmptyResult() {
        authHelper.setupTestTenant("facts-empty-" + UUID.randomUUID().toString().substring(0, 8));
        authHelper.setupOutreachWorkerUser();
        assertThat(search(authHelper.outreachWorkerHeaders())).isEmpty();
    }

    // ---- helpers ----

    private void reportCounts(int total, int occupied) {
        var response = restTemplate.exchange("/api/v1/shelters/" + dvWithFacts + "/availability", HttpMethod.PATCH,
                new HttpEntity<>(Map.of("populationType", "DV_SURVIVOR", "bedsTotal", total, "bedsOccupied", occupied,
                        "bedsOnHold", 0, "acceptingNewGuests", true), dvAdminHeaders), String.class);
        assertThat(response.getStatusCode().is2xxSuccessful()).as(response.getBody()).isTrue();
    }

    @SuppressWarnings("unchecked")
    private List<Integer> openBeds(HttpHeaders headers) {
        return ((List<Map<String, Object>>) search(headers).get(dvWithFacts).get("availability")).stream()
                .map(a -> (Integer) a.get("bedsAvailable")).toList();
    }

    private static Map<String, Object> rules(String curfew, Integer maxStayDays, String criteriaJson) {
        Map<String, Object> c = new HashMap<>();
        c.put("sobrietyRequired", false);
        c.put("idRequired", false);
        c.put("referralRequired", false);
        c.put("petsAllowed", false);
        c.put("wheelchairAccessible", true);
        if (curfew != null) c.put("curfewTime", curfew);
        if (maxStayDays != null) c.put("maxStayDays", maxStayDays);
        if (criteriaJson != null) c.put("eligibilityCriteria", criteriaJson);
        return c;
    }

    private UUID createShelter(String name, boolean dv, Map<String, Object> constraints, HttpHeaders headers) {
        String group = dv ? "DV_SURVIVOR" : "SINGLE_ADULT";
        Map<String, Object> body = new HashMap<>();
        body.put("name", name + " " + UUID.randomUUID().toString().substring(0, 6));
        body.put("addressStreet", "1 Test St");
        body.put("addressCity", "TestCity");
        body.put("addressState", "NC");
        body.put("addressZip", "27000");
        body.put("phone", "919-555-0000");
        body.put("dvShelter", dv);
        if (constraints != null) {
            constraints.put("populationTypesServed", new String[]{group});
            body.put("constraints", constraints);
        }
        body.put("capacities", List.of(Map.of("populationType", group, "bedsTotal", 10)));

        ResponseEntity<ShelterResponse> response = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.POST, new HttpEntity<>(body, headers), ShelterResponse.class);
        assertThat(response.getStatusCode()).as("create shelter '%s'", name).isEqualTo(HttpStatus.CREATED);
        return response.getBody().id();
    }

    @SuppressWarnings("unchecked")
    private Map<UUID, Map<String, Object>> search(HttpHeaders headers) {
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange(
                "/api/v1/queries/beds", HttpMethod.POST, new HttpEntity<>("{}", headers),
                new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        Map<UUID, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> r : (List<Map<String, Object>>) response.getBody().get("results")) {
            byId.put(UUID.fromString((String) r.get("shelterId")), r);
        }
        return byId;
    }
}
