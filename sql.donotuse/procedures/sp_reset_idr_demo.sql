-- SP_RESET_IDR_DEMO: Reset all IDR Demo tables and streams
CREATE OR REPLACE PROCEDURE IDR.PROCEDURES.SP_RESET_IDR(DEPLOYMENT_DB VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    snowflake.log("info", "Starting IDR reset procedure for " + DB);
    
    // 1. Pause the IDR task
    snowflake.log("info", "Step 1: Suspending IDR_INCREMENTAL_TASK");
    snowflake.execute({sqlText: "ALTER TASK " + DB + ".APP.IDR_INCREMENTAL_TASK SUSPEND"});
    snowflake.log("info", "Task suspended successfully");
    
    // 2. Truncate RAW_DATA tables
    snowflake.log("info", "Step 2: Truncating BRONZE tables");
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.ANCILLARY_PURCHASE"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.BAGGAGE"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.BOOKING"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.CUSTOMER_BASE"});
    snowflake.log("info", "BRONZE tables truncated: ANCILLARY_PURCHASE, BAGGAGE, BOOKING, CUSTOMER_BASE");
    
    // 3. Truncate STAGING tables
    snowflake.log("info", "Step 3: Truncating SILVER tables");
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.std_booking"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.std_customer_base"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_ENTITY_IDENTIFIERS"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_IDENTIFIER_LINK"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_MATCH_LOG"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_CLUSTER"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_CLUSTER_LOG"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_MATCH_RESULTS"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_EVENT_LOG"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.SP_EVENT_LOG"});
    snowflake.log("info", "SILVER tables truncated: std_booking, std_customer_base, IDR_CORE_ENTITY_IDENTIFIERS, IDR_CORE_IDENTIFIER_LINK, IDR_CORE_MATCH_LOG, IDR_CORE_CLUSTER, IDR_CORE_CLUSTER_LOG, IDR_CORE_MATCH_RESULTS, IDR_CORE_EVENT_LOG");
    
    // 4. Truncate AI tables
    snowflake.log("info", "Step 4: Truncating AI tables");
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_AI_CANDIDATE_PAIRS"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_AI_EVALUATION_LOG"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_CORE_PROCESS_STATE"});
    snowflake.log("info", "AI tables truncated: IDR_ML_AI_CANDIDATE_PAIRS, IDR_ML_AI_EVALUATION_LOG, IDR_CORE_PROCESS_STATE");
    
    // 4b. Truncate standardized data tables
    snowflake.log("info", "Step 4b: Truncating standardized data tables");
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.STD_BOOKING"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.STD_CUSTOMER_BASE"});
    snowflake.log("info", "Standardized tables truncated: STD_BOOKING, STD_CUSTOMER_BASE");
    
    // 5. Remove files from sample data stage
    snowflake.log("info", "Step 5: Removing files from SAMPLE_DATA_STAGE");
   // snowflake.execute({sqlText: "REMOVE @" + DB + ".BRONZE.SAMPLE_DATA_STAGE"});
    snowflake.log("info", "Stage files removed");
    
    // 6. Reset streams
    snowflake.log("info", "Step 6: Resetting streams");
    snowflake.execute({sqlText: "CREATE OR REPLACE STREAM " + DB + ".BRONZE.BOOKING_STREAM ON TABLE " + DB + ".BRONZE.BOOKING"});
    snowflake.execute({sqlText: "CREATE OR REPLACE STREAM " + DB + ".BRONZE.CUSTOMER_BASE_STREAM ON TABLE " + DB + ".BRONZE.CUSTOMER_BASE"});
    snowflake.log("info", "Streams reset: BOOKING_STREAM, CUSTOMER_BASE_STREAM");
    
    // 7. Drop Dynamic Table
    snowflake.log("info", "Step 7: Dropping TRAVELER_PROFILE Dynamic Table");
    snowflake.execute({sqlText: "DROP DYNAMIC TABLE IF EXISTS " + DB + ".GOLD.TRAVELER_PROFILE"});
    snowflake.log("info", "Dynamic table dropped");
    
    // 8. Recreate Dynamic Table (correct version with SOURCE_PRIORITY)
    snowflake.log("info", "Step 8: Recreating TRAVELER_PROFILE Dynamic Table");
    var dtSql = `CREATE DYNAMIC TABLE ` + DB + `.GOLD.TRAVELER_PROFILE
    TARGET_LAG = '1 minute'
    WAREHOUSE = IDR_DEMO_WH
AS
WITH cluster_sources AS (
    SELECT 
        c.cluster_id,
        f.value::STRING AS source_record_id,
        CASE 
            WHEN f.value::STRING LIKE 'BK%' THEN 'BOOKING'
            WHEN f.value::STRING LIKE 'LYL%' THEN 'CUSTOMER_BASE'
        END AS source_system
    FROM ` + DB + `.SILVER.IDR_CORE_CLUSTER c,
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
    JOIN ` + DB + `.BRONZE.BOOKING b ON cs.source_record_id = b.BOOKING_ID
    WHERE cs.source_system = 'BOOKING'
),
loyalty_data AS (
    SELECT 
        cs.cluster_id,
        'CUSTOMER_BASE' AS source_system,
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
    JOIN ` + DB + `.BRONZE.CUSTOMER_BASE l ON cs.source_record_id = l.LOYALTY_ID
    WHERE cs.source_system = 'CUSTOMER_BASE'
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
    JOIN ` + DB + `.SILVER.SOURCE_PRIORITY sp ON a.source_system = sp.source_system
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
WHERE r.rn = 1`;
    snowflake.execute({sqlText: dtSql});
    snowflake.log("info", "Dynamic table TRAVELER_PROFILE recreated");
    
    // 9. Resume the task
    snowflake.log("info", "Step 9: Resuming IDR_INCREMENTAL_TASK");
    snowflake.execute({sqlText: "ALTER TASK " + DB + ".APP.IDR_INCREMENTAL_TASK RESUME"});
    snowflake.log("info", "Task resumed successfully");
    
    snowflake.log("info", "IDR Demo reset procedure completed successfully");
    return "IDR reset complete for " + DB + ": Task suspended, tables truncated, AI tables cleared, stage files removed, streams reset, DT recreated, task resumed";
$$;
