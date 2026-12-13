package org.fabt.auth.service;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.auth.domain.User;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.audit.DetachedAuditPersister;
import org.fabt.shared.security.KidRegistryService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Refresh-token rotation with family tracking, keyed by signature hash
 * (OpenSpec {@code auth-brute-force-and-refresh-rotation}, design D7/D8; #248).
 *
 * <p>Own {@code @Transactional} bean so Spring's proxy engages (no self-invocation
 * from {@code AuthController}). Every transactional method binds
 * {@code app.tenant_id} with {@code set_config(..., true)} as its FIRST statement —
 * the {@code PasswordResetTokenPersister} pattern — because {@code refresh_token}
 * carries the restrictive write policies of V101 under FORCE RLS. It never calls
 * {@code TenantContext.callWithContext} inside a transactional method (ArchUnit B11).
 *
 * <p>No refresh JWT string is ever persisted: the row is keyed by the SHA-256 of
 * the signature segment, and the leeway path re-signs the successor
 * deterministically from the stored claims and key generation (D8).
 *
 * <p>Every timestamp is bound from the injected {@link Clock}; the database
 * {@code now()} is never used, so the leeway comparison never mixes clocks.
 */
@Service
public class RefreshTokenService {

    /** Exported as fabt_auth_refresh_reuse_count_total; queried by FabtRefreshTokenReuse (AuthThrottleCounterPrometheusNameTest pins it). */
    public static final String METRIC_REFRESH_REUSE = "fabt.auth.refresh_reuse.count";
    public static final String METRIC_REFRESH_ROTATED = "fabt.auth.refresh_rotated.count";
    public static final String METRIC_REFRESH_UNKNOWN = "fabt.auth.refresh_unknown.count";
    public static final String METRIC_REFRESH_ENROLLED = "fabt.auth.refresh_enrolled.count";
    public static final String METRIC_REFRESH_LEEWAY_REISSUE = "fabt.auth.refresh_leeway_reissue.count";

    private static final Logger log = LoggerFactory.getLogger(RefreshTokenService.class);

    /** Outcome of {@link #rotate}. Exactly one of {@code refreshToken} / {@code rejected} is meaningful. */
    public record RotationResult(boolean accepted, UUID userId, UUID tenantId, String refreshToken, String reason) {
        public static RotationResult rejected(String reason) {
            return new RotationResult(false, null, null, null, reason);
        }
    }

    private final JdbcTemplate jdbc;
    private final JwtService jwtService;
    private final KidRegistryService kidRegistryService;
    private final DetachedAuditPersister auditPersister;
    private final MeterRegistry meterRegistry;
    private final Clock clock;
    private final Duration leeway;
    private final Instant enrolBefore;

    public RefreshTokenService(JdbcTemplate jdbc,
                               JwtService jwtService,
                               org.springframework.beans.factory.ObjectProvider<KidRegistryService> kidRegistryProvider,
                               DetachedAuditPersister auditPersister,
                               MeterRegistry meterRegistry,
                               Clock clock,
                               @Value("${fabt.auth.refresh.leeway:PT10S}") Duration leeway,
                               @Value("${fabt.auth.refresh.enrol-before:1970-01-01T00:00:00Z}") Instant enrolBefore) {
        this.jdbc = jdbc;
        this.jwtService = jwtService;
        this.kidRegistryService = kidRegistryProvider.getIfAvailable();
        this.auditPersister = auditPersister;
        this.meterRegistry = meterRegistry;
        this.clock = clock;
        this.leeway = leeway;
        this.enrolBefore = enrolBefore;
        // Register every untagged counter at 0 NOW. A Micrometer counter created on its first
        // increment is born at 1, and Prometheus increase()/rate() over a series whose samples
        // are all 1 is 0 — FabtRefreshTokenReuse (increase(...[1h]) > 0) could never fire on
        // the first reuse after a start. Rehearsal run 2 (2026-12-12) found this in Step 8.16.
        for (String name : List.of(METRIC_REFRESH_REUSE, METRIC_REFRESH_ROTATED, METRIC_REFRESH_UNKNOWN,
                METRIC_REFRESH_ENROLLED, METRIC_REFRESH_LEEWAY_REISSUE)) {
            counter(name);
        }
    }

