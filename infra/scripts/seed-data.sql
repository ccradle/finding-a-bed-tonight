-- Seed data for local development
-- Run after Flyway migrations: psql -U fabt -d fabt -f seed-data.sql
--
-- Phase G-4.4 §5.13 prereq (warroom Pre-spec 3 Marcus HIGH): runtime guard.
-- This script seeds dev-only credentials (password=admin123, well-known
-- bcrypt hashes, the RFC 4648 §10 test TOTP secret JBSWY3DPEHPK3PXP for
-- the bootstrap platform_user). Running it against any non-dev/test
-- database would leak those credentials into a real environment. The
-- guard below halts execution if the database name does NOT contain
-- 'dev' or 'test'.
--
-- This belongs in the script itself rather than wrapper bash because
-- operators can invoke psql -f directly without going through
-- dev-start.sh.
--
-- **CRITICAL (warroom 2026-04-26):** the prod database is ALSO named
-- 'fabt' (verified across compose / CI / runbook). An earlier version
-- of this guard allowed bare 'fabt' as a dockerized-dev default — that
-- DEFEATED the guard in production. Now the guard requires the DB name
-- to contain literal 'dev' or 'test'; the dockerized-dev default needs
-- the explicit GUC override (dev-start.sh sets it).
--
-- To seed against a default-named dev DB (e.g. dev-start.sh's 'fabt'
-- container, or a contributor's local sandbox), set the GUC override:
-- PGOPTIONS='-c fabt.seed_force=1' psql -d <dbname> -f seed-data.sql.
-- For prod, the guard is intentionally one-way: there is no operator
-- need to seed dev credentials in prod, so the override is a deliberate
-- step that only dev tooling takes.
\set ON_ERROR_STOP on
DO $$
DECLARE
    db_name TEXT := current_database();
    forced  TEXT := NULLIF(current_setting('fabt.seed_force', true), '');
BEGIN
    IF forced = '1' THEN
        RAISE NOTICE 'seed-data.sql: fabt.seed_force=1 — bypassing dev/test name check on database "%"', db_name;
        RETURN;
    END IF;
    IF lower(db_name) NOT LIKE '%dev%'
       AND lower(db_name) NOT LIKE '%test%' THEN
        RAISE EXCEPTION
            'seed-data.sql REFUSES to run against database "%": name does not contain ''dev'' or ''test''. '
            'This script seeds dev-only credentials (admin123 password, RFC 4648 test TOTP secret JBSWY3DPEHPK3PXP) and '
            'is intended ONLY for local dev or CI test fixtures. The dockerized dev default ''fabt'' must use the GUC '
            'override (dev-start.sh sets this automatically): PGOPTIONS=''-c fabt.seed_force=1'' psql -d fabt -f seed-data.sql. '
            'Prod DBs are named ''fabt'' as well; the override gate is what keeps prod safe.',
            db_name;
    END IF;
END
$$;

-- Default tenant
INSERT INTO tenant (id, name, slug, config, created_at, updated_at)
VALUES (
    'a0000000-0000-0000-0000-000000000001',
    'Development CoC',
    'dev-coc',
    -- Round 5 §16.E (revised): dev-coc has features.reentryMode=true so the
    -- existing reentry-* Playwright specs (which auth via @dev.fabt.org users)
    -- continue to surface reentry filters/dialog/eligibility. The "gate works"
    -- side-by-side demonstration is done by §16.D's reentry-mode-gate spec
    -- which creates an ephemeral non-reentry tenant on-the-fly per
    -- feedback_isolated_test_data.
    '{"api_key_auth_enabled": true, "default_locale": "en", "hold_duration_minutes": 90, "dv_referral_expiry_minutes": 240, "dv_address_visibility": "ADMIN_AND_ASSIGNED", "dv_policy_enabled": true, "hmis_vendors": [], "features": {"reentryMode": true}, "observability": {"prometheus_enabled": true, "tracing_enabled": false, "tracing_endpoint": "http://localhost:4318/v1/traces", "monitor_stale_interval_minutes": 5, "monitor_dv_canary_interval_minutes": 15, "monitor_temperature_interval_minutes": 60, "temperature_threshold_f": 32}}',
    NOW(), NOW()
) ON CONFLICT (slug) DO NOTHING;

-- Admin user (dvAccess=true, password: admin123)
-- BCrypt hash of 'admin123'
-- G-4.4: roles array includes both PLATFORM_ADMIN and COC_ADMIN to mirror the
-- V87 backfill on existing app_users. Without COC_ADMIN, fresh dev databases
-- would have admin@dev unable to hit /api/v1/users/** etc. (G-4.4 stripped
-- PLATFORM_ADMIN from the URL rules per V87 backfill posture).
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES (
    'b0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000001',
    'admin@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'Dev Admin',
    ARRAY['PLATFORM_ADMIN', 'COC_ADMIN'],
    true,
    NOW(), NOW()
) ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- Outreach worker (dvAccess=false, password: admin123)
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES (
    'b0000000-0000-0000-0000-000000000002',
    'a0000000-0000-0000-0000-000000000001',
    'outreach@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'Dev Outreach Worker',
    ARRAY['OUTREACH_WORKER'],
    false,
    NOW(), NOW()
) ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- CoC Admin (password: admin123)
-- dv_access=true: CoC admins running the DV escalation queue (T-13 onward)
-- need DV access to see referral_token rows protected by the dv_shelter_access
-- RLS policy. Without this flag, the admin queue is empty even though the
-- admin is authorized (war room round 9 fix — coc-admin-escalation Session 6).
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES (
    'b0000000-0000-0000-0000-000000000003',
    'a0000000-0000-0000-0000-000000000001',
    'cocadmin@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'Dev CoC Admin',
    ARRAY['COC_ADMIN'],
    true,
    NOW(), NOW()
) ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- DV outreach worker (dvAccess=true, password: admin123)
-- Persona: DV-certified outreach worker who can see DV shelters with redacted addresses
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES (
    'b0000000-0000-0000-0000-000000000005',
    'a0000000-0000-0000-0000-000000000001',
    'dv-outreach@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'DV Outreach Worker',
    ARRAY['OUTREACH_WORKER'],
    true,
    NOW(), NOW()
) ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- DV shelter coordinator (COORDINATOR + dvAccess=true, password: admin123)
-- Persona: Sandra Kim — shelter coordinator who screens DV referrals and receives notifications.
-- This is the user who receives referral.requested notifications when a DV outreach worker
-- submits a referral. Must be assigned to DV shelters (see coordinator_assignment below).
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES (
    'b0000000-0000-0000-0000-000000000006',
    'a0000000-0000-0000-0000-000000000001',
    'dv-coordinator@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'DV Shelter Coordinator',
    ARRAY['COORDINATOR'],
    true,
    NOW(), NOW()
) ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- Deactivated user (for admin panel screenshots and testing)
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, status, created_at, updated_at)
VALUES (
    'b0000000-0000-0000-0000-000000000004',
    'a0000000-0000-0000-0000-000000000001',
    'former@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'Former Staff Member',
    ARRAY['OUTREACH_WORKER'],
    false,
    'DEACTIVATED',
    NOW(), NOW()
) ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- Sample OAuth2 provider (Google, for local testing — replace client ID/secret with real values)
INSERT INTO tenant_oauth2_provider (id, tenant_id, provider_name, client_id, client_secret_encrypted, issuer_uri, enabled, created_at)
VALUES (
    'c0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000001',
    'google',
    'REPLACE_WITH_GOOGLE_CLIENT_ID',
    'REPLACE_WITH_GOOGLE_CLIENT_SECRET',
    'https://accounts.google.com',
    false,
    NOW()
) ON CONFLICT (tenant_id, provider_name) DO NOTHING;

-- Keycloak provider (local dev — enabled when using --oauth2 profile)
INSERT INTO tenant_oauth2_provider (id, tenant_id, provider_name, client_id, client_secret_encrypted, issuer_uri, enabled, created_at)
VALUES (
    'c0000000-0000-0000-0000-000000000002',
    'a0000000-0000-0000-0000-000000000001',
    'keycloak',
    'fabt-ui',
    'not-used-public-client',
    'http://localhost:8180/realms/fabt-dev',
    false,
    NOW()
) ON CONFLICT (tenant_id, provider_name) DO NOTHING;

-- ============================================================================
-- SHELTERS — 11 shelters in a Wake County CoC network
-- Designed as a coherent "day in the life" scenario for demo walkthroughs.
-- Story: Darius (outreach worker) searches for beds at 11:14 PM for a family
-- of five. Sandra (coordinator) updated her shelters earlier in the evening.
-- ============================================================================

INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, phone, latitude, longitude, dv_shelter, created_at, updated_at) VALUES
-- Family shelters (3) — Darius's search for FAMILY_WITH_CHILDREN returns these
('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Crabtree Valley Family Haven', '4325 Glenwood Ave', 'Raleigh', 'NC', '27612', '919-555-0101', 35.8401, -78.6807, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Capital Boulevard Family Center', '1420 Capital Blvd', 'Raleigh', 'NC', '27603', '919-555-0102', 35.7942, -78.6295, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'New Beginnings Family Shelter', '3000 Poole Rd', 'Raleigh', 'NC', '27610', '919-555-0103', 35.7717, -78.5857, false, NOW(), NOW()),
-- General shelters
('d0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'Oak City Community Shelter', '314 E Hargett St', 'Raleigh', 'NC', '27601', '919-555-0104', 35.7796, -78.6382, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'South Wilmington Haven', '820 S Wilmington St', 'Raleigh', 'NC', '27601', '919-555-0105', 35.7723, -78.6362, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'Downtown Warming Station', '128 E Davie St', 'Raleigh', 'NC', '27601', '919-555-0106', 35.7769, -78.6371, false, NOW(), NOW()),
-- Specialized shelters
('d0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000001', 'Wake County Veterans Home', '200 Fayetteville St', 'Raleigh', 'NC', '27601', '919-555-0107', 35.7780, -78.6389, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000001', 'Youth Hope Center', '110 S McDowell St', 'Raleigh', 'NC', '27601', '919-555-0108', 35.7748, -78.6406, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', 'Women of Hope Shelter', '501 W Cabarrus St', 'Raleigh', 'NC', '27603', '919-555-0109', 35.7822, -78.6477, false, NOW(), NOW()),
('d0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'Helping Hand Recovery Center', '615 Chapanoke Rd', 'Raleigh', 'NC', '27603', '919-555-0110', 35.7504, -78.6566, false, NOW(), NOW())
ON CONFLICT DO NOTHING;

-- DV shelters (invisible to non-DV-authorized users)
-- 3 DV shelters required: dual-threshold suppression (DV_MIN_SHELTER_COUNT=3, DV_MIN_CELL_SIZE=5)
-- prevents small-cell inference in HMIS export and analytics aggregation
--
-- Slice 4 §11/§12: V91 shelter_dv_implies_dv_type CHECK constraint requires
-- shelter_type='DV' whenever dv_shelter=TRUE. Separate INSERT with explicit
-- shelter_type column so the constraint is satisfied at INSERT time.
INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, phone, latitude, longitude, dv_shelter, shelter_type, created_at, updated_at) VALUES
('d0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', 'Safe Haven DV Shelter', '999 Undisclosed Ave', 'Raleigh', 'NC', '27601', '919-555-0199', 35.7800, -78.6400, true, 'DV', NOW(), NOW()),
('d0000000-0000-0000-0000-000000000012', 'a0000000-0000-0000-0000-000000000001', 'Harbor House', '998 Undisclosed Ave', 'Raleigh', 'NC', '27601', '919-555-0198', 35.7810, -78.6410, true, 'DV', NOW(), NOW()),
('d0000000-0000-0000-0000-000000000013', 'a0000000-0000-0000-0000-000000000001', 'Bridges to Safety', '997 Undisclosed Ave', 'Raleigh', 'NC', '27601', '919-555-0197', 35.7820, -78.6420, true, 'DV', NOW(), NOW())
ON CONFLICT DO NOTHING;

-- Shelter constraints
-- Caption 4: Crabtree Valley must have pets_allowed=true, wheelchair_accessible=true
INSERT INTO shelter_constraints (shelter_id, sobriety_required, id_required, referral_required, pets_allowed, wheelchair_accessible, curfew_time, max_stay_days, population_types_served) VALUES
('d0000000-0000-0000-0000-000000000001', false, false, false, true,  true,  '21:00', 180, ARRAY['FAMILY_WITH_CHILDREN']),
('d0000000-0000-0000-0000-000000000002', false, false, false, true,  true,  '21:00', 180, ARRAY['FAMILY_WITH_CHILDREN']),
('d0000000-0000-0000-0000-000000000003', false, false, false, true,  true,  '21:00', 90,  ARRAY['FAMILY_WITH_CHILDREN']),
('d0000000-0000-0000-0000-000000000004', false, false, false, false, true,  '22:00', 90,  ARRAY['SINGLE_ADULT']),
('d0000000-0000-0000-0000-000000000005', false, true,  false, false, false, '23:00', 30,  ARRAY['SINGLE_ADULT', 'VETERAN']),
('d0000000-0000-0000-0000-000000000006', false, false, false, false, true,  NULL,    1,   ARRAY['SINGLE_ADULT']),
('d0000000-0000-0000-0000-000000000007', true,  true,  true,  false, true,  '22:00', 365, ARRAY['VETERAN']),
('d0000000-0000-0000-0000-000000000008', false, false, false, false, false, NULL,    90,  ARRAY['YOUTH_18_24', 'YOUTH_UNDER_18']),
('d0000000-0000-0000-0000-000000000009', false, false, false, false, true,  '22:00', 180, ARRAY['WOMEN_ONLY']),
('d0000000-0000-0000-0000-000000000010', true,  true,  true,  false, false, '20:00', 365, ARRAY['SINGLE_ADULT']),
('d0000000-0000-0000-0000-000000000011', false, false, true,  true,  true,  NULL,    NULL,ARRAY['DV_SURVIVOR', 'WOMEN_ONLY', 'FAMILY_WITH_CHILDREN']),
('d0000000-0000-0000-0000-000000000012', false, false, true,  false, true,  NULL,    NULL,ARRAY['DV_SURVIVOR', 'WOMEN_ONLY']),
('d0000000-0000-0000-0000-000000000013', false, false, true,  true,  true,  NULL,    NULL,ARRAY['DV_SURVIVOR', 'FAMILY_WITH_CHILDREN'])
ON CONFLICT DO NOTHING;

-- NOTE: shelter_capacity table dropped in V20 — beds_total is now single-sourced
-- from bed_availability snapshots below. No separate capacity INSERT needed.

-- Coordinator assignments
-- Sandra (cocadmin) manages the 3 family shelters + Oak City + Women of Hope
-- Admin assigned to DV shelter (required for DV capture script coordinator views)
INSERT INTO coordinator_assignment (user_id, shelter_id) VALUES
('b0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001'),
('b0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000002'),
('b0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000003'),
('b0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000004'),
('b0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000009'),
('b0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000011'),
-- DV coordinator assigned to all 3 DV shelters (receives referral notifications)
('b0000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-000000000011'),
('b0000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-000000000012'),
('b0000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-000000000013')
ON CONFLICT DO NOTHING;

-- ============================================================================
-- BED AVAILABILITY SNAPSHOTS — "Day in the life" timeline
--
-- Story timeline (all times relative to NOW()):
--   Sandra updated Oak City + Women of Hope at ~10:45 PM (30 min ago)
--   Crabtree Valley coordinator updated at ~11:00 PM (12 min ago) — caption 4
--   Capital Blvd coordinator updated at ~11:02 PM (10 min ago)
--   New Beginnings coordinator updated at ~11:05 PM (7 min ago)
--   Downtown Warming updated at ~11:07 PM (5 min ago) — always fresh
--   At 11:14 PM, Darius searches for FAMILY_WITH_CHILDREN → 3 green results
--
-- Total beds: 415 | Occupied: 324 | Utilization: 78.1%
-- ============================================================================
INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold, accepting_new_guests, snapshot_ts, updated_by, notes) VALUES
-- Crabtree Valley Family Haven (20 family, 14 occupied = 6 available) — Darius taps this one
('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'FAMILY_WITH_CHILDREN', 20, 14, 0, true, NOW() - INTERVAL '12 minutes', 'seed', 'Evening update'),
-- Capital Blvd Family (30 family, 27 occupied, 1 held = 2 available)
('d0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'FAMILY_WITH_CHILDREN', 30, 27, 1, true, NOW() - INTERVAL '10 minutes', 'seed', 'Near capacity'),
-- New Beginnings Family (25 family, 12 occupied = 13 available)
('d0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'FAMILY_WITH_CHILDREN', 25, 12, 0, true, NOW() - INTERVAL '7 minutes', 'seed', 'Plenty of room'),
-- Oak City Community (50 single, 42 occupied = 8 available)
('d0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT', 50, 42, 0, true, NOW() - INTERVAL '30 minutes', 'seed', 'Evening count'),
-- South Wilmington (25 single, 25 occupied = FULL | 10 veteran, 5 occupied = 5 available)
('d0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT', 25, 25, 0, false, NOW() - INTERVAL '2 hours', 'seed', 'Full since 6pm'),
('d0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'VETERAN', 10, 5, 0, true, NOW() - INTERVAL '2 hours', 'seed', NULL),
-- Downtown Warming Station (100 single, 82 occupied, 3 held = 15 available)
('d0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT', 100, 82, 3, true, NOW() - INTERVAL '5 minutes', 'seed', 'Recently updated'),
-- Wake County Veterans Home (40 veteran, 33 occupied = 7 available)
('d0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000001', 'VETERAN', 40, 33, 0, true, NOW() - INTERVAL '1 hour', 'seed', 'Shift change update'),
-- Youth Hope (20 youth 18-24, 16 occupied = 4 available | 15 youth <18, 15 occupied = FULL)
('d0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000001', 'YOUTH_18_24', 20, 16, 0, true, NOW() - INTERVAL '20 minutes', 'seed', NULL),
('d0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000001', 'YOUTH_UNDER_18', 15, 15, 0, false, NOW() - INTERVAL '20 minutes', 'seed', 'Full — waitlist active'),
-- Women of Hope (35 women, 24 occupied = 11 available)
('d0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', 'WOMEN_ONLY', 35, 24, 0, true, NOW() - INTERVAL '30 minutes', 'seed', NULL),
-- Helping Hand Recovery (20 single, 18 occupied, 1 held = 1 available — sobriety required)
('d0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT', 20, 18, 1, true, NOW() - INTERVAL '3 hours', 'seed', 'Stale — coordinator off shift'),
-- Safe Haven DV (15 dv_survivor, 8 occupied = 7 available | 10 family, 5 occupied = 5 available)
('d0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', 'DV_SURVIVOR', 15, 8, 0, true, NOW() - INTERVAL '1 hour', 'seed', NULL),
('d0000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', 'FAMILY_WITH_CHILDREN', 10, 5, 0, true, NOW() - INTERVAL '1 hour', 'seed', NULL),
-- Harbor House DV (8 dv_survivor, 6 occupied = 2 available)
('d0000000-0000-0000-0000-000000000012', 'a0000000-0000-0000-0000-000000000001', 'DV_SURVIVOR', 8, 6, 0, true, NOW() - INTERVAL '2 hours', 'seed', NULL),
-- Bridges to Safety DV (10 dv_survivor, 7 occupied = 3 available | 6 family, 4 occupied = 2 available)
('d0000000-0000-0000-0000-000000000013', 'a0000000-0000-0000-0000-000000000001', 'DV_SURVIVOR', 10, 7, 0, true, NOW() - INTERVAL '90 minutes', 'seed', NULL),
('d0000000-0000-0000-0000-000000000013', 'a0000000-0000-0000-0000-000000000001', 'FAMILY_WITH_CHILDREN', 6, 4, 0, true, NOW() - INTERVAL '90 minutes', 'seed', NULL)
ON CONFLICT DO NOTHING;
-- Utilization check: total=415+8+10+6=439, occupied=326+6+7+4=343, on_hold=5
-- 343/439 = 78.1% ✓ | DV shelters: 3 distinct, 49 total DV beds > suppression thresholds ✓

-- =====================================================================
-- Reservations — back every bed_availability row with beds_on_hold > 0
-- with real HELD reservation rows (Issue #102 RCA, bed-hold-integrity).
--
-- Without this seed block the runtime invariant
--   beds_on_hold === COUNT(reservation WHERE shelter+population HELD)
-- is violated at startup, the new reconciliation tasklet would correct
-- the cache to zero on first run, and the demo would lose the visible
-- "held bed" state. Pairs with the V45 backfill migration.
--
-- expires_at values are spread across the hold lifecycle so the demo
-- naturally shows the countdown timer at multiple stages without an
-- operator having to create new reservations. All values are in the
-- future so the auto-expiry job does not clean these up during a demo.
--
-- Wrapped in a single transaction with the matching bed_availability
-- snapshot insert below: if the script crashes between the two blocks,
-- the DB is left in the same drift state we started with rather than
-- a half-committed reverse-drift state. Per Elena Vasquez (war room
-- 2026-04-11) — atomicity matters even in seed scripts.
-- =====================================================================
BEGIN;

INSERT INTO reservation (id, shelter_id, tenant_id, population_type, user_id, status, expires_at, notes)
VALUES
    -- Capital Blvd Family — beds_on_hold = 1
    ('b1000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002',
     'a0000000-0000-0000-0000-000000000001', 'FAMILY_WITH_CHILDREN',
     'b0000000-0000-0000-0000-000000000001', 'HELD',
     NOW() + INTERVAL '85 minutes', 'Seed: hold for demo realism (near full lifecycle)'),

    -- Downtown Warming Station — beds_on_hold = 3 (three holds at varied lifecycle stages)
    ('b1000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000006',
     'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT',
     'b0000000-0000-0000-0000-000000000001', 'HELD',
     NOW() + INTERVAL '15 minutes', 'Seed: hold for demo realism (near expiry)'),
    ('b1000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000006',
     'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT',
     'b0000000-0000-0000-0000-000000000001', 'HELD',
     NOW() + INTERVAL '45 minutes', 'Seed: hold for demo realism (mid-window)'),
    ('b1000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000006',
     'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT',
     'b0000000-0000-0000-0000-000000000001', 'HELD',
     NOW() + INTERVAL '80 minutes', 'Seed: hold for demo realism (early in window)'),

    -- Helping Hand Recovery — beds_on_hold = 1
    ('b1000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-000000000010',
     'a0000000-0000-0000-0000-000000000001', 'SINGLE_ADULT',
     'b0000000-0000-0000-0000-000000000001', 'HELD',
     NOW() + INTERVAL '10 minutes', 'Seed: hold for demo realism (near expiry, sobriety required)')
ON CONFLICT (id) DO NOTHING;
-- Reservation count: 1 + 3 + 1 = 5 ✓ (matches sum of seeded beds_on_hold values)

-- =====================================================================
-- Component 6 ordering fix (Issue #102 RCA, war room 2026-04-11):
-- Write fresh bed_availability snapshots for the 3 orphan pairs *after*
-- the seed reservations land. Without this block, V45__backfill runs
-- during Spring context init BEFORE this script — at migration time the
-- reservation table has zero HELD rows, so V45 writes corrective
-- snapshots of beds_on_hold=0 for these 3 pairs. Then this script
-- inserts 5 HELD reservations, creating reverse drift (snapshot=0,
-- held=1/3/1). The reconciliation tasklet catches it within 5 minutes,
-- but those 5 minutes are a phantom-LOW window where outreach workers
-- see fewer beds than they should. This block closes the window.
--
-- Uses clock_timestamp() (NOT NOW()) so the new rows are strictly later
-- than the V45 backfill rows (which also use clock_timestamp() but ran
-- during backend startup, before this script). beds_total/beds_occupied
-- mirror the upstream orphan rows at lines 273/282/291 to preserve the
-- existing demo state. accepting_new_guests is set explicitly per Elena.
-- =====================================================================
INSERT INTO bed_availability (
    shelter_id, tenant_id, population_type, beds_total, beds_occupied,
    beds_on_hold, accepting_new_guests, snapshot_ts, updated_by, notes, overflow_beds
)
VALUES
    -- Capital Blvd Family — 1 HELD seed reservation
    ('d0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
     'FAMILY_WITH_CHILDREN', 30, 27, 1, true, clock_timestamp(),
     'seed-component-6-bed-hold-fix', 'Seed: matches Component 6 reservations', 0),
    -- Downtown Warming Station — 3 HELD seed reservations
    ('d0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001',
     'SINGLE_ADULT', 100, 82, 3, true, clock_timestamp(),
     'seed-component-6-bed-hold-fix', 'Seed: matches Component 6 reservations', 0),
    -- Helping Hand Recovery — 1 HELD seed reservation
    ('d0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001',
     'SINGLE_ADULT', 20, 18, 1, true, clock_timestamp(),
     'seed-component-6-bed-hold-fix', 'Seed: matches Component 6 reservations', 0)
ON CONFLICT DO NOTHING;

COMMIT;
-- =====================================================================

-- =====================================================================
-- API Keys — demo keys for admin screenshots (platform-hardening)
-- DEV ONLY — these keys have known hashes committed to the repo.
-- NEVER use these keys in production. The demo guard blocks all
-- API key mutations on the public demo site.
--
-- Key plaintext: fabt_demo_key_12345678901234567890123456789012
-- SHA-256: 5a84da3158eb5d8b6d28fc979310ac9f2301c583c6678b97a07fdf0ed6bd6e8f
-- =====================================================================
INSERT INTO api_key (id, tenant_id, shelter_id, key_hash, key_suffix, label, role, active, created_at, last_used_at, old_key_hash, old_key_expires_at)
VALUES
    -- Active key with recent usage
    ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', NULL,
     '5a84da3158eb5d8b6d28fc979310ac9f2301c583c6678b97a07fdf0ed6bd6e8f', '9012',
     'Mobile App Integration', 'COC_ADMIN', true, NOW() - INTERVAL '14 days', NOW() - INTERVAL '2 hours',
     NULL, NULL),
    -- Active key in grace period (recently rotated, old key valid for 24h)
    ('e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
     'd0000000-0000-0000-0000-000000000002',
     'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'ab12',
     'Kiosk - Capital Blvd', 'COORDINATOR', true, NOW() - INTERVAL '7 days', NOW() - INTERVAL '30 minutes',
     'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc', NOW() + INTERVAL '20 hours'),
    -- Revoked key
    ('e0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', NULL,
     'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'cd34',
     'Legacy HMIS Bridge', 'COC_ADMIN', false, NOW() - INTERVAL '60 days', NOW() - INTERVAL '45 days',
     NULL, NULL)
ON CONFLICT (id) DO UPDATE SET
    last_used_at = EXCLUDED.last_used_at,
    active = EXCLUDED.active,
    old_key_hash = EXCLUDED.old_key_hash,
    old_key_expires_at = EXCLUDED.old_key_expires_at;

-- =====================================================================
-- Subscriptions — demo webhooks for admin screenshots (platform-hardening)
-- callback_secret_hash is a placeholder (encrypted secret would need the encryption key)
-- =====================================================================
INSERT INTO subscription (id, tenant_id, event_type, callback_url, callback_secret_hash, status, consecutive_failures, created_at, last_error)
VALUES
    ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
     'shelter.availability.updated', 'https://api.partner-coc.org/webhooks/fabt', 'placeholder-encrypted',
     'ACTIVE', 0, NOW() - INTERVAL '21 days', NULL),
    ('f0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
     'shelter.updated', 'https://hmis.county.gov/inbound/fabt', 'placeholder-encrypted',
     'FAILING', 3, NOW() - INTERVAL '14 days', 'Connection timed out after 10000ms'),
    ('f0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001',
     'reservation.created', 'https://old-system.example.com/hooks', 'placeholder-encrypted',
     'DEACTIVATED', 5, NOW() - INTERVAL '30 days', '502 Bad Gateway')
ON CONFLICT (id) DO UPDATE SET
    status = EXCLUDED.status,
    consecutive_failures = EXCLUDED.consecutive_failures,
    last_error = EXCLUDED.last_error;

-- Delivery log entries for the active and failing subscriptions
INSERT INTO webhook_delivery_log (id, subscription_id, event_type, status_code, response_time_ms, attempted_at, attempt_number, response_body)
VALUES
    ('f1000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001',
     'shelter.availability.updated', 200, 145, NOW() - INTERVAL '2 hours', 1, '{"status":"ok"}'),
    ('f1000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000001',
     'shelter.availability.updated', 200, 132, NOW() - INTERVAL '4 hours', 1, '{"status":"ok"}'),
    ('f1000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000001',
     'shelter.availability.updated', 200, 189, NOW() - INTERVAL '6 hours', 1, '{"status":"ok"}'),
    ('f1000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-000000000002',
     'shelter.updated', 502, 10023, NOW() - INTERVAL '1 hour', 1, '502 Bad Gateway'),
    ('f1000000-0000-0000-0000-000000000005', 'f0000000-0000-0000-0000-000000000002',
     'shelter.updated', 502, 10015, NOW() - INTERVAL '2 hours', 1, '502 Bad Gateway'),
    ('f1000000-0000-0000-0000-000000000006', 'f0000000-0000-0000-0000-000000000002',
     'shelter.updated', 200, 98, NOW() - INTERVAL '3 hours', 1, '{"status":"ok"}')
ON CONFLICT (id) DO NOTHING;

-- =====================================================================
-- Notifications — demo data for bell badge and notification dropdown
-- RLS note: INSERT policy is WITH CHECK (true), so plain INSERTs work
-- without set_config. Only SELECT/UPDATE are recipient-scoped.
-- =====================================================================
INSERT INTO notification (id, tenant_id, recipient_id, type, severity, payload, read_at, acted_at, created_at, expires_at)
VALUES
    -- DV Coordinator: new DV referral needs review — ACTION_REQUIRED, unread
    ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
     'b0000000-0000-0000-0000-000000000006', 'referral.requested', 'ACTION_REQUIRED',
     '{"referralId": "00000000-0000-0000-0000-000000000099", "shelterId": "d0000000-0000-0000-0000-000000000011"}',
     NULL, NULL, NOW() - INTERVAL '15 minutes', NULL),
    -- DV Coordinator: surge event activated — CRITICAL, unread, requires acknowledgement
    ('a1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
     'b0000000-0000-0000-0000-000000000006', 'surge.activated', 'CRITICAL',
     '{"surgeEventId": "00000000-0000-0000-0000-000000000088", "reason": "White Flag — temperature below 32°F"}',
     NULL, NULL, NOW() - INTERVAL '5 minutes', NULL),
    -- Outreach worker: referral accepted — ACTION_REQUIRED, unread
    ('a1000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001',
     'b0000000-0000-0000-0000-000000000002', 'referral.responded', 'ACTION_REQUIRED',
     '{"referralId": "00000000-0000-0000-0000-000000000097", "status": "ACCEPTED"}',
     NULL, NULL, NOW() - INTERVAL '10 minutes', NULL),
    -- CoC admin: escalation.2h CRITICAL (coc-admin-escalation Session 6 T-43).
    -- Drives the CriticalNotificationBanner CTA test — the CTA appears only
    -- when at least one CRITICAL notification has type starting with
    -- 'escalation.'. Recipient is cocadmin@dev.fabt.org (id 003 per the
    -- app_user insert above). Payload uses placeholder referralId because
    -- the test only asserts banner state, not the destination of any
    -- individual referral.
    ('a1000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001',
     'b0000000-0000-0000-0000-000000000003', 'escalation.2h', 'CRITICAL',
     '{"referralId": "00000000-0000-0000-0000-000000000096", "threshold": "2h"}',
     NULL, NULL, NOW() - INTERVAL '5 minutes', NULL),
    -- DV Coordinator: escalation.3_5h CRITICAL — the T+3.5h all-hands threshold
    -- targets COORDINATOR recipients. Drives the role-gating smoke test: coordinator
    -- sees the CRITICAL banner but NOT the escalation CTA (which navigates to /admin,
    -- a route coordinators don't have access to). v0.35.0 fix.
    -- FKs: tenant_id → a0..001 (dev-coc), recipient_id → b0..006 (dv-coordinator).
    -- payload.referralId is a placeholder UUID (no FK to referral_token).
    ('a1000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001',
     'b0000000-0000-0000-0000-000000000006', 'escalation.3_5h', 'CRITICAL',
     '{"referralId": "00000000-0000-0000-0000-000000000096", "threshold": "3_5h"}',
     NULL, NULL, NOW() - INTERVAL '2 minutes', NULL)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- PHASE M-LIGHT: BLUE RIDGE CoC (demo) — second tenant for multi-tenant demo
-- ============================================================================
-- Fictional region (not a HUD-registered CoC). "Blue Ridge" is a multi-state
-- mountain-range geographic feature — no real-jurisdiction CoC exists by this
-- name. Per docs-repo PR #3 + D15 design decision: PLATFORM_ADMIN is tenant-
-- scoped today (not platform-spanning); per-tenant seeds are intentional.
-- Phase F task 7.12 + role split (issue #141) will introduce the true
-- platform-spanning identity later.
--
-- UUID conventions for the three demo-tenant shape:
--   dev-coc         tenant a0000000-...-000001   users b0000000-...   shelters d0000000-...
--   dev-coc-west    tenant a0000000-...-000002   users b0000001-...   shelters d0000001-...
--   dev-coc-east    tenant a0000000-...-000003   users b0000002-...   shelters d0000002-...
-- ============================================================================

INSERT INTO tenant (id, name, slug, config, created_at, updated_at)
VALUES (
    'a0000000-0000-0000-0000-000000000002',
    'Blue Ridge CoC (demo)',
    'dev-coc-west',
    -- Round 5 §16.E.1 — Blue Ridge demo tenant has features.reentryMode=true so the
    -- post-§16 UI gates (advanced filters, eligibility section, hold-attribution
    -- PII) and the §16.B API serialization gate both surface reentry data for
    -- this tenant. Other dev tenants (dev-coc) stay unset, demonstrating the
    -- ungated shape side-by-side.
    '{"api_key_auth_enabled": true, "default_locale": "en", "hold_duration_minutes": 90, "dv_referral_expiry_minutes": 240, "dv_address_visibility": "ADMIN_AND_ASSIGNED", "dv_policy_enabled": true, "hmis_vendors": [], "features": {"reentryMode": true}, "observability": {"prometheus_enabled": true, "tracing_enabled": false, "tracing_endpoint": "http://localhost:4318/v1/traces", "monitor_stale_interval_minutes": 5, "monitor_dv_canary_interval_minutes": 15, "monitor_temperature_interval_minutes": 60, "temperature_threshold_f": 32, "noaa_station_id": "KAVL"}}',
    NOW(), NOW()
) ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    config = EXCLUDED.config,
    updated_at = NOW();

-- Blue Ridge users — 6-role matrix mirroring dev-coc (all passwords: admin123)
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES
    -- G-4.4: roles include COC_ADMIN to mirror V87 backfill (fresh dev DB)
    ('b0000001-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
     'admin@blueridge.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Blue Ridge Admin', ARRAY['PLATFORM_ADMIN', 'COC_ADMIN'], true, NOW(), NOW()),
    ('b0000001-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002',
     'cocadmin@blueridge.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Blue Ridge CoC Admin', ARRAY['COC_ADMIN'], true, NOW(), NOW()),
    ('b0000001-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002',
     'coordinator@blueridge.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Blue Ridge Coordinator', ARRAY['COORDINATOR'], false, NOW(), NOW()),
    ('b0000001-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000002',
     'outreach@blueridge.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Blue Ridge Outreach', ARRAY['OUTREACH_WORKER'], false, NOW(), NOW()),
    ('b0000001-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000002',
     'dv-coordinator@blueridge.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Blue Ridge DV Coordinator', ARRAY['COORDINATOR'], true, NOW(), NOW()),
    ('b0000001-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000002',
     'dv-outreach@blueridge.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Blue Ridge DV Outreach', ARRAY['OUTREACH_WORKER'], true, NOW(), NOW())
ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- Blue Ridge shelters — 3 demo rows. Street addresses remain fake ("Fictional
-- Way") per D12, but cities use real western-NC mountain towns (Boone,
-- Waynesville) so the map/search surface feels realistic. DV shelter address
-- is intentionally undisclosed. No real-address geocode — lat/lon approximate
-- the town centroid.
INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, phone, latitude, longitude, dv_shelter, shelter_type, created_at, updated_at)
VALUES
    ('d0000001-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
     'Example House North (demo)', '101 Fictional Way', 'Boone', 'NC', '28607', '000-555-0101',
     36.22, -81.67, false, 'EMERGENCY', NOW(), NOW()),
    ('d0000001-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002',
     'Blue Ridge Example Shelter (demo)', '102 Fictional Way', 'Waynesville', 'NC', '28786', '000-555-0102',
     35.49, -82.99, false, 'EMERGENCY', NOW(), NOW()),
    -- V91 shelter_dv_implies_dv_type CHECK requires shelter_type='DV' when dv_shelter=TRUE.
    ('d0000001-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002',
     'Safe Haven Demo DV West', '999 Undisclosed Demo', 'Undisclosed', 'NC', '00000', '000-555-0103',
     35.7, -82.7, true, 'DV', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO shelter_constraints (shelter_id, sobriety_required, id_required, referral_required, pets_allowed, wheelchair_accessible, curfew_time, max_stay_days, population_types_served)
VALUES
    ('d0000001-0000-0000-0000-000000000001', false, false, false, true,  true, '21:00', 180, ARRAY['FAMILY_WITH_CHILDREN']),
    ('d0000001-0000-0000-0000-000000000002', false, false, false, false, true, '22:00', 90,  ARRAY['SINGLE_ADULT']),
    ('d0000001-0000-0000-0000-000000000003', false, false, true,  true,  true, NULL,    NULL, ARRAY['DV_SURVIVOR', 'WOMEN_ONLY', 'FAMILY_WITH_CHILDREN'])
ON CONFLICT (shelter_id) DO NOTHING;

-- ============================================================================
-- PHASE M-LIGHT: PAMLICO SOUND CoC (demo) — third tenant for multi-tenant demo
-- ============================================================================
-- Fictional region (not a HUD-registered CoC). "Pamlico Sound" is an NC
-- coastal lagoon — geographic feature, not a jurisdiction. Same tenant-scoped
-- PLATFORM_ADMIN posture as Blue Ridge. See header above for UUID convention.
-- ============================================================================

INSERT INTO tenant (id, name, slug, config, created_at, updated_at)
VALUES (
    'a0000000-0000-0000-0000-000000000003',
    'Pamlico Sound CoC (demo)',
    'dev-coc-east',
    -- Round 5 §16.E.1 — Pamlico Sound demo tenant has features.reentryMode=true.
    -- hold_duration_minutes is bumped to 180 (vs. the platform default 90) so
    -- screenshot shot-05 of the demo capture spec exercises the customised-
    -- duration surface; the longer window also lets a coordinator hold a bed
    -- across a typical reentry intake-handoff cycle.
    '{"api_key_auth_enabled": true, "default_locale": "en", "hold_duration_minutes": 180, "dv_referral_expiry_minutes": 240, "dv_address_visibility": "ADMIN_AND_ASSIGNED", "dv_policy_enabled": true, "hmis_vendors": [], "features": {"reentryMode": true}, "observability": {"prometheus_enabled": true, "tracing_enabled": false, "tracing_endpoint": "http://localhost:4318/v1/traces", "monitor_stale_interval_minutes": 5, "monitor_dv_canary_interval_minutes": 15, "monitor_temperature_interval_minutes": 60, "temperature_threshold_f": 32, "noaa_station_id": "KEWN"}}',
    NOW(), NOW()
) ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    config = EXCLUDED.config,
    updated_at = NOW();

-- Pamlico Sound users — 6-role matrix (all passwords: admin123)
INSERT INTO app_user (id, tenant_id, email, password_hash, display_name, roles, dv_access, created_at, updated_at)
VALUES
    -- G-4.4: roles include COC_ADMIN to mirror V87 backfill (fresh dev DB)
    ('b0000002-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
     'admin@pamlico.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Pamlico Sound Admin', ARRAY['PLATFORM_ADMIN', 'COC_ADMIN'], true, NOW(), NOW()),
    ('b0000002-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003',
     'cocadmin@pamlico.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Pamlico Sound CoC Admin', ARRAY['COC_ADMIN'], true, NOW(), NOW()),
    ('b0000002-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003',
     'coordinator@pamlico.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Pamlico Sound Coordinator', ARRAY['COORDINATOR'], false, NOW(), NOW()),
    ('b0000002-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000003',
     'outreach@pamlico.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Pamlico Sound Outreach', ARRAY['OUTREACH_WORKER'], false, NOW(), NOW()),
    ('b0000002-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000003',
     'dv-coordinator@pamlico.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Pamlico Sound DV Coordinator', ARRAY['COORDINATOR'], true, NOW(), NOW()),
    ('b0000002-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000003',
     'dv-outreach@pamlico.fabt.org', '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
     'Pamlico Sound DV Outreach', ARRAY['OUTREACH_WORKER'], true, NOW(), NOW())
ON CONFLICT (tenant_id, email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    display_name = EXCLUDED.display_name,
    roles = EXCLUDED.roles,
    dv_access = EXCLUDED.dv_access,
    status = COALESCE(EXCLUDED.status, 'ACTIVE'),
    totp_enabled = false,
    totp_secret_encrypted = NULL,
    recovery_codes = NULL,
    password_changed_at = NULL,
    token_version = 0,
    updated_at = NOW();

-- Pamlico Sound shelters — 3 demo rows. Street addresses remain fake
-- ("Fictional Way") per D12, but cities use real coastal-NC towns (New Bern,
-- Washington) so the map/search surface feels realistic. DV shelter address
-- is intentionally undisclosed.
INSERT INTO shelter (id, tenant_id, name, address_street, address_city, address_state, address_zip, phone, latitude, longitude, dv_shelter, shelter_type, created_at, updated_at)
VALUES
    ('d0000002-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
     'Example Coastal House (demo)', '201 Fictional Way', 'New Bern', 'NC', '28560', '000-555-0201',
     35.11, -77.04, false, 'EMERGENCY', NOW(), NOW()),
    ('d0000002-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003',
     'Pamlico Example Shelter (demo)', '202 Fictional Way', 'Washington', 'NC', '27889', '000-555-0202',
     35.55, -77.05, false, 'EMERGENCY', NOW(), NOW()),
    -- V91 shelter_dv_implies_dv_type CHECK requires shelter_type='DV' when dv_shelter=TRUE.
    ('d0000002-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003',
     'Safe Haven Demo DV East', '999 Undisclosed Demo', 'Undisclosed', 'NC', '00000', '000-555-0203',
     35.4, -76.4, true, 'DV', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO shelter_constraints (shelter_id, sobriety_required, id_required, referral_required, pets_allowed, wheelchair_accessible, curfew_time, max_stay_days, population_types_served)
VALUES
    ('d0000002-0000-0000-0000-000000000001', false, false, false, true,  true, '21:00', 180, ARRAY['FAMILY_WITH_CHILDREN']),
    ('d0000002-0000-0000-0000-000000000002', false, false, false, false, true, '22:00', 90,  ARRAY['SINGLE_ADULT']),
    ('d0000002-0000-0000-0000-000000000003', false, false, true,  false, true, NULL,    NULL, ARRAY['DV_SURVIVOR', 'WOMEN_ONLY'])
ON CONFLICT (shelter_id) DO NOTHING;

-- ============================================================================
-- PHASE M-LIGHT: bed_availability for the 6 new demo shelters
-- Moderate occupancy so search surfaces have real results + enough open beds
-- for a Darius-style walkthrough. Mirrors dev-coc utilization profile (~70%).
-- ============================================================================
INSERT INTO bed_availability (shelter_id, tenant_id, population_type, beds_total, beds_occupied, beds_on_hold, accepting_new_guests, snapshot_ts, updated_by, notes) VALUES
-- Blue Ridge — Example House North (family, 20 total, 13 occupied = 7 available)
('d0000001-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'FAMILY_WITH_CHILDREN', 20, 13, 0, true, NOW() - INTERVAL '15 minutes', 'seed', 'Evening update'),
-- Blue Ridge — Blue Ridge Example Shelter (single adult, 40 total, 28 occupied = 12 available)
('d0000001-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'SINGLE_ADULT',         40, 28, 0, true, NOW() - INTERVAL '20 minutes', 'seed', NULL),
-- Blue Ridge — Safe Haven Demo DV West (3 population splits; mirrors dev-coc DV pattern)
('d0000001-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002', 'DV_SURVIVOR',          12,  7, 0, true, NOW() - INTERVAL '45 minutes', 'seed', NULL),
('d0000001-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002', 'WOMEN_ONLY',           10,  6, 0, true, NOW() - INTERVAL '45 minutes', 'seed', NULL),
('d0000001-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002', 'FAMILY_WITH_CHILDREN',  8,  5, 0, true, NOW() - INTERVAL '45 minutes', 'seed', NULL),
-- Pamlico — Example Coastal House (family, 25 total, 17 occupied = 8 available)
('d0000002-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'FAMILY_WITH_CHILDREN', 25, 17, 0, true, NOW() - INTERVAL '10 minutes', 'seed', NULL),
-- Pamlico — Pamlico Example Shelter (single adult, 50 total, 38 occupied = 12 available)
('d0000002-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', 'SINGLE_ADULT',         50, 38, 0, true, NOW() - INTERVAL '25 minutes', 'seed', 'Recently updated'),
-- Pamlico — Safe Haven Demo DV East (DV + women)
('d0000002-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'DV_SURVIVOR',          15,  9, 0, true, NOW() - INTERVAL '1 hour', 'seed', NULL),
('d0000002-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000003', 'WOMEN_ONLY',           12,  7, 0, true, NOW() - INTERVAL '1 hour', 'seed', NULL)
ON CONFLICT DO NOTHING;

-- ============================================================================
-- PHASE M-LIGHT: coordinator_assignment for Blue Ridge + Pamlico
-- Gap-fix for V76/V77 caught during v0.48 post-deploy walkthrough — without
-- these rows the `GET /api/v1/dv-referrals/pending/count` endpoint returns 0
-- for every new-tenant coordinator and the CoordinatorReferralBanner never
-- renders. Mirrors the dev-coc pattern above: DV coordinator → DV shelter,
-- regular coordinator → non-DV shelters.
-- ============================================================================
-- Pattern mirrors dev-coc: admin → DV only; cocadmin → all shelters in tenant;
-- coordinator → non-DV; dv-coordinator → DV (banner recipient).
INSERT INTO coordinator_assignment (user_id, shelter_id) VALUES
    -- Blue Ridge (dev-coc-west)
    ('b0000001-0000-0000-0000-000000000001', 'd0000001-0000-0000-0000-000000000003'),  -- admin → DV West
    ('b0000001-0000-0000-0000-000000000002', 'd0000001-0000-0000-0000-000000000001'),  -- cocadmin → Example House North
    ('b0000001-0000-0000-0000-000000000002', 'd0000001-0000-0000-0000-000000000002'),  -- cocadmin → Blue Ridge Example
    ('b0000001-0000-0000-0000-000000000002', 'd0000001-0000-0000-0000-000000000003'),  -- cocadmin → DV West
    ('b0000001-0000-0000-0000-000000000003', 'd0000001-0000-0000-0000-000000000001'),  -- coord → Example House North
    ('b0000001-0000-0000-0000-000000000003', 'd0000001-0000-0000-0000-000000000002'),  -- coord → Blue Ridge Example
    ('b0000001-0000-0000-0000-000000000005', 'd0000001-0000-0000-0000-000000000003'),  -- dv-coord → DV West

    -- Pamlico Sound (dev-coc-east)
    ('b0000002-0000-0000-0000-000000000001', 'd0000002-0000-0000-0000-000000000003'),  -- admin → DV East
    ('b0000002-0000-0000-0000-000000000002', 'd0000002-0000-0000-0000-000000000001'),  -- cocadmin → Example Coastal House
    ('b0000002-0000-0000-0000-000000000002', 'd0000002-0000-0000-0000-000000000002'),  -- cocadmin → Pamlico Example
    ('b0000002-0000-0000-0000-000000000002', 'd0000002-0000-0000-0000-000000000003'),  -- cocadmin → DV East
    ('b0000002-0000-0000-0000-000000000003', 'd0000002-0000-0000-0000-000000000001'),  -- coord → Example Coastal House
    ('b0000002-0000-0000-0000-000000000003', 'd0000002-0000-0000-0000-000000000002'),  -- coord → Pamlico Example
    ('b0000002-0000-0000-0000-000000000005', 'd0000002-0000-0000-0000-000000000003')   -- dv-coord → DV East
ON CONFLICT DO NOTHING;

-- ============================================================================
-- PHASE G-4.4: Activate the bootstrap platform_user for dev/Playwright
-- ============================================================================
--
-- The V87 migration inserts a LOCKED bootstrap row at id 0fab with NO email
-- and NO credentials. Production operators activate it via the fabt-cli
-- hash-password tool + manual UPDATE. For local dev + the Playwright
-- platformOperatorPage fixture, we activate it here with deterministic
-- credentials so tests can mint a platform JWT without per-run TOTP enrollment.
--
-- Credentials (LOCAL DEV ONLY — these are publicly visible in this seed
-- script and the Playwright auth helper):
--   id:            00000000-0000-0000-0000-000000000fab
--   email:         platform-ops@dev.fabt.org
--   password:      admin123  (matches every other dev seed user — bcrypt hash same)
--   mfa_secret:    JBSWY3DPEHPK3PXP  (RFC 4648 base32; standard MFA test secret)
--   mfa_enabled:   true   (skips first-login forced enrollment)
--   account_locked: false
--
-- NEVER run this seed against any environment other than dev/test. Production
-- operators must use the fabt-cli hash-password tool + a real TOTP enrollment.
-- The runtime guard for prod is the dev-start.sh wrapper + Spring profile
-- gating; this script is invoked only from dev-start.sh and CI test setup.
UPDATE platform_user
SET email          = 'platform-ops@dev.fabt.org',
    password_hash  = '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    mfa_secret     = 'JBSWY3DPEHPK3PXP',
    mfa_enabled    = true,
    account_locked = false
WHERE id = '00000000-0000-0000-0000-000000000fab';

-- ============================================================================
-- PHASE G-4.4 §5.13: Smoke-spec platform_user (parallel-safe canary isolation)
-- ============================================================================
--
-- The platform-operator-smoke.spec.ts canary does a real /login + /mfa-verify
-- round-trip on every CI run. V88's TOTP replay protection (last_totp_code,
-- 89s window) means a successful login "consumes" the current TOTP code for
-- 89 seconds. If the smoke spec shared the bootstrap row (0fab) with the
-- access-log spec's beforeAll login, the second login within the same 30s
-- TOTP window would mint the same code and trip the replay rejection.
--
-- Solution: a dedicated platform_user at id 0fa1 for the smoke spec. The
-- access-log spec keeps using the bootstrap row (single beforeAll login per
-- run); the lockout spec uses 0fa2 (independent counter); the smoke spec
-- uses 0fa1. Each spec has its own last_totp_code state. F17 (per-call
-- UUIDs for full N-way isolation) remains deferred to G-4.5.
INSERT INTO platform_user (id, email, password_hash, mfa_secret, mfa_enabled, account_locked, created_at)
VALUES (
    '00000000-0000-0000-0000-000000000fa1',
    'platform-smoke@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'JBSWY3DPEHPK3PXP',
    true,
    false,
    NOW()
) ON CONFLICT (id) DO UPDATE SET
    email          = EXCLUDED.email,
    password_hash  = EXCLUDED.password_hash,
    mfa_secret     = EXCLUDED.mfa_secret,
    mfa_enabled    = EXCLUDED.mfa_enabled,
    account_locked = EXCLUDED.account_locked;

-- ============================================================================
-- PHASE G-4.4 §5.13: Lockout-target platform_user (parallel-safe Spec 2 isolation)
-- ============================================================================
--
-- The platform-totp-lockout.spec.ts deliberately exhausts the per-account
-- TOTP-failure counter and locks its target row. If that target were the
-- bootstrap row above (0fab), the lockout spec running concurrent with the
-- platform-admin-access-log.spec.ts on a parallel CI worker would lock the
-- shared row and fail every concurrent loginPlatformOperator() call.
--
-- Solution: a SECOND seeded platform_user at id 0fa2, dedicated to the
-- lockout spec. Independent lockout counter + identical credentials means
-- both specs can run in parallel without colliding on shared state.
-- F17 (per-call UUIDs for full N-way isolation) remains deferred to G-4.5;
-- this two-row approach handles v0.53's test surface.
INSERT INTO platform_user (id, email, password_hash, mfa_secret, mfa_enabled, account_locked, created_at)
VALUES (
    '00000000-0000-0000-0000-000000000fa2',
    'platform-lockout@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'JBSWY3DPEHPK3PXP',
    true,
    false,
    NOW()
) ON CONFLICT (id) DO UPDATE SET
    email          = EXCLUDED.email,
    password_hash  = EXCLUDED.password_hash,
    mfa_secret     = EXCLUDED.mfa_secret,
    mfa_enabled    = EXCLUDED.mfa_enabled,
    account_locked = EXCLUDED.account_locked;

-- ============================================================================
-- API-test platform_user (#202)
-- ============================================================================
--
-- Signed in once per Karate run (e2e/karate/src/test/java/common/platform-operator.feature).
-- Its own row, for the same reason as 0fa1 and 0fa2 above: a one-time code is accepted only once
-- per account, so sharing a row with a browser spec would make one of the two fail.
INSERT INTO platform_user (id, email, password_hash, mfa_secret, mfa_enabled, account_locked, created_at)
VALUES (
    '00000000-0000-0000-0000-000000000fa3',
    'platform-api@dev.fabt.org',
    '$2b$10$D0ZKzFrhx0qdM0mQy9iZQeLYJPX8/eeEfrJi4TsO5D2o62Q/Fwhva',
    'JBSWY3DPEHPK3PXP',
    true,
    false,
    NOW()
) ON CONFLICT (id) DO UPDATE SET
    email          = EXCLUDED.email,
    password_hash  = EXCLUDED.password_hash,
    mfa_secret     = EXCLUDED.mfa_secret,
    mfa_enabled    = EXCLUDED.mfa_enabled,
    account_locked = EXCLUDED.account_locked;
