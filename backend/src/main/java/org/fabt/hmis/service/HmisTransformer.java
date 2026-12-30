package org.fabt.hmis.service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.fabt.availability.service.AvailabilityService;
import org.fabt.availability.service.AvailabilityService.AvailabilitySnapshot;
import org.fabt.hmis.domain.HmisInventoryRecord;
import org.fabt.shared.dv.DvAggregatePolicy;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.service.ShelterService;
import org.fabt.shared.web.TenantContext;
import org.springframework.stereotype.Service;

/**
 * Transforms FABT bed_availability snapshots into HMIS Element 2.07 inventory records.
 * DV shelters are aggregated — never individual occupancy (small-n inference risk) — and the
 * combined record is left out altogether when {@link DvAggregatePolicy} says it is too small.
 */
@Service
public class HmisTransformer {

    private final ShelterService shelterService;
    private final AvailabilityService availabilityService;

    public HmisTransformer(ShelterService shelterService, AvailabilityService availabilityService) {
        this.shelterService = shelterService;
        this.availabilityService = availabilityService;
    }

    /**
     * Build HMIS inventory records for a tenant.
     * Non-DV shelters: one record per shelter/population.
     * DV shelters: combined into a single record, or none (see {@link DvAggregatePolicy}).
     */
    public List<HmisInventoryRecord> buildInventory(UUID tenantId) throws Exception {
        return TenantContext.callWithContext(tenantId, true, () -> { // need to see DV shelters for aggregation
            List<Shelter> shelters = shelterService.findByTenantId();
            List<AvailabilitySnapshot> allSnapshots = availabilityService.getLatestByTenantId(tenantId);

            List<HmisInventoryRecord> records = new ArrayList<>();

            // Accumulators for DV aggregation
            int dvTotalBeds = 0;
            int dvOccupied = 0;
            int dvContributingShelters = 0; // DV shelters that put at least one bed into the figure

            for (Shelter shelter : shelters) {
                List<AvailabilitySnapshot> shelterSnapshots = allSnapshots.stream()
                        .filter(s -> s.shelterId().equals(shelter.getId()))
                        .toList();

                if (shelter.isDvShelter()) {
                    // Aggregate DV — sum totals, don't create individual records
                    int shelterBeds = 0;
                    for (AvailabilitySnapshot snap : shelterSnapshots) {
                        shelterBeds += snap.bedsTotal();
                        dvTotalBeds += snap.bedsTotal();
                        dvOccupied += snap.bedsOccupied();
                    }
                    // A shelter flagged DV that reports no beds is not part of the figure, so it
                    // must not help the figure reach the three-shelter minimum (#259).
                    if (shelterBeds > 0) {
                        dvContributingShelters++;
                    }
                } else {
                    // Non-DV — one record per population type
                    for (AvailabilitySnapshot snap : shelterSnapshots) {
                        // Skip zero-bed rows — nothing to report to HMIS
                        if (snap.bedsTotal() <= 0) continue;
                        // Non-DV shelters must never show DV_SURVIVOR population type
                        // (stale data from UI may have created zero-bed DV rows)
                        if ("DV_SURVIVOR".equals(snap.populationType())) continue;

                        double utilization = (double) snap.bedsOccupied() / snap.bedsTotal() * 100.0;
                        records.add(new HmisInventoryRecord(
                                shelter.getId(),
                                shelter.getName(),
                                snap.populationType(),
                                snap.bedsTotal(),
                                snap.bedsOccupied(),
                                utilization,
                                snap.snapshotTs(),
                                false
                        ));
                    }
                }
            }

            // The combined DV record goes out only when the small-count rule allows it: three
            // contributing shelters, five beds, and no count of people between 1 and 4.
            // Otherwise it is left out whole — a bed total beside a missing occupancy would
            // still say "between 1 and 4 people".
            if (DvAggregatePolicy.forOccupancy(dvContributingShelters, dvTotalBeds, dvOccupied).publish()) {
                double dvUtilization = (double) dvOccupied / dvTotalBeds * 100.0;
                records.add(new HmisInventoryRecord(
                        null, // no individual project ID
                        "DV Shelters (Aggregated)",
                        "DV_SURVIVOR",
                        dvTotalBeds,
                        dvOccupied,
                        dvUtilization,
                        Instant.now(),
                        true
                ));
            }

            return records;
        });
    }
}
