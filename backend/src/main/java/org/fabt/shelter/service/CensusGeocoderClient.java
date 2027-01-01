package org.fabt.shelter.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import tools.jackson.databind.JsonNode;

/**
 * Asks the US Census Bureau's public geocoder for the coordinates of a street address
 * (location-and-map L8). No key is needed and nothing is stored there by us.
 *
 * <p>This is the only place in the shelter module that sends an address outside. It knows nothing
 * about shelters: {@link ShelterGeocodeService} decides whether an address may be sent at all, and
 * a DV shelter's address never is.
 *
 * <p>The address is not logged, here or on failure.
 */
@Component
public class CensusGeocoderClient {

    private static final Logger log = LoggerFactory.getLogger(CensusGeocoderClient.class);

    private final RestClient restClient;

    public record Match(String matchedAddress, double latitude, double longitude, int candidates) {}

    /** The service could not be reached, took too long, or answered with something unreadable. */
    public static class GeocoderUnavailableException extends RuntimeException {
        public GeocoderUnavailableException(String message) {
            super(message);
        }
    }

    public CensusGeocoderClient(
            RestClient.Builder restClientBuilder,
            @Value("${fabt.geocoder.census.base-url:https://geocoding.geo.census.gov}") String baseUrl,
            @Value("${fabt.geocoder.census.connect-timeout-seconds:3}") int connectTimeoutSeconds,
            @Value("${fabt.geocoder.census.read-timeout-seconds:6}") int readTimeoutSeconds) {
        // The read timeout has to be set on the request factory: the JDK client has none of its own,
        // and without it a hung service would hold the admin's request open.
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(connectTimeoutSeconds)).build());
        requestFactory.setReadTimeout(Duration.ofSeconds(readTimeoutSeconds));
        this.restClient = restClientBuilder.baseUrl(baseUrl).requestFactory(requestFactory).build();
    }

    /**
     * @return the first match, or empty when the service knows no such address
     * @throws GeocoderUnavailableException when no usable answer came back
     */
    public Optional<Match> locate(String street, String city, String state, String zip) {
        JsonNode body;
        try {
            body = restClient.get()
                    .uri(uri -> uri.path("/geocoder/locations/address")
                            .queryParam("street", "{street}")
                            .queryParam("city", "{city}")
                            .queryParam("state", "{state}")
                            .queryParam("zip", "{zip}")
                            .queryParam("benchmark", "Public_AR_Current")
                            .queryParam("format", "json")
                            .build(street, nullToEmpty(city), nullToEmpty(state), nullToEmpty(zip)))
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RuntimeException e) {
            log.warn("Census geocoder call failed: {}", e.getClass().getSimpleName());
            throw new GeocoderUnavailableException("The address service did not answer");
        }

        JsonNode matches = body == null ? null : body.path("result").path("addressMatches");
        if (matches == null || !matches.isArray()) {
            log.warn("Census geocoder answer had no addressMatches list");
            throw new GeocoderUnavailableException("The address service gave an unreadable answer");
        }
        if (matches.isEmpty()) {
            return Optional.empty();
        }
        JsonNode first = matches.get(0);
        JsonNode x = first.path("coordinates").path("x");
        JsonNode y = first.path("coordinates").path("y");
        if (!x.isNumber() || !y.isNumber()) {
            throw new GeocoderUnavailableException("The address service gave an unreadable answer");
        }
        double longitude = round6(x.asDouble());
        double latitude = round6(y.asDouble());
        if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
            throw new GeocoderUnavailableException("The address service gave coordinates out of range");
        }
        return Optional.of(new Match(first.path("matchedAddress").asString(""), latitude, longitude, matches.size()));
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    private static double round6(double v) {
        return BigDecimal.valueOf(v).setScale(6, RoundingMode.HALF_UP).doubleValue();
    }
}
