-- ============================================================================
-- IDR Demo: RESOLVED Tables
-- Output tables containing resolved identities
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE SCHEMA RESOLVED;

-- -----------------------------------------------------------------------------
-- TRAVELER_PROFILE: Golden record - resolved traveler identity
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE TRAVELER_PROFILE (
    traveler_id             STRING PRIMARY KEY,
    first_name              STRING,
    last_name               STRING,
    full_name               STRING,
    date_of_birth           DATE,
    gender                  STRING,
    nationality             STRING,
    primary_email           STRING,
    primary_phone           STRING,
    primary_loyalty_id      STRING,
    loyalty_tier            STRING,
    lifetime_miles          INT,
    address_line1           STRING,
    address_city            STRING,
    address_state           STRING,
    address_postal_code     STRING,
    address_country         STRING,
    total_bookings          INT DEFAULT 0,
    total_flights           INT DEFAULT 0,
    first_flight_date       DATE,
    last_flight_date        DATE,
    confidence_score        FLOAT,
    source_count            INT,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    resolved_at             TIMESTAMP_NTZ
);

-- -----------------------------------------------------------------------------
-- IDENTIFIER_MAPPING: Links all identifiers to resolved traveler
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE IDENTIFIER_MAPPING (
    mapping_id              STRING PRIMARY KEY,
    traveler_id             STRING NOT NULL,
    identifier_type         STRING NOT NULL,
    identifier_value        STRING NOT NULL,
    identifier_value_normalized STRING,
    source_system           STRING,
    is_primary              BOOLEAN DEFAULT FALSE,
    match_score             FLOAT,
    match_rule              STRING,
    first_seen_at           TIMESTAMP_NTZ,
    last_seen_at            TIMESTAMP_NTZ,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- HOUSEHOLD: Inferred household groupings
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE HOUSEHOLD (
    household_id            STRING PRIMARY KEY,
    household_name          STRING,
    primary_traveler_id     STRING,
    member_count            INT,
    inferred_from           STRING,
    confidence_score        FLOAT,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- HOUSEHOLD_MEMBER: Links travelers to households
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE HOUSEHOLD_MEMBER (
    member_id               STRING PRIMARY KEY,
    household_id            STRING NOT NULL,
    traveler_id             STRING NOT NULL,
    relationship_type       STRING,
    is_primary              BOOLEAN DEFAULT FALSE,
    confidence_score        FLOAT,
    inferred_from           STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- LOYALTY_MERGE_CANDIDATE: Flagged duplicate loyalty accounts
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE LOYALTY_MERGE_CANDIDATE (
    merge_id                STRING PRIMARY KEY,
    traveler_id             STRING,
    loyalty_id_1            STRING NOT NULL,
    loyalty_id_2            STRING NOT NULL,
    match_reason            STRING,
    match_details           VARIANT,
    confidence_score        FLOAT,
    combined_miles          INT,
    recommended_primary     STRING,
    status                  STRING DEFAULT 'PENDING',
    reviewed_by             STRING,
    reviewed_at             TIMESTAMP_NTZ,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- TRAVELER_PREFERENCES: Aggregated traveler preferences
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE TRAVELER_PREFERENCES (
    preference_id           STRING PRIMARY KEY,
    traveler_id             STRING NOT NULL,
    seat_preference         STRING,
    meal_preference         STRING,
    communication_pref      STRING,
    special_assistance      STRING,
    preferred_cabin         STRING,
    preferred_departure_time STRING,
    inferred_from           STRING,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);
