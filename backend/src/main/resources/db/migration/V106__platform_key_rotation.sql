-- V106: rotating the platform sign-in token signing key (#215).
--
-- platform_key_material has had generations since V87, and no way to move to the next one except
-- a hand-written update by the table owner. This adds what a rotation needs:
--
--   rotated_at    when a generation stopped being the active one
--   accept_until  until when tokens it signed may still be accepted (equal to rotated_at for an
--                 immediate rotation). The application also caps this at the token lifetime, so a
--                 value edited by hand cannot buy a longer window.
--
-- and one function, platform_key_material_rotate, which is the only way the application role can
-- rotate: fabt_app keeps SELECT only on the table (V87).

ALTER TABLE platform_key_material
    ADD COLUMN rotated_at   TIMESTAMPTZ,
    ADD COLUMN accept_until TIMESTAMPTZ;

-- No inactive row exists in any environment we run; this keeps the constraint safe if one does.
UPDATE platform_key_material
   SET rotated_at = created_at, accept_until = created_at
 WHERE active = false;

ALTER TABLE platform_key_material
    ADD CONSTRAINT platform_key_material_retired_fields CHECK (
        (active = true  AND rotated_at IS NULL     AND accept_until IS NULL)
     OR (active = false AND rotated_at IS NOT NULL AND accept_until IS NOT NULL
         AND accept_until >= rotated_at));

COMMENT ON COLUMN platform_key_material.rotated_at IS
    'When this generation was retired. NULL while active.';
COMMENT ON COLUMN platform_key_material.accept_until IS
    'Tokens signed by this retired generation are accepted until this time at most. The application also refuses them after rotated_at plus the token lifetime.';

-- Retires the active generation, makes the given key the next generation, and erases the key
-- bytes of every retired generation whose window has ended. One call, one transaction.
--
--   p_window_seconds  how long the retired key stays acceptable; 0 to 900. Ignored when
--                     p_immediate is true.
--   p_immediate       no window for the generation being retired, and the window of every
--                     earlier generation ends now as well.
CREATE OR REPLACE FUNCTION platform_key_material_rotate(
    p_id             UUID,
    p_kid            TEXT,
    p_key_bytes      BYTEA,
    p_immediate      BOOLEAN,
    p_window_seconds INTEGER
) RETURNS TABLE (
    old_generation INTEGER,
    old_kid        TEXT,
    new_generation INTEGER,
    old_accept_until TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_old_id         UUID;
    v_old_generation INTEGER;
    v_old_kid        TEXT;
    v_now            TIMESTAMPTZ := clock_timestamp();
    v_until          TIMESTAMPTZ;
BEGIN
    IF p_id IS NULL OR p_kid IS NULL OR p_key_bytes IS NULL OR octet_length(p_key_bytes) < 32 THEN
        RAISE EXCEPTION 'platform_key_material_rotate: id, kid and a key of at least 32 bytes are required';
    END IF;
    IF p_window_seconds IS NULL OR p_window_seconds < 0 OR p_window_seconds > 900 THEN
        RAISE EXCEPTION 'platform_key_material_rotate: window must be 0 to 900 seconds';
    END IF;

    SELECT k.id, k.generation, k.kid
      INTO v_old_id, v_old_generation, v_old_kid
      FROM public.platform_key_material k
     WHERE k.active = true
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'platform_key_material_rotate: no active generation to rotate from';
    END IF;

    v_until := CASE WHEN COALESCE(p_immediate, false) THEN v_now
                    ELSE v_now + make_interval(secs => p_window_seconds) END;

    UPDATE public.platform_key_material
       SET active = false, rotated_at = v_now, accept_until = v_until
     WHERE id = v_old_id;

    -- An immediate rotation is for a suspected exposure, and the exposed key may be an earlier
    -- generation that is still inside its own window. Close every window, not only this one.
    IF COALESCE(p_immediate, false) THEN
        UPDATE public.platform_key_material
           SET accept_until = v_now
         WHERE active = false
           AND accept_until > v_now;
    END IF;

    INSERT INTO public.platform_key_material (id, generation, kid, key_bytes, active)
    VALUES (p_id, v_old_generation + 1, p_kid, p_key_bytes, true);

    -- A key that can no longer be accepted has no further use. The row stays as the record.
    UPDATE public.platform_key_material
       SET key_bytes = ''::bytea
     WHERE active = false
       AND accept_until <= v_now
       AND octet_length(key_bytes) > 0;

    RETURN QUERY SELECT v_old_generation, v_old_kid, v_old_generation + 1, v_until;
END;
$$;

REVOKE ALL ON FUNCTION platform_key_material_rotate(UUID, TEXT, BYTEA, BOOLEAN, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_key_material_rotate(UUID, TEXT, BYTEA, BOOLEAN, INTEGER) TO fabt_app;

DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fabt') THEN
        ALTER FUNCTION platform_key_material_rotate(UUID, TEXT, BYTEA, BOOLEAN, INTEGER) OWNER TO fabt;
    END IF;
END
$$;
