package org.fabt.auth.service;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.fabt.shared.audit.AuditEventRecord;
import org.fabt.shared.audit.AuditEventType;
import org.fabt.shared.audit.DetachedAuditPersister;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Per-account login throttle for tenant password logins
 * (OpenSpec {@code auth-brute-force-and-refresh-rotation}, design D1/D2; #247).
 *
 * <p>State lives in three {@code app_user} columns added by V100 and is written
 * with ONE atomic {@code UPDATE ... RETURNING} that touches only those columns
 * — never the Spring Data aggregate {@code save()}, which would rewrite every
 * column and clobber a concurrent admin edit or TOTP backup-code consumption.
 * {@code app_user} carries no row-level security, so no tenant binding is
 * needed here.
 *
 * <p>Rules (NIST SP 800-63B rev 4 §3.2.2 upper bound, OWASP WSTG "5 to 10
 * typical", attributed not claimed):
 * <ul>
 *   <li>Only EVALUATED wrong passwords count. Attempts refused during a
 *       cooldown or disablement are not counted and do not extend anything,
 *       so reaching the ceiling costs the attacker the sum of the cooldowns.</li>
 *   <li>From the {@code start-after}th consecutive failure the cooldown is
 *       {@code min(base * 2^(n - start-after), cap)}: 5 s, 10, 20, 40, 80, 160,
 *       320, 640 s, then 15 min from the 13th failure.</li>
 *   <li>At exactly {@code ceiling} consecutive failures password authentication
 *       is disabled for {@code disable-window} (24 h). An expired disablement is
 *       cleared BEFORE the next attempt is evaluated, so a wrong password after
 *       expiry starts a fresh streak rather than a new 24 h window.</li>
 * </ul>
 *
 * <p>Every timestamp is bound from the injected {@link Clock} as a parameter;
 * the database {@code now()} is never used, so tests move time deterministically
 * and the cooldown comparison never mixes database and JVM clocks.
 *
 * <p>Audit: {@link AuditEventType#LOGIN_COOLDOWN_STARTED} and
 * {@link AuditEventType#LOGIN_PASSWORD_AUTH_DISABLED} go through
 * {@link DetachedAuditPersister} because they are security evidence on a
 * failure path that ends in a 401 (the persister's documented scope).
 * {@code details} carry ids, counts, timestamps and the client address only —
 * never the presented email or password length.
 */
@Service
public class LoginThrottleService {

    /** Exported as fabt_auth_login_cooldown_count_total{tenant}; queried by FabtLoginCooldownSpike (AuthThrottleCounterPrometheusNameTest pins it). */
    public static final String METRIC_LOGIN_COOLDOWN = "fabt.auth.login_cooldown.count";
    /** Exported as fabt_auth_password_auth_disabled_count_total. */
    public static final String METRIC_PASSWORD_AUTH_DISABLED = "fabt.auth.password_auth_disabled.count";

    private static final Logger log = LoggerFactory.getLogger(LoginThrottleService.class);

    /** Result of {@link #evaluate(UUID)}: whether a password login may be evaluated now. */
    public record ThrottleState(int failedCount, Instant cooldownUntil, Instant disabledUntil, boolean refused) {
        public boolean inCooldown() { return cooldownUntil != null; }
        public boolean disabled() { return disabledUntil != null; }
    }

    /** Row state after a recorded failure. */
    public record FailureOutcome(int failedCount, Instant cooldownUntil, Instant disabledUntil,
                                 boolean cooldownStarted, boolean disabledNow) {}

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final DetachedAuditPersister auditPersister;
    private final MeterRegistry meterRegistry;

    private final int startAfter;
    private final Duration base;
    private final Duration cap;
    private final int ceiling;
    private final Duration disableWindow;

    public LoginThrottleService(JdbcTemplate jdbc,
                                Clock clock,
                                DetachedAuditPersister auditPersister,
                                MeterRegistry meterRegistry,
                                @Value("${fabt.auth.throttle.start-after:5}") int startAfter,
                                @Value("${fabt.auth.throttle.base:PT5S}") Duration base,
                                @Value("${fabt.auth.throttle.cap:PT15M}") Duration cap,
                                @Value("${fabt.auth.throttle.ceiling:100}") int ceiling,
                                @Value("${fabt.auth.throttle.disable-window:PT24H}") Duration disableWindow) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.auditPersister = auditPersister;
        this.meterRegistry = meterRegistry;
        // Born-at-zero so increase() sees the first event (see RefreshTokenService). The cooldown
        // counter is tenant-tagged and cannot be pre-registered; its alert needs > 20 events, so
        // the one lost at series birth is tolerated.
        counter(METRIC_PASSWORD_AUTH_DISABLED);
        this.startAfter = startAfter;
        this.base = base;
        this.cap = cap;
        this.ceiling = ceiling;
        this.disableWindow = disableWindow;
    }

    /**
     * Reads the throttle state for a user and decides whether a password may be
     * evaluated now. Clears an EXPIRED disablement first (fresh streak rule).
     * Expired cooldowns are simply not refused; they are cleared by the next
     * {@link #recordSuccess} or overwritten by the next {@link #recordFailure}.
     */
    public ThrottleState evaluate(UUID userId, UUID tenantId) {
        Instant now = clock.instant();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT failed_login_count, login_cooldown_until, password_auth_disabled_until "
                        + "FROM app_user WHERE id = ? AND tenant_id = ?", userId, tenantId);
        if (rows.isEmpty()) {
            return new ThrottleState(0, null, null, false);
        }
        Map<String, Object> row = rows.get(0);
        int count = ((Number) row.get("failed_login_count")).intValue();
        Instant cooldownUntil = toInstant(row.get("login_cooldown_until"));
        Instant disabledUntil = toInstant(row.get("password_auth_disabled_until"));

        if (disabledUntil != null && !disabledUntil.isAfter(now)) {
            // Disablement expired: clear all three so the next attempt is evaluated on a fresh streak.
            clear(userId, tenantId);
            return new ThrottleState(0, null, null, false);
        }
        if (disabledUntil != null) {
            return new ThrottleState(count, null, disabledUntil, true);
        }
        if (cooldownUntil != null && cooldownUntil.isAfter(now)) {
            return new ThrottleState(count, cooldownUntil, null, true);
        }
        return new ThrottleState(count, null, null, false);
    }

    /**
     * Records one EVALUATED wrong password with a single atomic statement and
     * applies the cooldown formula and the ceiling. Emits the audit rows and
     * counters for a cooldown entry and for the disablement.
     *
     * @param clientIp true client address (after the remote-ip valve), for the audit row only
     */
    public FailureOutcome recordFailure(UUID userId, UUID tenantId, String clientIp) {
        Instant now = clock.instant();
        Timestamp nowTs = Timestamp.from(now);
        // Cooldown formula evaluated in SQL on the post-increment count so the whole
        // transition is one statement: min(base * 2^(n - startAfter), cap) from startAfter.
        String sql = "UPDATE app_user SET "
                + "failed_login_count = failed_login_count + 1, "
                // Explicit casts: pgjdbc binds java.sql.Timestamp with an UNSPECIFIED type so the
                // server can pick timestamp vs timestamptz; inside an expression that leaves
                // `? + interval` ambiguous ("bad SQL grammar" on the first wrong password).
                + "login_cooldown_until = CASE WHEN failed_login_count + 1 >= CAST(? AS integer) THEN "
                + "  CAST(? AS timestamptz) + make_interval(secs => LEAST(CAST(? AS double precision) * power(2, failed_login_count + 1 - CAST(? AS integer)), CAST(? AS double precision))) "
                + "  ELSE NULL END, "
                + "password_auth_disabled_until = CASE WHEN failed_login_count + 1 = CAST(? AS integer) THEN CAST(? AS timestamptz) + make_interval(secs => CAST(? AS double precision)) "
                + "  ELSE password_auth_disabled_until END "
                + "WHERE id = ? AND tenant_id = ? "
                + "RETURNING failed_login_count, login_cooldown_until, password_auth_disabled_until";
        List<Map<String, Object>> rows = jdbc.queryForList(sql,
                startAfter,
                nowTs, (double) base.toSeconds(), startAfter, (double) cap.toSeconds(),
                ceiling, nowTs, (double) disableWindow.toSeconds(),
                userId, tenantId);
        if (rows.isEmpty()) {
            return new FailureOutcome(0, null, null, false, false);
        }
        Map<String, Object> row = rows.get(0);
        int count = ((Number) row.get("failed_login_count")).intValue();
        Instant cooldownUntil = toInstant(row.get("login_cooldown_until"));
        Instant disabledUntil = toInstant(row.get("password_auth_disabled_until"));
        boolean cooldownStarted = count == startAfter;
        boolean disabledNow = count == ceiling;

        if (count >= startAfter) {
            counter(METRIC_LOGIN_COOLDOWN, "tenant", tenantId.toString()).increment();
        }
        if (cooldownStarted) {
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("userId", userId.toString());
            details.put("streak", count);
            details.put("cooldownUntil", cooldownUntil == null ? null : cooldownUntil.toString());
            auditPersister.persistDetached(tenantId, new AuditEventRecord(
                    null, userId, AuditEventType.LOGIN_COOLDOWN_STARTED, details, clientIp));
        }
        if (disabledNow) {
            counter(METRIC_PASSWORD_AUTH_DISABLED).increment();
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("userId", userId.toString());
            details.put("streak", count);
            details.put("disabledUntil", disabledUntil == null ? null : disabledUntil.toString());
            auditPersister.persistDetached(tenantId, new AuditEventRecord(
                    null, userId, AuditEventType.LOGIN_PASSWORD_AUTH_DISABLED, details, clientIp));
            log.warn("Password authentication disabled for user {} (tenant {}) after {} consecutive failures",
                    userId, tenantId, count);
        }
        return new FailureOutcome(count, cooldownUntil, disabledUntil, cooldownStarted, disabledNow);
    }

    /** Successful password login: reset the three throttle columns. All statements carry tenant_id (D15). */
    public void recordSuccess(UUID userId, UUID tenantId) {
        clear(userId, tenantId);
    }

    /** Clears the three throttle columns (success, forgot-password redemption, admin reset). */
    public void clear(UUID userId, UUID tenantId) {
        jdbc.update("UPDATE app_user SET failed_login_count = 0, login_cooldown_until = NULL, "
                + "password_auth_disabled_until = NULL WHERE id = ? AND tenant_id = ?", userId, tenantId);
    }

    /** Cooldown the formula yields for a given consecutive-failure count (exposed for tests and docs). */
    public Duration cooldownFor(int consecutiveFailures) {
        if (consecutiveFailures < startAfter) return Duration.ZERO;
        double seconds = base.toSeconds() * Math.pow(2, consecutiveFailures - startAfter);
        return Duration.ofSeconds((long) Math.min(seconds, cap.toSeconds()));
    }

    private Counter counter(String name, String... tags) {
        return Counter.builder(name).tags(tags).register(meterRegistry);
    }

    private static Instant toInstant(Object value) {
        if (value == null) return null;
        if (value instanceof Timestamp ts) return ts.toInstant();
        if (value instanceof java.time.OffsetDateTime odt) return odt.toInstant();
        if (value instanceof Instant i) return i;
        throw new IllegalStateException("Unexpected timestamp type " + value.getClass());
    }
}
