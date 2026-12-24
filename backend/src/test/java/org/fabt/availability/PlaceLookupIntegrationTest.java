package org.fabt.availability;

import java.util.List;
import java.util.Map;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import static org.assertj.core.api.Assertions.assertThat;

class PlaceLookupIntegrationTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;

    @BeforeEach
    void setUp() {
        authHelper.setupTestTenant();
        authHelper.setupOutreachWorkerUser();
    }

    private ResponseEntity<Map<String, List<Map<String, Object>>>> find(String body, HttpHeaders headers) {
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/queries/places", HttpMethod.POST,
                new HttpEntity<>(body, headers), new ParameterizedTypeReference<>() {});
    }

    @Test
    void outreachWorkerFindsAZipCodeAndACity() {
        var zip = find("{\"q\": \"28801\"}", authHelper.outreachWorkerHeaders());
        assertThat(zip.getStatusCode()).isEqualTo(HttpStatus.OK);
        Map<String, Object> match = zip.getBody().get("places").get(0);
        assertThat(match).containsEntry("kind", "ZIP").containsEntry("name", "28801")
                .containsKeys("latitude", "longitude");

        var city = find("{\"q\": \"asheville\"}", authHelper.outreachWorkerHeaders());
        assertThat(city.getBody().get("places").get(0)).containsEntry("name", "Asheville, NC");
    }

    @Test
    void noMatchAndNoTextAreAnEmptyList() {
        assertThat(find("{\"q\": \"zzzzqq\"}", authHelper.outreachWorkerHeaders()).getBody().get("places")).isEmpty();
        assertThat(find("{}", authHelper.outreachWorkerHeaders()).getBody().get("places")).isEmpty();
    }

    @Test
    void unreadableBody_is400_andDoesNotRepeatWhatWasSent() {
        HttpHeaders headers = authHelper.outreachWorkerHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> resp = restTemplate.exchange("/api/v1/queries/places", HttpMethod.POST,
                new HttpEntity<>("{\"q\": \"28801-secret", headers), String.class);
        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(resp.getBody()).doesNotContain("28801").doesNotContain("secret");
    }

    @Test
    void textOverSixtyCharacters_matchesNothing() {
        var resp = find("{\"q\": \"" + "asheville ".repeat(7) + "\"}", authHelper.outreachWorkerHeaders());
        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(resp.getBody().get("places")).isEmpty();
    }

    @Test
    void notSignedIn_isRefused() {
        ResponseEntity<String> resp = restTemplate.exchange("/api/v1/queries/places", HttpMethod.POST,
                new HttpEntity<>("{\"q\": \"28801\"}", jsonHeaders()), String.class);
        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    private static HttpHeaders jsonHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }
}
