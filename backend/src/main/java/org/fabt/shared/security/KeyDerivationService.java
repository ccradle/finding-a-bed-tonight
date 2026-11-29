package org.fabt.shared.security;

import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.util.UUID;

import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.stereotype.Service;

/**
 * HKDF-SHA256 derivation of per-tenant data encryption keys (DEKs) and
 * per-tenant JWT signing keys (JWKs) from a single platform master KEK
 * (the same {@code FABT_ENCRYPTION_KEY} env var Phase 0 already validates
 * via {@link SecretEncryptionService}).
 *
 * <p>Per design D2 of multi-tenant-production-readiness:
 * <pre>
 *   derivedKey = HKDF-SHA256(
 *       ikm  = master-KEK bytes,
 *       salt = tenant-UUID bytes (16 bytes),
 *       info = "fabt:v1:&lt;tenant-uuid&gt;:&lt;purpose&gt;",
 *       L    = 32 bytes
 *   )
 * </pre>
 *
 * <p>The {@code v1} version tag in the {@code info} string is intentional:
 * future migrations to a different derivation scheme (e.g., HKDF-SHA384,
 * different salt input) bump the tag, allowing dual-derivation grace
 * windows without disturbing existing ciphertexts.
 *
 * <p>Determinism: same {@code (master-KEK, tenant-UUID, purpose)} always
 * yields the same 32-byte output. This is the core property exploited
 * by Phase A's encryption refactor — DEKs are never persisted; they are
 * recomputed on every encrypt/decrypt call. Loss of a per-tenant DEK is
 * a non-event as long as the master KEK is intact.
 *
 * <p>Separation: changing any of the three inputs produces a different
 * key. Cross-tenant contamination is cryptographically prevented because
 * Tenant A's purpose-{@code "totp"} DEK and Tenant B's purpose-{@code "totp"}
 * DEK derive from different salts.
 *
 * <p>Implementation: RFC 5869 HKDF directly via {@link Mac} HMAC-SHA256.
 * No external crypto library dependency — the algorithm is ~30 lines of
 * standard JDK calls. Avoids supply-chain risk of pulling in BouncyCastle
 * for what is fundamentally a two-step HMAC chain.
 */
@Service
public class KeyDerivationService {

    /** Per RFC 5869 §2.1 — HMAC-SHA256 outputs 32 bytes. */
    private static final int HMAC_SHA256_OUTPUT_LENGTH = 32;

    /** All derived keys are 32 bytes (AES-256 key length / HMAC-SHA256 input). */
    private static final int DERIVED_KEY_LENGTH = 32;

    /** Version tag for the v1 derivation contexts (deprecated DEK purposes, generation-1 kek-wrap). */
    private static final String CONTEXT_VERSION = "v1";

    /**
     * Version tag for the generation-aware contexts introduced by
     * master-kek-dual-key-accept (design D2/D7/D8): {@code jwt-sign} for every
     * generation and {@code kek-wrap} for KEK generation >= 2. The generation
     * is the LAST field so the context stays unambiguous (UUID is fixed-width,
     * purpose strings contain no colon).
     */
    private static final String CONTEXT_VERSION_V2 = "v2";

    private final byte[] masterKekBytes;
    private final MasterKekProvider masterKekProvider;

    /**
     * Reads master KEK bytes from {@link MasterKekProvider}, the single
     * source of truth for {@code FABT_ENCRYPTION_KEY} validation. Per
     * design D17 (A3 design draft) — the previous duplicate validation
     * (prod-fail-fast / non-prod-DEV_KEY-fallback / wrong-length /
     * dev-key-prod-rejection) now lives in one place.
     */
    @org.springframework.beans.factory.annotation.Autowired  // two constructors exist; this is Spring's
    public KeyDerivationService(MasterKekProvider masterKekProvider) {
        this.masterKekBytes = masterKekProvider.getMasterKekBytes();
        this.masterKekProvider = masterKekProvider;
    }

    /** Internal: a derivation view whose IKM is a specific generation's KEK bytes. */
    private KeyDerivationService(byte[] kekBytes, MasterKekProvider masterKekProvider) {
        this.masterKekBytes = kekBytes;
        this.masterKekProvider = masterKekProvider;
    }

    /**
     * A view of this service that derives the deprecated v1 purpose keys
     * ({@code totp}, {@code webhook-secret}, ...) from the PREVIOUS master KEK.
     * Used only by {@code SecretEncryptionService}'s legacy HKDF fallback during
     * a rotation window (design D5): zero prod rows use that path, but design-a5
     * D42 keeps it alive, so it must survive a KEK rotation too.
     *
     * @return empty when no previous key is configured
     */
    java.util.Optional<KeyDerivationService> previousKekView() {
        if (!masterKekProvider.hasPreviousKey()) {
            return java.util.Optional.empty();
        }
        return java.util.Optional.of(new KeyDerivationService(
                masterKekProvider.getKekBytes(masterKekProvider.currentGeneration() - 1), masterKekProvider));
    }

