/*
 * ============================================================================
 * SUBSCRIBER Schema - Media & Entertainment Tables
 * ============================================================================
 * 
 * Purpose:
 *   M&E-flavored tables that mirror BRONZE.BOOKING and BRONZE.FLIGHT
 *   with streaming/subscriber domain terminology.
 *   Data is derived 1:1 from the Travel tables with field relabeling.
 *
 * Tables:
 *   SUBSCRIBER.CONTENT     - Content catalog (derived from BRONZE.FLIGHT)
 *   SUBSCRIBER.ENGAGEMENT  - Viewer engagement records (derived from BRONZE.BOOKING)
 *
 * Relationship Integrity:
 *   ENGAGEMENT.ENGAGEMENT_ID = BOOKING.BOOKING_ID  (keeps BK prefix for IDR)
 *   ENGAGEMENT.CONTENT_ID    = FLIGHT.FLIGHT_ID    (FK to CONTENT)
 *   ENGAGEMENT.ACCOUNT_ID    = BOOKING.LOYALTY_ID   (FK to CUSTOMER_BASE)
 *
 * ============================================================================
 */

USE DATABASE IDR_DEMO;

-- ============================================================================
-- Schema
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.SUBSCRIBER;

-- ============================================================================
-- CONTENT table (derived from BRONZE.FLIGHT)
-- ============================================================================
CREATE OR REPLACE TABLE IDR_DEMO.SUBSCRIBER.CONTENT (
    CONTENT_ID       VARCHAR(20) PRIMARY KEY,
    TITLE            VARCHAR(200),
    GENRE            VARCHAR(50),
    CONTENT_TYPE     VARCHAR(20),
    RATING           VARCHAR(10),
    DURATION_MINUTES NUMBER,
    RELEASE_DATE     DATE,
    STATUS           VARCHAR(20),
    CREATED_AT       TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

INSERT INTO IDR_DEMO.SUBSCRIBER.CONTENT (CONTENT_ID, TITLE, GENRE, CONTENT_TYPE, RATING, DURATION_MINUTES, RELEASE_DATE, STATUS)
SELECT
    f.FLIGHT_ID AS CONTENT_ID,
    CASE MOD(ABS(HASH(f.FLIGHT_ID)), 40)
        WHEN 0 THEN 'The Last Frontier'
        WHEN 1 THEN 'Midnight Chronicles'
        WHEN 2 THEN 'Ocean''s Echo'
        WHEN 3 THEN 'Neon Nights'
        WHEN 4 THEN 'The Forgotten Kingdom'
        WHEN 5 THEN 'Starfall'
        WHEN 6 THEN 'Whispers in the Dark'
        WHEN 7 THEN 'Urban Legends'
        WHEN 8 THEN 'The Great Divide'
        WHEN 9 THEN 'Phoenix Rising'
        WHEN 10 THEN 'Silent Waters'
        WHEN 11 THEN 'Code Red'
        WHEN 12 THEN 'The Nomad'
        WHEN 13 THEN 'Broken Compass'
        WHEN 14 THEN 'Shadow Protocol'
        WHEN 15 THEN 'Emerald City'
        WHEN 16 THEN 'The Architect'
        WHEN 17 THEN 'Crimson Tide: Reborn'
        WHEN 18 THEN 'Into the Wild'
        WHEN 19 THEN 'Glass House'
        WHEN 20 THEN 'The Signal'
        WHEN 21 THEN 'Parallel Lives'
        WHEN 22 THEN 'Desert Storm'
        WHEN 23 THEN 'The Remedy'
        WHEN 24 THEN 'After Midnight'
        WHEN 25 THEN 'Iron Will'
        WHEN 26 THEN 'The Vault'
        WHEN 27 THEN 'Northern Lights'
        WHEN 28 THEN 'Rogue Element'
        WHEN 29 THEN 'The Crossing'
        WHEN 30 THEN 'Deep Blue'
        WHEN 31 THEN 'Firewall'
        WHEN 32 THEN 'The Witness'
        WHEN 33 THEN 'Gravity Falls'
        WHEN 34 THEN 'Black Mirror: Extended'
        WHEN 35 THEN 'The Undertow'
        WHEN 36 THEN 'Summit'
        WHEN 37 THEN 'Lost Signal'
        WHEN 38 THEN 'The Return'
        ELSE 'Echoes'
    END AS TITLE,
    CASE MOD(ABS(HASH(f.FLIGHT_ID || 'genre')), 10)
        WHEN 0 THEN 'Drama'
        WHEN 1 THEN 'Comedy'
        WHEN 2 THEN 'Action'
        WHEN 3 THEN 'Thriller'
        WHEN 4 THEN 'Sci-Fi'
        WHEN 5 THEN 'Documentary'
        WHEN 6 THEN 'Horror'
        WHEN 7 THEN 'Romance'
        WHEN 8 THEN 'Animation'
        ELSE 'Reality'
    END AS GENRE,
    CASE MOD(ABS(HASH(f.FLIGHT_ID || 'type')), 3)
        WHEN 0 THEN 'Movie'
        WHEN 1 THEN 'Series'
        ELSE 'Live'
    END AS CONTENT_TYPE,
    CASE MOD(ABS(HASH(f.FLIGHT_ID || 'rating')), 5)
        WHEN 0 THEN 'PG'
        WHEN 1 THEN 'PG-13'
        WHEN 2 THEN 'R'
        WHEN 3 THEN 'TV-MA'
        ELSE 'TV-14'
    END AS RATING,
    CASE 
        WHEN DATEDIFF(MINUTE, f.SCHEDULED_DEPARTURE_TIME, f.SCHEDULED_ARRIVAL_TIME) > 0 
        THEN LEAST(GREATEST(DATEDIFF(MINUTE, f.SCHEDULED_DEPARTURE_TIME, f.SCHEDULED_ARRIVAL_TIME) / 3, 20), 180)
        ELSE 90
    END AS DURATION_MINUTES,
    COALESCE(f.SCHEDULED_DEPARTURE_TIME::DATE, CURRENT_DATE()) AS RELEASE_DATE,
    'Available' AS STATUS
FROM IDR_DEMO.BRONZE.FLIGHT f;

SELECT 'CONTENT table created and populated: ' || COUNT(*) || ' rows' AS STATUS FROM IDR_DEMO.SUBSCRIBER.CONTENT;

-- ============================================================================
-- ENGAGEMENT table (derived from BRONZE.BOOKING)
-- ============================================================================
CREATE OR REPLACE TABLE IDR_DEMO.SUBSCRIBER.ENGAGEMENT (
    ENGAGEMENT_ID         VARCHAR(20) PRIMARY KEY,
    CONTENT_ID            VARCHAR(20),
    ENGAGEMENT_STATUS     VARCHAR(20),
    CONTENT_TIER          VARCHAR(20),
    PLATFORM              VARCHAR(30),
    STARTED_AT            TIMESTAMP_NTZ,
    ENDED_AT              TIMESTAMP_NTZ,
    DURATION_MINUTES      NUMBER,
    REVENUE               NUMBER(10,2),
    CURRENCY              VARCHAR(10),
    PAYMENT_METHOD        VARCHAR(30),
    VIEWER_NAME           VARCHAR(100),
    VIEWER_FIRST_NAME     VARCHAR(50),
    VIEWER_LAST_NAME      VARCHAR(50),
    VIEWER_DOB            DATE,
    VIEWER_GENDER         VARCHAR(10),
    VIEWER_EMAIL          VARCHAR(100),
    VIEWER_PHONE          VARCHAR(50),
    ACCOUNT_ID            VARCHAR(20),
    DEVICE_ID             VARCHAR(50),
    CREATED_AT            TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    UPDATED_AT            TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

INSERT INTO IDR_DEMO.SUBSCRIBER.ENGAGEMENT (
    ENGAGEMENT_ID, CONTENT_ID, ENGAGEMENT_STATUS, CONTENT_TIER, PLATFORM,
    STARTED_AT, ENDED_AT, DURATION_MINUTES, REVENUE, CURRENCY, PAYMENT_METHOD,
    VIEWER_NAME, VIEWER_FIRST_NAME, VIEWER_LAST_NAME, VIEWER_DOB, VIEWER_GENDER,
    VIEWER_EMAIL, VIEWER_PHONE, ACCOUNT_ID, DEVICE_ID, CREATED_AT, UPDATED_AT
)
SELECT
    b.BOOKING_ID AS ENGAGEMENT_ID,
    b.FLIGHT_ID AS CONTENT_ID,
    CASE 
        WHEN b.BOOKING_STATUS = 'COMPLETED' THEN 'Completed'
        WHEN b.BOOKING_STATUS = 'CONFIRMED' THEN 'In Progress'
        ELSE 'Abandoned'
    END AS ENGAGEMENT_STATUS,
    CASE 
        WHEN b.CABIN_CLASS = 'Economy' THEN 'Free'
        WHEN b.CABIN_CLASS = 'Premium Economy' THEN 'Standard'
        WHEN b.CABIN_CLASS = 'Business' THEN 'Premium'
        WHEN b.CABIN_CLASS = 'First' THEN 'Premium Plus'
        ELSE 'Free'
    END AS CONTENT_TIER,
    CASE 
        WHEN b.BOOKING_CHANNEL = 'Web' THEN 'Web'
        WHEN b.BOOKING_CHANNEL = 'Mobile App' THEN 'iOS'
        WHEN b.BOOKING_CHANNEL = 'Travel Agent' THEN 'Smart TV'
        WHEN b.BOOKING_CHANNEL = 'Call Center' THEN 'Roku'
        WHEN b.BOOKING_CHANNEL = 'Airport Kiosk' THEN 'Android'
        ELSE 'Web'
    END AS PLATFORM,
    b.SCHEDULED_DEPARTURE_TIME AS STARTED_AT,
    b.SCHEDULED_ARRIVAL_TIME AS ENDED_AT,
    CASE 
        WHEN b.SCHEDULED_DEPARTURE_TIME IS NOT NULL AND b.SCHEDULED_ARRIVAL_TIME IS NOT NULL
        THEN DATEDIFF(MINUTE, b.SCHEDULED_DEPARTURE_TIME, b.SCHEDULED_ARRIVAL_TIME)
        ELSE NULL
    END AS DURATION_MINUTES,
    b.TOTAL_AMOUNT AS REVENUE,
    b.CURRENCY,
    b.PAYMENT_METHOD,
    b.PASSENGER_NAME AS VIEWER_NAME,
    b.PASSENGER_FIRST_NAME AS VIEWER_FIRST_NAME,
    b.PASSENGER_LAST_NAME AS VIEWER_LAST_NAME,
    b.PASSENGER_DOB AS VIEWER_DOB,
    b.PASSENGER_GENDER AS VIEWER_GENDER,
    b.BOOKING_EMAIL AS VIEWER_EMAIL,
    b.BOOKING_PHONE AS VIEWER_PHONE,
    b.LOYALTY_ID AS ACCOUNT_ID,
    'DEV-' || LPAD(MOD(ABS(HASH(b.BOOKING_ID)), 99999)::VARCHAR, 5, '0') AS DEVICE_ID,
    b.CREATED_AT,
    b.UPDATED_AT
FROM IDR_DEMO.BRONZE.BOOKING b;

SELECT 'ENGAGEMENT table created and populated: ' || COUNT(*) || ' rows' AS STATUS FROM IDR_DEMO.SUBSCRIBER.ENGAGEMENT;

-- ============================================================================
-- Verification
-- ============================================================================
SELECT 'FK integrity (orphan engagements): ' || COUNT(*) AS STATUS
FROM IDR_DEMO.SUBSCRIBER.ENGAGEMENT e
LEFT JOIN IDR_DEMO.SUBSCRIBER.CONTENT c ON e.CONTENT_ID = c.CONTENT_ID
WHERE c.CONTENT_ID IS NULL AND e.CONTENT_ID IS NOT NULL;

SELECT 
    'ACCOUNT_ID match: ' || 
    SUM(CASE WHEN b.LOYALTY_ID IS NOT NULL AND e.ACCOUNT_ID IS NOT NULL THEN 1 ELSE 0 END) || ' populated, ' ||
    SUM(CASE WHEN b.LOYALTY_ID IS NULL AND e.ACCOUNT_ID IS NULL THEN 1 ELSE 0 END) || ' null (should match)' AS STATUS
FROM IDR_DEMO.BRONZE.BOOKING b
JOIN IDR_DEMO.SUBSCRIBER.ENGAGEMENT e ON b.BOOKING_ID = e.ENGAGEMENT_ID;
