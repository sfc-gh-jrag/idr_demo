-- ============================================================================
-- IDR Demo: Incremental Architecture Schema Updates
-- Adds support for incremental processing, cluster history, streams
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE WAREHOUSE IDR_DEMO_WH;

-- =============================================================================
-- STAGING SCHEMA UPDATES
-- =============================================================================
USE SCHEMA STAGING;

-- -----------------------------------------------------------------------------
-- Add columns to TRAVELER_IDENTIFIERS for soft deletes
-- -----------------------------------------------------------------------------
ALTER TABLE TRAVELER_IDENTIFIERS ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE TRAVELER_IDENTIFIERS ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMP_NTZ;

-- -----------------------------------------------------------------------------
-- IDR_CORE_MATCH_LOG: Source of truth for clustering (new architecture)
-- match_id acts as proto-cluster-id
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE IDR_CORE_MATCH_LOG (
    match_id VARCHAR NOT NULL PRIMARY KEY,
    source_record_ids ARRAY NOT NULL,
    decision VARCHAR NOT NULL,              -- NO_MATCH, MATCH, REVIEW
    is_current BOOLEAN DEFAULT TRUE,
    superseded_by VARCHAR,
    match_details VARIANT,                  -- JSON for UI display
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- IDR_CORE_CLUSTER: Derived state from IDR_CORE_MATCH_LOG
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE IDR_CORE_CLUSTER (
    cluster_id VARCHAR NOT NULL PRIMARY KEY,
    match_id VARCHAR NOT NULL,              -- FK to current IDR_CORE_MATCH_LOG
    source_record_ids ARRAY NOT NULL,
    identifier_ids ARRAY,                   -- For backward compatibility
    status VARCHAR DEFAULT 'ACTIVE',        -- ACTIVE, MERGED
    merged_into VARCHAR,                    -- cluster_id if merged
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP(),
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- IDR_CORE_MATCH_RESULTS: Temp table for matching output
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TABLE IDR_CORE_MATCH_RESULTS (
    new_source_record_id VARCHAR NOT NULL,
    matched_source_record_id VARCHAR,
    rule_name VARCHAR,
    match_score FLOAT,
    identifier_1 VARCHAR,
    identifier_2 VARCHAR,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP()
);

-- -----------------------------------------------------------------------------
-- SOURCE_PRIORITY: Configuration table for source ranking
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS SOURCE_PRIORITY (
    source_system           VARCHAR NOT NULL PRIMARY KEY,
    priority                INTEGER NOT NULL,
    description             VARCHAR,
    is_active               BOOLEAN DEFAULT TRUE,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);

-- Seed source priority data
MERGE INTO SOURCE_PRIORITY tgt
USING (
    SELECT 'LOYALTY_MEMBER' AS source_system, 1 AS priority, 'Customer-verified, account-based' AS description
    UNION ALL
    SELECT 'BOOKING', 2, 'Transaction data, may have agent entry'
    UNION ALL
    SELECT 'FLIGHT', 3, 'Operational data'
) src
ON tgt.source_system = src.source_system
WHEN NOT MATCHED THEN INSERT (source_system, priority, description) 
VALUES (src.source_system, src.priority, src.description);

-- =============================================================================
-- RESOLVED SCHEMA UPDATES
-- =============================================================================
USE SCHEMA RESOLVED;

-- -----------------------------------------------------------------------------
-- CLUSTER_HISTORY: Full lineage tracking
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS CLUSTER_HISTORY (
    history_id              VARCHAR NOT NULL PRIMARY KEY,
    cluster_id              VARCHAR NOT NULL,
    version                 INTEGER NOT NULL,
    identifier_ids          ARRAY NOT NULL,
    match_ids               ARRAY,
    change_type             VARCHAR NOT NULL,
    change_reason           VARCHAR,
    change_details          VARIANT,
    parent_cluster_id       VARCHAR,
    merged_from_cluster_id  VARCHAR,
    valid_from              TIMESTAMP_NTZ NOT NULL,
    valid_to                TIMESTAMP_NTZ,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    UNIQUE (cluster_id, version)
);

-- =============================================================================
-- STREAMS for Change Data Capture
-- =============================================================================
USE SCHEMA STAGING;

-- Enable change tracking on source tables
ALTER TABLE IDR_DEMO.RAW_DATA.LOYALTY_MEMBER SET CHANGE_TRACKING = TRUE;
ALTER TABLE IDR_DEMO.RAW_DATA.BOOKING SET CHANGE_TRACKING = TRUE;
ALTER TABLE IDR_DEMO.RAW_DATA.FLIGHT SET CHANGE_TRACKING = TRUE;

-- Create streams on source tables
CREATE OR REPLACE STREAM LOYALTY_MEMBER_STREAM 
    ON TABLE IDR_DEMO.RAW_DATA.LOYALTY_MEMBER
    SHOW_INITIAL_ROWS = TRUE;

CREATE OR REPLACE STREAM BOOKING_STREAM 
    ON TABLE IDR_DEMO.RAW_DATA.BOOKING
    SHOW_INITIAL_ROWS = TRUE;

CREATE OR REPLACE STREAM FLIGHT_STREAM 
    ON TABLE IDR_DEMO.RAW_DATA.FLIGHT
    SHOW_INITIAL_ROWS = TRUE;

-- =============================================================================
-- VERIFICATION
-- =============================================================================
SELECT 'Incremental schema updates complete' AS status;