    // ───────────────────────── issuance ─────────────────────────

    /**
     * Issues a new refresh token in a NEW family and records its row. Called by every
     * issuance path: password login, access code, TOTP verification, OAuth2 link.
     */
    @Transactional
    public JwtService.IssuedRefreshToken issueFamily(User user) {
        bindTenant(user.getTenantId());
        JwtService.IssuedRefreshToken issued =
                jwtService.issueRefreshToken(user, UUID.randomUUID(), UUID.randomUUID());
        insertRow(issued, user.getId(), user.getTenantId());
        return issued;
    }

    // ───────────────────────── rotation ─────────────────────────

    /**
     * Design D7 steps 1–5 in one READ COMMITTED transaction. The caller has already
     * validated the JWT (signature, type, expiry, kid, revocation) and passes the
     * claims; the raw token is needed only for the signature hash.
     *
     * @param clientIp true client address (after the remote-ip valve), audit rows only
     */
    @Transactional
    public RotationResult rotate(JwtService.JwtClaims claims, String clientIp) {
        UUID tenantId = claims.tenantId();
        UUID userId = claims.userId();
        if (tenantId == null || userId == null) {
            return RotationResult.rejected("claims incomplete");
        }
        bindTenant(tenantId);
        Instant now = clock.instant();
        String hash = claims.signatureHash();

        // Step 2: row lookup; enrol a pre-cutover token, reject an unknown post-cutover one.
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT family_id, user_id, tenant_id, used_at, replaced_by_hash, revoked_at, expires_at "
                        + "FROM refresh_token WHERE token_hash = ? AND tenant_id = ?", hash, tenantId);
        if (rows.isEmpty()) {
            if (claims.issuedAt() == null || !claims.issuedAt().isBefore(enrolBefore)) {
                counter(METRIC_REFRESH_UNKNOWN).increment();
                return RotationResult.rejected("unknown token");
            }
            enrol(claims, hash, now);
            rows = jdbc.queryForList(
                    "SELECT family_id, user_id, tenant_id, used_at, replaced_by_hash, revoked_at, expires_at "
                            + "FROM refresh_token WHERE token_hash = ? AND tenant_id = ?", hash, tenantId);
            if (rows.isEmpty()) {
                return RotationResult.rejected("enrolment failed");
            }
        }
        Map<String, Object> row = rows.get(0);
        UUID familyId = (UUID) row.get("family_id");
        if (!userId.equals(row.get("user_id")) || !tenantId.equals(row.get("tenant_id"))) {
            return RotationResult.rejected("token identity mismatch");
        }
        // Step 3
        if (row.get("revoked_at") != null) {
            return RotationResult.rejected("family revoked");
        }

        // Step 4: compare-and-set. Pre-generate the successor so its hash can be recorded atomically.
        UUID successorJti = UUID.randomUUID();
        UUID kid = null;
        int generation = 0;
        if (kidRegistryService != null) {
            KidRegistryService.ActiveKid active = kidRegistryService.findOrCreateActiveKidWithGeneration(tenantId);
            kid = active.kid();
            generation = active.generation();
        }
        Instant exp = now.plus(Duration.ofDays(jwtRefreshDays()));
        String successor = jwtService.resignRefreshToken(userId, tenantId, successorJti, familyId, now, exp, kid, generation);
        String successorHash = JwtService.signatureHash(successor);

        int updated = jdbc.update(
                "UPDATE refresh_token SET used_at = ?, replaced_by_hash = ? "
                        + "WHERE token_hash = ? AND tenant_id = ? AND used_at IS NULL",
                Timestamp.from(now), successorHash, hash, tenantId);
        if (updated == 1) {
            jdbc.update(
                    "INSERT INTO refresh_token (token_hash, jti, family_id, user_id, tenant_id, key_generation, kid, issued_at, expires_at) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    successorHash, successorJti, familyId, userId, tenantId, generation, kid,
                    Timestamp.from(now), Timestamp.from(exp));
            counter(METRIC_REFRESH_ROTATED).increment();
            return new RotationResult(true, userId, tenantId, successor, null);
        }

