package org.fabt.reservation.repository;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.time.Instant;
import java.util.UUID;

import org.fabt.reservation.domain.Reservation;
import org.fabt.reservation.domain.ReservationStatus;
import org.fabt.shared.security.KeyPurpose;
import org.fabt.shared.security.SecretEncryptionService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

@Repository
public class ReservationRepository {

    private final JdbcTemplate jdbcTemplate;
    private final SecretEncryptionService encryptionService;

    /**
     * Row mapper instance — was {@code static final} before transitional-
     * reentry-support task 3.5. Now an instance field because the V93
     * {@code held_for_client_*_encrypted} columns require a Spring-managed
     * {@link SecretEncryptionService} for decryption. Closes over the
     * injected service. Null-safe for all encrypted columns: a null DB
     * value maps to a null entity field with no decrypt attempt.
     */
    private final RowMapper<Reservation> rowMapper;

    public ReservationRepository(JdbcTemplate jdbcTemplate, SecretEncryptionService encryptionService) {
        this.jdbcTemplate = jdbcTemplate;
        this.encryptionService = encryptionService;
        this.rowMapper = (rs, rowNum) -> {
            Reservation r = new Reservation();
            r.setId(rs.getObject("id", UUID.class));
            r.setShelterId(rs.getObject("shelter_id", UUID.class));
            UUID tenantId = rs.getObject("tenant_id", UUID.class);
            r.setTenantId(tenantId);
            r.setPopulationType(rs.getString("population_type"));
            r.setUserId(rs.getObject("user_id", UUID.class));
            r.setStatus(ReservationStatus.valueOf(rs.getString("status")));
            Timestamp expiresAt = rs.getTimestamp("expires_at");
            r.setExpiresAt(expiresAt != null ? expiresAt.toInstant() : null);
            Timestamp confirmedAt = rs.getTimestamp("confirmed_at");
            r.setConfirmedAt(confirmedAt != null ? confirmedAt.toInstant() : null);
            Timestamp cancelledAt = rs.getTimestamp("cancelled_at");
            r.setCancelledAt(cancelledAt != null ? cancelledAt.toInstant() : null);
            Timestamp createdAt = rs.getTimestamp("created_at");
            r.setCreatedAt(createdAt != null ? createdAt.toInstant() : null);
            r.setNotes(rs.getString("notes"));
            r.setIdempotencyKey(rs.getString("idempotency_key"));
            r.setCancelledByUserId(rs.getObject("cancelled_by_user_id", UUID.class));
            r.setCancellationReason(rs.getString("cancellation_reason"));

            // V93 PII fields — decrypt only if both column and tenant_id present.
            // tenant_id should always be non-null per the table NOT NULL constraint
            // but the defensive check costs nothing and prevents a confusing NPE
            // if a future migration relaxes the NOT NULL.
            String nameEnc = rs.getString("held_for_client_name_encrypted");
            if (nameEnc != null && tenantId != null) {
                r.setHeldForClientName(
                    encryptionService.decryptForTenant(tenantId, KeyPurpose.RESERVATION_PII, nameEnc));
            }
            String dobEnc = rs.getString("held_for_client_dob_encrypted");
            if (dobEnc != null && tenantId != null) {
                String dobIso = encryptionService.decryptForTenant(tenantId, KeyPurpose.RESERVATION_PII, dobEnc);
                r.setHeldForClientDob(LocalDate.parse(dobIso));
            }
            String notesEnc = rs.getString("hold_notes_encrypted");
            if (notesEnc != null && tenantId != null) {
                r.setHoldNotes(
                    encryptionService.decryptForTenant(tenantId, KeyPurpose.RESERVATION_PII, notesEnc));
            }
            return r;
        };
    }