    // -----------------------------------------------------------------
    // Public typed derivation methods — one per canonical purpose.
    //
    // Per Marcus warroom W3: an unbounded String purpose parameter is a
    // footgun (typo "jwt-sigm" silently derives a different deterministic
    // key, breaking the JWT contract). The compiler-enforced typed API
    // forces every call site to pick from a closed set, eliminating typo
    // and made-up-purpose risks at build time.
    //
    // To add a new purpose: add a public deriveXxxKey method here and a
    // matching string constant. ArchUnit Family F (task 13.3, Phase L)
    // will additionally restrict who can extend this class.
    // -----------------------------------------------------------------

    /**
     * Derives the per-tenant JWT signing key (HMAC-SHA256) for a specific
     * {@code tenant_key_material} generation. Context
     * {@code "fabt:v2:<tenant>:jwt-sign:<generation>"} under the CURRENT master
     * KEK, so bumping the generation yields an unrelated key (issue #210) and
     * rotating the KEK invalidates every tenant token (design D6: scheduled
     * forced re-login, no dual-accept for JWTs).
     */
    public SecretKey deriveJwtSigningKey(UUID tenantId, int generation) {
        if (tenantId == null) {
            throw new IllegalArgumentException("tenantId must be non-null");
        }
        if (generation < 1) {
            throw new IllegalArgumentException("generation must be >= 1; got " + generation);
        }
        String context = "fabt:" + CONTEXT_VERSION_V2 + ":" + tenantId + ":jwt-sign:" + generation;
        return deriveWithKek(masterKekBytes, tenantId, context);
    }

    /**
     * Generation-blind per-tenant JWT signing key (v1 context).
     *
     * @deprecated since v0.58.0: every signing/validation path must pass the
     * kid-resolved generation to {@link #deriveJwtSigningKey(UUID, int)}.
     * Retained only until {@code JwtService} and {@code KeyPurpose} migrate
     * in the same change (task 5.x); removed before release.
     */
    @Deprecated(since = "v0.58.0", forRemoval = true)
    public SecretKey deriveJwtSigningKey(UUID tenantId) {
        return deriveKey(tenantId, "jwt-sign");
    }

    /**
     * Derives the per-tenant TOTP shared-secret encryption DEK.
     *
     * @deprecated since v0.51.0 — data encryption now uses random DEKs
     * owned by {@link TenantDekService} to enable real crypto-shred per
     * NIST SP 800-88 Rev 2. This deterministic-HKDF path is retained
     * only for (a) the V74 legacy migration + (b) the
     * {@code CryptoShredGapIntegrationTest} adversary simulation. Phase L
     * cleanup removes it entirely. New data-encryption callers must go
     * through {@code SecretEncryptionService.encryptForTenant}.
     */
    @Deprecated(since = "v0.51.0", forRemoval = true)
    public SecretKey deriveTotpKey(UUID tenantId) {
        return deriveKey(tenantId, "totp");
    }

    /**
     * Derives the per-tenant webhook-callback secret encryption DEK.
     *
     * @deprecated since v0.51.0 — see {@link #deriveTotpKey} javadoc.
     */
    @Deprecated(since = "v0.51.0", forRemoval = true)
    public SecretKey deriveWebhookSecretKey(UUID tenantId) {
        return deriveKey(tenantId, "webhook-secret");
    }

    /**
     * Derives the per-tenant OAuth2 client-secret encryption DEK.
     *
     * @deprecated since v0.51.0 — see {@link #deriveTotpKey} javadoc.
     */
    @Deprecated(since = "v0.51.0", forRemoval = true)
    public SecretKey deriveOauth2ClientSecretKey(UUID tenantId) {
        return deriveKey(tenantId, "oauth2-client-secret");
    }

    /**
     * Derives the per-tenant HMIS API-key encryption DEK.
     *
     * @deprecated since v0.51.0 — see {@link #deriveTotpKey} javadoc.
     */
    @Deprecated(since = "v0.51.0", forRemoval = true)
    public SecretKey deriveHmisApiKey(UUID tenantId) {
        return deriveKey(tenantId, "hmis-api-key");
    }

