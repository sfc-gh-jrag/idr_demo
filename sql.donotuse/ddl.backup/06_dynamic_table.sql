-- ============================================================================
-- IDR Demo: Dynamic Table for Traveler Profile (Golden Record)
-- Auto-refreshing resolved profiles from cluster data
-- ============================================================================

USE ROLE ACCOUNTADMIN;
USE DATABASE IDR_DEMO;
USE WAREHOUSE IDR_DEMO_WH;
USE SCHEMA RESOLVED;

-- -----------------------------------------------------------------------------
-- TRAVELER_PROFILE Dynamic Table
-- Joins IDR_CORE_CLUSTER directly to RAW_DATA tables (BOOKING, LOYALTY_MEMBER)
-- Applies SOURCE_PRIORITY for attribute selection (LOYALTY_MEMBER=1, BOOKING=2)
-- Target lag: 1 minute
-- -----------------------------------------------------------------------------
CREATE OR REPLACE DYNAMIC TABLE TRAVELER_PROFILE
    TARGET_LAG = '1 minute'
    WAREHOUSE = IDR_DEMO_WH
AS
WITH cluster_sources AS (
    SELECT 
        c.cluster_id,
        f.value::STRING AS source_record_id,
        CASE 
            WHEN f.value::STRING LIKE 'BK%' THEN 'BOOKING'
            WHEN f.value::STRING LIKE 'LYL%' THEN 'LOYALTY_MEMBER'
        END AS source_system
    FROM IDR_DEMO.STAGING.IDR_CORE_CLUSTER c,
    LATERAL FLATTEN(input => PARSE_JSON(c.source_record_ids)) f
    WHERE c.status = 'ACTIVE'
),
booking_data AS (
    SELECT 
        cs.cluster_id,
        'BOOKING' AS source_system,
        b.PASSENGER_FIRST_NAME AS first_name,
        b.PASSENGER_LAST_NAME AS last_name,
        CONCAT(b.PASSENGER_FIRST_NAME, ' ', b.PASSENGER_LAST_NAME) AS full_name,
        b.PASSENGER_DOB AS date_of_birth,
        b.PASSENGER_GENDER AS gender,
        b.PASSPORT_COUNTRY AS nationality,
        b.BOOKING_EMAIL AS email,
        b.BOOKING_PHONE AS phone,
        b.LOYALTY_ID AS loyalty_id,
        NULL AS loyalty_tier,
        NULL AS lifetime_miles,
        NULL AS city,
        NULL AS state,
        NULL AS country,
        b.BOOKING_ID AS source_record_id,
        b.CREATED_AT AS record_created_at
    FROM cluster_sources cs
    JOIN IDR_DEMO.RAW_DATA.BOOKING b ON cs.source_record_id = b.BOOKING_ID
    WHERE cs.source_system = 'BOOKING'
),
loyalty_data AS (
    SELECT 
        cs.cluster_id,
        'LOYALTY_MEMBER' AS source_system,
        l.FIRST_NAME AS first_name,
        l.LAST_NAME AS last_name,
        CONCAT(l.FIRST_NAME, ' ', l.LAST_NAME) AS full_name,
        l.DATE_OF_BIRTH AS date_of_birth,
        l.GENDER AS gender,
        l.COUNTRY AS nationality,
        l.EMAIL AS email,
        l.PHONE AS phone,
        l.LOYALTY_ID AS loyalty_id,
        l.TIER AS loyalty_tier,
        l.LIFETIME_MILES AS lifetime_miles,
        l.CITY AS city,
        l.STATE AS state,
        l.COUNTRY AS country,
        l.LOYALTY_ID AS source_record_id,
        l.CREATED_AT AS record_created_at
    FROM cluster_sources cs
    JOIN IDR_DEMO.RAW_DATA.LOYALTY_MEMBER l ON cs.source_record_id = l.LOYALTY_ID
    WHERE cs.source_system = 'LOYALTY_MEMBER'
),
all_source_data AS (
    SELECT * FROM booking_data
    UNION ALL
    SELECT * FROM loyalty_data
),
ranked_data AS (
    SELECT 
        a.*,
        sp.priority,
        ROW_NUMBER() OVER (
            PARTITION BY a.cluster_id 
            ORDER BY sp.priority ASC, a.record_created_at DESC
        ) AS rn
    FROM all_source_data a
    JOIN IDR_DEMO.STAGING.SOURCE_PRIORITY sp ON a.source_system = sp.source_system
),
cluster_stats AS (
    SELECT 
        cluster_id,
        COUNT(DISTINCT source_system) AS source_count,
        COUNT(CASE WHEN source_system = 'BOOKING' THEN 1 END) AS total_bookings
    FROM all_source_data
    GROUP BY cluster_id
)
SELECT 
    r.cluster_id AS traveler_id,
    r.first_name,
    r.last_name,
    r.full_name,
    r.date_of_birth,
    r.gender,
    r.nationality,
    r.email AS primary_email,
    r.phone AS primary_phone,
    COALESCE(r.loyalty_id, (SELECT MAX(loyalty_id) FROM all_source_data WHERE cluster_id = r.cluster_id AND loyalty_id IS NOT NULL)) AS primary_loyalty_id,
    COALESCE(r.loyalty_tier, (SELECT MAX(loyalty_tier) FROM loyalty_data WHERE cluster_id = r.cluster_id)) AS loyalty_tier,
    COALESCE(r.lifetime_miles, (SELECT MAX(lifetime_miles) FROM loyalty_data WHERE cluster_id = r.cluster_id)) AS lifetime_miles,
    COALESCE(r.city, (SELECT MAX(city) FROM loyalty_data WHERE cluster_id = r.cluster_id)) AS address_city,
    COALESCE(r.state, (SELECT MAX(state) FROM loyalty_data WHERE cluster_id = r.cluster_id)) AS address_state,
    COALESCE(r.country, (SELECT MAX(country) FROM loyalty_data WHERE cluster_id = r.cluster_id)) AS address_country,
    CASE 
        WHEN s.source_count >= 2 THEN 0.95
        WHEN s.source_count = 1 AND s.total_bookings >= 2 THEN 0.85
        ELSE 0.75
    END AS confidence_score,
    s.source_count,
    s.total_bookings,
    s.total_bookings AS total_flights,
    r.source_system AS primary_source,
    CURRENT_TIMESTAMP() AS resolved_at
FROM ranked_data r
JOIN cluster_stats s ON r.cluster_id = s.cluster_id
WHERE r.rn = 1;

-- -----------------------------------------------------------------------------
-- DESIGN NOTES:
-- 
-- This Dynamic Table joins IDR_CORE_CLUSTER.source_record_ids directly to RAW_DATA
-- tables (BOOKING and LOYALTY_MEMBER), bypassing TRAVELER_IDENTIFIERS entirely.
-- 
-- Benefits:
-- 1. Access to ALL attributes from source tables (not just matching fields)
-- 2. Simpler data lineage: IDR_CORE_CLUSTER -> RAW_DATA -> TRAVELER_PROFILE
-- 3. SOURCE_PRIORITY determines which source's attributes win (lower = higher)
-- 
-- Source Record ID Prefixes:
-- - BK% = BOOKING table
-- - LYL% = LOYALTY_MEMBER table
-- -----------------------------------------------------------------------------