    public Reservation insert(Reservation reservation) {
        // V93 hold-attribution PII: encrypt before INSERT so plaintext never
        // touches disk (design D4 two-layer posture). Null inputs stay null —
        // no encrypt attempt. tenant_id MUST be set on the entity before insert
        // (existing precondition; the encrypt path additionally relies on it).
        UUID tenantId = reservation.getTenantId();
        String nameEnc = encryptIfPresent(tenantId, reservation.getHeldForClientName());
        String dobEnc = encryptIfPresent(tenantId,
            reservation.getHeldForClientDob() != null ? reservation.getHeldForClientDob().toString() : null);
        String notesEnc = encryptIfPresent(tenantId, reservation.getHoldNotes());

        List<Reservation> results = jdbcTemplate.query(
                """
                INSERT INTO reservation (
                    shelter_id, tenant_id, population_type, user_id, status, expires_at,
                    notes, idempotency_key,
                    held_for_client_name_encrypted, held_for_client_dob_encrypted, hold_notes_encrypted
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING *
                """,
                rowMapper,
                reservation.getShelterId(),
                tenantId,
                reservation.getPopulationType(),
                reservation.getUserId(),
                reservation.getStatus().name(),
                Timestamp.from(reservation.getExpiresAt()),
                reservation.getNotes(),
                reservation.getIdempotencyKey(),
                nameEnc, dobEnc, notesEnc
        );
        return results.isEmpty() ? reservation : results.get(0);
    }

    /**
     * Nulls the V93 hold-attribution PII columns for resolved-and-aged
     * reservations (transitional-reentry-support task 4.6, slice 2C).
     * Called by the scheduled purge job; no tenant scoping in the SQL —
     * cross-tenant DDL run with the same {@code dvAccess=true} TenantContext
     * binding as the existing DV referral purge.
     *
     * <p>Resolution criteria (any of):
     * <ul>
     *   <li>{@code status IN ('CANCELLED','CONFIRMED','EXPIRED','CANCELLED_SHELTER_DEACTIVATED')}
     *       AND updated_at &lt; cutoff</li>
     *   <li>{@code expires_at &lt; cutoff} (catches HELD rows that expired
     *       but the reaper hasn't yet stamped status=EXPIRED)</li>
     * </ul>
     *
     * <p>The {@code AND any-encrypted-non-null} guard avoids no-op UPDATEs
     * on rows whose attribution was already purged or never set.
     *
     * @param cutoff resolution / expiry timestamp before which rows are eligible
     * @return number of rows whose ciphertext was nulled
     */
    public int purgeExpiredHoldAttribution(java.time.Instant cutoff) {
        return purgeExpiredHoldAttribution(cutoff, DEFAULT_PURGE_BATCH_LIMIT);
    }

    /**
     * v0.55 §13.C.2 — bounded purge variant. Same eligibility filter as the
     * no-arg overload but with an explicit row limit per UPDATE statement,
     * bounding worst-case lock-hold time on a single transaction. The
     * {@code IN (SELECT ... LIMIT n)} pattern restricts the UPDATE to at
     * most {@code limit} rows; a service-layer caller invokes this in a
     * loop until it returns 0.
     *
     * <p>Why bounded: on Oracle Always Free with a 1 vCPU pool, an
     * unbounded UPDATE on a 50K-row backlog would hold row locks for
     * tens of seconds; concurrent insert paths would queue. The bound
     * trades batch latency for tail-latency cap.
     *
     * <p><b>Caller contract (warroom Round 2 MEDIUM-A2):</b> external
     * callers MUST use the no-arg overload, which routes through {@link
     * org.fabt.reservation.service.ReservationService#purgeExpiredHoldAttribution(java.time.Instant)}'s
     * bounded loop + audit emission. This (cutoff, limit) overload is
     * the per-batch primitive and ASSUMES {@code limit ≤ DEFAULT_PURGE_BATCH_LIMIT}.
     * Calling with {@code limit=Integer.MAX_VALUE} would defeat §13.C.2's
     * lock-hold bound. Visibility stays {@code public} because the service
     * lives in a sibling package, but the contract is documented here:
     * "use the no-arg overload from outside this class."
     *
     * @param cutoff resolution / expiry timestamp before which rows are eligible
     * @param limit  maximum row count this single statement will modify;
     *               SHOULD NOT exceed {@link #DEFAULT_PURGE_BATCH_LIMIT}
     * @return number of rows whose ciphertext was nulled in this batch
     */
    public int purgeExpiredHoldAttribution(java.time.Instant cutoff, int limit) {
        Timestamp ts = Timestamp.from(cutoff);
        return jdbcTemplate.update(
                """
                UPDATE reservation
                   SET held_for_client_name_encrypted = NULL,
                       held_for_client_dob_encrypted = NULL,
                       hold_notes_encrypted = NULL
                 WHERE id IN (
                     SELECT id FROM reservation
                      WHERE (
                            (status IN ('CANCELLED', 'CONFIRMED', 'EXPIRED', 'CANCELLED_SHELTER_DEACTIVATED')
                                 AND created_at < ?)
                            OR (expires_at < ?)
                      )
                        AND (held_for_client_name_encrypted IS NOT NULL
                            OR held_for_client_dob_encrypted IS NOT NULL
                            OR hold_notes_encrypted IS NOT NULL)
                      LIMIT ?
                 )
                """,
                ts, ts, limit);
    }

