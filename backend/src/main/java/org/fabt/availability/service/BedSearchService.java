package org.fabt.availability.service;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.fabt.analytics.service.BedSearchLogger;
import org.fabt.availability.domain.BedAvailability;
import org.fabt.availability.domain.BedSearchRequest;
import org.fabt.availability.domain.BedSearchResult;
import org.fabt.availability.domain.BedSearchResult.ConstraintsSummary;
import org.fabt.availability.domain.BedSearchResult.PopulationAvailability;
import org.fabt.availability.repository.BedAvailabilityRepository;
import io.micrometer.core.instrument.Timer;
import org.fabt.observability.DataFreshness;
import org.fabt.observability.ObservabilityMetrics;
import org.fabt.shared.cache.AvailabilityCacheKeys;
import org.fabt.shared.cache.CacheNames;
import org.fabt.shared.cache.TenantScopedCacheService;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.domain.ShelterConstraints;
import org.fabt.shelter.repository.ShelterConstraintsRepository;
import org.fabt.shelter.service.ShelterService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@Service
public class BedSearchService {

    public record BedSearchResponse(List<BedSearchResult> results, int totalCount) {}

    private static final Logger log = LoggerFactory.getLogger(BedSearchService.class);

    private final BedAvailabilityRepository availabilityRepository;
    private final ShelterService shelterService;
    private final ShelterConstraintsRepository constraintsRepository;
    private final TenantScopedCacheService cacheService;
    private final ObservabilityMetrics metrics;
    private final BedSearchLogger bedSearchLogger;
    private final AcceptsFeloniesEvaluator acceptsFeloniesEvaluator;

    public BedSearchService(BedAvailabilityRepository availabilityRepository,
                            ShelterService shelterService,
                            ShelterConstraintsRepository constraintsRepository,
                            TenantScopedCacheService cacheService,
                            ObservabilityMetrics metrics,
                            BedSearchLogger bedSearchLogger,
                            AcceptsFeloniesEvaluator acceptsFeloniesEvaluator) {
        this.availabilityRepository = availabilityRepository;
        this.shelterService = shelterService;
        this.constraintsRepository = constraintsRepository;
        this.cacheService = cacheService;
        this.metrics = metrics;
        this.bedSearchLogger = bedSearchLogger;
        this.acceptsFeloniesEvaluator = acceptsFeloniesEvaluator;
    }

    @Transactional(readOnly = true)
    public BedSearchResponse search(BedSearchRequest request) {
        return search(request, false);
    }

    @Transactional(readOnly = true)
    public BedSearchResponse search(BedSearchRequest request, boolean surgeActive) {
        String populationType = request.populationType() != null ? request.populationType() : "all";
        Timer.Sample timerSample = Timer.start();
        try {
            BedSearchResponse response = doSearch(request, surgeActive);
            metrics.bedSearchCounter(populationType).increment();
            // Log search for demand analytics (Design D2)
            bedSearchLogger.logSearch(
                    TenantContext.getTenantId(),
                    request.populationType(),
                    response.totalCount());
            return response;
        } finally {
            timerSample.stop(metrics.bedSearchTimer(populationType));
        }
    }