        // Step 5: already used. Within the leeway: re-issue the recorded successor's identity.
        List<Map<String, Object>> fresh = jdbc.queryForList(
                "SELECT used_at, replaced_by_hash FROM refresh_token WHERE token_hash = ? AND tenant_id = ?", hash, tenantId);
        Instant usedAt = fresh.isEmpty() ? null : toInstant(fresh.get(0).get("used_at"));
        String replacedBy = fresh.isEmpty() ? null : (String) fresh.get(0).get("replaced_by_hash");
        if (usedAt != null && replacedBy != null && !usedAt.plus(leeway).isBefore(now)) {
            List<Map<String, Object>> succ = jdbc.queryForList(
                    "SELECT jti, family_id, user_id, tenant_id, key_generation, kid, issued_at, expires_at, revoked_at "
                            + "FROM refresh_token WHERE token_hash = ? AND tenant_id = ?", replacedBy.trim(), tenantId);
            if (succ.isEmpty() || succ.get(0).get("revoked_at") != null) {
                return RotationResult.rejected("successor unavailable");
            }
            Map<String, Object> sr = succ.get(0);
            int storedGeneration = ((Number) sr.get("key_generation")).intValue();
            int currentGeneration = generation;
            if (kid != null && storedGeneration != currentGeneration) {
                // Key generation rotated inside the leeway: fail closed, no revocation (D8).
                return RotationResult.rejected("key generation changed inside leeway");
            }
            UUID storedKid = (UUID) sr.get("kid");
            String reissued = jwtService.resignRefreshToken(userId, tenantId, (UUID) sr.get("jti"), familyId,
                    toInstant(sr.get("issued_at")), toInstant(sr.get("expires_at")), storedKid, storedGeneration);
            if (!JwtService.signatureHash(reissued).equals(replacedBy.trim())) {
                // Defensive: the re-sign must reproduce the stored hash exactly; otherwise refuse without revoking.
                log.warn("Refresh leeway re-sign did not reproduce the stored successor hash (tenant {})", tenantId);
                return RotationResult.rejected("re-sign mismatch");
            }
            counter(METRIC_REFRESH_LEEWAY_REISSUE).increment();
            return new RotationResult(true, userId, tenantId, reissued, null);
        }

