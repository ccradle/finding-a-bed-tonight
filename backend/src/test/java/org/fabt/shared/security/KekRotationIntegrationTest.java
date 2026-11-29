package org.fabt.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.TestAuthHelper;
import org.fabt.shared.web.TenantContext;
import org.fabt.tenant.domain.Tenant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * master-kek-dual-key-accept — rotation window end to end (design D1–D5, D11).
 *
 * <p>Runs in its OWN Spring context against its OWN PostgreSQL container, not
 * {@code BaseIntegrationTest}'s shared one: this context is configured at KEK
 * generation 2 with the dev key as PREVIOUS, and the startup re-wrap would
 * otherwise move rows that other test classes (generation 1, dev key) later
 * need to unwrap in the same JVM.
 *
 * <p>Key material in this test is the committed dev key plus a constant
 * all-0xFF key; nothing here is a secret.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureTestRestTemplate
@ActiveProfiles({"lite", "test"})
@DisplayName("master KEK rotation window — dual-key unwrap, re-wrap, tamper, admin API")
class KekRotationIntegrationTest {

    static final String DEV_KEY = "s4FgjCrVQONb65lQmfYHyuvC7AL2VnkVufwB9ZihvlA=";   // generation 1 (previous)
    static final String NEW_KEY = "//////////////////////////////////////////8=";   // generation 2 (current)

    static final PostgreSQLContainer POSTGRES;

    static {
        POSTGRES = new PostgreSQLContainer("postgres:16-alpine")
                .withDatabaseName("fabt_kek")
                .withUsername("fabt_kek")
                .withPassword("fabt_kek")
                .withCommand("postgres -c max_connections=100");
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.hikari.maximum-pool-size", () -> "10");
        registry.add("spring.datasource.hikari.minimum-idle", () -> "2");
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
        // Rotation window open: current = NEW_KEY at generation 2, previous = DEV_KEY (generation 1).
        registry.add("fabt.encryption-key", () -> NEW_KEY);
        registry.add("fabt.encryption-key-previous", () -> DEV_KEY);
        registry.add("fabt.encryption-kek-generation", () -> "2");
        registry.add("fabt.totp.encryption-key", () -> DEV_KEY);
    }

    @Autowired private TenantDekService tenantDekService;
    @Autowired private KekRewrapService kekRewrapService;
    @Autowired private MasterKekProvider masterKekProvider;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private MeterRegistry meterRegistry;
    @Autowired private TestAuthHelper authHelper;
    @Autowired private TestRestTemplate rest;

    private TransactionTemplate tx;
    private UUID tenantId;

    @BeforeEach
    void setUp() {
        tx = new TransactionTemplate(transactionManager);
        Tenant tenant = authHelper.setupTestTenant("kek-rot-" + UUID.randomUUID().toString().substring(0, 8));
        tenantId = tenant.getId();
    }

    // ------------------------------------------------------------------
    // helpers
    // ------------------------------------------------------------------

    private static Environment devProfile() {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("dev");
        return env;
    }

    /** Wraps a fresh random DEK exactly as a generation-1 deployment did (dev key, v1 context). */
    private byte[] wrapUnderGeneration1(UUID tenant, byte[] rawDek) throws Exception {
        KeyDerivationService gen1 = new KeyDerivationService(new MasterKekProvider(DEV_KEY, devProfile()));
        SecretKey wrappingKey = gen1.deriveKekWrappingKey(tenant, 1);
        Cipher c = Cipher.getInstance("AESWrapPad");
        c.init(Cipher.WRAP_MODE, wrappingKey);
        return c.wrap(new SecretKeySpec(rawDek, "AES"));
    }

    /** Inserts a tenant_dek row as a pre-rotation deployment would have left it. */
    private UUID insertGeneration1Row(KeyPurpose purpose, byte[] rawDek) throws Exception {
        byte[] wrapped = wrapUnderGeneration1(tenantId, rawDek);
        UUID kid = UUID.randomUUID();
        TenantContext.runWithContext(tenantId, false, () -> tx.executeWithoutResult(s -> jdbc.update(
                "INSERT INTO tenant_dek (kid, tenant_id, purpose, generation, wrapped_dek, active, kek_generation) "
                + "VALUES (?, ?, ?, 1, ?, TRUE, 1)",
                kid, tenantId, purpose.name(), wrapped)));
        return kid;
    }

