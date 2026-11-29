package org.fabt.shared.security;

import javax.crypto.SecretKey;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.env.Environment;
import org.springframework.mock.env.MockEnvironment;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Unit tests for {@link MasterKekProvider} — the single source of truth for
 * {@code FABT_ENCRYPTION_KEY} validation. These were originally
 * {@code SecretEncryptionServiceConstructorTest} (Phase 0 C2 hardening
 * tests) and migrated here in Checkpoint A3 D17 when the validation logic
 * extracted out of {@link SecretEncryptionService}.
 *
 * <p>Pure constructor logic — no Spring context. Uses {@link MockEnvironment}
 * to vary active profiles.
 */
@DisplayName("MasterKekProvider — FABT_ENCRYPTION_KEY validation (D17, ex-C2)")
class MasterKekProviderTest {

    private static final String DEV_KEY = "s4FgjCrVQONb65lQmfYHyuvC7AL2VnkVufwB9ZihvlA=";
    private static final String REAL_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

    private Environment profile(String... active) {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles(active);
        return env;
    }

    @Test
    @DisplayName("prod profile + no key → throws IllegalStateException")
    void prodWithoutKeyThrows() {
        Environment prod = profile("prod");
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(null, prod));
        assertTrue(ex.getMessage().contains("required in the prod profile"),
                "error must explain the prod requirement; was: " + ex.getMessage());
    }

    @Test
    @DisplayName("prod profile + blank key → throws IllegalStateException")
    void prodWithBlankKeyThrows() {
        Environment prod = profile("prod");
        assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider("   ", prod));
    }

    @Test
    @DisplayName("prod profile + dev key → throws (existing protection)")
    void prodWithDevKeyThrows() {
        Environment prod = profile("prod");
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(DEV_KEY, prod));
        assertTrue(ex.getMessage().contains("must not use the dev-start.sh key"),
                "error must mention the dev-key block; was: " + ex.getMessage());
    }

    @Test
    @DisplayName("prod profile + real 32-byte key → constructed, both accessors work")
    void prodWithRealKeyWorks() {
        Environment prod = profile("prod");
        MasterKekProvider provider = new MasterKekProvider(REAL_KEY, prod);
        SecretKey platformKey = provider.getPlatformKey();
        assertNotNull(platformKey);
        assertEquals(32, platformKey.getEncoded().length);
        assertEquals("AES", platformKey.getAlgorithm());
        assertEquals(32, provider.getMasterKekBytes().length);
    }

    @Test
    @DisplayName("non-prod profile + no key → falls back to DEV_KEY")
    void nonProdWithoutKeyFallsBackToDevKey() {
        Environment dev = profile("dev");
        MasterKekProvider provider = new MasterKekProvider(null, dev);
        assertNotNull(provider.getPlatformKey());
    }

    @Test
    @DisplayName("test profile + no key → falls back to DEV_KEY (CI / Testcontainers path)")
    void testProfileWithoutKeyFallsBackToDevKey() {
        Environment test = profile("test", "lite");
        MasterKekProvider provider = new MasterKekProvider(null, test);
        assertNotNull(provider.getPlatformKey());
    }

    @Test
    @DisplayName("non-prod profile + dev key explicit → accepted")
    void nonProdWithDevKeyExplicitWorks() {
        Environment dev = profile("dev");
        MasterKekProvider provider = new MasterKekProvider(DEV_KEY, dev);
        assertNotNull(provider.getPlatformKey());
    }

    @Test
    @DisplayName("any profile + key with wrong byte length → IllegalArgumentException")
    void wrongLengthKeyThrows() {
        // 16 bytes, not 32
        String shortKey = java.util.Base64.getEncoder().encodeToString(new byte[16]);
        Environment dev = profile("dev");
        assertThrows(IllegalArgumentException.class,
                () -> new MasterKekProvider(shortKey, dev));
    }

    @Test
    @DisplayName("no profiles active + no key → falls back to DEV_KEY (default-profile case)")
    void noProfileWithoutKeyFallsBackToDevKey() {
        Environment empty = profile();
        MasterKekProvider provider = new MasterKekProvider(null, empty);
        assertNotNull(provider.getPlatformKey());
    }

    @Test
    @DisplayName("getMasterKekBytes returns a defensive clone — caller mutation does not affect provider state")
    void getMasterKekBytesReturnsDefensiveClone() {
        MasterKekProvider provider = new MasterKekProvider(REAL_KEY, profile("dev"));
        byte[] firstCall = provider.getMasterKekBytes();
        byte[] secondCall = provider.getMasterKekBytes();
        assertNotSame(firstCall, secondCall, "each call must return a fresh array");
        // Mutate the first copy
        java.util.Arrays.fill(firstCall, (byte) 0);
        // Provider's internal state must be intact — verified via second-call equality with a fresh derivation
        byte[] thirdCall = provider.getMasterKekBytes();
        assertEquals(java.util.Arrays.toString(secondCall), java.util.Arrays.toString(thirdCall),
                "mutating the returned array must not affect the canonical copy");
    }

    // ---- master-kek-dual-key-accept: generation + previous-key contract (D1, D9) ----

    private static final String OTHER_KEY = "//////////////////////////////////////////8="; // 32 x 0xFF

    @Test
    @DisplayName("defaults: no generation, no previous → generation 1, hasPreviousKey false")
    void defaultsAreGenerationOneWithoutPrevious() {
        MasterKekProvider p = new MasterKekProvider(REAL_KEY, "", "1", profile("dev"));
        assertEquals(1, p.currentGeneration());
        assertTrue(!p.hasPreviousKey());
        assertTrue(p.getPreviousPlatformKey().isEmpty());
        assertNotNull(p.getKekBytes(1));
    }

    @Test
    @DisplayName("generation must parse as an integer")
    void generationMustBeInteger() {
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(REAL_KEY, "", "two", profile("dev")));
        assertTrue(ex.getMessage().contains("FABT_ENCRYPTION_KEK_GENERATION"));
    }

    @Test
    @DisplayName("generation 0 is rejected")
    void generationZeroRejected() {
        assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(REAL_KEY, "", "0", profile("dev")));
    }

    @Test
    @DisplayName("previous key with generation 1 → there is no generation 0")
    void previousWithGenerationOneRejected() {
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(REAL_KEY, OTHER_KEY, "1", profile("dev")));
        assertTrue(ex.getMessage().contains("no generation 0"));
    }

    @Test
    @DisplayName("previous key equal to current key is rejected, message names both variables + hint")
    void previousEqualToCurrentRejected() {
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(REAL_KEY, REAL_KEY, "2", profile("dev")));
        assertTrue(ex.getMessage().contains("FABT_ENCRYPTION_KEY_PREVIOUS"));
        assertTrue(ex.getMessage().contains("openssl rand -base64 32"));
        assertTrue(!ex.getMessage().contains(REAL_KEY), "message must not echo key material");
    }

    @Test
    @DisplayName("previous key must be 32 bytes")
    void previousKeyWrongLengthRejected() {
        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
                () -> new MasterKekProvider(REAL_KEY, "c2hvcnQ=", "2", profile("dev")));
        assertTrue(ex.getMessage().contains("FABT_ENCRYPTION_KEY_PREVIOUS"));
    }

    @Test
    @DisplayName("prod: dev key as previous key is rejected")
    void prodDevKeyAsPreviousRejected() {
        assertThrows(IllegalStateException.class,
                () -> new MasterKekProvider(REAL_KEY, DEV_KEY, "2", profile("prod")));
    }

    @Test
    @DisplayName("rotation window: generation 2 with previous → both generations resolvable, others refused")
    void rotationWindowResolvesBothGenerations() {
        MasterKekProvider p = new MasterKekProvider(OTHER_KEY, REAL_KEY, "2", profile("dev"));
        assertEquals(2, p.currentGeneration());
        assertTrue(p.hasPreviousKey());
        assertTrue(p.getPreviousPlatformKey().isPresent());
        assertEquals(java.util.Arrays.toString(p.getMasterKekBytes()), java.util.Arrays.toString(p.getKekBytes(2)));
        assertNotNull(p.getKekBytes(1));
        assertTrue(!java.util.Arrays.equals(p.getKekBytes(1), p.getKekBytes(2)));
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> p.getKekBytes(3));
        assertTrue(ex.getMessage().contains("snapshot"));
    }

    @Test
    @DisplayName("previous generation requested with no previous key → remediation names the re-wrap")
    void previousGenerationWithoutPreviousKeyNamesRemediation() {
        MasterKekProvider p = new MasterKekProvider(OTHER_KEY, "", "2", profile("dev"));
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> p.getKekBytes(1));
        assertTrue(ex.getMessage().contains("FABT_ENCRYPTION_KEY_PREVIOUS"));
        assertTrue(ex.getMessage().contains("rewrap"));
    }

    @Test
    @DisplayName("blank generation (compose-rendered empty var) and blank previous key mean generation 1, no window")
    void blankGenerationMeansOne() {
        MasterKekProvider p = new MasterKekProvider(REAL_KEY, "", "", profile("prod"));
        assertEquals(1, p.currentGeneration());
        assertTrue(!p.hasPreviousKey());
        MasterKekProvider q = new MasterKekProvider(REAL_KEY, "   ", "  ", profile("prod"));
        assertEquals(1, q.currentGeneration());
    }
}
