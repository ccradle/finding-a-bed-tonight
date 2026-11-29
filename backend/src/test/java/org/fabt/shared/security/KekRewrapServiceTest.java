package org.fabt.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.audit.DetachedAuditPersister;
import org.fabt.shared.web.TenantContext;
import org.mockito.ArgumentCaptor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import tools.jackson.databind.ObjectMapper;

/**
 * Unit coverage for {@link KekRewrapService}: audit payload hygiene (spec
 * "No key material in logs, audit, metrics, or test fixtures") and the
 * no-progress break. The DB path is covered by {@link KekRotationIntegrationTest}.
 */
@DisplayName("KekRewrapService — audit hygiene + loop termination")
class KekRewrapServiceTest {

    private static final String KEY_A = "s4FgjCrVQONb65lQmfYHyuvC7AL2VnkVufwB9ZihvlA=";
    private static final String KEY_B = "//////////////////////////////////////////8=";
    /** A base64 run of 40+ chars is the shape of a 32-byte key or a wrapped DEK. */
    private static final Pattern KEY_LIKE = Pattern.compile("[A-Za-z0-9+/=]{40,}");

    private static MasterKekProvider windowOpen() {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("dev");
        return new MasterKekProvider(KEY_B, KEY_A, "2", env);
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> provider(T value) {
        ObjectProvider<T> p = mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(value);
        return p;
    }

    private static PlatformTransactionManager passThroughTxManager() {
        PlatformTransactionManager tm = mock(PlatformTransactionManager.class);
        when(tm.getTransaction(any())).thenReturn(mock(TransactionStatus.class));
        return tm;
    }

    @Test
    @DisplayName("MASTER_KEK_REWRAP audit carries generations + counts only — no key-like material")
    void auditPayloadIsCountsOnly() throws Exception {
        TenantDekService dek = mock(TenantDekService.class);
        UUID tenant = UUID.randomUUID();
        UUID kid = UUID.randomUUID();
        when(dek.listPendingRewrap(anyInt()))
                .thenReturn(List.of(new TenantDekService.PendingRewrap(kid, tenant)))
                .thenReturn(List.of());
        when(dek.rewrapRow(kid)).thenReturn(true);
        when(dek.countRowsPendingRewrap()).thenReturn(0L);

        DetachedAuditPersister persister = mock(DetachedAuditPersister.class);

        KekRewrapService svc = new KekRewrapService(dek, windowOpen(), passThroughTxManager(),
                provider(null), provider(persister));
        UUID actor = UUID.randomUUID();
        KekRewrapService.RewrapResult r = svc.rewrapAll(actor);

        assertThat(r.fromGeneration()).isEqualTo(1);
        assertThat(r.toGeneration()).isEqualTo(2);
        assertThat(r.rowsRewrapped()).isEqualTo(1);
        assertThat(r.rowsPending()).isZero();

        ArgumentCaptor<AuditEventRecord> captor = ArgumentCaptor.forClass(AuditEventRecord.class);
        org.mockito.Mockito.verify(persister).persistDetached(org.mockito.ArgumentMatchers.eq(TenantContext.SYSTEM_TENANT_ID), captor.capture());
        AuditEventRecord rec = captor.getValue();
        assertThat(rec.action()).isEqualTo(AuditEventType.MASTER_KEK_REWRAP);
        assertThat(rec.actorUserId()).isEqualTo(actor);
        String json = new ObjectMapper().writeValueAsString(rec.details());
        assertThat(json).contains("\"fromGeneration\":1").contains("\"toGeneration\":2")
                .contains("\"rowsRewrapped\":1").contains("\"rowsPending\":0");
        assertThat(KEY_LIKE.matcher(json).find()).as("no 40+ char base64 run in audit details: %s", json).isFalse();
        assertThat(json).doesNotContain(KEY_A).doesNotContain(KEY_B);
        assertThat(json.toLowerCase()).doesNotContain("wrapped_dek").doesNotContain("\"key\"");
    }

    @Test
    @DisplayName("a pass with no progress (every row locked elsewhere) ends the loop and reports pending")
    void noProgressBreaksTheLoop() {
        TenantDekService dek = mock(TenantDekService.class);
        UUID tenant = UUID.randomUUID();
        UUID kid = UUID.randomUUID();
        when(dek.listPendingRewrap(anyInt()))
                .thenReturn(List.of(new TenantDekService.PendingRewrap(kid, tenant)));   // never empties
        when(dek.rewrapRow(kid)).thenReturn(false);                                        // always skipped
        when(dek.countRowsPendingRewrap()).thenReturn(1L);

        KekRewrapService svc = new KekRewrapService(dek, windowOpen(), passThroughTxManager(),
                provider(null), provider(null));
        KekRewrapService.RewrapResult r = svc.rewrapAll(null);   // must return, not spin

        assertThat(r.rowsRewrapped()).isZero();
        assertThat(r.rowsPending()).isEqualTo(1);
    }

    @Test
    @DisplayName("startup runner audit names the actor as 'startup' and never throws")
    void startupActorIsLabelled() throws Exception {
        TenantDekService dek = mock(TenantDekService.class);
        when(dek.listPendingRewrap(anyInt())).thenReturn(List.of());
        when(dek.countRowsPendingRewrap()).thenReturn(0L);
        DetachedAuditPersister persister = mock(DetachedAuditPersister.class);
        KekRewrapService svc = new KekRewrapService(dek, windowOpen(), passThroughTxManager(),
                provider(null), provider(persister));

        new KekRewrapStartupRunner(svc, windowOpen()).run(null);

        ArgumentCaptor<AuditEventRecord> captor = ArgumentCaptor.forClass(AuditEventRecord.class);
        org.mockito.Mockito.verify(persister).persistDetached(any(), captor.capture());
        String json = new ObjectMapper().writeValueAsString(captor.getValue().details());
        assertThat(json).contains("\"actorUserId\":\"startup\"");
    }
}
