package org.fabt.notification;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Stream;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import com.github.tomakehurst.wiremock.verification.LoggedRequest;

import org.fabt.BaseIntegrationTest;
import org.fabt.TestAuthHelper;
import org.fabt.auth.domain.User;
import org.fabt.notification.service.NotificationService;
import org.fabt.shared.event.DomainEvent;
import org.fabt.shared.event.EventBus;
import org.fabt.shared.security.SafeOutboundUrlValidator;
import org.fabt.tenant.domain.Tenant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.any;
import static com.github.tomakehurst.wiremock.client.WireMock.anyUrl;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * Who receives a bed update, on each way out of the app: the live stream, its replay after a
 * reconnect, and webhooks. Every test goes through the real endpoints. Each one also sends an
 * ordinary update last and waits for it, so "nothing arrived" is never just "too early to tell".
 */
@DisplayName("Bed updates reach only the people allowed to see them")
class EventDeliveryVisibilityTest extends BaseIntegrationTest {

    @Autowired private TestAuthHelper authHelper;
    @Autowired private NotificationService notificationService;
    @Autowired private EventBus eventBus;
    @LocalServerPort private int port;

    /** WireMock listens on localhost, which the real validator refuses. */
    @MockitoBean private SafeOutboundUrlValidator urlValidator;

    private final HttpClient http = HttpClient.newHttpClient();
    private WireMockServer receiver;
    private HttpHeaders admin;
    private Tenant tenant;
    private String suffix;
    private User workerWithDv;
    private User workerWithoutDv;
    private Shelter dv;
    private Shelter ordinary;

    private record Shelter(String id, String name, String population) {}

    @BeforeEach
    void setUp() {
        receiver = new WireMockServer(WireMockConfiguration.options().dynamicPort());
        receiver.start();
        receiver.stubFor(any(anyUrl()).willReturn(aResponse().withStatus(200)));

        suffix = UUID.randomUUID().toString().substring(0, 8);
        tenant = authHelper.setupSecondaryTenant("event-visibility-" + suffix);
        admin = jsonHeaders(user(tenant, "admin", suffix, "COC_ADMIN", true));
        workerWithDv = user(tenant, "dv-worker", suffix, "OUTREACH_WORKER", true);
        workerWithoutDv = user(tenant, "worker", suffix, "OUTREACH_WORKER", false);
        dv = createShelter("Hidden House " + suffix, true, "DV_SURVIVOR");
        ordinary = createShelter("Main Street " + suffix, false, "SINGLE_ADULT");
    }

    @AfterEach
    void tearDown() {
        notificationService.completeAll();
        http.shutdownNow();
        receiver.stop();
    }

    @Test
    @DisplayName("Live: a DV shelter's update goes only to people with DV access")
    void liveStream() throws Exception {
        List<String> withDv = listen(workerWithDv, null);
        List<String> withoutDv = listen(workerWithoutDv, null);

        reportBeds(dv, 3);
        reportBeds(ordinary, 4);

        waitFor(withDv, ordinary);
        waitFor(withoutDv, ordinary);
        assertThat(text(withDv)).contains(dv.id());
        assertThat(text(withoutDv)).doesNotContain(dv.id()).doesNotContain(dv.name()).doesNotContain("DV_SURVIVOR");
    }

    @Test
    @DisplayName("Replay: reconnecting does not reveal a DV shelter's missed update")
    void replayAfterReconnect() throws Exception {
        List<String> withDv = listen(workerWithDv, null);
        List<String> before = listen(workerWithoutDv, null);
        reportBeds(ordinary, 1);
        waitFor(before, ordinary);
        waitFor(withDv, ordinary);
        String lastSeen = before.stream().filter(l -> l.startsWith("id:")).reduce((a, b) -> b).orElseThrow()
                .substring(3).trim();
        notificationService.completeEmitter(workerWithoutDv.getId());

        reportBeds(dv, 5);
        reportBeds(ordinary, 6);
        await().atMost(Duration.ofSeconds(10)).until(() -> text(withDv).contains("\"bedsAvailable\":4"));

        List<String> after = listen(workerWithoutDv, lastSeen);
        waitFor(after, ordinary);
        assertThat(text(after)).doesNotContain(dv.id()).doesNotContain(dv.name()).doesNotContain("DV_SURVIVOR");
    }

