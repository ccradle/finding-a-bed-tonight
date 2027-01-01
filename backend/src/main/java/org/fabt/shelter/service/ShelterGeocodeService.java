package org.fabt.shelter.service;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.fabt.shared.errors.ErrorCodes;
import org.fabt.shared.errors.StructuredErrorException;
import org.fabt.shared.web.TenantContext;
import org.fabt.shelter.domain.Shelter;
import org.fabt.shelter.repository.ShelterRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Finds a shelter's coordinates from its street address by asking an outside service, and decides
 * first whether the address may leave the server (location-and-map L8).
 *
 * <p><b>A DV shelter's address is never sent.</b> Three checks, all before the outside call:
 * <ol>
 *   <li>the form says the shelter is a DV shelter: refused;</li>
 *   <li>the shelter being edited is a DV shelter on record: refused;</li>
 *   <li>the address is that of any DV shelter in the tenant, whoever is asking: answered exactly as
 *       "no match", so the answer tells a caller without DV access nothing about it.</li>
 * </ol>
 * The third check compares normalised text, so it catches the same address typed a little
 * differently but not every possible spelling. The first two do not depend on spelling.
 */
@Service
public class ShelterGeocodeService {

    private static final Logger log = LoggerFactory.getLogger(ShelterGeocodeService.class);

    public enum Status { FOUND, NOT_FOUND, UNAVAILABLE }

    public record Result(Status status, String matchedAddress, Double latitude, Double longitude, int candidates) {
        static Result notFound() {
            return new Result(Status.NOT_FOUND, null, null, null, 0);
        }

        static Result unavailable() {
            return new Result(Status.UNAVAILABLE, null, null, null, 0);
        }
    }

    private static final Map<String, String> ABBREVIATIONS = Map.ofEntries(
            Map.entry("street", "st"), Map.entry("avenue", "ave"), Map.entry("av", "ave"),
            Map.entry("road", "rd"), Map.entry("drive", "dr"), Map.entry("boulevard", "blvd"),
            Map.entry("lane", "ln"), Map.entry("court", "ct"), Map.entry("place", "pl"),
            Map.entry("highway", "hwy"), Map.entry("parkway", "pkwy"), Map.entry("circle", "cir"),
            Map.entry("terrace", "ter"), Map.entry("north", "n"), Map.entry("south", "s"),
            Map.entry("east", "e"), Map.entry("west", "w"), Map.entry("northeast", "ne"),
            Map.entry("northwest", "nw"), Map.entry("southeast", "se"), Map.entry("southwest", "sw"),
            Map.entry("suite", "ste"), Map.entry("apartment", "apt"));

    private final CensusGeocoderClient client;
    private final ShelterRepository shelterRepository;
    private final JdbcTemplate jdbc;
    private final boolean enabled;

    public ShelterGeocodeService(CensusGeocoderClient client,
                                 ShelterRepository shelterRepository,
                                 JdbcTemplate jdbc,
                                 @Value("${fabt.geocoder.census.enabled:true}") boolean enabled) {
        this.client = client;
        this.shelterRepository = shelterRepository;
        this.jdbc = jdbc;
        this.enabled = enabled;
    }

    public Result findCoordinates(UUID shelterId, boolean formSaysDvShelter,
                                  String street, String city, String state, String zip) {
        UUID tenantId = TenantContext.getTenantId();

        if (formSaysDvShelter) {
            throw dvRefusal();
        }
        if (shelterId != null) {
            // Read with the caller's own visibility: a shelter the caller cannot see is "not found".
            Optional<Shelter> shelter = shelterRepository.findByTenantIdAndId(tenantId, shelterId);
            if (shelter.isEmpty()) {
                throw new java.util.NoSuchElementException("Shelter not found");
            }
            if (shelter.get().isDvShelter()) {
                throw dvRefusal();
            }
        }
        if (isAddressOfADvShelter(tenantId, street, city, zip)) {
            log.info("Address lookup not sent: address is withheld [tenant={}]", tenantId);
            return Result.notFound();
        }
        if (!enabled) {
            return Result.unavailable();
        }
        try {
            return client.locate(street.trim(), trim(city), trim(state), trim(zip))
                    .map(m -> new Result(Status.FOUND, m.matchedAddress(), m.latitude(), m.longitude(), m.candidates()))
                    .orElseGet(Result::notFound);
        } catch (CensusGeocoderClient.GeocoderUnavailableException e) {
            return Result.unavailable();
        }
    }

    /** Active non-DV shelters of the caller's tenant with no coordinates. DV shelters never have any. */
    public int countWithoutCoordinates() {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM shelter WHERE tenant_id = ? AND active = true AND dv_shelter = false "
                        + "AND (latitude IS NULL OR longitude IS NULL)",
                Integer.class, TenantContext.getTenantId());
        return n == null ? 0 : n;
    }

    private boolean isAddressOfADvShelter(UUID tenantId, String street, String city, String zip) {
        String wanted = normaliseStreet(street);
        if (wanted.isEmpty()) {
            return false;
        }
        // Read with DV access whoever is asking: the point is to stop the address leaving, and the
        // caller is told only "no match".
        List<Map<String, Object>> dvAddresses = TenantContext.callWithContext(tenantId, TenantContext.getUserId(), true,
                () -> jdbc.queryForList(
                        "SELECT address_street, address_city, address_zip FROM shelter "
                                + "WHERE tenant_id = ? AND dv_shelter = true AND address_street IS NOT NULL", tenantId));
        String wantedCity = lower(city);
        String wantedZip = zip5(zip);
        for (Map<String, Object> row : dvAddresses) {
            if (!wanted.equals(normaliseStreet((String) row.get("address_street")))) {
                continue;
            }
            String rowCity = lower((String) row.get("address_city"));
            String rowZip = zip5((String) row.get("address_zip"));
            boolean sameZip = !wantedZip.isEmpty() && wantedZip.equals(rowZip);
            boolean sameCity = !wantedCity.isEmpty() && wantedCity.equals(rowCity);
            boolean nothingToCompare = (wantedZip.isEmpty() || rowZip.isEmpty()) && (wantedCity.isEmpty() || rowCity.isEmpty());
            if (sameZip || sameCity || nothingToCompare) {
                return true;
            }
        }
        return false;
    }

    static String normaliseStreet(String street) {
        if (street == null) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        for (String token : street.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim().split(" ")) {
            if (!token.isEmpty()) {
                out.append(ABBREVIATIONS.getOrDefault(token, token)).append(' ');
            }
        }
        return out.toString().trim();
    }

    private static String zip5(String zip) {
        String digits = zip == null ? "" : zip.replaceAll("[^0-9]", "");
        return digits.length() >= 5 ? digits.substring(0, 5) : "";
    }

    private static String lower(String s) {
        return s == null ? "" : s.trim().toLowerCase(Locale.ROOT);
    }

    private static String trim(String s) {
        return s == null ? null : s.trim();
    }

    private static StructuredErrorException dvRefusal() {
        return new StructuredErrorException(ErrorCodes.SHELTER_GEOCODE_DV_ADDRESS_NOT_SENT,
                "A DV shelter's address is not sent to the address service");
    }
}