    /**
     * Derives 32 bytes of HKDF-SHA256 output for the platform JWT signing key
     * (Phase G-4 / issue #141). Unlike per-tenant keys, platform keys are NOT
     * derived on every request — they are derived once at first boot, stored
     * in {@code platform_key_material.key_bytes}, and read back at request
     * time. The derivation is parameterized on the row id so each rotation
     * generation produces an independent key.
     *
     * <p>Per design Decision 3: "HKDF-derived from master KEK (NOT master KEK
     * directly — same defense-in-depth pattern as per-tenant DEKs)." A reader
     * of the table gets the derived bytes, never the master KEK, so a row
     * leak does not collapse to a master-KEK leak.
     *
     * <p>Returns raw bytes (not a {@link SecretKey}) because the caller —
     * {@code PlatformKeyRotationService} — needs to persist them via the
     * {@code platform_key_material_create_first_active} SECURITY DEFINER
     * function, which expects a {@code BYTEA} parameter.
     */
    public byte[] derivePlatformJwtKeyBytes(UUID keyId) {
        if (keyId == null) {
            throw new IllegalArgumentException("keyId must be non-null");
        }
        byte[] salt = uuidToBytes(keyId);
        String context = "fabt:" + CONTEXT_VERSION + ":platform:jwt-sign:" + keyId;
        byte[] info = context.getBytes(StandardCharsets.UTF_8);
        return hkdfSha256(masterKekBytes, salt, info, DERIVED_KEY_LENGTH);
    }

    /**
     * Derives the per-tenant AES-KWP wrapping key used by
     * {@link TenantDekService} to wrap / unwrap random per-tenant DEKs in
     * the {@code tenant_dek} table, for the master-KEK generation that
     * wrapped (or will wrap) the row ({@code tenant_dek.kek_generation}). Per F-6.0 design (design-f6-real-
     * cryptoshred §3 D61), this is the ONLY HKDF-derived key that survives
     * Phase F — all other DEKs become random + wrapped + shreddable.
     *
     * <p><b>Package-private access.</b> The wrapping key is the single most
     * privileged output of this class: anyone who can call this method and
     * read a {@code wrapped_dek} row can recover the plaintext DEK. Access
     * is package-private so the class remains extensible in the
     * {@code shared.security} package while ArchUnit Family F rule 7.8h
     * ({@code CryptoShredArchitectureTest}) pins direct callers to
     * {@link TenantDekService} at build time.
     *
     * <p><b>Reflection is NOT caught by the 7.8h rule</b> (warroom pass-4
     * docs fix, 2026-04-24). ArchUnit's {@code callMethod} inspects
     * bytecode call-sites only; a reflective
     * {@code Method.setAccessible(true)} + {@code invoke} compiles as a
     * call to {@code java.lang.reflect.Method.invoke} in the caller's
     * bytecode, not a direct call to this method. The pilot-scale
     * threat model accepts this gap — FABT runs no third-party code in
     * the backend JVM. Phase L hardening will add a separate rule that
     * scans for {@code setAccessible(true)} targeting
     * {@code KeyDerivationService.class.getDeclaredMethod(...)} if the
     * deployment perimeter widens (e.g., to plugin-based integrations).
     *
     * <p><b>Why HKDF is safe here.</b> The wrapping key alone decrypts
     * nothing; the shred surface is the {@code tenant_dek.wrapped_dek}
     * column. An adversary who recomputes the wrapping key gains nothing
     * without a wrapped-DEK row to unwrap. See §2 threat model.
     */
    SecretKey deriveKekWrappingKey(UUID tenantId, int kekGeneration) {
        if (tenantId == null) {
            throw new IllegalArgumentException("tenantId must be non-null");
        }
        if (kekGeneration < 1) {
            throw new IllegalArgumentException("kekGeneration must be >= 1; got " + kekGeneration);
        }
        // getKekBytes refuses any generation this process does not hold (current,
        // or current-1 while FABT_ENCRYPTION_KEY_PREVIOUS is configured) with the
        // remediation in the message (design D3).
        byte[] kek = masterKekProvider.getKekBytes(kekGeneration);
        if (kekGeneration == 1) {
            // Generation 1 keeps the pre-rotation context so existing wrapped_dek
            // bytes unwrap exactly as before (design D2/D8).
            return deriveWithKek(kek, tenantId, "fabt:" + CONTEXT_VERSION + ":" + tenantId + ":kek-wrap");
        }
        return deriveWithKek(kek, tenantId,
                "fabt:" + CONTEXT_VERSION_V2 + ":" + tenantId + ":kek-wrap:" + kekGeneration);
    }

    /** HKDF-SHA256(ikm=kek, salt=tenant bytes, info=context) -> 32-byte AES key. */
    private static SecretKey deriveWithKek(byte[] kek, UUID tenantId, String context) {
        byte[] salt = uuidToBytes(tenantId);
        byte[] info = context.getBytes(StandardCharsets.UTF_8);
        return new SecretKeySpec(hkdfSha256(kek, salt, info, DERIVED_KEY_LENGTH), "AES");
    }