    @Test
    @DisplayName("Live: the answer to a DV referral goes only to the person who made it")
    void referralAnswerGoesOnlyToTheReferrer() throws Exception {
        User otherDvWorker = user(tenant, "dv-worker-2", suffix, "OUTREACH_WORKER", true);
        List<String> referrer = listen(workerWithDv, null);
        List<String> other = listen(otherDvWorker, null);
        List<String> withoutDv = listen(workerWithoutDv, null);
        String referral = UUID.randomUUID().toString();

        publish("dv-referral.responded", Map.of("token_id", referral, "status", "ACCEPTED",
                "referring_user_id", workerWithDv.getId().toString()));
        publish("dv-referral.responded", Map.of("token_id", "no-referrer-" + referral, "status", "ACCEPTED"));
        reportBeds(ordinary, 2);

        waitFor(referrer, ordinary);
        waitFor(other, ordinary);
        waitFor(withoutDv, ordinary);
        assertThat(text(referrer)).contains("\"referralId\":\"" + referral);
        assertThat(text(referrer) + text(other) + text(withoutDv)).doesNotContain("no-referrer-");
        assertThat(text(other)).doesNotContain(referral);
        assertThat(text(withoutDv)).doesNotContain(referral);
    }

    @Test
    @DisplayName("Live: expired DV referrals go only to coordinators with DV access")
    void expiredReferralsNeedDvAccess() throws Exception {
        List<String> withDv = listen(user(tenant, "dv-coord", suffix, "COORDINATOR", true), null);
        List<String> withoutDv = listen(user(tenant, "coord", suffix, "COORDINATOR", false), null);
        String referral = UUID.randomUUID().toString();

        publish("dv-referral.expired", Map.of("token_ids", List.of(referral)));
        reportBeds(ordinary, 2);

        waitFor(withDv, ordinary);
        waitFor(withoutDv, ordinary);
        assertThat(text(withDv)).contains(referral);
        assertThat(text(withoutDv)).doesNotContain(referral);
    }

    @Test
    @DisplayName("Replay: reconnecting brings back only what was sent to that person")
    void replayIsPerPerson() throws Exception {
        User shelterCoordinator = user(tenant, "dv-coord", suffix, "COORDINATOR", true);
        List<String> coordinator = listen(shelterCoordinator, null);
        List<String> before = listen(workerWithDv, null);
        reportBeds(ordinary, 1);
        waitFor(before, ordinary);
        String lastSeen = before.stream().filter(l -> l.startsWith("id:")).reduce((a, b) -> b).orElseThrow()
                .substring(3).trim();
        String referral = UUID.randomUUID().toString();

        // The worker stays connected, so a replay that sent other people's events would show here.
        publish("dv-referral.requested", Map.of("token_id", referral, "urgency", "URGENT",
                "responder_user_ids", List.of(shelterCoordinator.getId().toString())));
        reportBeds(ordinary, 6);
        await().atMost(Duration.ofSeconds(10)).until(() -> text(coordinator).contains(referral));
        await().atMost(Duration.ofSeconds(10)).until(() -> text(before).contains("\"bedsAvailable\":4"));

        List<String> after = listen(workerWithDv, lastSeen);
        await().atMost(Duration.ofSeconds(10)).until(() -> text(after).contains("\"bedsAvailable\":4"));
        assertThat(text(after)).doesNotContain(referral);
        assertThat(text(after).split("availability.updated", -1)).as("each missed update once").hasSize(2);
    }

    @Test
    @DisplayName("Webhook: a DV shelter's update is not sent out")
    void webhookLeavesOutDvShelters() {
        subscribe(admin, "/own");

        reportBeds(dv, 3);
        reportBeds(ordinary, 4);

        waitForWebhook("/own", ordinary);
        assertThat(received("/own")).doesNotContain(dv.id()).doesNotContain(dv.name());
    }

    @Test
    @DisplayName("Webhook: another CoC's subscription receives nothing from this CoC")
    void webhookStaysInsideTheCoc() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        Tenant other = authHelper.setupSecondaryTenant("event-other-" + suffix);
        subscribe(jsonHeaders(user(other, "other-admin", suffix, "COC_ADMIN", true)), "/other");
        subscribe(admin, "/own");

        reportBeds(ordinary, 4);

