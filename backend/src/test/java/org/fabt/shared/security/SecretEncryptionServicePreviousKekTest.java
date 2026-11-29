package org.fabt.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.mock.env.MockEnvironment;

/**
 * master-kek-dual-key-accept design D5: the legacy decrypt paths (v0 platform-key
 * envelope; v1 envelope with a kid in kid_to_tenant_key) try the current KEK and
 * then, during a rotation window, the previous KEK. Zero prod rows use these
 * paths, but design-a5 D42 keeps them alive, so they must survive a rotation.
 * Pure unit test: no DB, no Spring.
 */
@DisplayName("SecretEncryptionService — legacy paths accept the previous KEK during a window")
class SecretEncryptionServicePreviousKekTest {

    private static final String KEY_A = "s4FgjCrVQONb65lQmfYHyuvC7AL2VnkVufwB9ZihvlA=";   // old (previous)
    private static final String KEY_B = "//////////////////////////////////////////8=";   // new (current)
    private static final UUID TENANT = UUID.fromString("00000000-0000-0000-0000-000000000042");

    private static MockEnvironment dev() {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("dev");
        return env;
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> provider(T value) {
        ObjectProvider<T> p = mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(value);
        return p;
    }

    /** Phase-0 v0 envelope: base64([iv:12][ciphertext][tag:16]) under the raw KEK as AES key. */
    private static String encryptV0(String base64Key, String plaintext) throws Exception {
        byte[] iv = new byte[12];
        new SecureRandom().nextBytes(iv);
        SecretKey k = new SecretKeySpec(Base64.getDecoder().decode(base64Key), "AES");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, k, new GCMParameterSpec(128, iv));
        byte[] ct = c.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(ct, 0, out, iv.length, ct.length);
        return Base64.getEncoder().encodeToString(out);
    }

    /** Legacy v1 envelope: kid in kid_to_tenant_key, DEK = deprecated HKDF purpose key under the KEK. */
    private static String encryptV1LegacyHkdf(String base64Key, UUID kid, UUID tenant, String plaintext) throws Exception {
        KeyDerivationService kds = new KeyDerivationService(new MasterKekProvider(base64Key, dev()));
        @SuppressWarnings("removal")
        SecretKey dek = KeyPurpose.TOTP.deriveKey(kds, tenant);
        byte[] iv = new byte[12];
        new SecureRandom().nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, dek, new GCMParameterSpec(128, iv));
        byte[] ct = c.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        return new EncryptionEnvelope(kid, iv, ct).encode();
    }

    private static SecretEncryptionService service(MasterKekProvider provider, KidRegistryService kids,
                                                   TenantDekService deks, MeterRegistry registry) {
        return new SecretEncryptionService(provider, new KeyDerivationService(provider), kids, deks,
                provider(registry), provider((ApplicationEventPublisher) null));
    }

    @Test
    @DisplayName("v0 row under KEK-A decrypts when A is PREVIOUS and B is current; counter increments")
    void v0RowDecryptsWithPreviousKek() throws Exception {
        String stored = encryptV0(KEY_A, "totp-secret-v0");
        MasterKekProvider window = new MasterKekProvider(KEY_B, KEY_A, "2", dev());
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        SecretEncryptionService svc = service(window, mock(KidRegistryService.class), mock(TenantDekService.class), registry);

        assertThat(svc.decryptForTenant(TENANT, KeyPurpose.TOTP, stored)).isEqualTo("totp-secret-v0");
        assertThat(registry.find("fabt.security.legacy_decrypt_previous_kek.count").tag("path", "v0").counter().count())
                .isEqualTo(1.0);
    }

    @Test
    @DisplayName("v0 row under KEK-A is refused once the window closes (no previous key)")
    void v0RowRefusedAfterWindowCloses() throws Exception {
        String stored = encryptV0(KEY_A, "totp-secret-v0");
        MasterKekProvider closed = new MasterKekProvider(KEY_B, "", "2", dev());
        SecretEncryptionService svc = service(closed, mock(KidRegistryService.class), mock(TenantDekService.class), new SimpleMeterRegistry());

        assertThatThrownBy(() -> svc.decryptForTenant(TENANT, KeyPurpose.TOTP, stored))
                .isInstanceOf(RuntimeException.class);
    }

    @Test
    @DisplayName("legacy v1 HKDF envelope under KEK-A decrypts via the previous-KEK derivation view")
    void legacyV1HkdfRowDecryptsWithPreviousKek() throws Exception {
        UUID kid = UUID.randomUUID();
        String stored = encryptV1LegacyHkdf(KEY_A, kid, TENANT, "totp-secret-legacy");
        MasterKekProvider window = new MasterKekProvider(KEY_B, KEY_A, "2", dev());

        TenantDekService deks = mock(TenantDekService.class);
        when(deks.resolveDek(kid)).thenThrow(new java.util.NoSuchElementException("kid not registered in tenant_dek"));
        KidRegistryService kids = mock(KidRegistryService.class);
        when(kids.resolveKid(kid)).thenReturn(new KidRegistryService.KidResolution(kid, TENANT, 1));
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        SecretEncryptionService svc = service(window, kids, deks, registry);

        assertThat(svc.decryptForTenant(TENANT, KeyPurpose.TOTP, stored)).isEqualTo("totp-secret-legacy");
        assertThat(registry.find("fabt.security.legacy_decrypt_previous_kek.count").tag("path", "v1-legacy-hkdf").counter().count())
                .isEqualTo(1.0);
    }
}