    /**
     * v0.55 §13.C.2 — default per-batch row cap for the bounded purge. 10K
     * is large enough that an empty backlog completes in one pass while
     * small enough that one invocation's lock-hold stays under a few hundred
     * milliseconds even on the smallest Oracle Always Free shape.
     */
    public static final int DEFAULT_PURGE_BATCH_LIMIT = 10_000;

    /**
     * Helper: encrypt with RESERVATION_PII purpose if the plaintext is
     * non-null. Returns null when plaintext is null so the SQL receives an
     * honest NULL parameter (no empty-string sentinel).
     *
     * <p>Throws on null tenantId rather than silently returning null —
     * tenantId being null at this point is a programming error (the entity's
     * tenant_id column has NOT NULL constraint; this should already be set
     * by the caller). Throwing here surfaces the bug at the encryption
     * boundary rather than letting it manifest as silent data loss when the
     * row inserts with NULL PII columns despite the caller intending to
     * encrypt. Slice-2 warroom B1 (2026-04-29).
     */
    private String encryptIfPresent(UUID tenantId, String plaintext) {
        if (plaintext == null) return null;
        if (tenantId == null) {
            throw new IllegalStateException(
                "Cannot encrypt reservation PII: entity tenantId is null. "
                + "Reservation.tenantId must be set before insert.");
        }
        return encryptionService.encryptForTenant(tenantId, KeyPurpose.RESERVATION_PII, plaintext);
    }

    public Optional<Reservation> findActiveByUserIdAndIdempotencyKey(UUID userId, String idempotencyKey) {
        List<Reservation> results = jdbcTemplate.query(
                "SELECT * FROM reservation WHERE user_id = ? AND idempotency_key = ? AND status = 'HELD'",
                rowMapper,
                userId, idempotencyKey
        );
        return results.isEmpty() ? Optional.empty() : Optional.of(results.get(0));
    }

    public Optional<Reservation> findByIdAndTenantId(UUID id, UUID tenantId) {
        List<Reservation> results = jdbcTemplate.query(
                "SELECT * FROM reservation WHERE id = ? AND tenant_id = ?",
                rowMapper,
                id, tenantId
        );
        return results.isEmpty() ? Optional.empty() : Optional.of(results.get(0));
    }

    /**
     * Phase F §D3 active-state guard. Returns the reservation only if the owning
     * tenant is ACTIVE; non-ACTIVE tenants' reservations appear as empty (caller maps
     * to 404 — no existence leak). Preferred over {@link #findByIdAndTenantId} for
     * request-bound paths.
     */
    public Optional<Reservation> findByIdAndActiveTenantId(UUID id, UUID tenantId) {
        List<Reservation> results = jdbcTemplate.query(
                "SELECT r.* FROM reservation r "
                + "INNER JOIN tenant t ON t.id = r.tenant_id "
                + "WHERE r.id = ? AND r.tenant_id = ? AND t.state = 'ACTIVE'",
                rowMapper,
                id, tenantId
        );
        return results.isEmpty() ? Optional.empty() : Optional.of(results.get(0));
    }

    public Optional<Reservation> findById(UUID id) {
        List<Reservation> results = jdbcTemplate.query(
                "SELECT * FROM reservation WHERE id = ?",
                rowMapper,
                id
        );
        return results.isEmpty() ? Optional.empty() : Optional.of(results.get(0));
    }

    public List<Reservation> findActiveByUserId(UUID tenantId, UUID userId) {
        return jdbcTemplate.query(
                "SELECT * FROM reservation WHERE tenant_id = ? AND user_id = ? AND status = 'HELD' ORDER BY created_at DESC",
                rowMapper,
                tenantId, userId
        );
    }