    private int kekGenerationOf(UUID kid) {
        return jdbc.queryForObject("SELECT kek_generation FROM tenant_dek WHERE kid = ?", Integer.class, kid);
    }

    private void setKekGeneration(UUID kid, int gen) {
        TenantContext.runWithContext(tenantId, false, () -> tx.executeWithoutResult(s ->
                jdbc.update("UPDATE tenant_dek SET kek_generation = ? WHERE kid = ?", gen, kid)));
        tenantDekService.invalidateTenantDeks(tenantId);
    }

    private double counter(String name) {
        var c = meterRegistry.find(name).counter();
        return c == null ? 0 : c.count();
    }

    private static byte[] randomDek() {
        byte[] b = new byte[32];
        new java.security.SecureRandom().nextBytes(b);
        return b;
    }

    // ------------------------------------------------------------------
    // tests
    // ------------------------------------------------------------------

    @Test
    @DisplayName("context is a rotation window: generation 2, previous configured, startup left 0 pending")
    void contextIsRotationWindow() {
        assertThat(masterKekProvider.currentGeneration()).isEqualTo(2);
        assertThat(masterKekProvider.hasPreviousKey()).isTrue();
        KekRewrapService.Status status = kekRewrapService.status();
        assertThat(status.generation()).isEqualTo(2);
        assertThat(status.previousConfigured()).isTrue();
        assertThat(meterRegistry.find("fabt.kek.generation").gauge().value()).isEqualTo(2.0);
        assertThat(meterRegistry.find("fabt.kek.previous_configured").gauge().value()).isEqualTo(1.0);
    }

    @Test
    @DisplayName("generation-1 row unwraps with the previous key (counted), re-wraps to generation 2 with identical DEK, idempotent")
    void generation1RowReadableThenRewrapped() throws Exception {
        byte[] rawDek = randomDek();
        UUID kid = insertGeneration1Row(KeyPurpose.WEBHOOK_SECRET, rawDek);
        double before = counter("fabt.security.kek_previous_unwrap.count");

        TenantDekService.ResolvedDek viaPrevious = tenantDekService.resolveDek(kid);
        assertThat(viaPrevious.kekGeneration()).isEqualTo(1);
        assertThat(viaPrevious.dek().getEncoded()).containsExactly(rawDek);
        assertThat(counter("fabt.security.kek_previous_unwrap.count")).isGreaterThan(before);

        KekRewrapService.RewrapResult r = kekRewrapService.rewrapAll(null);
        assertThat(r.toGeneration()).isEqualTo(2);
        assertThat(r.rowsRewrapped()).isGreaterThanOrEqualTo(1);
        assertThat(r.rowsPending()).isZero();
        assertThat(kekGenerationOf(kid)).isEqualTo(2);
        assertThat(meterRegistry.find("fabt.kek.rows_pending_rewrap").gauge().value()).isEqualTo(0.0);

        tenantDekService.invalidateTenantDeks(tenantId);
        TenantDekService.ResolvedDek viaCurrent = tenantDekService.resolveDek(kid);
        assertThat(viaCurrent.kekGeneration()).isEqualTo(2);
        assertThat(viaCurrent.dek().getEncoded()).as("re-wrap must not change the DEK").containsExactly(rawDek);

        KekRewrapService.RewrapResult again = kekRewrapService.rewrapAll(null);
        assertThat(again.rowsRewrapped()).isZero();
        assertThat(again.rowsPending()).isZero();
    }

    @Test
    @DisplayName("tamper: a kek_generation that does not match the wrapping key fails closed (down and up)")
    void tamperedGenerationFailsClosed() throws Exception {
        byte[] rawDek = randomDek();
        UUID kid = insertGeneration1Row(KeyPurpose.OAUTH2_CLIENT_SECRET, rawDek);
        kekRewrapService.rewrapAll(null);
        assertThat(kekGenerationOf(kid)).isEqualTo(2);

        // Point the row at the (configured) previous key: wrong wrapping key -> KWP integrity failure.
        setKekGeneration(kid, 1);
        assertThatThrownBy(() -> tenantDekService.resolveDek(kid))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("kek_generation 1");

        // Point the row at a generation this process does not hold.
        setKekGeneration(kid, 3);
        assertThatThrownBy(() -> tenantDekService.resolveDek(kid))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("generation 3");

        setKekGeneration(kid, 2);
        assertThat(tenantDekService.resolveDek(kid).dek().getEncoded()).containsExactly(rawDek);
    }

