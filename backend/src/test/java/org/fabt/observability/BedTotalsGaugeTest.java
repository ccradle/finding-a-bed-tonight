package org.fabt.observability;

import java.util.UUID;

import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.shelter.api.ShelterResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;

import static org.assertj.core.api.Assertions.assertThat;

/** The bed totals behind the analytics dashboard (#357): latest counts only, and never a DV shelter's. */
class BedTotalsGaugeTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private OperationalMonitorService monitor;
    @Autowired private MeterRegistry registry;

    private HttpHeaders headers;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        User admin = authHelper.setupUserWithDvAccess("bed-totals@test.fabt.org", "Bed Totals", new String[]{"COC_ADMIN"});
        headers = authHelper.headersForUser(admin);
    }

    @Test
    @DisplayName("a non-DV shelter's latest counts are added; a DV shelter's are not")
    void totalsUseLatestCountsOfNonDvShelters() {
        UUID open = createShelter(false);
        UUID dv = createShelter(true);
        report(open, 10, 9, true);
        report(dv, 40, 11, true);
        monitor.checkStaleShelters();
        double capacity = gauge("capacity");
        double occupied = gauge("occupied");
        double openBeds = gauge("open");

        // A second report replaces the first instead of adding to it.
        report(open, 12, 5, true);
        report(dv, 60, 1, true);
        monitor.checkStaleShelters();
        assertThat(gauge("capacity") - capacity).isEqualTo(2);
        assertThat(gauge("occupied") - occupied).isEqualTo(-4);
        assertThat(gauge("open") - openBeds).isEqualTo(6);

        // A group that is not taking guests has beds but none open.
        report(open, 12, 5, false);
        monitor.checkStaleShelters();
        assertThat(gauge("capacity") - capacity).isEqualTo(2);
        assertThat(gauge("open") - openBeds).isEqualTo(-1);
    }

    private double gauge(String name) {
        return registry.get("fabt.bed." + name).gauge().value();
    }

    private void report(UUID shelterId, int total, int occupied, boolean accepting) {
        String type = "SINGLE_ADULT";
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/shelters/" + shelterId + "/availability", HttpMethod.PATCH,
                new HttpEntity<>("""
                        {"populationType": "%s", "bedsTotal": %d, "bedsOccupied": %d, "bedsOnHold": 0,
                         "acceptingNewGuests": %s}
                        """.formatted(type, total, occupied, accepting), headers), String.class);
        assertThat(response.getStatusCode().is2xxSuccessful()).as(response.getBody()).isTrue();
    }

    private UUID createShelter(boolean dv) {
        ResponseEntity<ShelterResponse> response = restTemplate.exchange(
                "/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>("""
                        {"name": "Bed Totals %s", "addressStreet": "1 Test St", "addressCity": "Raleigh",
                         "addressState": "NC", "addressZip": "27601", "phone": "919-555-0100", "dvShelter": %s,
                         "constraints": {"populationTypesServed": ["SINGLE_ADULT"]},
                         "capacities": [{"populationType": "SINGLE_ADULT", "bedsTotal": 10}]}
                        """.formatted(UUID.randomUUID(), dv), headers), ShelterResponse.class);
        assertThat(response.getStatusCode().is2xxSuccessful()).isTrue();
        return response.getBody().id();
    }
}
