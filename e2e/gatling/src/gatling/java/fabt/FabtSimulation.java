package fabt;

import io.gatling.javaapi.core.Simulation;
import io.gatling.javaapi.http.HttpProtocolBuilder;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.IntStream;

import static io.gatling.javaapi.http.HttpDsl.http;

/**
 * Base simulation class — shared HTTP protocol config and JWT token acquisition.
 * All FABT Gatling simulations extend this class.
 *
 * Token is acquired once per simulation, not per virtual user
 * (per portfolio hard-won lesson #14).
 */
public abstract class FabtSimulation extends Simulation {

    protected static final String BASE_URL = System.getProperty("baseUrl", "http://localhost:8080");
    protected static final String TENANT_SLUG = "dev-coc";
    private static final HttpClient SETUP_CLIENT = HttpClient.newHttpClient();

    protected static String acquireToken(String email, String password) {
        try {
            HttpClient client = HttpClient.newHttpClient();
            String body = String.format(
                    "{\"tenantSlug\":\"%s\",\"email\":\"%s\",\"password\":\"%s\"}",
                    TENANT_SLUG, email, password);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(BASE_URL + "/api/v1/auth/login"))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body))
                    .build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            Pattern pattern = Pattern.compile("\"accessToken\"\\s*:\\s*\"([^\"]+)\"");
            Matcher matcher = pattern.matcher(response.body());
            if (matcher.find()) {
                return matcher.group(1);
            }
            throw new RuntimeException("No accessToken in response: " + response.statusCode());
        } catch (Exception e) {
            throw new RuntimeException("Token acquisition failed", e);
        }
    }

    protected static final String OUTREACH_TOKEN = acquireToken("outreach@dev.fabt.org", "admin123");
    protected static final String COCADMIN_TOKEN = acquireToken("cocadmin@dev.fabt.org", "admin123");

    /**
     * Signs in separate outreach workers, creating the ones that are missing. Live update tests need
     * them because the server limits the streams one user may hold and closes the oldest beyond that.
     */
    protected static List<String> outreachWorkerTokens(int count) {
        return IntStream.rangeClosed(1, count).parallel()
                .mapToObj(i -> loadTestUserToken("load-outreach-" + i + "@dev.fabt.org", "Load test " + i, "OUTREACH_WORKER"))
                .toList();
    }

    /**
     * Signs in a user that belongs to the load tests, creating it when it is missing. A load test
     * that changes what a user sees (marking notifications read, for one) uses its own user, so the
     * seeded demo users are left as the browser tests expect them (#409).
     */
    protected static String loadTestUserToken(String email, String displayName, String role) {
        HttpRequest create = HttpRequest.newBuilder(URI.create(BASE_URL + "/api/v1/users"))
                .header("Authorization", "Bearer " + COCADMIN_TOKEN)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(String.format(
                        "{\"email\":\"%s\",\"displayName\":\"%s\",\"password\":\"LoadTest-2026!\",\"roles\":[\"%s\"]}",
                        email, displayName, role)))
                .build();
        try {
            int status = SETUP_CLIENT.send(create, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status != 201 && status != 409) {
                throw new IllegalStateException("Creating a load test user answered " + status);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
        return acquireToken(email, "LoadTest-2026!");
    }

    protected HttpProtocolBuilder httpProtocol = http
            .baseUrl(BASE_URL)
            .acceptHeader("application/json")
            .contentTypeHeader("application/json");
}
