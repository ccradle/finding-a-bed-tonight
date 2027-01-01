package org.fabt.shelter.api;

import java.util.Map;
import java.util.UUID;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.fabt.shelter.service.ShelterGeocodeService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/shelters")
public class ShelterGeocodeController {

    private final ShelterGeocodeService geocodeService;

    public ShelterGeocodeController(ShelterGeocodeService geocodeService) {
        this.geocodeService = geocodeService;
    }

    public record GeocodeRequest(
            UUID shelterId,
            @NotBlank @Size(max = 200) String street,
            @Size(max = 100) String city,
            @Size(max = 40) String state,
            @Size(max = 10) String zip,
            boolean dvShelter) {}

    @Operation(
            summary = "Find coordinates for a shelter's street address",
            description = "Asks the US Census Bureau geocoder, from the server, for the coordinates of a "
                    + "street address, and returns them for the admin to accept or reject. Nothing is saved. "
                    + "status is FOUND (with latitude, longitude, matchedAddress and the number of candidates), "
                    + "NOT_FOUND, or UNAVAILABLE when the outside service did not answer. "
                    + "A DV shelter's address is never sent: the request is refused with 400 and errorCode "
                    + "shelter.geocode.dv_address_not_sent when dvShelter is true or shelterId names a DV shelter. "
                    + "Send shelterId when editing an existing shelter. Requires COC_ADMIN role.")
    @PostMapping("/geocode")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<ShelterGeocodeService.Result> geocode(@Valid @RequestBody GeocodeRequest request) {
        return ResponseEntity.ok(geocodeService.findCoordinates(
                request.shelterId(), request.dvShelter(),
                request.street(), request.city(), request.state(), request.zip()));
    }

    @Operation(
            summary = "Count active shelters with no coordinates",
            description = "The number of active, non-DV shelters in the caller's tenant that have no latitude "
                    + "or longitude, and so get no distance in a location search. DV shelters are never "
                    + "counted: they hold no coordinates by design. Requires COC_ADMIN role.")
    @GetMapping("/missing-coordinates")
    @PreAuthorize("hasRole('COC_ADMIN')")
    public ResponseEntity<Map<String, Integer>> missingCoordinates() {
        return ResponseEntity.ok(Map.of("count", geocodeService.countWithoutCoordinates()));
    }
}
