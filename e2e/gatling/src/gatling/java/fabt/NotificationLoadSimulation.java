package fabt;

import io.gatling.javaapi.core.ScenarioBuilder;
import io.gatling.javaapi.http.HttpRequestActionBuilder;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static io.gatling.javaapi.core.CoreDsl.*;
import static io.gatling.javaapi.http.HttpDsl.http;
import static io.gatling.javaapi.http.HttpDsl.status;

/**
 * NotificationLoadSimulation — the bell under load (#88).
 *
 * First half: 50 users ask for the unread count every 3 seconds, as each page view does, and 20 users
 * open the bell and mark notifications read. Second half: the same count requests while 50 live update
 * streams are open and bed counts change every second, each change being sent to all the streams.
 *
 * Setup starts and ends surges, because each one leaves two notifications for every coordinator.
 * The bell users are therefore many sessions of one coordinator, which the test creates for itself.
 */
public class NotificationLoadSimulation extends FabtSimulation {

    private static final int BED_UPDATES = 30;
    private static final int SURGES = 40;
    private static final int STREAMS = 50;
    private static final Duration HALF = Duration.ofSeconds(35);

    // The test's own coordinator: it marks notifications read, and the seeded coordinators'
    // notifications are what the browser tests look at (#409).
    private static final String COORDINATOR_TOKEN = loadTestUserToken("load-coordinator@dev.fabt.org", "Load test coordinator", "COORDINATOR");
    private static final List<String> TOKENS = outreachWorkerTokens(STREAMS);

    private static final HttpClient CLIENT = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    private static final List<CompletableFuture<?>> OPEN_STREAMS = Collections.synchronizedList(new ArrayList<>());
    private static final AtomicLong STREAMED_UPDATES = new AtomicLong();

    private final List<Map<String, Object>> users =
            TOKENS.stream().map(token -> Map.<String, Object>of("token", token)).toList();

    private static HttpRequestActionBuilder count(String name) {
        return http(name).get("/api/v1/notifications/count")
                .header("Authorization", "Bearer #{token}")
                .check(status().is(200), jsonPath("$.unread").ofInt().gte(0));
    }

    private final ScenarioBuilder badge = scenario("Badge count on every page")
            .feed(listFeeder(users).circular())
            .during(HALF).on(exec(count("unread count")).pause(Duration.ofSeconds(3)));

    private final ScenarioBuilder badgeWithLiveUpdates = scenario("Badge count during live updates")
            .feed(listFeeder(users).circular())
            .during(HALF).on(exec(count("unread count, live updates")).pause(Duration.ofSeconds(3)));

    private final ScenarioBuilder bell = scenario("Open the bell, mark as read")
            .during(Duration.ofSeconds(30)).on(
                    exec(http("open bell").get("/api/v1/notifications?unread=true&page=0&size=20")
                            .header("Authorization", "Bearer " + COORDINATOR_TOKEN)
                            .check(status().is(200), jsonPath("$.items[0:3].id").findAll().optional().saveAs("ids")))
                    .doIf(session -> session.contains("ids")).then(
                            foreach("#{ids}", "id").on(
                                    exec(http("mark read").patch("/api/v1/notifications/#{id}/read")
                                            .header("Authorization", "Bearer " + COORDINATOR_TOKEN)
                                            .check(status().is(204)))))
                    .pause(Duration.ofSeconds(3)));

    private final ScenarioBuilder openStreams = scenario("Open live update streams")
            .exec(session -> {
                TOKENS.forEach(token -> {
                    HttpRequest request = authorized("/api/v1/notifications/stream", token)
                            .header("Accept", "text/event-stream").GET().build();
                    OPEN_STREAMS.add(CLIENT.sendAsync(request, HttpResponse.BodyHandlers.ofByteArrayConsumer(part ->
                            part.filter(bytes -> new String(bytes).contains("availability.updated"))
                                    .ifPresent(bytes -> STREAMED_UPDATES.incrementAndGet()))));
                });
                return session;
            });

    private final ScenarioBuilder bedCounts = scenario("Bed counts change")
            .exec(http("bed count update").patch("/api/v1/shelters/d0000000-0000-0000-0000-000000000004/availability")
                    .header("Authorization", "Bearer " + COCADMIN_TOKEN)
                    .body(StringBody(session -> "{\"populationType\":\"SINGLE_ADULT\",\"bedsTotal\":50,\"bedsOccupied\":"
                            + session.userId() % 40 + ",\"bedsOnHold\":0,\"acceptingNewGuests\":true}"))
                    .check(status().is(200)));

    {
        setUp(
                badge.injectOpen(rampUsers(50).during(Duration.ofSeconds(3))),
                bell.injectOpen(rampUsers(20).during(Duration.ofSeconds(3))),
                openStreams.injectOpen(nothingFor(HALF.plusSeconds(4)), atOnceUsers(1)),
                badgeWithLiveUpdates.injectOpen(nothingFor(HALF.plusSeconds(5)), rampUsers(50).during(Duration.ofSeconds(3))),
                bedCounts.injectOpen(nothingFor(HALF.plusSeconds(6)), constantUsersPerSec(1).during(Duration.ofSeconds(BED_UPDATES)))
        ).protocols(httpProtocol)
                .assertions(
                        details("unread count").responseTime().percentile(50.0).lt(50),
                        details("unread count").responseTime().percentile(95.0).lt(200),
                        details("unread count").responseTime().percentile(99.0).lt(500),
                        details("unread count, live updates").responseTime().percentile(95.0).lt(200),
                        details("unread count, live updates").responseTime().percentile(99.0).lt(500),
                        details("open bell").responseTime().percentile(95.0).lt(300),
                        details("mark read").responseTime().percentile(95.0).lt(300),
                        details("mark read").allRequests().count().gt(0L),
                        global().failedRequests().percent().lt(1.0)
                );
    }

    @Override
    public void before() {
        for (int i = 0; i < SURGES; i++) {
            String surge = send(authorized("/api/v1/surge-events", COCADMIN_TOKEN)
                    .POST(HttpRequest.BodyPublishers.ofString("{\"reason\":\"Notification load test\"}")));
            Matcher id = Pattern.compile("\"id\"\\s*:\\s*\"([^\"]+)\"").matcher(surge);
            if (!id.find()) {
                throw new IllegalStateException("No surge id in the answer. Is a surge already active?");
            }
            send(authorized("/api/v1/surge-events/" + id.group(1) + "/deactivate", COCADMIN_TOKEN)
                    .method("PATCH", HttpRequest.BodyPublishers.noBody()));
        }
    }

    @Override
    public void after() {
        OPEN_STREAMS.forEach(stream -> stream.cancel(true));
        System.out.println("[Notification load] bed updates received over live streams: " + STREAMED_UPDATES.get());
        if (STREAMED_UPDATES.get() < STREAMS * BED_UPDATES * 9 / 10) {
            throw new IllegalStateException("Fewer than 90% of the live updates arrived, so the second half was not under full load");
        }
    }

    private static HttpRequest.Builder authorized(String path, String token) {
        return HttpRequest.newBuilder(URI.create(BASE_URL + path))
                .header("Authorization", "Bearer " + token)
                .header("Content-Type", "application/json");
    }

    private static String send(HttpRequest.Builder request) {
        try {
            HttpResponse<String> response = CLIENT.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 300) {
                throw new IllegalStateException("Setup request answered " + response.statusCode());
            }
            return response.body();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