        // Beyond the leeway: reuse of a consumed token → revoke the family.
        int revoked = revokeFamilyInternal(familyId, tenantId, now);
        counter(METRIC_REFRESH_REUSE).increment();
        Map<String, Object> reuse = new LinkedHashMap<>();
        reuse.put("jti", claims.jti());
        reuse.put("familyId", familyId.toString());
        reuse.put("usedAt", usedAt == null ? null : usedAt.toString());
        auditPersister.persistDetached(tenantId, new AuditEventRecord(
                null, userId, AuditEventType.REFRESH_TOKEN_REUSE_DETECTED, reuse, clientIp));
        Map<String, Object> rev = new LinkedHashMap<>();
        rev.put("familyId", familyId.toString());
        rev.put("rowsRevoked", revoked);
        auditPersister.persistDetached(tenantId, new AuditEventRecord(
                null, userId, AuditEventType.REFRESH_TOKEN_FAMILY_REVOKED, rev, clientIp));
        log.warn("Refresh token reuse detected: family {} revoked ({} rows), tenant {}", familyId, revoked, tenantId);
        return RotationResult.rejected("reuse detected");
    }

    // ───────────────────────── logout / revocation ─────────────────────────

    /**
     * Revokes the presented token's family when the token is known. Returns normally
     * for unknown, expired or revoked tokens so logout cannot probe token state.
     */
    @Transactional
    public void logout(JwtService.JwtClaims claims) {
        if (claims == null || claims.tenantId() == null) return;
        bindTenant(claims.tenantId());
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT family_id FROM refresh_token WHERE token_hash = ? AND tenant_id = ?", claims.signatureHash(), claims.tenantId());
        if (rows.isEmpty()) return;
        revokeFamilyInternal((UUID) rows.get(0).get("family_id"), claims.tenantId(), clock.instant());
    }

    /** Revokes every family of a user (both password-reset paths). Plain statements; caller's transaction. */
    @Transactional
    public int revokeAllFamilies(UUID userId, UUID tenantId) {
        bindTenant(tenantId);
        return jdbc.update("UPDATE refresh_token SET revoked_at = ? WHERE user_id = ? AND tenant_id = ? AND revoked_at IS NULL",
                Timestamp.from(clock.instant()), userId, tenantId);
    }

    /**
     * Deletes expired rows tenant by tenant inside ONE transaction: the restrictive
     * DELETE policy needs the tenant binding, and {@code set_config(..., true)} is
     * re-bound per tenant within the same transaction (a self-invoked per-tenant
     * {@code @Transactional} method would bypass the proxy and bind nothing).
     * Returns the total. Scheduled daily from {@code JwtRevocationPruneScheduler}.
     */
    @Transactional
    public int pruneExpired() {
        Instant now = clock.instant();
        // Iterate the tenant table (not tenant-owned) and delete per tenant under its binding.
        List<UUID> tenants = jdbc.queryForList("SELECT id FROM tenant", UUID.class);
        int total = 0;
        for (UUID tenantId : tenants) {
            bindTenant(tenantId);
            total += jdbc.update("DELETE FROM refresh_token WHERE tenant_id = ? AND expires_at < ?",
                    tenantId, Timestamp.from(now));
        }
        return total;
    }

    // ───────────────────────── internals ─────────────────────────

    private void enrol(JwtService.JwtClaims claims, String hash, Instant now) {
        UUID kid = claims.kid();
        int generation = 0;
        if (kidRegistryService != null) {
            generation = kidRegistryService.findOrCreateActiveKidWithGeneration(claims.tenantId()).generation();
        }
        Instant exp = claims.expiresAt() != null ? claims.expiresAt() : now.plus(Duration.ofDays(jwtRefreshDays()));
        UUID jti = claims.jti() == null ? null : safeUuid(claims.jti());
        UUID family = claims.fam() == null ? UUID.randomUUID() : safeUuid(claims.fam());
        // ON CONFLICT DO NOTHING: two concurrent first presentations both proceed; the loser
        // lands in the leeway path of the compare-and-set (design D7 step 2).
        jdbc.update(
                "INSERT INTO refresh_token (token_hash, jti, family_id, user_id, tenant_id, key_generation, kid, issued_at, expires_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (token_hash) DO NOTHING",
                hash, jti, family, claims.userId(), claims.tenantId(), generation, kid,
                Timestamp.from(claims.issuedAt()), Timestamp.from(exp));
        counter(METRIC_REFRESH_ENROLLED).increment();
    }

    private void insertRow(JwtService.IssuedRefreshToken issued, UUID userId, UUID tenantId) {
        jdbc.update(
                "INSERT INTO refresh_token (token_hash, jti, family_id, user_id, tenant_id, key_generation, kid, issued_at, expires_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                issued.signatureHash(), issued.jti(), issued.familyId(), userId, tenantId,
                issued.generation(), issued.kid(), Timestamp.from(issued.issuedAt()), Timestamp.from(issued.expiresAt()));
    }

    private int revokeFamilyInternal(UUID familyId, UUID tenantId, Instant now) {
        return jdbc.update("UPDATE refresh_token SET revoked_at = ? WHERE family_id = ? AND tenant_id = ? AND revoked_at IS NULL",
                Timestamp.from(now), familyId, tenantId);
    }

    private void bindTenant(UUID tenantId) {
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)", String.class, tenantId.toString());
    }

    private long jwtRefreshDays() {
        return jwtService.getRefreshTokenExpiryDays();
    }

    private Counter counter(String name) {
        return Counter.builder(name).register(meterRegistry);
    }

    private static UUID safeUuid(String s) {
        try {
            return UUID.fromString(s);
        } catch (IllegalArgumentException e) {
            return UUID.randomUUID();
        }
    }

    private static Instant toInstant(Object value) {
        if (value == null) return null;
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof java.time.OffsetDateTime odt) return odt.toInstant();
        if (value instanceof Instant i) return i;
        throw new IllegalStateException("Unexpected timestamp type " + value.getClass());
    }
}
