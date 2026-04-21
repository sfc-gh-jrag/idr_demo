/*
 * ============================================================================
 * Data Classification Script for IDR Pipeline
 * ============================================================================
 * 
 * Purpose: 
 *   Automatically classify and tag columns in BRONZE tables to enable 
 *   metadata-driven data standardization. Uses Snowflake's SYSTEM$CLASSIFY 
 *   to identify semantic categories (EMAIL, PHONE_NUMBER, NAME, etc.) and 
 *   applies tags that drive the standardization rules.
 * 
 * Prerequisites:
 *   - Snowflake Enterprise Edition or higher (SYSTEM$CLASSIFY requirement)
 *   - OWNERSHIP or sufficient privileges on target tables
 *   - Database IDR_DEMO must exist with BRONZE schema
 * 
 * Semantic Categories Detected:
 *   - EMAIL: Email addresses
 *   - PHONE_NUMBER: Phone numbers
 *   - NAME: First/last names
 *   - DATE_OF_BIRTH: Birth dates
 *   - GENDER: Gender indicators
 *   - STREET_ADDRESS: Street addresses
 *   - CITY: City names
 *   - ADMINISTRATIVE_AREA_1: State/province
 *   - POSTAL_CODE: ZIP/postal codes
 *   - COUNTRY: Country names/codes
 * 
 * Usage: 
 *   Run once per environment after BRONZE tables are created.
 *   Safe to re-run - will update classifications if data patterns change.
 * 
 * Deployment:
 *   snowsql -c <connection> -f sql/classification/classify_bronze_tables.sql
 * 
 * ============================================================================
 */

-- Set context
USE DATABASE IDR_DEMO;
USE SCHEMA BRONZE;

-- ============================================================================
-- Step 1: Classify BOOKING table
-- ============================================================================
-- Analyzes sample rows to identify columns containing PII and semantic data.
-- auto_tag=true persists classifications as tags on columns for downstream use.

SELECT '>>> Classifying BRONZE.BOOKING table...' AS STATUS;

CALL SYSTEM$CLASSIFY('IDR_DEMO.BRONZE.BOOKING', {
    'auto_tag': true,
    'sample_count': 1000
});

-- ============================================================================
-- Step 2: Classify LOYALTY_MEMBER table
-- ============================================================================

SELECT '>>> Classifying BRONZE.LOYALTY_MEMBER table...' AS STATUS;

CALL SYSTEM$CLASSIFY('IDR_DEMO.BRONZE.LOYALTY_MEMBER', {
    'auto_tag': true,
    'sample_count': 1000
});

-- ============================================================================
-- Step 3: Verify classification results
-- ============================================================================
-- Query the applied semantic category tags to confirm classification worked.
-- These tags will be used by SP_STANDARDIZE_DATA to determine which rules to apply.

SELECT '>>> Verification: Applied semantic category tags' AS STATUS;

SELECT 
    OBJECT_NAME AS TABLE_NAME,
    COLUMN_NAME,
    TAG_VALUE AS SEMANTIC_CATEGORY
FROM TABLE(IDR_DEMO.INFORMATION_SCHEMA.TAG_REFERENCES_ALL_COLUMNS(
    'IDR_DEMO.BRONZE.BOOKING', 'TABLE'))
WHERE TAG_NAME = 'SEMANTIC_CATEGORY'

UNION ALL

SELECT 
    OBJECT_NAME AS TABLE_NAME,
    COLUMN_NAME,
    TAG_VALUE AS SEMANTIC_CATEGORY
FROM TABLE(IDR_DEMO.INFORMATION_SCHEMA.TAG_REFERENCES_ALL_COLUMNS(
    'IDR_DEMO.BRONZE.LOYALTY_MEMBER', 'TABLE'))
WHERE TAG_NAME = 'SEMANTIC_CATEGORY'

ORDER BY TABLE_NAME, COLUMN_NAME;

-- ============================================================================
-- Summary
-- ============================================================================

SELECT '>>> Classification complete. Tags applied to BRONZE tables.' AS STATUS;
SELECT '>>> Run SP_STANDARDIZE_DATA to apply standardization rules based on these tags.' AS STATUS;
