-- ============================================================================
-- IDR Demo: Schema Creation
-- Creates database and schemas for Identity Resolution Demo
-- ============================================================================

USE ROLE SYSADMIN;

-- Create warehouses
CREATE WAREHOUSE IF NOT EXISTS IDR_DEMO_WH 
  WAREHOUSE_SIZE = 'XSMALL' 
  AUTO_SUSPEND = 60 
  AUTO_RESUME = TRUE 
  COMMENT = 'Warehouse for Identity Resolution Demo';

-- Create database
CREATE DATABASE IF NOT EXISTS IDR_DEMO 
  COMMENT = 'Identity Resolution Demo Project';

USE DATABASE IDR_DEMO;

-- Create schemas
CREATE SCHEMA IF NOT EXISTS RAW_DATA 
  COMMENT = 'Raw input data from source systems';

CREATE SCHEMA IF NOT EXISTS STAGING 
  COMMENT = 'Staging area for IDR processing';

CREATE SCHEMA IF NOT EXISTS RESOLVED 
  COMMENT = 'Resolved identity outputs';

CREATE SCHEMA IF NOT EXISTS APP 
  COMMENT = 'Application artifacts and configs';

-- ============================================================================
-- APP Schema Views for Cortex Analyst / Semantic Views
-- ============================================================================

-- Bridge view: flattens IDR_CORE_CLUSTER.SOURCE_RECORD_IDS to link travelers to bookings
CREATE OR REPLACE VIEW IDR_DEMO.APP.TRAVELER_BOOKING_BRIDGE AS
SELECT 
    c.CLUSTER_ID AS TRAVELER_ID, 
    f.VALUE::VARCHAR AS BOOKING_ID
FROM IDR_DEMO.STAGING.IDR_CORE_CLUSTER c, 
     TABLE(FLATTEN(c.SOURCE_RECORD_IDS)) f
WHERE c.STATUS = 'ACTIVE' 
  AND f.VALUE::VARCHAR LIKE 'BK%';

-- Enriched booking view: adds computed FLIGHT_DATE from FLIGHT_ID pattern
CREATE OR REPLACE VIEW IDR_DEMO.APP.BOOKING_ENRICHED AS
SELECT 
    *,
    TO_DATE(REGEXP_SUBSTR(FLIGHT_ID, '\\d{8}$'), 'YYYYMMDD') AS FLIGHT_DATE
FROM IDR_DEMO.RAW_DATA.BOOKING;