    /**
     * Extended user-reservation lookup for the Phase 3 "My Past Holds" view
     * (notification-deep-linking task 8.1). Filters by status list AND age
     * in days so an outreach worker can see HELD + terminal (CANCELLED,
     * EXPIRED, CONFIRMED, CANCELLED_SHELTER_DEACTIVATED) rows from the last
     * 14 days grouped by status. Both filters are optional — null means
     * "no filter on this dimension" — so existing callers that only need
     * HELD can keep using {@link #findActiveByUserId}.
     *
     * <p>PostgreSQL {@code status = ANY(?)} accepts a {@code String[]} and
     * produces the same SET-style match as an IN clause without parameter
     * expansion gymnastics. The {@code sinceDays} filter uses
     * {@code NOW() - make_interval(days => ?)} so the caller passes a plain
     * integer and the server computes the threshold (avoids client-clock
     * skew for multi-day windows).</p>
     *
     * <p>Results ordered by {@code created_at DESC} so the freshest rows
     * appear first within each status group — matches the coordinator
     * dashboard's ordering of the active HELD list.</p>
     */
    public List<Reservation> findByUserIdAndStatusesSince(
            UUID tenantId,
            UUID userId,
            String[] statuses,
            Integer sinceDays) {
        StringBuilder sql = new StringBuilder(
                "SELECT * FROM reservation WHERE tenant_id = ? AND user_id = ?");
        List<Object> args = new java.util.ArrayList<>();
        args.add(tenantId);
        args.add(userId);
        if (statuses != null && statuses.length > 0) {
            sql.append(" AND status = ANY(?)");
            args.add(statuses);
        }
        if (sinceDays != null) {
            sql.append(" AND created_at > NOW() - make_interval(days => ?)");
            args.add(sinceDays);
        }
        sql.append(" ORDER BY created_at DESC");
        return jdbcTemplate.query(sql.toString(), rowMapper, args.toArray());
    }

    public List<Reservation> findActiveByShelterId(UUID shelterId, String populationType) {
        return jdbcTemplate.query(
                "SELECT * FROM reservation WHERE shelter_id = ? AND population_type = ? AND status = 'HELD'",
                rowMapper,
                shelterId, populationType
        );
    }

    public List<Reservation> findAllHeld() {
        return jdbcTemplate.query(
                "SELECT * FROM reservation WHERE status = 'HELD'",
                rowMapper
        );
    }

    /**
     * Bed Maintenance list row (bed-maintenance #101, design D4): a HELD
     * reservation plus the creator's display name, joined at the SQL level so
     * this module does not import auth domain types (same posture as the
     * availability drift query). Encrypted client fields are deliberately not
     * selected.
     */
    public record HeldRow(UUID reservationId, UUID shelterId, String populationType,
                          UUID createdByUserId, String createdByDisplayName,
                          Instant createdAt, Instant expiresAt, String notes,
                          boolean hasClientAttribution) {}

    public List<HeldRow> findHeldRowsByTenantId(UUID tenantId) {
        return jdbcTemplate.query(
                """
                SELECT r.id, r.shelter_id, r.population_type, r.user_id, u.display_name,
                       r.created_at, r.expires_at, r.notes,
                       (r.held_for_client_name_encrypted IS NOT NULL
                        OR r.hold_notes_encrypted IS NOT NULL) AS has_client_attribution
                FROM reservation r
                LEFT JOIN app_user u ON u.id = r.user_id
                WHERE r.tenant_id = ? AND r.status = 'HELD'
                ORDER BY r.created_at ASC
                """,
                (rs, n) -> new HeldRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("shelter_id", UUID.class),
                        rs.getString("population_type"),
                        rs.getObject("user_id", UUID.class),
                        rs.getString("display_name"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("expires_at").toInstant(),
                        rs.getString("notes"),
                        rs.getBoolean("has_client_attribution")),
                tenantId
        );
    }

    /**
     * Every HELD reservation in a tenant, oldest first — the Bed Maintenance
     * list (bed-maintenance #101, design D4). RLS additionally scopes the rows;
     * the explicit tenant predicate keeps the query index-friendly and makes the
     * intent visible in the SQL.
     */
    public List<Reservation> findHeldByTenantId(UUID tenantId) {
        return jdbcTemplate.query(
                "SELECT * FROM reservation WHERE tenant_id = ? AND status = 'HELD' "
                        + "ORDER BY created_at ASC",
                rowMapper,
                tenantId
        );
    }