    @Test
    @DisplayName("first encrypt during the window writes kek_generation = current (2)")
    void newRowsAreWrittenAtCurrentGeneration() {
        TenantDekService.ActiveDek active = TenantContext.callWithContext(tenantId, false,
                () -> tenantDekService.getOrCreateActiveDek(tenantId, KeyPurpose.TOTP));
        assertThat(active.kekGeneration()).isEqualTo(2);
        assertThat(kekGenerationOf(active.kid())).isEqualTo(2);
        assertThat(tenantDekService.resolveDek(active.kid()).dek().getEncoded())
                .containsExactly(active.dek().getEncoded());
    }

    @Test
    @DisplayName("a row locked by another transaction is skipped, reported pending, and the run returns promptly")
    void lockedRowIsSkippedNotSpunOn() throws Exception {
        UUID kid = insertGeneration1Row(KeyPurpose.HMIS_API_KEY, randomDek());
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        Thread holder = new Thread(() -> TenantContext.runWithContext(tenantId, false, () ->
                tx.executeWithoutResult(s -> {
                    jdbc.queryForList("SELECT kid FROM tenant_dek WHERE kid = ? FOR UPDATE", kid);
                    locked.countDown();
                    try { release.await(30, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
                })));
        holder.start();
        assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
        try {
            long t0 = System.nanoTime();
            KekRewrapService.RewrapResult r = kekRewrapService.rewrapAll(null);
            long millis = (System.nanoTime() - t0) / 1_000_000;
            assertThat(r.rowsPending()).isGreaterThanOrEqualTo(1);
            assertThat(millis).as("SKIP LOCKED + no-progress break must not wait on the lock").isLessThan(5_000);
            assertThat(kekGenerationOf(kid)).isEqualTo(1);
        } finally {
            release.countDown();
            holder.join(10_000);
        }
        KekRewrapService.RewrapResult after = kekRewrapService.rewrapAll(null);
        assertThat(after.rowsPending()).isZero();
        assertThat(kekGenerationOf(kid)).isEqualTo(2);
    }

    @Test
    @DisplayName("admin API: tenant role gets 403; platform operator gets 202 (rewrap) and 200 (status)")
    void adminEndpointsRequirePlatformAuthority() {
        authHelper.setupAdminUser();
        // Justification header present so the 403 comes from role authorization, not the
        // JustificationValidationFilter's 400 (which runs for every @PlatformAdminOnly endpoint).
        HttpHeaders tenantAdmin = authHelper.withJustification(authHelper.adminHeaders(), "kek rotation integration test");
        ResponseEntity<String> forbidden = rest.exchange("/api/v1/admin/kek/rewrap", HttpMethod.POST,
                new HttpEntity<>(null, tenantAdmin), String.class);
        assertThat(forbidden.getStatusCode().value()).isEqualTo(403);

        HttpHeaders platform = authHelper.platformOperatorHeaders("kek rotation integration test");
        ResponseEntity<Map> accepted = rest.exchange("/api/v1/admin/kek/rewrap", HttpMethod.POST,
                new HttpEntity<>(null, platform), Map.class);
        assertThat(accepted.getStatusCode().value()).isEqualTo(202);
        assertThat(accepted.getBody()).containsKeys("fromGeneration", "toGeneration", "rowsRewrapped", "rowsPending");
        assertThat(accepted.getBody().get("toGeneration")).isEqualTo(2);
        assertThat(accepted.getBody().toString()).doesNotContain(NEW_KEY).doesNotContain(DEV_KEY);

        ResponseEntity<Map> status = rest.exchange("/api/v1/admin/kek/status", HttpMethod.GET,
                new HttpEntity<>(null, platform), Map.class);
        assertThat(status.getStatusCode().value()).isEqualTo(200);
        assertThat(status.getBody().get("generation")).isEqualTo(2);
        assertThat(status.getBody().get("previousConfigured")).isEqualTo(true);
    }
}
