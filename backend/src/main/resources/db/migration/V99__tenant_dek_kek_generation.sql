-- V99 — tenant_dek.kek_generation: which master-KEK generation wrapped each DEK
--
-- Per the master-kek-dual-key-accept openspec change (design D1/D2, 2026-11-28):
-- the master KEK (FABT_ENCRYPTION_KEY) gains an integer generation
-- (FABT_ENCRYPTION_KEK_GENERATION, default 1). Every tenant_dek row records the
-- generation of the KEK whose HKDF-derived wrapping key wrapped its
-- wrapped_dek, so a rotation can unwrap rows with the previous key during a
-- window and re-wrap them under the current key (KekRewrapService).
--
-- Generation 1 rows keep the pre-change HKDF context ("fabt:v1:<tenant>:kek-wrap")
-- so existing wrapped_dek bytes unwrap exactly as before; generation >= 2 binds
-- the generation into the context ("fabt:v2:<tenant>:kek-wrap:<gen>").
--
-- ADD COLUMN ... DEFAULT <constant> is a catalog-only change on PostgreSQL 11+
-- (no table rewrite); the table has 2 rows on prod at the time of writing.
-- Forward-only. Rollback of the feature does not require dropping the column.

ALTER TABLE tenant_dek
    ADD COLUMN IF NOT EXISTS kek_generation INT NOT NULL DEFAULT 1;

ALTER TABLE tenant_dek
    ADD CONSTRAINT tenant_dek_kek_generation_positive CHECK (kek_generation >= 1);

COMMENT ON COLUMN tenant_dek.kek_generation IS
    'Master-KEK generation (FABT_ENCRYPTION_KEK_GENERATION) whose derived wrapping key wrapped wrapped_dek. 1 = original key. Rows below the current generation are re-wrapped by KekRewrapService while FABT_ENCRYPTION_KEY_PREVIOUS is configured.';
