package org.fabt.hmis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.fabt.availability.service.AvailabilityService;
import org.fabt.availability.service.AvailabilityService.AvailabilitySnapshot;
import org.fabt.hmis.domain.HmisInventoryRecord;
import org.fabt.hmis.service.HmisTransformer;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.service.ShelterService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * The small-count rule on the combined DV record that is pushed to an HMIS vendor (#259).
 * Plain unit test: each case states exactly which shelters and beds exist, which the shared
 * integration-test tenant cannot do.
 */
class HmisTransformerDvSmallCountTest {

    private final UUID tenantId = UUID.randomUUID();
    private final List<Shelter> shelters = new ArrayList<>();
    private final List<AvailabilitySnapshot> snapshots = new ArrayList<>();
    private HmisTransformer transformer;

    @BeforeEach
    void setUp() {
        ShelterService shelterService = mock(ShelterService.class);
        AvailabilityService availabilityService = mock(AvailabilityService.class);
        when(shelterService.findByTenantId()).thenReturn(shelters);
        when(availabilityService.getLatestByTenantId(tenantId)).thenReturn(snapshots);
        transformer = new HmisTransformer(shelterService, availabilityService);
    }

    @Test
    void threeSheltersWithEnoughBedsAndPeople_arePublishedAsOneRecord() throws Exception {
        dvShelter(10, 6);
        dvShelter(10, 7);
        dvShelter(10, 8);

        HmisInventoryRecord dv = onlyDvRecord();
        assertNull(dv.projectId());
        assertEquals("DV Shelters (Aggregated)", dv.projectName());
        assertEquals(30, dv.bedInventory());
        assertEquals(21, dv.bedsOccupied());
    }

    @Test
    void oneShelterWithOneOccupiedBed_isNotPublished() throws Exception {
        dvShelter(1, 1);
        assertNoDvRecord();
    }

    @Test
    void twoShelters_areNotPublished_howeverManyBeds() throws Exception {
        dvShelter(40, 30);
        dvShelter(40, 30);
        assertNoDvRecord();
    }

    @Test
    void threeFlaggedSheltersOfWhichOneHasBeds_areNotPublished() throws Exception {
        // before #259 the two empty shelters counted toward the minimum, and the "combined"
        // record was the third shelter's own figures
        dvShelter(20, 12);
        dvShelterWithNoReport();
        dvShelter(0, 0);
        assertNoDvRecord();
    }

    @Test
    void threeSheltersWithFourBedsBetweenThem_areNotPublished() throws Exception {
        dvShelter(1, 0);
        dvShelter(1, 0);
        dvShelter(2, 0);
        assertNoDvRecord();
    }

    @Test
    void fourPeopleAcrossThreeShelters_areNotPublished_notEvenTheBedTotal() throws Exception {
        dvShelter(10, 1);
        dvShelter(10, 1);
        dvShelter(10, 2);
        assertNoDvRecord();
    }

    @Test
    void nobodyInThreeShelters_isPublished_zeroIsNotACountOfAnyone() throws Exception {
        dvShelter(10, 0);
        dvShelter(10, 0);
        dvShelter(10, 0);

        HmisInventoryRecord dv = onlyDvRecord();
        assertEquals(30, dv.bedInventory());
        assertEquals(0, dv.bedsOccupied());
    }

    @Test
    void aHeldBackDvFigure_leavesOrdinarySheltersAlone() throws Exception {
        dvShelter(1, 1);
        Shelter open = shelter(false);
        snapshot(open, "SINGLE_ADULT", 2, 1);

        List<HmisInventoryRecord> records = transformer.buildInventory(tenantId);
        assertEquals(1, records.size());
        assertEquals(open.getId(), records.get(0).projectId());
        assertEquals(2, records.get(0).bedInventory());
        assertEquals(1, records.get(0).bedsOccupied());
    }

    private HmisInventoryRecord onlyDvRecord() throws Exception {
        List<HmisInventoryRecord> dv = transformer.buildInventory(tenantId).stream()
                .filter(HmisInventoryRecord::isDvAggregated).toList();
        assertEquals(1, dv.size(), "expected exactly one combined DV record");
        return dv.get(0);
    }

    private void assertNoDvRecord() throws Exception {
        List<HmisInventoryRecord> records = transformer.buildInventory(tenantId);
        assertTrue(records.isEmpty(), "no DV figure may be published, but got: " + records);
    }

    private void dvShelter(int bedsTotal, int bedsOccupied) {
        snapshot(shelter(true), "DV_SURVIVOR", bedsTotal, bedsOccupied);
    }

    private void dvShelterWithNoReport() {
        shelter(true);
    }

    private Shelter shelter(boolean dv) {
        Shelter s = new Shelter();
        s.setId(UUID.randomUUID());
        s.setTenantId(tenantId);
        s.setName((dv ? "DV " : "Open ") + shelters.size());
        s.setDvShelter(dv);
        shelters.add(s);
        return s;
    }

    private void snapshot(Shelter s, String populationType, int bedsTotal, int bedsOccupied) {
        snapshots.add(new AvailabilitySnapshot(UUID.randomUUID(), s.getId(), populationType,
                bedsTotal, bedsOccupied, 0, bedsTotal - bedsOccupied, true, 0, Instant.now(),
                0L, "FRESH", "test", null, Instant.now()));
    }
}
