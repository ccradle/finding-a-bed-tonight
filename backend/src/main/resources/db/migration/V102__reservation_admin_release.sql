-- V102: reservation — admin-release attribution
-- OpenSpec bed-maintenance (#101), design D3.
--
-- A CoC admin may now end another user's HELD reservation through
-- POST /api/v1/admin/bed-holds/{id}/release with a required reason. The two
-- columns record who did it and why, so My Past Holds can tell the hold's
-- creator "Released by your CoC admin: <reason>" instead of implying a
-- self-cancellation. Creator cancels and expiry leave both NULL.
--
-- No backfill: every existing CANCELLED row was creator- or system-initiated.
-- No RLS change: the columns live on a table already under tenant policies.
ALTER TABLE reservation
    ADD COLUMN IF NOT EXISTS cancelled_by_user_id UUID REFERENCES app_user(id),
    ADD COLUMN IF NOT EXISTS cancellation_reason  TEXT;

COMMENT ON COLUMN reservation.cancelled_by_user_id IS
    'COC_ADMIN who released this hold via /api/v1/admin/bed-holds (bed-maintenance, #101). NULL for creator cancel, expiry, and shelter-deactivation cascade.';
COMMENT ON COLUMN reservation.cancellation_reason IS
    'Operator-supplied reason (1-500 chars) for an admin release. Operational text, not client PII. NULL unless cancelled_by_user_id is set.';
