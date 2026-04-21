-- ============================================================================
-- IDR Demo: Incremental Batch Processing
-- Single procedure that processes all stream changes atomically
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE SCHEMA STAGING;

CREATE OR REPLACE PROCEDURE SP_IDR_INCREMENTAL_BATCH()
RETURNS VARCHAR
LANGUAGE SQL
AS
$$
DECLARE
    loyalty_count INTEGER DEFAULT 0;
    booking_count INTEGER DEFAULT 0;
    new_identifiers INTEGER DEFAULT 0;
    updated_identifiers INTEGER DEFAULT 0;
    new_matches INTEGER DEFAULT 0;
    clusters_created INTEGER DEFAULT 0;
    clusters_merged INTEGER DEFAULT 0;
    iteration_count INTEGER DEFAULT 0;
    changes_made INTEGER DEFAULT 1;
BEGIN
    -- =========================================================================
    -- STEP 1: Consume Streams into Unified Batch Table
    -- =========================================================================
    
    CREATE OR REPLACE TEMPORARY TABLE BATCH_LOYALTY AS
    SELECT *, METADATA$ACTION, METADATA$ISUPDATE, METADATA$ROW_ID
    FROM LOYALTY_MEMBER_STREAM;
    
    CREATE OR REPLACE TEMPORARY TABLE BATCH_BOOKING AS
    SELECT *, METADATA$ACTION, METADATA$ISUPDATE, METADATA$ROW_ID
    FROM BOOKING_STREAM;
    
    SELECT COUNT(*) INTO :loyalty_count FROM BATCH_LOYALTY;
    SELECT COUNT(*) INTO :booking_count FROM BATCH_BOOKING;
    
    IF (loyalty_count = 0 AND booking_count = 0) THEN
        RETURN 'No changes to process';
    END IF;

    -- =========================================================================
    -- STEP 2: Extract Identifiers (MERGE pattern - no TRUNCATE)
    -- =========================================================================
    
    -- Process LOYALTY_MEMBER inserts/updates
    IF (loyalty_count > 0) THEN
        -- LOYALTY_ID identifiers
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'LM-' || lm.loyalty_id || '-LID' AS identifier_id,
                'LOYALTY_ID' AS identifier_type,
                lm.loyalty_id AS identifier_value,
                UPPER(TRIM(lm.loyalty_id)) AS identifier_value_normalized,
                'LOYALTY_MEMBER' AS source_system,
                lm.loyalty_id AS source_record_id,
                NULL AS source_pnr,
                lm.first_name,
                UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                lm.last_name,
                UPPER(TRIM(REGEXP_REPLACE(lm.last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                lm.date_of_birth,
                lm.gender,
                LOWER(TRIM(lm.email)) || '|' || TO_CHAR(lm.date_of_birth, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(lm.last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(lm.date_of_birth, 'YYYY-MM-DD') AS composite_key_name_dob,
                lm.created_at AS first_seen_at,
                lm.updated_at AS last_seen_at
            FROM BATCH_LOYALTY lm
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE lm.loyalty_id IS NOT NULL AND lm.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            first_name = src.first_name,
            first_name_normalized = src.first_name_normalized,
            first_name_canonical = src.first_name_canonical,
            last_name = src.last_name,
            last_name_normalized = src.last_name_normalized,
            date_of_birth = src.date_of_birth,
            gender = src.gender,
            composite_key_email_dob = src.composite_key_email_dob,
            composite_key_name_dob = src.composite_key_name_dob,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- EMAIL identifiers from LOYALTY
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'LM-' || lm.loyalty_id || '-EMAIL' AS identifier_id,
                'EMAIL' AS identifier_type,
                lm.email AS identifier_value,
                LOWER(TRIM(lm.email)) AS identifier_value_normalized,
                'LOYALTY_MEMBER' AS source_system,
                lm.loyalty_id AS source_record_id,
                NULL AS source_pnr,
                lm.first_name,
                UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                lm.last_name,
                UPPER(TRIM(REGEXP_REPLACE(lm.last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                lm.date_of_birth,
                lm.gender,
                LOWER(TRIM(lm.email)) || '|' || TO_CHAR(lm.date_of_birth, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(lm.last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(lm.date_of_birth, 'YYYY-MM-DD') AS composite_key_name_dob,
                lm.created_at AS first_seen_at,
                lm.updated_at AS last_seen_at
            FROM BATCH_LOYALTY lm
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE lm.email IS NOT NULL AND TRIM(lm.email) != '' AND lm.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            first_name = src.first_name,
            first_name_normalized = src.first_name_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- PHONE identifiers from LOYALTY
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'LM-' || lm.loyalty_id || '-PHONE' AS identifier_id,
                'PHONE' AS identifier_type,
                lm.phone AS identifier_value,
                RIGHT(REGEXP_REPLACE(lm.phone, '[^0-9]', ''), 10) AS identifier_value_normalized,
                'LOYALTY_MEMBER' AS source_system,
                lm.loyalty_id AS source_record_id,
                NULL AS source_pnr,
                lm.first_name,
                UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                lm.last_name,
                UPPER(TRIM(REGEXP_REPLACE(lm.last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                lm.date_of_birth,
                lm.gender,
                LOWER(TRIM(lm.email)) || '|' || TO_CHAR(lm.date_of_birth, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(lm.last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(lm.date_of_birth, 'YYYY-MM-DD') AS composite_key_name_dob,
                lm.created_at AS first_seen_at,
                lm.updated_at AS last_seen_at
            FROM BATCH_LOYALTY lm
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(lm.first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE lm.phone IS NOT NULL AND TRIM(lm.phone) != '' AND lm.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );
    END IF;

    -- Process BOOKING inserts/updates
    IF (booking_count > 0) THEN
        -- EMAIL identifiers from BOOKING
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'BK-' || bk.booking_id || '-EMAIL' AS identifier_id,
                'EMAIL' AS identifier_type,
                bk.booking_email AS identifier_value,
                LOWER(TRIM(bk.booking_email)) AS identifier_value_normalized,
                'BOOKING' AS source_system,
                bk.booking_id AS source_record_id,
                bk.pnr AS source_pnr,
                bk.passenger_first_name AS first_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                bk.passenger_last_name AS last_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                bk.passenger_dob AS date_of_birth,
                bk.passenger_gender AS gender,
                LOWER(TRIM(bk.booking_email)) || '|' || TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_name_dob,
                bk.created_at AS first_seen_at,
                bk.updated_at AS last_seen_at
            FROM BATCH_BOOKING bk
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE bk.booking_email IS NOT NULL AND TRIM(bk.booking_email) != '' AND bk.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- PHONE identifiers from BOOKING
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'BK-' || bk.booking_id || '-PHONE' AS identifier_id,
                'PHONE' AS identifier_type,
                bk.booking_phone AS identifier_value,
                RIGHT(REGEXP_REPLACE(bk.booking_phone, '[^0-9]', ''), 10) AS identifier_value_normalized,
                'BOOKING' AS source_system,
                bk.booking_id AS source_record_id,
                bk.pnr AS source_pnr,
                bk.passenger_first_name AS first_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                bk.passenger_last_name AS last_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                bk.passenger_dob AS date_of_birth,
                bk.passenger_gender AS gender,
                LOWER(TRIM(bk.booking_email)) || '|' || TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_name_dob,
                bk.created_at AS first_seen_at,
                bk.updated_at AS last_seen_at
            FROM BATCH_BOOKING bk
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE bk.booking_phone IS NOT NULL AND TRIM(bk.booking_phone) != '' AND bk.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- LOYALTY_ID identifiers from BOOKING
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'BK-' || bk.booking_id || '-LID' AS identifier_id,
                'LOYALTY_ID' AS identifier_type,
                bk.loyalty_id AS identifier_value,
                UPPER(TRIM(bk.loyalty_id)) AS identifier_value_normalized,
                'BOOKING' AS source_system,
                bk.booking_id AS source_record_id,
                bk.pnr AS source_pnr,
                bk.passenger_first_name AS first_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                bk.passenger_last_name AS last_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                bk.passenger_dob AS date_of_birth,
                bk.passenger_gender AS gender,
                LOWER(TRIM(bk.booking_email)) || '|' || TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_name_dob,
                bk.created_at AS first_seen_at,
                bk.updated_at AS last_seen_at
            FROM BATCH_BOOKING bk
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE bk.loyalty_id IS NOT NULL AND TRIM(bk.loyalty_id) != '' AND bk.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- PASSPORT identifiers from BOOKING
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'BK-' || bk.booking_id || '-PASSPORT' AS identifier_id,
                'PASSPORT' AS identifier_type,
                bk.passport_number AS identifier_value,
                UPPER(TRIM(bk.passport_number)) AS identifier_value_normalized,
                'BOOKING' AS source_system,
                bk.booking_id AS source_record_id,
                bk.pnr AS source_pnr,
                bk.passenger_first_name AS first_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                bk.passenger_last_name AS last_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                bk.passenger_dob AS date_of_birth,
                bk.passenger_gender AS gender,
                LOWER(TRIM(bk.booking_email)) || '|' || TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_name_dob,
                bk.created_at AS first_seen_at,
                bk.updated_at AS last_seen_at
            FROM BATCH_BOOKING bk
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE bk.passport_number IS NOT NULL AND TRIM(bk.passport_number) != '' AND bk.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- KTN identifiers from BOOKING
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'BK-' || bk.booking_id || '-KTN' AS identifier_id,
                'KNOWN_TRAVELER_NUMBER' AS identifier_type,
                bk.known_traveler_num AS identifier_value,
                UPPER(TRIM(bk.known_traveler_num)) AS identifier_value_normalized,
                'BOOKING' AS source_system,
                bk.booking_id AS source_record_id,
                bk.pnr AS source_pnr,
                bk.passenger_first_name AS first_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                bk.passenger_last_name AS last_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                bk.passenger_dob AS date_of_birth,
                bk.passenger_gender AS gender,
                LOWER(TRIM(bk.booking_email)) || '|' || TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_name_dob,
                bk.created_at AS first_seen_at,
                bk.updated_at AS last_seen_at
            FROM BATCH_BOOKING bk
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE bk.known_traveler_num IS NOT NULL AND TRIM(bk.known_traveler_num) != '' AND bk.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );

        -- PNR identifiers from BOOKING
        MERGE INTO TRAVELER_IDENTIFIERS tgt
        USING (
            SELECT
                'BK-' || bk.booking_id || '-PNR' AS identifier_id,
                'PNR' AS identifier_type,
                bk.pnr AS identifier_value,
                UPPER(TRIM(bk.pnr)) AS identifier_value_normalized,
                'BOOKING' AS source_system,
                bk.booking_id AS source_record_id,
                bk.pnr AS source_pnr,
                bk.passenger_first_name AS first_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) AS first_name_normalized,
                COALESCE(nm.canonical_name, UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', '')))) AS first_name_canonical,
                bk.passenger_last_name AS last_name,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) AS last_name_normalized,
                bk.passenger_dob AS date_of_birth,
                bk.passenger_gender AS gender,
                LOWER(TRIM(bk.booking_email)) || '|' || TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_email_dob,
                UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) || '|' || 
                    UPPER(TRIM(REGEXP_REPLACE(bk.passenger_last_name, '[^A-Za-z]', ''))) || '|' || 
                    TO_CHAR(bk.passenger_dob, 'YYYY-MM-DD') AS composite_key_name_dob,
                bk.created_at AS first_seen_at,
                bk.updated_at AS last_seen_at
            FROM BATCH_BOOKING bk
            LEFT JOIN IDR_CORE_NICKNAME_MAP nm ON UPPER(TRIM(REGEXP_REPLACE(bk.passenger_first_name, '[^A-Za-z]', ''))) = nm.nickname
            WHERE bk.pnr IS NOT NULL AND TRIM(bk.pnr) != '' AND bk.METADATA$ACTION = 'INSERT'
        ) src
        ON tgt.identifier_id = src.identifier_id
        WHEN MATCHED THEN UPDATE SET
            identifier_value = src.identifier_value,
            identifier_value_normalized = src.identifier_value_normalized,
            last_seen_at = src.last_seen_at,
            updated_at = CURRENT_TIMESTAMP(),
            is_active = TRUE
        WHEN NOT MATCHED THEN INSERT (
            identifier_id, identifier_type, identifier_value, identifier_value_normalized,
            source_system, source_record_id, source_pnr, first_name, first_name_normalized, first_name_canonical,
            last_name, last_name_normalized, date_of_birth, gender,
            composite_key_email_dob, composite_key_name_dob, first_seen_at, last_seen_at, is_active
        ) VALUES (
            src.identifier_id, src.identifier_type, src.identifier_value, src.identifier_value_normalized,
            src.source_system, src.source_record_id, src.source_pnr, src.first_name, src.first_name_normalized, src.first_name_canonical,
            src.last_name, src.last_name_normalized, src.date_of_birth, src.gender,
            src.composite_key_email_dob, src.composite_key_name_dob, src.first_seen_at, src.last_seen_at, TRUE
        );
    END IF;

    SELECT COUNT(*) INTO :new_identifiers FROM TRAVELER_IDENTIFIERS WHERE is_active = TRUE;

    -- =========================================================================
    -- STEP 3: Run Matching (append new matches only)
    -- =========================================================================
    
    -- R1: Same loyalty_id
    INSERT INTO IDR_CORE_MATCH_LOG (match_id, identifier_id_1, identifier_id_2, match_type, match_rule, match_score, match_details, decision, is_current, created_at)
    SELECT
        UUID_STRING(),
        a.identifier_id,
        b.identifier_id,
        'DETERMINISTIC',
        'R1_LOYALTY_ID',
        1.00,
        OBJECT_CONSTRUCT('loyalty_id', a.identifier_value_normalized),
        'MATCHED',
        TRUE,
        CURRENT_TIMESTAMP()
    FROM TRAVELER_IDENTIFIERS a
    JOIN TRAVELER_IDENTIFIERS b
        ON a.identifier_type = 'LOYALTY_ID'
        AND b.identifier_type = 'LOYALTY_ID'
        AND a.identifier_value_normalized = b.identifier_value_normalized
        AND a.identifier_id < b.identifier_id
        AND a.source_system != b.source_system
        AND a.is_active = TRUE AND b.is_active = TRUE
    WHERE NOT EXISTS (
        SELECT 1 FROM IDR_CORE_MATCH_LOG m 
        WHERE m.is_current = TRUE
        AND ((m.identifier_id_1 = a.identifier_id AND m.identifier_id_2 = b.identifier_id)
          OR (m.identifier_id_1 = b.identifier_id AND m.identifier_id_2 = a.identifier_id))
    );

    -- R2: Same passport
    INSERT INTO IDR_CORE_MATCH_LOG (match_id, identifier_id_1, identifier_id_2, match_type, match_rule, match_score, match_details, decision, is_current, created_at)
    SELECT
        UUID_STRING(),
        a.identifier_id,
        b.identifier_id,
        'DETERMINISTIC',
        'R2_PASSPORT',
        0.99,
        OBJECT_CONSTRUCT('passport', a.identifier_value_normalized),
        'MATCHED',
        TRUE,
        CURRENT_TIMESTAMP()
    FROM TRAVELER_IDENTIFIERS a
    JOIN TRAVELER_IDENTIFIERS b
        ON a.identifier_type = 'PASSPORT'
        AND b.identifier_type = 'PASSPORT'
        AND a.identifier_value_normalized = b.identifier_value_normalized
        AND a.identifier_id < b.identifier_id
        AND a.is_active = TRUE AND b.is_active = TRUE
    WHERE NOT EXISTS (
        SELECT 1 FROM IDR_CORE_MATCH_LOG m 
        WHERE m.is_current = TRUE
        AND ((m.identifier_id_1 = a.identifier_id AND m.identifier_id_2 = b.identifier_id)
          OR (m.identifier_id_1 = b.identifier_id AND m.identifier_id_2 = a.identifier_id))
    );

    -- R6: Same email + first_name + last_name + DOB
    INSERT INTO IDR_CORE_MATCH_LOG (match_id, identifier_id_1, identifier_id_2, match_type, match_rule, match_score, match_details, decision, is_current, created_at)
    SELECT
        UUID_STRING(),
        a.identifier_id,
        b.identifier_id,
        'DETERMINISTIC',
        'R6_EMAIL_NAME_DOB',
        0.93,
        OBJECT_CONSTRUCT('email', a.identifier_value_normalized, 'first_name', a.first_name_normalized, 'last_name', a.last_name_normalized, 'dob', a.date_of_birth),
        'MATCHED',
        TRUE,
        CURRENT_TIMESTAMP()
    FROM TRAVELER_IDENTIFIERS a
    JOIN TRAVELER_IDENTIFIERS b
        ON a.identifier_type = 'EMAIL'
        AND b.identifier_type = 'EMAIL'
        AND a.identifier_value_normalized = b.identifier_value_normalized
        AND a.first_name_normalized = b.first_name_normalized
        AND a.last_name_normalized = b.last_name_normalized
        AND a.date_of_birth = b.date_of_birth
        AND a.identifier_id < b.identifier_id
        AND a.source_system != b.source_system
        AND a.is_active = TRUE AND b.is_active = TRUE
        AND NOT (a.gender IS NOT NULL AND b.gender IS NOT NULL AND a.gender != b.gender)
    WHERE NOT EXISTS (
        SELECT 1 FROM IDR_CORE_MATCH_LOG m 
        WHERE m.is_current = TRUE
        AND ((m.identifier_id_1 = a.identifier_id AND m.identifier_id_2 = b.identifier_id)
          OR (m.identifier_id_1 = b.identifier_id AND m.identifier_id_2 = a.identifier_id))
    );

    -- R7: Same phone + first_name + last_name + DOB
    INSERT INTO IDR_CORE_MATCH_LOG (match_id, identifier_id_1, identifier_id_2, match_type, match_rule, match_score, match_details, decision, is_current, created_at)
    SELECT
        UUID_STRING(),
        a.identifier_id,
        b.identifier_id,
        'DETERMINISTIC',
        'R7_PHONE_NAME_DOB',
        0.93,
        OBJECT_CONSTRUCT('phone', a.identifier_value_normalized, 'first_name', a.first_name_normalized, 'last_name', a.last_name_normalized, 'dob', a.date_of_birth),
        'MATCHED',
        TRUE,
        CURRENT_TIMESTAMP()
    FROM TRAVELER_IDENTIFIERS a
    JOIN TRAVELER_IDENTIFIERS b
        ON a.identifier_type = 'PHONE'
        AND b.identifier_type = 'PHONE'
        AND a.identifier_value_normalized = b.identifier_value_normalized
        AND a.first_name_normalized = b.first_name_normalized
        AND a.last_name_normalized = b.last_name_normalized
        AND a.date_of_birth = b.date_of_birth
        AND a.identifier_id < b.identifier_id
        AND a.source_system != b.source_system
        AND a.is_active = TRUE AND b.is_active = TRUE
        AND NOT (a.gender IS NOT NULL AND b.gender IS NOT NULL AND a.gender != b.gender)
    WHERE NOT EXISTS (
        SELECT 1 FROM IDR_CORE_MATCH_LOG m 
        WHERE m.is_current = TRUE
        AND ((m.identifier_id_1 = a.identifier_id AND m.identifier_id_2 = b.identifier_id)
          OR (m.identifier_id_1 = b.identifier_id AND m.identifier_id_2 = a.identifier_id))
    );

    SELECT COUNT(*) INTO :new_matches FROM IDR_CORE_MATCH_LOG WHERE is_current = TRUE;

    -- =========================================================================
    -- STEP 4: Build Clusters (full rebuild for now, incremental later)
    -- =========================================================================
    
    -- Clear existing clusters
    TRUNCATE TABLE IDR_CORE_CLUSTER;
    
    -- Initialize: Each identifier starts in its own cluster
    CREATE OR REPLACE TEMPORARY TABLE TEMP_CLUSTER_ASSIGNMENT AS
    SELECT 
        identifier_id,
        identifier_id AS cluster_root,
        source_record_id
    FROM TRAVELER_IDENTIFIERS
    WHERE is_active = TRUE;

    -- Get all confirmed matches
    CREATE OR REPLACE TEMPORARY TABLE TEMP_MATCHES AS
    SELECT DISTINCT identifier_id_1, identifier_id_2
    FROM IDR_CORE_MATCH_LOG
    WHERE decision IN ('MATCHED', 'APPROVED')
    AND match_type != 'HOUSEHOLD'
    AND is_current = TRUE;

    -- Union-Find iterations
    WHILE (changes_made > 0 AND iteration_count < 100) DO
        iteration_count := iteration_count + 1;
        
        CREATE OR REPLACE TEMPORARY TABLE TEMP_NEW_ROOTS AS
        SELECT 
            ca.identifier_id,
            LEAST(ca.cluster_root, COALESCE(MIN(ca2.cluster_root), ca.cluster_root)) AS new_root
        FROM TEMP_CLUSTER_ASSIGNMENT ca
        LEFT JOIN TEMP_MATCHES m ON ca.identifier_id = m.identifier_id_1
        LEFT JOIN TEMP_CLUSTER_ASSIGNMENT ca2 ON m.identifier_id_2 = ca2.identifier_id
        GROUP BY ca.identifier_id, ca.cluster_root
        UNION
        SELECT 
            ca.identifier_id,
            LEAST(ca.cluster_root, COALESCE(MIN(ca2.cluster_root), ca.cluster_root)) AS new_root
        FROM TEMP_CLUSTER_ASSIGNMENT ca
        LEFT JOIN TEMP_MATCHES m ON ca.identifier_id = m.identifier_id_2
        LEFT JOIN TEMP_CLUSTER_ASSIGNMENT ca2 ON m.identifier_id_1 = ca2.identifier_id
        GROUP BY ca.identifier_id, ca.cluster_root;

        CREATE OR REPLACE TEMPORARY TABLE TEMP_FINAL_ROOTS AS
        SELECT identifier_id, MIN(new_root) AS new_root
        FROM TEMP_NEW_ROOTS
        GROUP BY identifier_id;

        SELECT COUNT(*) INTO :changes_made
        FROM TEMP_CLUSTER_ASSIGNMENT ca
        JOIN TEMP_FINAL_ROOTS fr ON ca.identifier_id = fr.identifier_id
        WHERE ca.cluster_root != fr.new_root;

        UPDATE TEMP_CLUSTER_ASSIGNMENT ca
        SET cluster_root = fr.new_root
        FROM TEMP_FINAL_ROOTS fr
        WHERE ca.identifier_id = fr.identifier_id
        AND ca.cluster_root != fr.new_root;
    END WHILE;

    -- Path compression
    CREATE OR REPLACE TEMPORARY TABLE TEMP_FINAL_CLUSTERS AS
    WITH RECURSIVE find_root AS (
        SELECT identifier_id, cluster_root, identifier_id AS original_id
        FROM TEMP_CLUSTER_ASSIGNMENT
        UNION ALL
        SELECT fr.identifier_id, ca.cluster_root, fr.original_id
        FROM find_root fr
        JOIN TEMP_CLUSTER_ASSIGNMENT ca ON fr.cluster_root = ca.identifier_id
        WHERE fr.cluster_root != ca.cluster_root
    )
    SELECT original_id AS identifier_id, MIN(cluster_root) AS final_cluster_root
    FROM find_root
    GROUP BY original_id;

    -- Create cluster records with match_ids
    INSERT INTO IDR_CORE_CLUSTER (cluster_id, identifier_ids, match_ids, cluster_confidence, match_rules_used, is_active, updated_at)
    SELECT
        'CLU-' || LPAD(ROW_NUMBER() OVER (ORDER BY final_cluster_root)::VARCHAR, 6, '0') AS cluster_id,
        ARRAY_AGG(DISTINCT fc.identifier_id) AS identifier_ids,
        ARRAY_AGG(DISTINCT ml.match_id) AS match_ids,
        COALESCE(MAX(ml.match_score), 1.0) AS cluster_confidence,
        ARRAY_AGG(DISTINCT ml.match_rule) AS match_rules_used,
        TRUE AS is_active,
        CURRENT_TIMESTAMP() AS updated_at
    FROM TEMP_FINAL_CLUSTERS fc
    LEFT JOIN IDR_CORE_MATCH_LOG ml 
        ON (ml.identifier_id_1 = fc.identifier_id OR ml.identifier_id_2 = fc.identifier_id)
        AND ml.decision IN ('MATCHED', 'APPROVED')
        AND ml.is_current = TRUE
    GROUP BY fc.final_cluster_root
    HAVING COUNT(DISTINCT fc.identifier_id) > 0;

    -- Update TRAVELER_IDENTIFIERS with cluster assignment
    UPDATE TRAVELER_IDENTIFIERS ti
    SET traveler_id = c.cluster_id,
        updated_at = CURRENT_TIMESTAMP()
    FROM IDR_CORE_CLUSTER c
    WHERE ARRAY_CONTAINS(ti.identifier_id::VARIANT, c.identifier_ids);

    SELECT COUNT(*) INTO :clusters_created FROM IDR_CORE_CLUSTER WHERE is_active = TRUE;

    -- =========================================================================
    -- STEP 5: Record Cluster History (initial version)
    -- =========================================================================
    
    INSERT INTO IDR_DEMO.RESOLVED.CLUSTER_HISTORY (
        history_id, cluster_id, version, identifier_ids, match_ids,
        change_type, change_reason, valid_from, created_at
    )
    SELECT
        UUID_STRING(),
        c.cluster_id,
        1,
        c.identifier_ids,
        c.match_ids,
        'CREATED',
        'Initial cluster creation from batch processing',
        CURRENT_TIMESTAMP(),
        CURRENT_TIMESTAMP()
    FROM IDR_CORE_CLUSTER c
    WHERE c.is_active = TRUE
    AND NOT EXISTS (
        SELECT 1 FROM IDR_DEMO.RESOLVED.CLUSTER_HISTORY h
        WHERE h.cluster_id = c.cluster_id
    );

    -- Clean up temp tables
    DROP TABLE IF EXISTS BATCH_LOYALTY;
    DROP TABLE IF EXISTS BATCH_BOOKING;
    DROP TABLE IF EXISTS TEMP_CLUSTER_ASSIGNMENT;
    DROP TABLE IF EXISTS TEMP_MATCHES;
    DROP TABLE IF EXISTS TEMP_NEW_ROOTS;
    DROP TABLE IF EXISTS TEMP_FINAL_ROOTS;
    DROP TABLE IF EXISTS TEMP_FINAL_CLUSTERS;

    RETURN 'Processed: ' || :loyalty_count || ' loyalty, ' || :booking_count || ' bookings | ' ||
           'Identifiers: ' || :new_identifiers || ' | Matches: ' || :new_matches || ' | Clusters: ' || :clusters_created ||
           ' (iterations: ' || :iteration_count || ')';
END;
$$;
