-- Local development only: delete the shelters earlier browser and API test runs left behind (#326),
-- with the notifications that point at them (#311).
--
-- The browser suite's global teardown retires its shelters but leaves the rows, so on a database that is
-- reused every page that lists all shelters gets slower. dev-start.sh runs this once per start.
--
-- Deletes a shelter only if BOTH hold: it is retired (inactive), and its name starts with a test prefix.
-- Keep the prefixes in step with TEST_NAME_PREFIXES in e2e/playwright/global-teardown.ts.
-- No seeded shelter matches. Audit events stay.

DO $$
DECLARE
    notifications INT;
    shelters INT;
BEGIN
    -- The same guard as seed-data.sql: a production database is also named 'fabt', so the caller must opt in.
    IF current_setting('fabt.seed_force', true) IS DISTINCT FROM '1' THEN
        RAISE EXCEPTION 'clean-test-shelters.sql is for local development: set fabt.seed_force=1 to run it';
    END IF;

    CREATE TEMP TABLE old_test_shelter ON COMMIT DROP AS
        SELECT id FROM shelter
        WHERE active = false AND name ~* '^(E2E |PW |DV PW |Karate |Playwright )|overflow test';

    DELETE FROM notification n
        WHERE n.payload->>'shelterId' IN (SELECT id::text FROM old_test_shelter)
           OR (n.type = 'SHELTER_DEACTIVATED' AND NOT EXISTS (
                SELECT 1 FROM shelter s WHERE s.id::text = n.payload->>'shelterId'));
    GET DIAGNOSTICS notifications = ROW_COUNT;

    DELETE FROM api_key WHERE shelter_id IN (SELECT id FROM old_test_shelter);
    DELETE FROM shelter WHERE id IN (SELECT id FROM old_test_shelter);
    GET DIAGNOSTICS shelters = ROW_COUNT;

    RAISE NOTICE 'removed % retired test shelters and % notifications about them', shelters, notifications;
END $$;