    /**
     * Admin release (bed-maintenance #101, design D1): HELD → CANCELLED with
     * attribution. Same guard as {@link #updateStatus} — only a HELD row
     * transitions, so a concurrent confirm/cancel/expiry wins and this returns 0.
     */
    public int cancelByAdmin(UUID id, UUID actorUserId, String reason) {
        return jdbcTemplate.update(
                "UPDATE reservation SET status = 'CANCELLED', cancelled_at = NOW(), "
                        + "cancelled_by_user_id = ?, cancellation_reason = ? "
                        + "WHERE id = ? AND status = 'HELD'",
                actorUserId, reason, id
        );
    }

    /**
     * Returns HELD reservations for a shelter, ordered soonest-to-expire first
     * (slice 4 §11 warroom M4). Order matters for the coordinator hold-list view
     * surfaced by {@code GET /api/v1/shelters/{id}/reservations}: soonest-to-
     * expire at top lets coordinators triage the most time-sensitive holds
     * without scrolling. The deactivation-cascade caller does not depend on
     * order, so the ORDER BY is a no-op for that path.
     */
    /** An active hold with nothing about the client: id, group and times only. */
    public record HeldSummary(UUID id, String populationType, java.time.Instant createdAt, java.time.Instant expiresAt) {}

    /**
     * Active holds at a shelter, soonest to expire first, selecting only the columns of
     * {@link HeldSummary}: the encrypted client columns are not read, so nothing is decrypted.
     */
    public List<HeldSummary> findHeldSummaryByShelterId(UUID shelterId) {
        return jdbcTemplate.query(
                "SELECT id, population_type, created_at, expires_at FROM reservation "
                        + "WHERE shelter_id = ? AND status = 'HELD' ORDER BY expires_at ASC",
                (rs, n) -> new HeldSummary(
                        rs.getObject("id", UUID.class), rs.getString("population_type"),
                        rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("expires_at").toInstant()),
                shelterId);
    }

    public List<Reservation> findHeldByShelterId(UUID shelterId) {
        return jdbcTemplate.query(
                "SELECT * FROM reservation WHERE shelter_id = ? AND status = 'HELD' "
                        + "ORDER BY expires_at ASC",
                rowMapper,
                shelterId
        );
    }

    public List<Reservation> findExpired() {
        return jdbcTemplate.query(
                "SELECT * FROM reservation WHERE status = 'HELD' AND expires_at < NOW()",
                rowMapper
        );
    }

    /**
     * Optimistic update: only transitions from HELD to the target status.
     * Returns the number of rows affected (0 = already transitioned, 1 = success).
     */
    public int updateStatus(UUID id, ReservationStatus newStatus) {
        String timestampCol = switch (newStatus) {
            case CONFIRMED -> "confirmed_at";
            case CANCELLED -> "cancelled_at";
            case EXPIRED -> "cancelled_at"; // reuse cancelled_at for expired timestamp
            case CANCELLED_SHELTER_DEACTIVATED -> "cancelled_at";
            default -> null;
        };

        if (timestampCol != null) {
            return jdbcTemplate.update(
                    "UPDATE reservation SET status = ?, " + timestampCol + " = NOW() WHERE id = ? AND status = 'HELD'",
                    newStatus.name(), id
            );
        }
        return jdbcTemplate.update(
                "UPDATE reservation SET status = ? WHERE id = ? AND status = 'HELD'",
                newStatus.name(), id
        );
    }

    /**
     * Acquires a PostgreSQL advisory lock for the shelter + population type combination.
     * Released automatically when the transaction ends.
     * Prevents concurrent hold creation on the same bed pool.
     */
    public void acquireAdvisoryLock(UUID shelterId, String populationType) {
        // Hash shelter ID + population type into a long for pg_advisory_xact_lock
        long lockKey = (shelterId.hashCode() * 31L) + populationType.hashCode();
        jdbcTemplate.execute("SELECT pg_advisory_xact_lock(" + lockKey + ")");
    }

    public int countActiveByShelterId(UUID shelterId, String populationType) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM reservation WHERE shelter_id = ? AND population_type = ? AND status = 'HELD'",
                Integer.class,
                shelterId, populationType
        );
        return count != null ? count : 0;
    }
}
