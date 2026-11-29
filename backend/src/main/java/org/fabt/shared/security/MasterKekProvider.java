package org.fabt.shared.security;

import java.util.Base64;
import java.util.Optional;
import java.util.Set;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * Single source of truth for the master-KEK environment contract:
 * {@code FABT_ENCRYPTION_KEY} (current key), {@code FABT_ENCRYPTION_KEK_GENERATION}
 * (integer generation of the current key, default 1) and
 * {@code FABT_ENCRYPTION_KEY_PREVIOUS} (optional key of generation
 * {@code current - 1}, present only during a rotation window).
 * Both {@link SecretEncryptionService} (Phase 0 platform-key encryption) and
 * {@link KeyDerivationService} (HKDF-derived per-tenant keys) consume this
 * provider so the validation rules — prod-fail-fast, non-prod DEV_KEY
 * fallback, dev-key-prod-rejection, length check, generation / previous-key
 * consistency — live in exactly one place.
 *
 * <p>Per design D17 of multi-tenant-production-readiness Checkpoint A3:
 * extracting this provider eliminates the duplicate validation that
 * Phase 0 + Phase A2 each carried independently. A future change to
 * (say) the key length, the dev key, or the prod-rejection rule
 * propagates everywhere via the single bean.
 *
 * <p><b>Rotation model (master-kek-dual-key-accept D1/D3).</b> At most two
 * keys are ever live: the current generation and, while
 * {@code FABT_ENCRYPTION_KEY_PREVIOUS} is configured, generation
 * {@code current - 1}. Consumers ask for key bytes <em>by generation</em>
 * via {@link #getKekBytes(int)}; any other generation is refused with a
 * message naming the remediation. The previous key is a time-boxed
 * configuration state: startup logs a WARN while it is set, a gauge exposes
 * it, and the {@code FabtKekPreviousKeyLingering} rule alerts after 72 h.
 *
 * <p><b>Visibility contract (E1):</b>
 * <ul>
 *   <li>{@link #getPlatformKey()} / {@link #getPreviousPlatformKey()} — public.
 *       Return a {@link SecretKey} suitable for AES-GCM init; raw bytes never
 *       escape this class. Safe surface for backward-compat v0 ciphertext
 *       decryption ({@link CiphertextV0Decoder}).</li>
 *   <li>{@link #getMasterKekBytes()} / {@link #getKekBytes(int)} — package-private.
 *       Only callable from inside {@code org.fabt.shared.security}; in practice
 *       only {@link KeyDerivationService} calls them (HKDF needs raw bytes for
 *       the HMAC-SHA256 extract step). ArchUnit Family A rule A3.2
 *       ({@code MasterKekProviderArchitectureTest}) prevents extra-package callers.</li>
 * </ul>
 *
 * <p>Memory hygiene: returns a defensive {@link byte[]#clone()} per call
 * so a downstream zeroize won't disturb the canonical copy. The canonical
 * copy lives in heap until JVM exit; kernel-keyring + zeroize-on-finalize
 * discipline is regulated-tier territory (design D3) and out of scope here.
 *
 * <p><b>Never log key material.</b> Every message below names variables and
 * generations only.
 */
@Component
public class MasterKekProvider {

    private static final Logger log = LoggerFactory.getLogger(MasterKekProvider.class);

    /**
     * The dev-start.sh key — committed to the public repo. MUST be rejected
     * in the prod profile. Available as a fallback in non-prod profiles so
     * dev / CI continue to function without env-var churn.
     */
    static final String DEV_KEY = "s4FgjCrVQONb65lQmfYHyuvC7AL2VnkVufwB9ZihvlA=";

    /** All derived keys + the platform key are 256-bit AES. */
    private static final int KEY_LENGTH_BYTES = 32;

    static final String GENERATE_HINT = "Generate with: openssl rand -base64 32";

    private final byte[] keyBytes;
    private final byte[] previousKeyBytes;   // null when no previous key is configured
    private final int generation;

    /**
     * Single-key constructor (generation 1, no previous key). Kept for the
     * pre-rotation call sites and unit tests; Spring uses the full
     * constructor below.
     */
    public MasterKekProvider(String base64Key, Environment environment) {
        this(base64Key, null, "1", environment);
    }

    @Autowired
    public MasterKekProvider(
            @Value("${fabt.encryption-key:${fabt.totp.encryption-key:}}") String base64Key,
            @Value("${fabt.encryption-key-previous:}") String base64PreviousKey,
            @Value("${fabt.encryption-kek-generation:1}") String generationText,
            Environment environment) {
        Set<String> profiles = Set.of(environment.getActiveProfiles());
        boolean prodProfile = profiles.contains("prod");

        // ---- current key (unchanged rules) ---------------------------------
        if (base64Key == null || base64Key.isBlank()) {
            if (prodProfile) {
                throw new IllegalStateException(
                        "FABT_ENCRYPTION_KEY is required in the prod profile. "
                        + GENERATE_HINT + ". "
                        + "Phase 0 of multi-tenant-production-readiness made credential encryption mandatory.");
            }
            log.warn("FABT_ENCRYPTION_KEY not set in a non-prod profile — falling back to the committed dev key. "
                    + "Do not deploy with this configuration.");
            base64Key = DEV_KEY;
        }
        if (DEV_KEY.equals(base64Key) && prodProfile) {
            throw new IllegalStateException(
                    "FABT_ENCRYPTION_KEY must not use the dev-start.sh key in production. "
                    + "Generate a unique key with: openssl rand -base64 32");
        }
        this.keyBytes = decode32("FABT_ENCRYPTION_KEY", base64Key);

        // ---- generation ------------------------------------------------------
        // Blank == absent == generation 1. Compose renders `${FABT_ENCRYPTION_KEK_GENERATION}` as an
        // EMPTY string when the variable is mapped but not set in .env.prod, and Spring then hands
        // "" to @Value instead of the `:1` default — so blank must mean 1, not a parse failure.
        int gen;
        try {
            String g = generationText == null ? "" : generationText.trim();
            gen = g.isEmpty() ? 1 : Integer.parseInt(g);
        } catch (NumberFormatException e) {
            throw new IllegalStateException(
                    "FABT_ENCRYPTION_KEK_GENERATION must be an integer >= 1 (default 1).", e);
        }
        if (gen < 1) {
            throw new IllegalStateException(
                    "FABT_ENCRYPTION_KEK_GENERATION must be an integer >= 1 (default 1); got " + gen + ".");
        }
        this.generation = gen;

        // ---- previous key (rotation window) ----------------------------------
        if (base64PreviousKey == null || base64PreviousKey.isBlank()) {
            this.previousKeyBytes = null;
        } else {
            if (gen == 1) {
                throw new IllegalStateException(
                        "FABT_ENCRYPTION_KEY_PREVIOUS is set but FABT_ENCRYPTION_KEK_GENERATION is 1: "
                        + "there is no generation 0. Set the generation to the new key's generation "
                        + "(previous generation + 1) or unset the previous key.");
            }
            if (DEV_KEY.equals(base64PreviousKey) && prodProfile) {
                throw new IllegalStateException(
                        "FABT_ENCRYPTION_KEY_PREVIOUS must not be the dev-start.sh key in production.");
            }
            byte[] prev = decode32("FABT_ENCRYPTION_KEY_PREVIOUS", base64PreviousKey);
            if (java.security.MessageDigest.isEqual(prev, this.keyBytes)) {
                throw new IllegalStateException(
                        "FABT_ENCRYPTION_KEY_PREVIOUS equals FABT_ENCRYPTION_KEY. The previous key must be the "
                        + "key of generation " + (gen - 1) + " and the current key a fresh value. " + GENERATE_HINT + ".");
            }
            this.previousKeyBytes = prev;
            log.warn("MASTER_KEK_ROTATION_WINDOW_OPEN: FABT_ENCRYPTION_KEY_PREVIOUS is configured (current generation {}, "
                    + "previous generation {}). Rows wrapped under the previous generation unwrap until the re-wrap "
                    + "completes; watch fabt_kek_rows_pending_rewrap and remove the previous key within 72 h "
                    + "(FabtKekPreviousKeyLingering).", gen, gen - 1);
        }
    }

    private static byte[] decode32(String varName, String base64) {
        byte[] decoded;
        try {
            decoded = Base64.getDecoder().decode(base64.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException(varName + " is not valid base64. " + GENERATE_HINT + ".", e);
        }
        if (decoded.length != KEY_LENGTH_BYTES) {
            throw new IllegalArgumentException(
                    varName + " must be 32 bytes (256 bits). Got: " + decoded.length);
        }
        return decoded;
    }

    /** Generation of the current key ({@code FABT_ENCRYPTION_KEK_GENERATION}, default 1). */
    public int currentGeneration() {
        return generation;
    }

    /** True while {@code FABT_ENCRYPTION_KEY_PREVIOUS} is configured (rotation window open). */
    public boolean hasPreviousKey() {
        return previousKeyBytes != null;
    }

    /**
     * Returns a {@link SecretKey} bound to the current master KEK bytes,
     * suitable for AES-256-GCM cipher init. Safe public surface — raw bytes
     * never escape this class through this method.
     */
    public SecretKey getPlatformKey() {
        return new SecretKeySpec(keyBytes, "AES");
    }

    /**
     * The previous generation's key as a {@link SecretKey}, present only
     * during a rotation window. Used by the legacy v0 decrypt fallback
     * (design D5).
     */
    public Optional<SecretKey> getPreviousPlatformKey() {
        return previousKeyBytes == null
                ? Optional.empty()
                : Optional.of(new SecretKeySpec(previousKeyBytes, "AES"));
    }

    /**
     * Package-private accessor for the raw <em>current</em> master KEK bytes.
     * Only {@link KeyDerivationService}'s HKDF-Extract step calls this. An
     * ArchUnit Family A rule (A3.2) prevents extra-package callers.
     *
     * <p>Returns a defensive clone — callers that zeroize the array don't
     * disturb the canonical copy.
     */
    byte[] getMasterKekBytes() {
        return keyBytes.clone();
    }

    /**
     * Package-private accessor for the raw KEK bytes of a specific generation.
     * Accepts exactly the current generation and, while a previous key is
     * configured, {@code current - 1}. Anything else is refused: the caller
     * (a {@code tenant_dek} row's {@code kek_generation}) names a key this
     * process does not hold.
     *
     * @throws IllegalStateException with the remediation in the message
     */
    byte[] getKekBytes(int requestedGeneration) {
        if (requestedGeneration == generation) {
            return keyBytes.clone();
        }
        if (requestedGeneration == generation - 1) {
            if (previousKeyBytes == null) {
                throw new IllegalStateException(
                        "Key material wrapped under KEK generation " + requestedGeneration
                        + " but FABT_ENCRYPTION_KEY_PREVIOUS is not configured (current generation "
                        + generation + "). Run the KEK re-wrap (POST /api/v1/admin/kek/rewrap) with the "
                        + "previous key configured, or restore the previous key.");
            }
            return previousKeyBytes.clone();
        }
        throw new IllegalStateException(
                "Key material wrapped under KEK generation " + requestedGeneration
                + " cannot be unwrapped: this process holds generation " + generation
                + (previousKeyBytes != null ? " and " + (generation - 1) : "")
                + " only. Restore from the pre-rotation snapshot (rotate-master-kek.md).");
    }
}
