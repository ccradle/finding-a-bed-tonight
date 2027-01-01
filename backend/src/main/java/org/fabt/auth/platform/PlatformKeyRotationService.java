package org.fabt.auth.platform;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.security.KeyDerivationService;
import org.fabt.shared.web.TenantContext;

/**
 * Owns the {@code platform_key_material} table for the iss=fabt-platform
 * JWT signing key (Phase G-4 / issue #141).
 *
 * <h2>First-boot bootstrap</h2>
 *
 * <p>On {@link ApplicationReadyEvent}, ensures exactly one active row exists
 * in {@code platform_key_material}. If none does, derives a 32-byte key via
 * {@link KeyDerivationService#derivePlatformJwtKeyBytes(UUID)} (HKDF-SHA256
 * over the master KEK, salted by the new row id) and inserts it through the
 * {@code platform_key_material_create_first_active} SECURITY DEFINER function
 * — {@code fabt_app} cannot {@code INSERT} directly per the V87 REVOKE.
 *
 * <p>The race window between two app instances starting concurrently is
 * handled by the partial unique index {@code platform_key_material_one_active}
 * (V87:119): the second insert returns {@code false} and the second instance
 * proceeds with whatever the first wrote.
 *
 * <h2>JWT-time read path</h2>
 *
 * <p>{@link #findActiveKey()} returns the active row for use by the platform
 * JWT signer / verifier. Reads go through plain {@code SELECT} — V87 grants
 * {@code SELECT} on the table to {@code fabt_app} (write privileges are
 * revoked, so no SECURITY DEFINER wrap is needed for reads).
 *
 * <h2>Rotation (#215)</h2>
 *
 * <p>{@link #rotate(boolean)} makes a new generation the active one and retires
 * the current one, through the {@code platform_key_material_rotate} SECURITY
 * DEFINER function (V106). A retired generation stays acceptable for
 * verification until its {@code accept_until}, and never past
 * {@code rotated_at} plus {@link #RETIRED_KEY_WINDOW}: the second limit is
 * computed here, so a row edited by hand cannot extend it. An immediate
 * rotation leaves no window at all.
 *
 * <h2>What is held in memory</h2>
 *
 * <p>All rows (a handful at most) are read together and kept for
 * {@link #SNAPSHOT_TTL}. Rotation in this JVM drops the copy at once. Another
 * instance would notice within that time; one instance runs today.
 */
@Service
public class PlatformKeyRotationService {

    private static final Logger log = LoggerFactory.getLogger(PlatformKeyRotationService.class);

    /**
     * How long a retired generation may still verify tokens: the platform
     * access-token lifetime. After it, no token the old key signed can be
     * unexpired, so a longer window would add exposure and nothing else.
     */
    public static final Duration RETIRED_KEY_WINDOW =
            Duration.ofSeconds(PlatformJwtService.ACCESS_TOKEN_TTL_SECONDS);

    /** How long the in-memory copy of the table is used before it is read again. */
    static final Duration SNAPSHOT_TTL = Duration.ofSeconds(60);

    /** An unknown kid re-reads the table at most this often, so made-up kids cannot drive queries. */
    private static final Duration UNKNOWN_KID_RELOAD_FLOOR = Duration.ofSeconds(5);

    private final JdbcTemplate jdbc;
    private final KeyDerivationService keyDerivationService;

    @org.fabt.shared.security.TenantUnscopedCache("Platform JWT signing keys: a handful of rows, no tenant scope")
    private volatile Snapshot snapshot;

    private final MeterRegistry meterRegistry;

    private final ApplicationEventPublisher eventPublisher;

    public PlatformKeyRotationService(JdbcTemplate jdbc, KeyDerivationService keyDerivationService,
                                      ObjectProvider<MeterRegistry> meterRegistry,
                                      ApplicationEventPublisher eventPublisher) {
        this.jdbc = jdbc;
        this.keyDerivationService = keyDerivationService;
        this.eventPublisher = eventPublisher;
        this.meterRegistry = meterRegistry.getIfAvailable();
    }

    /**
     * First-boot bootstrap. Idempotent — a no-op when an active row already
     * exists. Called once per app start via {@link ApplicationReadyEvent}.
     *
     * <p>Deliberately INFO-level on success so ops can grep deploy logs for
     * the canonical "PLATFORM_KEY_BOOTSTRAPPED" string when verifying a
     * fresh-cluster deploy.
     */
    @EventListener(ApplicationReadyEvent.class)
    public void ensureActiveKey() {
        Integer activeCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM platform_key_material WHERE active = true",
                Integer.class);
        if (activeCount != null && activeCount > 0) {
            log.debug("platform_key_material: active row present, skipping bootstrap");
            return;
        }

