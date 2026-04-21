/*
 * ============================================================================
 * STD_LOYALTY_MEMBER - Standardized Loyalty Member Table
 * ============================================================================
 * 
 * Purpose:
 *   Holds standardized versions of BRONZE.LOYALTY_MEMBER records before IDR processing.
 *   Original values are preserved for audit, with *_STD columns containing
 *   standardized values and *_CANONICAL columns containing nickname lookups.
 * 
 * Data Flow:
 *   BRONZE.LOYALTY_MEMBER_STREAM -> SP_STANDARDIZE_DATA -> SILVER.STD_LOYALTY_MEMBER -> SP_EXTRACT_IDENTIFIERS
 * 
 * ============================================================================
 */

USE DATABASE IDR_DEMO;
USE SCHEMA SILVER;

CREATE TABLE IF NOT EXISTS IDR_DEMO.SILVER.STD_LOYALTY_MEMBER (
    -- ========================================================================
    -- Original columns (preserved from BRONZE.LOYALTY_MEMBER)
    -- ========================================================================
    LOYALTY_ID VARCHAR,
    EMAIL VARCHAR,
    PHONE VARCHAR,
    FIRST_NAME VARCHAR,
    LAST_NAME VARCHAR,
    DATE_OF_BIRTH DATE,
    GENDER VARCHAR,
    ADDRESS_LINE1 VARCHAR,
    ADDRESS_LINE2 VARCHAR,
    CITY VARCHAR,
    STATE VARCHAR,
    POSTAL_CODE VARCHAR,
    COUNTRY VARCHAR,
    NATIONALITY VARCHAR,
    TIER VARCHAR,
    LIFETIME_MILES NUMBER,
    YTD_MILES NUMBER,
    TIER_EXPIRY_DATE DATE,
    ENROLLMENT_DATE DATE,
    PREFERRED_AIRPORT VARCHAR,
    COMMUNICATION_PREF VARCHAR,
    CREATED_AT TIMESTAMP_NTZ,
    UPDATED_AT TIMESTAMP_NTZ,
    
    -- ========================================================================
    -- Standardized columns (rule-based transformations)
    -- ========================================================================
    EMAIL_STD VARCHAR,                      -- LOWER(TRIM(email))
    PHONE_STD VARCHAR,                      -- E.164 format: +1XXXXXXXXXX
    FIRST_NAME_STD VARCHAR,                 -- UPPER, special chars removed
    LAST_NAME_STD VARCHAR,                  -- UPPER, special chars removed
    DATE_OF_BIRTH_STD DATE,                 -- Validated DATE
    GENDER_STD VARCHAR(1),                  -- M/F/O
    ADDRESS_LINE1_STD VARCHAR,              -- UPPER
    CITY_STD VARCHAR,                       -- UPPER
    STATE_STD VARCHAR,                      -- UPPER
    POSTAL_CODE_STD VARCHAR,                -- UPPER, formatted
    COUNTRY_STD VARCHAR,                    -- UPPER
    
    -- ========================================================================
    -- Canonical columns (nickname lookup)
    -- ========================================================================
    FIRST_NAME_CANONICAL VARCHAR,           -- Lookup from IDR_CORE_NICKNAME_MAP
    LAST_NAME_CANONICAL VARCHAR,            -- Lookup from IDR_CORE_NICKNAME_MAP
    
    -- ========================================================================
    -- Metadata columns
    -- ========================================================================
    STD_PROCESSED_AT TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    STD_BATCH_ID VARCHAR,
    IDR_PROCESSED BOOLEAN DEFAULT FALSE,
    IDR_PROCESSED_AT TIMESTAMP_NTZ,
    METADATA_ACTION VARCHAR(10),            -- INSERT/UPDATE/DELETE from stream
    METADATA_ISUPDATE BOOLEAN,
    
    -- Primary key
    PRIMARY KEY (LOYALTY_ID, STD_PROCESSED_AT)
);

-- Index for IDR consumption
CREATE OR REPLACE INDEX IF NOT EXISTS IDX_STD_LOYALTY_IDR 
ON IDR_DEMO.SILVER.STD_LOYALTY_MEMBER (IDR_PROCESSED, STD_PROCESSED_AT);

SELECT 'STD_LOYALTY_MEMBER table created successfully' AS STATUS;
