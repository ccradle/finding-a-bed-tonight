-- V100: per-account login throttle state on app_user
-- OpenSpec auth-brute-force-and-refresh-rotation, design D1/D2 (#247).
--
-- Three columns, updated by LoginThrottleService with a single atomic UPDATE ...
-- RETURNING that touches only these columns (never the Spring Data aggregate
-- save(), which would rewrite every column). app_user carries no row-level
-- security (V67/V69 regulate other tables), so no policy changes here.
-- Forward-only; additive with defaults; no backfill; no SECURITY DEFINER.

ALTER TABLE app_user ADD COLUMN IF NOT EXISTS failed_login_count INT NOT NULL DEFAULT 0;
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS login_cooldown_until TIMESTAMPTZ;
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS password_auth_disabled_until TIMESTAMPTZ;

COMMENT ON COLUMN app_user.failed_login_count IS
    'Consecutive EVALUATED wrong-password logins (attempts refused during a cooldown or disablement do not count). Reset to 0 on success and by both password-reset paths. Design D1.';
COMMENT ON COLUMN app_user.login_cooldown_until IS
    'Password logins are refused without evaluation until this instant. Set from the 5th consecutive failure as min(5s * 2^(n-5), 15min) from the JVM clock. NULL = no cooldown. Design D2.';
COMMENT ON COLUMN app_user.password_auth_disabled_until IS
    'Set to now + 24h when failed_login_count reaches 100 (NIST SP 800-63B rev 4 upper bound); password login refused until then or until a reset path clears it. NULL = enabled. Design D2.';