        UUID keyId = UUID.randomUUID();
        String kid = UUID.randomUUID().toString();
        byte[] keyBytes = keyDerivationService.derivePlatformJwtKeyBytes(keyId);

        Boolean inserted = jdbc.queryForObject(
                "SELECT platform_key_material_create_first_active(?, ?, ?)",
                Boolean.class, keyId, kid, keyBytes);

        if (Boolean.TRUE.equals(inserted)) {
            log.info("PLATFORM_KEY_BOOTSTRAPPED keyId={} kid={} generation=1 — "
                    + "subsequent iss=fabt-platform JWTs will sign with this key",
                    keyId, kid);
        } else {
            log.info("platform_key_material: another instance won the bootstrap race; "
                    + "active row already in place");
        }
        // Either path may have changed the active row from this JVM's
        // viewpoint — evict so the next read hits the new state.
        snapshot = null;
    }

    /**
     * The active generation, used to sign.
     *
     * @throws IllegalStateException if no active row exists. The bootstrap
     *     listener runs at startup, so this means startup never completed or
     *     the row was removed by hand: an incident, not a normal condition.
     */
    public ActiveKey findActiveKey() {
        Snapshot snap = current(false);
        if (snap.active() == null) {
            snap = current(true);
        }
        KeyRow row = snap.active();
        if (row == null) {
            throw new IllegalStateException(
                    "No active row in platform_key_material — bootstrap should have run "
                            + "at startup. Investigate app startup logs.");
        }
        return new ActiveKey(row.id(), row.generation(), row.kid(), row.key());
    }

    /**
     * The key a token naming {@code kid} must verify against.
     *
     * <p>Accepted: the active generation; or a retired one while
     * {@code now < accept_until} and {@code now < rotated_at + RETIRED_KEY_WINDOW}.
     * Everything else is refused: a kid no row has, a retired generation
     * outside its window, and one whose key bytes were erased.
     *
     * @throws PlatformJwtException when the kid cannot be accepted
     */
    public SecretKey resolveVerificationKey(String kid) {
        Snapshot snap = current(false);
        KeyRow row = snap.byKid().get(kid);
        if (row == null && snap.loadedAt().plus(UNKNOWN_KID_RELOAD_FLOOR).isBefore(Instant.now())) {
            // A generation minted by another instance since the last read.
            row = current(true).byKid().get(kid);
        }
        if (row == null) {
            throw new PlatformJwtException("Platform JWT kid does not match any platform_key_material row");
        }
        if (row.active()) {
            return row.key();
        }
        Instant now = Instant.now();
        Instant hardLimit = row.rotatedAt() == null ? Instant.MIN : row.rotatedAt().plus(RETIRED_KEY_WINDOW);
        boolean inside = row.key() != null
                && row.acceptUntil() != null && now.isBefore(row.acceptUntil())
                && now.isBefore(hardLimit);
        if (!inside) {
            if (meterRegistry != null) {
                Counter.builder("fabt.security.platform_jwt_retired_kid.count")
                        .description("Platform tokens refused because their kid names a retired generation outside its window")
                        .register(meterRegistry)
                        .increment();
            }
            log.warn("Platform token refused: kid names retired generation {} outside its window", row.generation());
            throw new RetiredPlatformKeyException(row.generation());
        }
        return row.key();
    }

    /**
     * Retires the active generation and makes a freshly derived key the next one.
     *
     * <p>SERIALIZABLE, and the database function locks the active row: of two
     * rotations at the same moment one fails (reported by the caller as a
     * conflict) or runs after the other as the following generation. The
     * partial unique index makes two active rows impossible either way.
     *
     * <p>Publishes {@code PLATFORM_SIGNING_KEY_ROTATED} inside the same
     * transaction, so the audit row exists exactly when the rotation does. The
     * {@code @PlatformAdminOnly} aspect's own row is written before the action
     * runs and cannot carry the outcome.
     *
     * @param immediate {@code true} leaves the retired key no window: every
     *     token it signed is refused from now on, the caller's own included.
     * @param actorUserId the platform operator, for the audit row
     */
    @Transactional(isolation = Isolation.SERIALIZABLE)
    public RotationResult rotate(boolean immediate, UUID actorUserId) {
        // Platform-owned: the audit row belongs to the SYSTEM chain, not a tenant's.
        jdbc.queryForObject("SELECT set_config('app.tenant_id', ?, true)",
                String.class, TenantContext.SYSTEM_TENANT_ID.toString());
        UUID keyId = UUID.randomUUID();
        String kid = UUID.randomUUID().toString();
        byte[] keyBytes = keyDerivationService.derivePlatformJwtKeyBytes(keyId);
        try {
            RotationResult result = jdbc.queryForObject(
                    "SELECT old_generation, old_kid, new_generation, old_accept_until "
                            + "FROM platform_key_material_rotate(?, ?, ?, ?, ?)",
                    (rs, rowNum) -> new RotationResult(
                            rs.getInt("old_generation"),
                            rs.getString("old_kid"),
                            rs.getInt("new_generation"),
                            kid,
                            immediate,
                            rs.getTimestamp("old_accept_until").toInstant()),
                    keyId, kid, keyBytes, immediate, (int) RETIRED_KEY_WINDOW.toSeconds());
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("oldGeneration", result.oldGeneration());
            details.put("newGeneration", result.newGeneration());
            details.put("oldKid", result.oldKid());
            details.put("newKid", result.newKid());
            details.put("immediate", immediate);
            details.put("acceptOldUntil", result.acceptOldUntil().toString());
            details.put("actorUserId", actorUserId == null ? "null" : actorUserId.toString());
            eventPublisher.publishEvent(new AuditEventRecord(
                    actorUserId, null, AuditEventType.PLATFORM_SIGNING_KEY_ROTATED, details, null));
            log.info("PLATFORM_SIGNING_KEY_ROTATED oldGeneration={} newGeneration={} newKid={} immediate={}",
                    result.oldGeneration(), result.newGeneration(), result.newKid(), immediate);
            return result;
        } finally {
            java.util.Arrays.fill(keyBytes, (byte) 0);
            // The in-memory copy is dropped once the transaction has ended, committed or not.
            // Dropping it here, before the commit, would let another request read the table
            // back as it was and keep the old generation for a further SNAPSHOT_TTL.
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        snapshot = null;
                    }
                });
            } else {
                snapshot = null;
            }
        }
    }

    private Snapshot current(boolean reload) {
        Snapshot snap = snapshot;
        if (!reload && snap != null && snap.loadedAt().plus(SNAPSHOT_TTL).isAfter(Instant.now())) {
            return snap;
        }
        synchronized (this) {
            snap = load();
            snapshot = snap;
            return snap;
        }
    }

    private Snapshot load() {
        Map<String, KeyRow> byKid = new HashMap<>();
        KeyRow[] active = new KeyRow[1];
        jdbc.query(
                "SELECT id, generation, kid, key_bytes, active, rotated_at, accept_until "
                        + "FROM platform_key_material",
                rs -> {
                    byte[] bytes = rs.getBytes("key_bytes");
                    java.sql.Timestamp rotated = rs.getTimestamp("rotated_at");
                    java.sql.Timestamp until = rs.getTimestamp("accept_until");
                    KeyRow row = new KeyRow(
                            (UUID) rs.getObject("id"),
                            rs.getInt("generation"),
                            rs.getString("kid"),
                            bytes == null || bytes.length == 0 ? null : new SecretKeySpec(bytes, "HmacSHA256"),
                            rs.getBoolean("active"),
                            rotated == null ? null : rotated.toInstant(),
                            until == null ? null : until.toInstant());
                    byKid.put(row.kid(), row);
                    if (row.active()) {
                        active[0] = row;
                    }
                });
        return new Snapshot(Map.copyOf(byKid), active[0], Instant.now());
    }

    /** Test-visible reset of the in-memory copy. */
    void invalidateCacheForTest() {
        snapshot = null;
    }

    private record KeyRow(UUID id, int generation, String kid, SecretKey key, boolean active,
                          Instant rotatedAt, Instant acceptUntil) {
    }

    private record Snapshot(Map<String, KeyRow> byKid, KeyRow active, Instant loadedAt) {
    }

    /** What a rotation did. Carries no key material. */
    public record RotationResult(int oldGeneration, String oldKid, int newGeneration, String newKid,
                                 boolean immediate, Instant acceptOldUntil) {
    }

    /** A token named a generation that was retired and is outside its window, or erased. */
    public static class RetiredPlatformKeyException extends PlatformJwtException {
        private final int generation;

        public RetiredPlatformKeyException(int generation) {
            super("Platform JWT kid names a retired platform_key_material generation outside its window");
            this.generation = generation;
        }

        public int generation() {
            return generation;
        }
    }

    /**
     * Active platform JWT signing key as returned to JWT signer / verifier.
     * The {@code key} is bound to {@code HmacSHA256} (the platform JWT alg).
     */
    public record ActiveKey(UUID id, int generation, String kid, SecretKey key) {
    }
}