    private BedSearchResponse doSearch(BedSearchRequest request, boolean surgeActive) {
        UUID tenantId = TenantContext.getTenantId();

        // Cache-aside: check cache first, populate on miss from PostgreSQL.
        // Per D-4.b-2: caller-side tenantId prefix stripped — wrapper re-prefixes
        // via its PREFIX_SEPARATOR. One entry per kind of caller: row-level security
        // gives a caller without DV access fewer rows.
        String cacheKey = AvailabilityCacheKeys.forCaller();
        @SuppressWarnings("unchecked")
        Optional<List<BedAvailability>> cached = cacheService.get(
                CacheNames.SHELTER_AVAILABILITY, cacheKey, (Class<List<BedAvailability>>) (Class<?>) List.class);
        List<BedAvailability> allAvailability;
        if (cached.isPresent()) {
            allAvailability = cached.get();
        } else {
            allAvailability = availabilityRepository.findLatestByTenantId(tenantId);
            cacheService.put(CacheNames.SHELTER_AVAILABILITY, cacheKey, allAvailability, Duration.ofSeconds(60));
        }

        // Group by shelter
        Map<UUID, List<BedAvailability>> byShelter = new HashMap<>();
        for (BedAvailability ba : allAvailability) {
            byShelter.computeIfAbsent(ba.getShelterId(), k -> new ArrayList<>()).add(ba);
        }

        // Get all shelters for the tenant
        List<Shelter> shelters = shelterService.findByTenantId();

        // One query for every shelter's rules, not one per shelter (#391). A shelter without
        // a rules row is absent from the map.
        Map<UUID, ShelterConstraints> constraintsByShelter = new HashMap<>();
        constraintsRepository.findAllById(shelters.stream().filter(Shelter::isActive).map(Shelter::getId).toList())
                .forEach(c -> constraintsByShelter.put(c.getShelterId(), c));

        // shelter-match-rules D13. The starting point is about a person: it is read here and
        // goes nowhere else (not to the search log, metrics or logs).
        BedSearchRequest.LocationFilter from = SearchDistance.hasStartingPoint(request.location())
                ? request.location() : null;

        List<BedSearchResult> results = new ArrayList<>();

        for (Shelter shelter : shelters) {
            if (!shelter.isActive()) {
                continue;
            }
            ShelterConstraints constraints = constraintsByShelter.get(shelter.getId());

            // transitional-reentry-support task 4.1 (slice 2B):
            // shelterTypes filter (multi-value, exact enum-name match).
            // Null/empty = no filter; otherwise shelter must match one entry.
            if (request.shelterTypes() != null && !request.shelterTypes().isEmpty()) {
                String typeName = shelter.getShelterType() != null
                    ? shelter.getShelterType().name() : null;
                if (typeName == null || !request.shelterTypes().contains(typeName)) continue;
            }

            // transitional-reentry-support task 4.1 (slice 2B):
            // county filter (case-insensitive exact match). Null = no filter;
            // otherwise shelter must match (null county is excluded — caller
            // asked for a specific county and the shelter doesn't have one).
            if (request.county() != null) {
                if (shelter.getCounty() == null
                    || !shelter.getCounty().equalsIgnoreCase(request.county())) continue;
            }

            // transitional-reentry-support task 4.2 (slice 2B / 2D refactor):
            // three-way `acceptsFelonies` filter (design D1 H1 revision).
            // Decision logic lives in AcceptsFeloniesEvaluator — see slice-2
            // warroom 17.H2.
            if (Boolean.TRUE.equals(request.acceptsFelonies())
                    && acceptsFeloniesEvaluator.evaluate(constraints, shelter)
                            == AcceptsFeloniesEvaluator.Decision.EXCLUDE) {
                continue;
            }

            // Apply constraint filters — match the caller's needs against shelter constraints.
            //
            // Amenity fields (petsAllowed, wheelchairAccessible):
            //   true  = "I need this" → exclude shelters that don't have it
            //   null  = no preference
            //
            // Barrier fields (sobrietyRequired, idRequired, referralRequired):
            //   false = "I cannot meet this requirement" → exclude shelters that require it
            //   true  = "I can meet this" or "only show shelters with this requirement"
            //   null  = no preference
            if (request.constraints() != null && constraints != null) {
                if (Boolean.TRUE.equals(request.constraints().petsAllowed())
                        && !constraints.isPetsAllowed()) continue;
                if (Boolean.TRUE.equals(request.constraints().wheelchairAccessible())
                        && !constraints.isWheelchairAccessible()) continue;
                if (Boolean.FALSE.equals(request.constraints().sobrietyRequired())
                        && constraints.isSobrietyRequired()) continue;
                if (Boolean.FALSE.equals(request.constraints().idRequired())
                        && constraints.isIdRequired()) continue;
                if (Boolean.FALSE.equals(request.constraints().referralRequired())
                        && constraints.isReferralRequired()) continue;
            }

            // Get availability for this shelter
            List<BedAvailability> shelterAvail = byShelter.getOrDefault(shelter.getId(), List.of());

            // Filter by population type if specified. With alsoPopulationTypes
            // (chat-natural-questions D6) a shelter matches when it serves any
            // requested type, and only requested types are returned.
            java.util.Set<String> requestedTypes = request.requestedPopulationTypes();
            if (!requestedTypes.isEmpty()) {
                shelterAvail = shelterAvail.stream()
                        .filter(ba -> requestedTypes.contains(ba.getPopulationType()))
                        .toList();

                // Also check if shelter serves one of the requested types
                if (constraints != null && constraints.getPopulationTypesServed() != null) {
                    boolean serves = false;
                    for (String pt : constraints.getPopulationTypesServed()) {
                        if (requestedTypes.contains(pt)) {
                            serves = true;
                            break;
                        }
                    }
                    if (!serves) continue;
                }
            }

            // Build availability list
            List<PopulationAvailability> popAvail = shelterAvail.stream()
                    .map(ba -> new PopulationAvailability(
                            ba.getPopulationType(),
                            ba.getBedsTotal(),
                            ba.getBedsOccupied(),
                            ba.getBedsOnHold(),
                            // A group that is not accepting new guests offers no bed, open or
                            // temporary (chat-task-coverage D7a). The one place this is decided
                            // for search: ranking and every client read these two numbers.
                            ba.isAcceptingNewGuests() ? ba.getBedsAvailable() : 0,
                            ba.isAcceptingNewGuests(),
                            ba.isAcceptingNewGuests() && ba.getOverflowBeds() != null ? ba.getOverflowBeds() : 0
                    ))
                    .toList();

            // Age of the oldest report among the groups returned (shelter-facts D2).
            // Unknown if any group was never reported or none is returned; the
            // shelter's last edit is never used.
            Long dataAgeSeconds = org.fabt.availability.api.CountAge.ageSeconds(
                    shelterAvail.stream().map(BedAvailability::getCountReportedAt).toList(), Instant.now());
            String freshness = DataFreshness.fromAgeSeconds(dataAgeSeconds).name();

            // Build constraints summary
            // Null when nothing is stored, so no screen turns "no rules row"
            // into "no ID needed" (shelter-facts D4). Curfew, longest stay,
            // intake hours and papers are left out for DV shelters, whoever
            // asks, with nothing to mark the omission (D6).
            ConstraintsSummary constraintsSummary = null;
            if (constraints != null) {
                boolean dv = shelter.isDvShelter();
                AcceptsFeloniesEvaluator.ListedFacts listed = dv
                        ? new AcceptsFeloniesEvaluator.ListedFacts(null, null)
                        : acceptsFeloniesEvaluator.readListedFacts(constraints);
                constraintsSummary = new ConstraintsSummary(
                        constraints.isPetsAllowed(),
                        constraints.isWheelchairAccessible(),
                        constraints.isSobrietyRequired(),
                        constraints.isIdRequired(),
                        constraints.isReferralRequired(),
                        dv || constraints.getCurfewTime() == null ? null
                                : constraints.getCurfewTime().format(java.time.format.DateTimeFormatter.ofPattern("HH:mm")),
                        dv ? null : constraints.getMaxStayDays(),
                        listed.intakeHours(),
                        listed.documentationRequired());
            }

            // Distance (D13). Never computed for a DV shelter: its coordinates take no part in
            // the radius, the distance or the order, so no series of searches can place it.
            // A shelter without coordinates has no distance either, and is not ruled out.
            Double distanceMiles = null;
            if (from != null && !shelter.isDvShelter()
                    && shelter.getLatitude() != null && shelter.getLongitude() != null) {
                double miles = SearchDistance.milesTo(from, shelter.getLatitude(), shelter.getLongitude());
                if (from.radiusMiles() != null && miles > from.radiusMiles()) continue;
                distanceMiles = SearchDistance.shown(miles);
            }

            // Redact location data for DV shelters — FVPSA compliance.
            // Address shared verbally during warm handoff only.
            String address = shelter.isDvShelter() ? null : formatAddress(shelter);
            Double lat = shelter.isDvShelter() ? null : shelter.getLatitude();
            Double lng = shelter.isDvShelter() ? null : shelter.getLongitude();

            results.add(new BedSearchResult(
                    shelter.getId(),
                    shelter.getName(),
                    address,
                    shelter.getPhone(),
                    lat,
                    lng,
                    popAvail,
                    dataAgeSeconds,
                    freshness,
                    distanceMiles,
                    constraintsSummary,
                    surgeActive,
                    shelter.isDvShelter(),
                    shelter.getShelterType() != null ? shelter.getShelterType().name() : null,
                    shelter.getCounty(),
                    shelter.isRequiresVerificationCall()
            ));
        }

        // Rank: (1) effective_available > 0 first, (2) fewer barriers, (3) effective_available DESC
        // During active surge, effective = bedsAvailable + overflowBeds (temporary capacity counts)
        results.sort(Comparator
                .<BedSearchResult, Integer>comparing(r -> {
                    int totalAvail = r.availability().stream()
                            .mapToInt(a -> a.bedsAvailable() + (surgeActive ? a.overflowBeds() : 0)).sum();
                    return totalAvail > 0 ? 0 : 1; // available first
                })
                // No stored rules ranks as no barriers, as before.
                .thenComparing(r -> r.constraints() == null ? 0 : r.constraints().barrierCount())
                .thenComparing(r -> {
                    int totalAvail = r.availability().stream()
                            .mapToInt(a -> a.bedsAvailable() + (surgeActive ? a.overflowBeds() : 0)).sum();
                    return -totalAvail; // descending
                }));

        if (from != null) {
            orderLocatedByDistance(results, surgeActive);
        }

        // Apply limit
        int limit = request.limitOrDefault();
        List<BedSearchResult> limited = results.size() > limit
                ? results.subList(0, limit)
                : results;

        return new BedSearchResponse(limited, results.size());
    }

