package org.fabt.availability.api;

import java.util.List;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.fabt.availability.service.PlaceLookupService;
import org.fabt.availability.service.PlaceLookupService.Place;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/queries")
@Tag(name = "Bed search")
public class PlaceLookupController {

    public record PlaceQuery(String q) {}

    public record PlaceMatches(List<Place> places) {}

    private final PlaceLookupService places;

    public PlaceLookupController(PlaceLookupService places) {
        this.places = places;
    }

    @Operation(
            summary = "Find a ZIP code, city or county to search near",
            description = "Returns up to 8 places matching the text, each with the centre point of its "
                    + "area, to use as the `location` of a bed search. Three or more digits match ZIP "
                    + "codes by prefix; two or more letters match city, town and county names. The "
                    + "table is bundled with the application (US Census Bureau Gazetteer) for the states "
                    + "this deployment serves; no outside service is called. The text is sent in the "
                    + "request body, not the address, and is not logged. Text that matches nothing, or "
                    + "is longer than 60 characters, returns an empty list. Any signed-in role."
    )
    @PostMapping("/places")
    public PlaceMatches find(@RequestBody(required = false) PlaceQuery query) {
        return new PlaceMatches(places.find(query == null ? null : query.q()));
    }
}