    /**
     * Derives a 32-byte key for the given tenant + purpose. Private; callers
     * must use the typed {@code deriveXxxKey} methods above so the purpose
     * value is constrained at compile time. Same-input determinism is the
     * core property exploited by the encryption refactor: DEKs are never
     * persisted; they are recomputed on every encrypt/decrypt call.
     *
     * <p>Package-private rather than {@code private} only so the test in
     * the same package can exercise separation-by-purpose against arbitrary
     * purpose strings. Application code outside this package must go
     * through the typed methods above.
     */
    SecretKey deriveKey(UUID tenantId, String purpose) {
        if (tenantId == null) {
            throw new IllegalArgumentException("tenantId must be non-null");
        }
        if (purpose == null || purpose.isBlank()) {
            throw new IllegalArgumentException("purpose must be non-blank");
        }

        byte[] salt = uuidToBytes(tenantId);
        byte[] info = buildContext(tenantId, purpose);
        byte[] derivedBytes = hkdfSha256(masterKekBytes, salt, info, DERIVED_KEY_LENGTH);
        return new SecretKeySpec(derivedBytes, "AES");
    }

    /** Builds the canonical context string {@code "fabt:v1:<tenant-uuid>:<purpose>"}. */
    private static byte[] buildContext(UUID tenantId, String purpose) {
        String context = "fabt:" + CONTEXT_VERSION + ":" + tenantId + ":" + purpose;
        return context.getBytes(StandardCharsets.UTF_8);
    }

    /** Encodes a UUID as its 16-byte canonical big-endian representation. */
    private static byte[] uuidToBytes(UUID uuid) {
        ByteBuffer buf = ByteBuffer.allocate(16);
        buf.putLong(uuid.getMostSignificantBits());
        buf.putLong(uuid.getLeastSignificantBits());
        return buf.array();
    }

    /**
     * RFC 5869 HKDF-SHA256. Two steps:
     * <ol>
     *   <li><b>Extract</b>: PRK = HMAC-SHA256(salt, ikm)</li>
     *   <li><b>Expand</b>: T(N) = HMAC-SHA256(PRK, T(N-1) || info || N)
     *       — chained until L bytes accumulated; T(0) is empty.</li>
     * </ol>
     * Package-private so {@code KeyDerivationServiceKatTest} can validate
     * against RFC 5869 Appendix A test vectors directly without reflection.
     */
    static byte[] hkdfSha256(byte[] ikm, byte[] salt, byte[] info, int outputLength) {
        if (outputLength <= 0 || outputLength > 255 * HMAC_SHA256_OUTPUT_LENGTH) {
            throw new IllegalArgumentException("outputLength out of range: " + outputLength);
        }
        try {
            // Per RFC 5869 §2.2: if salt is not provided, it is set to a
            // string of HashLen (32) zeros. JCE rejects empty-byte SecretKeySpec
            // with "Empty key", so we substitute the spec-mandated default.
            byte[] effectiveSalt = (salt == null || salt.length == 0)
                    ? new byte[HMAC_SHA256_OUTPUT_LENGTH]
                    : salt;

            // Extract — PRK = HMAC-SHA256(salt, ikm)
            Mac extractMac = Mac.getInstance("HmacSHA256");
            extractMac.init(new SecretKeySpec(effectiveSalt, "HmacSHA256"));
            byte[] prk = extractMac.doFinal(ikm);

            // Expand — T(N) = HMAC-SHA256(PRK, T(N-1) || info || byte(N))
            // Chained until L bytes accumulated; T(0) is empty.
            int blocks = (outputLength + HMAC_SHA256_OUTPUT_LENGTH - 1) / HMAC_SHA256_OUTPUT_LENGTH;
            Mac expandMac = Mac.getInstance("HmacSHA256");
            expandMac.init(new SecretKeySpec(prk, "HmacSHA256"));
            byte[] result = new byte[outputLength];
            byte[] previousBlock = new byte[0];
            int written = 0;
            for (int i = 1; i <= blocks; i++) {
                expandMac.reset();
                expandMac.update(previousBlock);
                expandMac.update(info);
                expandMac.update((byte) i);
                previousBlock = expandMac.doFinal();
                int copyLen = Math.min(HMAC_SHA256_OUTPUT_LENGTH, outputLength - written);
                System.arraycopy(previousBlock, 0, result, written, copyLen);
                written += copyLen;
            }
            return result;
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HKDF-SHA256 failed — JDK should ship HmacSHA256", e);
        }
    }
}