        waitForWebhook("/own", ordinary);
        assertThat(received("/other")).isEmpty();
    }

    @Test
    @DisplayName("Webhook: a hold at an ordinary shelter is still sent")
    void webhookStillSendsOrdinaryHolds() {
        subscribe(admin, "/holds", "reservation.created");
        reportBeds(ordinary, 4);

        ResponseEntity<String> hold = restTemplate.exchange("/api/v1/reservations", HttpMethod.POST,
                new HttpEntity<>("""
                        {"shelterId": "%s", "populationType": "SINGLE_ADULT"}
                        """.formatted(ordinary.id()), jsonHeaders(workerWithoutDv)), String.class);
        assertThat(hold.getStatusCode()).as(hold.getBody()).isEqualTo(HttpStatus.CREATED);

        await().atMost(Duration.ofSeconds(10)).until(() -> received("/holds").contains(ordinary.id()));
    }

    @Test
    @DisplayName("An event about a shelter is hidden unless it says the shelter is not a DV shelter")
    void unmarkedEventsAreHidden() {
        String id = UUID.randomUUID().toString();
        assertThat(hidden("availability.updated", Map.of("shelter_id", id))).isTrue();
        assertThat(hidden("availability.updated", Map.of("shelter_id", id, "dv_shelter", true))).isTrue();
        assertThat(hidden("availability.updated", Map.of("shelter_id", id, "dv_shelter", false))).isFalse();
        assertThat(hidden("dv-referral.expired", Map.of())).isTrue();
        assertThat(hidden("referral.claimed", Map.of("dv_shelter", false))).isTrue();
        assertThat(hidden("surge.activated", Map.of("reason", "cold"))).isFalse();
    }

    // ---------------------------------------------------------------- helpers

    private void publish(String type, Map<String, Object> payload) {
        eventBus.publish(new DomainEvent(type, tenant.getId(), payload));
    }

    private static boolean hidden(String type, Map<String, Object> payload) {
        return new DomainEvent(type, UUID.randomUUID(), payload).requiresDvAccess();
    }

    private User user(Tenant tenant, String who, String suffix, String role, boolean dvAccess) {
        return authHelper.createUserInTenant(tenant.getId(), who + "-" + suffix + "@test.fabt.org", who,
                new String[]{role}, dvAccess);
    }

    private HttpHeaders jsonHeaders(User user) {
        HttpHeaders headers = authHelper.headersForUser(user);
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private Shelter createShelter(String name, boolean dvShelter, String population) {
        String body = """
                {"name": "%s", "addressStreet": "1 Test St", "addressCity": "Raleigh", "addressState": "NC",
                 "addressZip": "27601", "dvShelter": %s,
                 "constraints": {"populationTypesServed": ["%s"]},
                 "capacities": [{"populationType": "%s", "bedsTotal": 10}]}
                """.formatted(name, dvShelter, population, population);
        ResponseEntity<Map<String, Object>> response = restTemplate.exchange("/api/v1/shelters", HttpMethod.POST,
                new HttpEntity<>(body, admin), new ParameterizedTypeReference<>() {});
        assertThat(response.getStatusCode()).as("%s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        return new Shelter((String) response.getBody().get("id"), name, population);
    }

    private void reportBeds(Shelter shelter, int occupied) {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/shelters/" + shelter.id() + "/availability",
                HttpMethod.PATCH, new HttpEntity<>("""
                        {"populationType": "%s", "bedsTotal": 10, "bedsOccupied": %d, "bedsOnHold": 0,
                         "acceptingNewGuests": true}
                        """.formatted(shelter.population(), occupied), admin), String.class);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
    }

    private void subscribe(HttpHeaders headers, String path) {
        subscribe(headers, path, "availability.updated");
    }

    private void subscribe(HttpHeaders headers, String path, String eventType) {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/subscriptions", HttpMethod.POST,
                new HttpEntity<>("""
                        {"eventType": "%s", "filter": {},
                         "callbackUrl": "http://localhost:%d%s", "callbackSecret": "test-secret"}
                        """.formatted(eventType, receiver.port(), path), headers), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
    }

    /** Opens the live stream and returns the lines as they arrive, once the server has said "connected". */
    private List<String> listen(User user, String lastEventId) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + "/api/v1/notifications/stream"))
                .header("Authorization", "Bearer " + authHelper.getJwtService().generateAccessToken(user))
                .header("Accept", "text/event-stream");
        if (lastEventId != null) {
            request.header("Last-Event-ID", lastEventId);
        }
        HttpResponse<Stream<String>> response =
                http.send(request.GET().build(), HttpResponse.BodyHandlers.ofLines());
        assertThat(response.statusCode()).isEqualTo(200);
        List<String> lines = new CopyOnWriteArrayList<>();
        Thread.startVirtualThread(() -> {
            try {
                response.body().forEach(lines::add);
            } catch (RuntimeException closed) {
                // the test ended and closed the stream
            }
        });
        await().atMost(Duration.ofSeconds(5)).until(() -> text(lines).contains("heartbeatInterval"));
        return lines;
    }

    private static String text(List<String> lines) {
        return String.join("\n", lines);
    }

    private static void waitFor(List<String> lines, Shelter shelter) {
        await().atMost(Duration.ofSeconds(10)).until(() -> text(lines).contains(shelter.id()));
    }

    private String received(String path) {
        return String.join("\n", receiver.findAll(postRequestedFor(urlEqualTo(path))).stream()
                .map(LoggedRequest::getBodyAsString).toList());
    }

    /** Webhooks are sent in parallel, so give a wrongly sent one a moment to arrive as well. */
    private void waitForWebhook(String path, Shelter shelter) {
        await().atMost(Duration.ofSeconds(10)).until(() -> received(path).contains(shelter.id()));
        await().pollDelay(Duration.ofSeconds(2)).until(() -> true);
    }
}
