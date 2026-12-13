-- V101: refresh_token — issued refresh tokens by signature hash, with families
-- OpenSpec auth-brute-force-and-refresh-rotation, design D7/D8 (#248).
--
-- Keyed by the SHA-256 hex of the JWT signature segment (the same derivation
-- JwtService uses for its claims cache). No token string is ever stored.
-- jti is nullable because tokens issued before this release carry none and are
-- enrolled on first use (design D7 step 2). key_generation records the tenant
-- JWT key generation the token was signed under so the ten-second concurrency
-- leeway can re-sign the successor deterministically (design D8).
--
-- RLS: the password_reset_token shape (V68/V69) — the lookup by hash precedes
-- tenant binding, so SELECT is permissive; every write is restricted to the
-- bound tenant and FORCE applies to the owner role too. RefreshTokenService
-- binds app.tenant_id with set_config(..., true) as the first statement of
-- its own transaction (PasswordResetTokenPersister pattern).
-- Forward-only; no SECURITY DEFINER; IF NOT EXISTS convention.

CREATE TABLE IF NOT EXISTS refresh_token (
    token_hash        CHAR(64)    PRIMARY KEY,                 -- sha256 hex of the JWT signature segment
    jti               UUID,                                    -- NULL for pre-cutover tokens enrolled on first use
    family_id         UUID        NOT NULL,
    user_id           UUID        NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    tenant_id         UUID        NOT NULL REFERENCES tenant(id) ON DELETE CASCADE,
    key_generation    INT         NOT NULL,                    -- tenant JWT key generation at signing (design D8 re-sign)
    kid               UUID,                                    -- kid header the token was signed with; re-sign reproduces the exact header (NULL for legacy no-kid tokens)
    issued_at         TIMESTAMPTZ NOT NULL,
    expires_at        TIMESTAMPTZ NOT NULL,
    used_at           TIMESTAMPTZ,                             -- set by the compare-and-set rotation (design D7 step 4)
    replaced_by_hash  CHAR(64),                                -- successor token_hash
    revoked_at        TIMESTAMPTZ
);

COMMENT ON TABLE refresh_token IS
    'Issued refresh tokens keyed by signature hash. Single use: rotation marks used_at + replaced_by_hash; reuse beyond the leeway revokes the whole family_id. Design D7/D8.';
COMMENT ON COLUMN refresh_token.key_generation IS
    'Tenant JWT key generation the token was signed under; lets the leeway path re-sign the successor byte-identically (design D8).';

CREATE INDEX IF NOT EXISTS idx_refresh_token_family  ON refresh_token(family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_token_expires ON refresh_token(expires_at);
CREATE INDEX IF NOT EXISTS idx_refresh_token_user    ON refresh_token(user_id);

ALTER TABLE refresh_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_token FORCE ROW LEVEL SECURITY;

CREATE POLICY rt_select_all ON refresh_token
    FOR SELECT USING (true);
CREATE POLICY rt_insert_permissive ON refresh_token
    FOR INSERT WITH CHECK (true);
CREATE POLICY rt_update_permissive ON refresh_token
    FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY rt_delete_permissive ON refresh_token
    FOR DELETE USING (true);
CREATE POLICY rt_insert_restrictive ON refresh_token
    AS RESTRICTIVE
    FOR INSERT WITH CHECK (tenant_id = fabt_current_tenant_id());
CREATE POLICY rt_update_restrictive ON refresh_token
    AS RESTRICTIVE
    FOR UPDATE
    USING (tenant_id = fabt_current_tenant_id())
    WITH CHECK (tenant_id = fabt_current_tenant_id());
CREATE POLICY rt_delete_restrictive ON refresh_token
    AS RESTRICTIVE
    FOR DELETE USING (tenant_id = fabt_current_tenant_id());

-- GRANTs: ALTER DEFAULT PRIVILEGES (V16) covers fabt_app for new tables; the
-- scheduled prune (DELETE by expires_at) runs as fabt_app under a SYSTEM-tenant
-- binding per tenant, or as the owner in maintenance, see RefreshTokenService.
GRANT SELECT, INSERT, UPDATE, DELETE ON refresh_token TO fabt_app;