    /**
     * Nearer first, without moving any shelter that has no distance (shelter-match-rules D13).
     *
     * <p>{@code ranked} is in the order of a search with no starting point. Within the shelters
     * that have an open bed, and again within those that have none, the shelters with a distance
     * are put nearest first into the places shelters with a distance already hold. A shelter
     * without one (every DV shelter) stays exactly where it was, so its place says nothing about
     * where it is, and a caller with DV access does not lose it down the list.</p>
     */
    static void orderLocatedByDistance(List<BedSearchResult> ranked, boolean surgeActive) {
        int start = 0;
        while (start < ranked.size()) {
            boolean open = hasOpenBed(ranked.get(start), surgeActive);
            int end = start;
            while (end < ranked.size() && hasOpenBed(ranked.get(end), surgeActive) == open) end++;

            List<Integer> places = new ArrayList<>();
            List<BedSearchResult> located = new ArrayList<>();
            for (int i = start; i < end; i++) {
                if (ranked.get(i).distanceMiles() != null) {
                    places.add(i);
                    located.add(ranked.get(i));
                }
            }
            located.sort(Comparator.comparing(BedSearchResult::distanceMiles)); // stable: ties keep their rank
            for (int k = 0; k < places.size(); k++) {
                ranked.set(places.get(k), located.get(k));
            }
            start = end;
        }
    }

    private static boolean hasOpenBed(BedSearchResult r, boolean surgeActive) {
        return r.availability().stream()
                .mapToInt(a -> a.bedsAvailable() + (surgeActive ? a.overflowBeds() : 0)).sum() > 0;
    }

    private String formatAddress(Shelter shelter) {
        List<String> parts = new ArrayList<>();
        if (shelter.getAddressStreet() != null) parts.add(shelter.getAddressStreet());
        if (shelter.getAddressCity() != null) parts.add(shelter.getAddressCity());
        if (shelter.getAddressState() != null) parts.add(shelter.getAddressState());
        if (shelter.getAddressZip() != null) parts.add(shelter.getAddressZip());
        return String.join(", ", parts);
    }
}
