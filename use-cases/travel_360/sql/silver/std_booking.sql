/*
 * ============================================================================
 * STD_BOOKING - Standardized Booking Table
 * ============================================================================
 * 
 * Purpose:
 *   Holds standardized versions of BRONZE.BOOKING records before IDR processing.
 *   Original values are preserved for audit, with *_STD columns containing
 *   standardized values and *_CANONICAL columns containing nickname lookups.
 * 
 * Data Flow:
 *   BRONZE.BOOKING_STREAM -> SP_STANDARDIZE_DATA -> SILVER.STD_BOOKING -> SP_EXTRACT_IDENTIFIERS
 * 
 * ============================================================================
 */

USE DATABASE IDR_DEMO;
USE SCHEMA SILVER;

CREATE TABLE IF NOT EXISTS IDR_DEMO.SILVER.STD_BOOKING (
    -- ========================================================================
    -- Original columns (preserved from BRONZE.BOOKING)
    -- ========================================================================
    BOOKING_ID VARCHAR,
    PNR VARCHAR,
    TICKET_NUMBER VARCHAR,
    BOOKING_EMAIL VARCHAR,
    BOOKING_PHONE VARCHAR,
    LOYALTY_ID VARCHAR,
    LOYALTY_ID_CAPTURE_POINT VARCHAR,
    LOYALTY_ID_CAPTURED_AT TIMESTAMP_NTZ,
    PASSENGER_NAME VARCHAR,
    PASSENGER_FIRST_NAME VARCHAR,
    PASSENGER_LAST_NAME VARCHAR,
    PASSENGER_DOB DATE,
    PASSENGER_GENDER VARCHAR,
    PASSPORT_NUMBER VARCHAR,
    PASSPORT_COUNTRY VARCHAR,
    PASSPORT_EXPIRY DATE,
    KNOWN_TRAVELER_NUM VARCHAR,
    REDRESS_NUMBER VARCHAR,
    FLIGHT_ID VARCHAR,
    FLIGHT_NUMBER VARCHAR,
    FARE_CLASS VARCHAR,
    CABIN_CLASS VARCHAR,
    FARE_BASIS_CODE VARCHAR,
    BOOKING_STATUS VARCHAR,
    BOOKING_CHANNEL VARCHAR,
    GDS_SOURCE VARCHAR,
    SEAT_NUMBER VARCHAR,
    SSR_CODES ARRAY,
    OSI_REMARKS VARCHAR,
    CHECKIN_STATUS VARCHAR,
    CHECKIN_TIME TIMESTAMP_NTZ,
    BOARDING_SEQ VARCHAR,
    BAGGAGE_COUNT NUMBER,
    BAGGAGE_TAGS ARRAY,
    BASE_FARE NUMBER,
    TAXES_FEES NUMBER,
    TOTAL_AMOUNT NUMBER,
    CURRENCY VARCHAR,
    PAYMENT_METHOD VARCHAR,
    CREATED_AT TIMESTAMP_NTZ,
    UPDATED_AT TIMESTAMP_NTZ,
    ACTUAL_DEPARTURE_TIME TIMESTAMP_NTZ,
    ACTUAL_ARRIVAL_TIME TIMESTAMP_NTZ,
    SCHEDULED_DEPARTURE_TIME TIMESTAMP_NTZ,
    SCHEDULED_ARRIVAL_TIME TIMESTAMP_NTZ,
    
    -- ========================================================================
    -- Standardized columns (rule-based transformations)
    -- ========================================================================
    BOOKING_EMAIL_STD VARCHAR,              -- LOWER(TRIM(email))
    BOOKING_PHONE_STD VARCHAR,              -- E.164 format: +1XXXXXXXXXX
    PASSENGER_FIRST_NAME_STD VARCHAR,       -- UPPER, special chars removed
    PASSENGER_LAST_NAME_STD VARCHAR,        -- UPPER, special chars removed
    PASSENGER_DOB_STD DATE,                 -- Validated DATE
    PASSENGER_GENDER_STD VARCHAR(1),        -- M/F/O
    
    -- ========================================================================
    -- Canonical columns (nickname lookup)
    -- ========================================================================
    PASSENGER_FIRST_NAME_CANONICAL VARCHAR, -- Lookup from IDR_CORE_NICKNAME_MAP
    PASSENGER_LAST_NAME_CANONICAL VARCHAR,  -- Lookup from IDR_CORE_NICKNAME_MAP
    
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
    PRIMARY KEY (BOOKING_ID, STD_PROCESSED_AT)
);

-- Index for IDR consumption
CREATE OR REPLACE INDEX IF NOT EXISTS IDX_STD_BOOKING_IDR 
ON IDR_DEMO.SILVER.STD_BOOKING (IDR_PROCESSED, STD_PROCESSED_AT);

SELECT 'STD_BOOKING table created successfully' AS STATUS;