-- ============================================================================
-- Semantic View: TRAVELER_SEGMENTATION
-- Used by Cortex Analyst for natural language queries
-- ============================================================================
CREATE OR REPLACE SEMANTIC VIEW IDR_DEMO.APP.TRAVELER_SEGMENTATION
  TABLES (
    IDR_DEMO.RESOLVED.TRAVELER_PROFILE 
      PRIMARY KEY (TRAVELER_ID)
      COMMENT = 'Golden record for each resolved traveler identity with unified demographics and summary metrics.',
    IDR_DEMO.APP.TRAVELER_BOOKING_BRIDGE
      PRIMARY KEY (TRAVELER_ID, BOOKING_ID)
      COMMENT = 'Bridge table linking travelers to their bookings via IDR clusters.',
    IDR_DEMO.APP.BOOKING_ENRICHED
      PRIMARY KEY (BOOKING_ID)
      COMMENT = 'Individual flight booking records with flight dates, fares, and status.',
    IDR_DEMO.RAW_DATA.LOYALTY_MEMBER 
      PRIMARY KEY (LOYALTY_ID)
      COMMENT = 'Loyalty program membership details including tier, miles, and enrollment info.'
  )
  RELATIONSHIPS (
    TRAVELER_BOOKING_BRIDGE (TRAVELER_ID) REFERENCES TRAVELER_PROFILE (TRAVELER_ID),
    TRAVELER_BOOKING_BRIDGE (BOOKING_ID) REFERENCES BOOKING_ENRICHED (BOOKING_ID),
    TRAVELER_PROFILE (PRIMARY_LOYALTY_ID) REFERENCES LOYALTY_MEMBER (LOYALTY_ID)
  )
  FACTS (
    TRAVELER_PROFILE.LIFETIME_MILES AS LIFETIME_MILES,
    TRAVELER_PROFILE.TOTAL_BOOKINGS AS TOTAL_BOOKINGS,
    BOOKING_ENRICHED.TOTAL_AMOUNT AS TOTAL_AMOUNT WITH SYNONYMS = ('booking amount', 'fare', 'ticket price'),
    BOOKING_ENRICHED.BASE_FARE AS BASE_FARE,
    BOOKING_ENRICHED.TAXES_FEES AS TAXES_FEES,
    LOYALTY_MEMBER.YTD_MILES AS YTD_MILES WITH SYNONYMS = ('year to date miles', 'miles this year')
  )
  DIMENSIONS (
    TRAVELER_PROFILE.TRAVELER_ID AS TRAVELER_ID,
    TRAVELER_PROFILE.FULL_NAME AS FULL_NAME,
    TRAVELER_PROFILE.LOYALTY_TIER AS LOYALTY_TIER WITH SYNONYMS = ('tier', 'membership level', 'status'),
    TRAVELER_PROFILE.ADDRESS_CITY AS ADDRESS_CITY WITH SYNONYMS = ('city', 'home city'),
    TRAVELER_PROFILE.ADDRESS_STATE AS ADDRESS_STATE WITH SYNONYMS = ('state', 'home state', 'province'),
    TRAVELER_PROFILE.ADDRESS_COUNTRY AS ADDRESS_COUNTRY WITH SYNONYMS = ('country', 'home country'),
    LOYALTY_MEMBER.LOYALTY_ID AS LOYALTY_ID,
    LOYALTY_MEMBER.TIER AS TIER WITH SYNONYMS = ('loyalty tier from program'),
    LOYALTY_MEMBER.PREFERRED_AIRPORT AS PREFERRED_AIRPORT WITH SYNONYMS = ('home airport'),
    LOYALTY_MEMBER.ENROLLMENT_DATE AS ENROLLMENT_DATE,
    LOYALTY_MEMBER.TIER_EXPIRY_DATE AS TIER_EXPIRY_DATE,
    BOOKING_ENRICHED.BOOKING_ID AS BOOKING_ID,
    BOOKING_ENRICHED.PNR AS PNR WITH SYNONYMS = ('record locator', 'confirmation number'),
    BOOKING_ENRICHED.CABIN_CLASS AS CABIN_CLASS WITH SYNONYMS = ('class', 'travel class', 'service class'),
    BOOKING_ENRICHED.BOOKING_CHANNEL AS BOOKING_CHANNEL WITH SYNONYMS = ('channel', 'purchase channel'),
    BOOKING_ENRICHED.BOOKING_STATUS AS BOOKING_STATUS WITH SYNONYMS = ('status', 'reservation status'),
    BOOKING_ENRICHED.FLIGHT_DATE AS FLIGHT_DATE WITH SYNONYMS = ('departure date', 'travel date', 'flight day', 'scheduled date', 'upcoming flight date'),
    BOOKING_ENRICHED.FARE_CLASS AS FARE_CLASS,
    BOOKING_ENRICHED.PAYMENT_METHOD AS PAYMENT_METHOD,
    BOOKING_ENRICHED.GDS_SOURCE AS GDS_SOURCE WITH SYNONYMS = ('booking system')
  )
  METRICS (
    TRAVELER_PROFILE.TRAVELER_COUNT AS COUNT(DISTINCT TRAVELER_PROFILE.TRAVELER_ID) WITH SYNONYMS = ('number of travelers', 'count of travelers', 'how many travelers'),
    TRAVELER_PROFILE.AVG_BOOKINGS_PER_TRAVELER AS AVG(TRAVELER_PROFILE.TOTAL_BOOKINGS),
    BOOKING_ENRICHED.BOOKING_COUNT AS COUNT(DISTINCT BOOKING_ENRICHED.BOOKING_ID) WITH SYNONYMS = ('number of bookings', 'how many bookings', 'total bookings'),
    BOOKING_ENRICHED.TOTAL_REVENUE AS SUM(BOOKING_ENRICHED.TOTAL_AMOUNT) WITH SYNONYMS = ('total spend', 'revenue', 'total sales'),
    BOOKING_ENRICHED.AVG_BOOKING_VALUE AS AVG(BOOKING_ENRICHED.TOTAL_AMOUNT) WITH SYNONYMS = ('average fare', 'average ticket price')
  )
  COMMENT = 'Semantic view for audience segmentation and traveler analytics. Links travelers to bookings via IDR clusters. Enables natural language queries to build marketing segments, analyze booking patterns, and find travelers with upcoming flights.';
