-- ============================================================================
-- Migration: Rename schemas to Medallion Architecture (Bronze/Silver/Gold)
-- ============================================================================
-- This migration renames the IDR_DEMO schemas to follow medallion naming:
--   RAW_DATA  -> BRONZE  (raw ingested data)
--   STAGING   -> SILVER  (cleaned/transformed data, match results)
--   RESOLVED  -> GOLD    (final resolved identities, profiles)
--
-- IMPORTANT: Run these commands in order. Streams will need recreation after.
-- ============================================================================

-- Step 1: Suspend the incremental task before schema changes
ALTER TASK IF EXISTS IDR_DEMO.APP.IDR_INCREMENTAL_TASK SUSPEND;

-- Step 2: Drop existing streams (they reference old schema names)
DROP STREAM IF EXISTS IDR_DEMO.RAW_DATA.BOOKING_STREAM;
DROP STREAM IF EXISTS IDR_DEMO.RAW_DATA.LOYALTY_MEMBER_STREAM;

-- Step 3: Drop the dynamic table (references old schema)
DROP DYNAMIC TABLE IF EXISTS IDR_DEMO.RESOLVED.TRAVELER_PROFILE;

-- Step 4: Rename schemas
ALTER SCHEMA IDR_DEMO.RAW_DATA RENAME TO BRONZE;
ALTER SCHEMA IDR_DEMO.STAGING RENAME TO SILVER;
ALTER SCHEMA IDR_DEMO.RESOLVED RENAME TO GOLD;

-- Step 5: Recreate streams on BRONZE schema tables
CREATE OR REPLACE STREAM IDR_DEMO.BRONZE.BOOKING_STREAM 
ON TABLE IDR_DEMO.BRONZE.BOOKING
APPEND_ONLY = TRUE
SHOW_INITIAL_ROWS = FALSE;

CREATE OR REPLACE STREAM IDR_DEMO.BRONZE.LOYALTY_MEMBER_STREAM 
ON TABLE IDR_DEMO.BRONZE.LOYALTY_MEMBER
APPEND_ONLY = TRUE
SHOW_INITIAL_ROWS = FALSE;

-- Step 6: Recreate dynamic table in GOLD schema
CREATE OR REPLACE DYNAMIC TABLE IDR_DEMO.GOLD.TRAVELER_PROFILE
TARGET_LAG = '1 minute'
WAREHOUSE = COMPUTE_WH
AS
SELECT
    c.CLUSTER_ID,
    c.MEMBER_COUNT,
    c.SOURCE_SYSTEMS,
    c.CREATED_AT AS CLUSTER_CREATED_AT,
    c.UPDATED_AT AS CLUSTER_UPDATED_AT,
    -- Aggregate all booking IDs in cluster
    ARRAY_AGG(DISTINCT CASE WHEN ti.SOURCE_SYSTEM = 'BOOKING' THEN ti.SOURCE_ID END) 
        WITHIN GROUP (ORDER BY ti.SOURCE_ID) AS BOOKING_IDS,
    -- Aggregate all loyalty IDs in cluster
    ARRAY_AGG(DISTINCT CASE WHEN ti.SOURCE_SYSTEM = 'LOYALTY' THEN ti.SOURCE_ID END) 
        WITHIN GROUP (ORDER BY ti.SOURCE_ID) AS LOYALTY_IDS,
    -- Get most common email (mode)
    MODE(ti.EMAIL) AS PRIMARY_EMAIL,
    -- Get most common phone
    MODE(ti.PHONE) AS PRIMARY_PHONE,
    -- Get most common name components
    MODE(ti.FIRST_NAME) AS PRIMARY_FIRST_NAME,
    MODE(ti.LAST_NAME) AS PRIMARY_LAST_NAME,
    -- Collect all unique emails
    ARRAY_AGG(DISTINCT ti.EMAIL) WITHIN GROUP (ORDER BY ti.EMAIL) AS ALL_EMAILS,
    -- Collect all unique phones
    ARRAY_AGG(DISTINCT ti.PHONE) WITHIN GROUP (ORDER BY ti.PHONE) AS ALL_PHONES,
    -- Confidence metrics
    AVG(mr.FINAL_SCORE) AS AVG_MATCH_CONFIDENCE,
    COUNT(DISTINCT mr.MATCH_ID) AS TOTAL_MATCHES_IN_CLUSTER
FROM IDR_DEMO.GOLD.IDR_CORE_CLUSTER c
LEFT JOIN IDR_DEMO.SILVER.TRAVELER_IDENTIFIERS ti 
    ON ti.CLUSTER_ID = c.CLUSTER_ID
LEFT JOIN IDR_DEMO.SILVER.IDR_CORE_MATCH_RESULTS mr 
    ON (mr.SOURCE_ID_1 = ti.IDENTIFIER_ID OR mr.SOURCE_ID_2 = ti.IDENTIFIER_ID)
    AND mr.IS_ACTIVE = TRUE
GROUP BY 
    c.CLUSTER_ID, 
    c.MEMBER_COUNT, 
    c.SOURCE_SYSTEMS, 
    c.CREATED_AT, 
    c.UPDATED_AT;

-- Step 7: Resume the incremental task
ALTER TASK IF EXISTS IDR_DEMO.APP.IDR_INCREMENTAL_TASK RESUME;

-- Verification queries
-- SELECT COUNT(*) FROM IDR_DEMO.BRONZE.BOOKING;
-- SELECT COUNT(*) FROM IDR_DEMO.SILVER.TRAVELER_IDENTIFIERS;
-- SELECT COUNT(*) FROM IDR_DEMO.GOLD.IDR_CORE_CLUSTER;
-- SHOW STREAMS IN SCHEMA IDR_DEMO.BRONZE;
-- SHOW DYNAMIC TABLES IN SCHEMA IDR_DEMO.GOLD;
