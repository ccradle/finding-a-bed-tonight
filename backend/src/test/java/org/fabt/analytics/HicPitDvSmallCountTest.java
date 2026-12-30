package org.fabt.analytics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.fabt.analytics.service.HicPitExportService;
import org.fabt.availability.service.AvailabilityService;
import org.fabt.availability.service.AvailabilityService.AvailabilitySnapshot;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.service.ShelterService;
import org.fabt.tenant.domain.Tenant;
import org.fabt.tenant.service.TenantService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * The small-count rule on the combined DV row of the HIC and PIT exports (#259).
 * Plain unit test, for the same reason as HmisTransformerDvSmallCountTest.
 */
class HicPitDvSmallCountTest {

    private static final LocalDate DATE = LocalDate.of(2026, 1, 29);

    private final UUID tenantId = UUID.randomUUID();
    private final List<Shelter> shelters = new ArrayList<>();
    private final List<AvailabilitySnapshot> snapshots = new ArrayList<>();
    private HicPitExportService export;

    @BeforeEach
    void setUp() {
        ShelterService shelterService = mock(ShelterService.class);
        AvailabilityService availabilityService = mock(AvailabilityService.class);
        TenantService tenantService = mock(TenantService.class);
        when(shelterService.findByTenantId()).thenReturn(shelters);
        when(availabilityService.getLatestByTenantId(tenantId)).thenReturn(snapshots);
        when(tenantService.findById(tenantId)).thenReturn(Optional.of(
                new Tenant(tenantId, "Test CoC", "test-coc", null, Instant.now(), Instant.now())));
        export = new HicPitExportService(shelterService, availabilityService, tenantService);
    }

    // ---- HIC: bed totals only ----

    @Test
    void hic_threeSheltersWithFiveBeds_haveOneCombinedRow() throws Exception {
        dvShelter(2, 0);
        dvShelter(2, 0);
        dvShelter(1, 0);

        List<String> rows = dataRows(export.generateHic(tenantId, DATE));
        assertEquals(1, rows.size());
        String[] cols = rows.get(0).split(",", -1);
        assertEquals("", cols[0], "the combined row has no inventory id");
        assertEquals("", cols[1], "the combined row has no project id");
        assertEquals("5", cols[6], "BedInventory");
    }

    @Test
    void hic_threeFlaggedSheltersOfWhichOneHasBeds_haveNoRow() throws Exception {
        dvShelter(20, 12);
        shelter(true);
        dvShelter(0, 0);
        assertEquals(List.of(), dataRows(export.generateHic(tenantId, DATE)));
    }

    @Test
    void hic_threeSheltersWithFourBeds_haveNoRow() throws Exception {
        dvShelter(1, 0);
        dvShelter(1, 0);
        dvShelter(2, 0);
        assertEquals(List.of(), dataRows(export.generateHic(tenantId, DATE)));
    }

    @Test
    void hic_lowOccupancyDoesNotHideTheInventory_theHicCarriesNoCountOfPeople() throws Exception {
        dvShelter(10, 1);
        dvShelter(10, 0);
        dvShelter(10, 0);
        assertEquals(1, dataRows(export.generateHic(tenantId, DATE)).size());
    }

    // ---- PIT: a count of people ----

    @Test
    void pit_fivePeopleAcrossThreeShelters_haveOneCombinedRow() throws Exception {
        dvShelter(10, 2);
        dvShelter(10, 2);
        dvShelter(10, 1);

        List<String> rows = dataRows(export.generatePit(tenantId, DATE));
        assertEquals(1, rows.size());
        assertTrue(rows.get(0).endsWith(",5"), rows.get(0));
    }

    @Test
    void pit_fourPeopleAcrossThreeShelters_haveNoRow() throws Exception {
        dvShelter(10, 2);
        dvShelter(10, 1);
        dvShelter(10, 1);
        assertEquals(List.of(), dataRows(export.generatePit(tenantId, DATE)));
    }

    @Test
    void pit_threeFlaggedSheltersOfWhichOneHasBeds_haveNoRow() throws Exception {
        dvShelter(20, 12);
        shelter(true);
        dvShelter(0, 0);
        assertEquals(List.of(), dataRows(export.generatePit(tenantId, DATE)));
    }

    @Test
    void pit_twoShelters_haveNoRow() throws Exception {
        dvShelter(40, 30);
        dvShelter(40, 30);
        assertEquals(List.of(), dataRows(export.generatePit(tenantId, DATE)));
    }

    private static List<String> dataRows(String csv) {
        String[] lines = csv.split("\n");
        return Arrays.stream(lines, 1, lines.length).filter(l -> !l.isBlank()).toList();
    }

    private void dvShelter(int bedsTotal, int bedsOccupied) {
        Shelter s = shelter(true);
        snapshots.add(new AvailabilitySnapshot(UUID.randomUUID(), s.getId(), "DV_SURVIVOR",
                bedsTotal, bedsOccupied, 0, bedsTotal - bedsOccupied, true, 0, Instant.now(),
                0L, "FRESH", "test", null, Instant.now()));
    }

    private Shelter shelter(boolean dv) {
        Shelter s = new Shelter();
        s.setId(UUID.randomUUID());
        s.setTenantId(tenantId);
        s.setName("DV " + shelters.size());
        s.setDvShelter(dv);
        s.setCreatedAt(Instant.parse("2025-01-01T00:00:00Z"));
        shelters.add(s);
        return s;
    }
}
