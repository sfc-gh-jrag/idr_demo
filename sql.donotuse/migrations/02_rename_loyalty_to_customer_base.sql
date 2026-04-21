/*
 * ============================================================================
 * Migration: Rename LOYALTY_MEMBER → CUSTOMER_BASE
 * ============================================================================
 * 
 * Purpose:
 *   Renames LOYALTY_MEMBER tables to CUSTOMER_BASE across BRONZE and SILVER schemas.
 *   Recreates streams (streams cannot be renamed, must be dropped and recreated).
 * 
 * Tables Affected:
 *   - BRONZE.LOYALTY_MEMBER → BRONZE.CUSTOMER_BASE
 *   - SILVER.STD_LOYALTY_MEMBER → SILVER.STD_CUSTOMER_BASE
 * 
 * Streams Affected:
 *   - BRONZE.LOYALTY_MEMBER_STREAM → BRONZE.CUSTOMER_BASE_STREAM
 *   - SILVER.LOYALTY_MEMBER_STREAM → SILVER.STD_CUSTOMER_BASE_STREAM
 * 
 * Note: LOYALTY_ID column names are preserved (business identifier).
 *       SOURCE_SYSTEM values in existing data are preserved for backward compatibility.
 * 
 * ============================================================================
 */

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE WAREHOUSE IDR_DEMO_WH;

-- ============================================================================
-- Step 1: Suspend dependent task to prevent conflicts
-- ============================================================================
ALTER TASK IDR_DEMO.APP.IDR_INCREMENTAL_TASK SUSPEND;

-- ============================================================================
-- Step 2: Rename BRONZE table
-- ============================================================================
ALTER TABLE IDR_DEMO.BRONZE.LOYALTY_MEMBER RENAME TO CUSTOMER_BASE;

-- ============================================================================
-- Step 3: Recreate BRONZE stream (streams cannot be renamed)
-- ============================================================================
DROP STREAM IF EXISTS IDR_DEMO.BRONZE.LOYALTY_MEMBER_STREAM;
CREATE OR REPLACE STREAM IDR_DEMO.BRONZE.CUSTOMER_BASE_STREAM 
  ON TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE;

-- ============================================================================
-- Step 4: Rename SILVER standardized table
-- ============================================================================
ALTER TABLE IDR_DEMO.SILVER.STD_LOYALTY_MEMBER RENAME TO STD_CUSTOMER_BASE;

-- ============================================================================
-- Step 5: Recreate SILVER stream (if it exists)
-- ============================================================================
DROP STREAM IF EXISTS IDR_DEMO.SILVER.LOYALTY_MEMBER_STREAM;
CREATE OR REPLACE STREAM IDR_DEMO.SILVER.STD_CUSTOMER_BASE_STREAM 
  ON TABLE IDR_DEMO.SILVER.STD_CUSTOMER_BASE;

-- ============================================================================
-- Step 6: Reapply classification tags to renamed tables
-- ============================================================================
SELECT SYSTEM$CLASSIFY('IDR_DEMO.BRONZE.CUSTOMER_BASE', {'auto_tag': true});

-- ============================================================================
-- Step 7: Resume task
-- ============================================================================
ALTER TASK IDR_DEMO.APP.IDR_INCREMENTAL_TASK RESUME;

-- ============================================================================
-- Verification
-- ============================================================================
SELECT 'BRONZE Tables' AS CHECK_TYPE, TABLE_NAME 
FROM IDR_DEMO.INFORMATION_SCHEMA.TABLES 
WHERE TABLE_SCHEMA = 'BRONZE' AND TABLE_NAME IN ('CUSTOMER_BASE', 'LOYALTY_MEMBER')
UNION ALL
SELECT 'SILVER Tables', TABLE_NAME 
FROM IDR_DEMO.INFORMATION_SCHEMA.TABLES 
WHERE TABLE_SCHEMA = 'SILVER' AND TABLE_NAME IN ('STD_CUSTOMER_BASE', 'STD_LOYALTY_MEMBER')
UNION ALL
SELECT 'BRONZE Streams', STREAM_NAME 
FROM IDR_DEMO.INFORMATION_SCHEMA.STREAMS 
WHERE STREAM_SCHEMA = 'BRONZE' AND STREAM_NAME LIKE '%CUSTOMER_BASE%'
UNION ALL
SELECT 'SILVER Streams', STREAM_NAME 
FROM IDR_DEMO.INFORMATION_SCHEMA.STREAMS 
WHERE STREAM_SCHEMA = 'SILVER' AND STREAM_NAME LIKE '%CUSTOMER_BASE%';

SELECT 'Migration complete: LOYALTY_MEMBER renamed to CUSTOMER_BASE' AS STATUS;

/*
 * ============================================================================
 * ROLLBACK (if needed)
 * ============================================================================
 * 
 * ALTER TASK IDR_DEMO.APP.IDR_INCREMENTAL_TASK SUSPEND;
 * 
 * ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE RENAME TO LOYALTY_MEMBER;
 * DROP STREAM IF EXISTS IDR_DEMO.BRONZE.CUSTOMER_BASE_STREAM;
 * CREATE OR REPLACE STREAM IDR_DEMO.BRONZE.LOYALTY_MEMBER_STREAM ON TABLE IDR_DEMO.BRONZE.LOYALTY_MEMBER;
 * 
 * ALTER TABLE IDR_DEMO.SILVER.STD_CUSTOMER_BASE RENAME TO STD_LOYALTY_MEMBER;
 * DROP STREAM IF EXISTS IDR_DEMO.SILVER.STD_CUSTOMER_BASE_STREAM;
 * CREATE OR REPLACE STREAM IDR_DEMO.SILVER.LOYALTY_MEMBER_STREAM ON TABLE IDR_DEMO.SILVER.STD_LOYALTY_MEMBER;
 * 
 * SELECT SYSTEM$CLASSIFY('IDR_DEMO.BRONZE.LOYALTY_MEMBER', {'auto_tag': true});
 * 
 * ALTER TASK IDR_DEMO.APP.IDR_INCREMENTAL_TASK RESUME;
 * 
 * ============================================================================
 */
