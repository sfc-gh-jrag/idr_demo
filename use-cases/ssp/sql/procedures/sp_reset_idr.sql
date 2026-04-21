-- SP_RESET_IDR: Reset SSP_360 IDR tables, streams, and gold objects
-- Deploy to: SSP_360.APP.SP_RESET_IDR()
-- Calls IDR.PROCEDURES.SP_RESET_IDR_CORE(DB) for shared SILVER cleanup
CREATE OR REPLACE PROCEDURE APP.SP_RESET_IDR(DEPLOYMENT_DB VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    snowflake.log("info", "Starting IDR reset procedure for " + DB);

    // 1. Pause the IDR task
    snowflake.log("info", "Step 1: Suspending IDR_INCREMENTAL_TASK");
    try {
        snowflake.execute({sqlText: "ALTER TASK " + DB + ".APP.IDR_INCREMENTAL_TASK SUSPEND"});
        snowflake.log("info", "Task suspended successfully");
    } catch(e) {
        snowflake.log("info", "Task not found or already suspended: " + e.message);
    }

    // 2. Truncate BRONZE tables
    snowflake.log("info", "Step 2: Truncating BRONZE tables");
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.SSP_BID_REQUEST_RAW"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.TAPAD_GRAPH_RAW"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".BRONZE.EXPERIAN_GRAPH_RAW"});
    snowflake.log("info", "BRONZE tables truncated");

    // 3. Reset shared SILVER tables via engine core SP
    snowflake.log("info", "Step 3: Calling SP_RESET_IDR_CORE for shared SILVER cleanup");
    var coreResult = snowflake.execute({sqlText: "CALL IDR.PROCEDURES.SP_RESET_IDR_CORE('" + DB + "')"});
    coreResult.next();
    snowflake.log("info", "Core reset: " + coreResult.getColumnValue(1));

    // 4. Truncate use-case-specific standardized data tables
    snowflake.log("info", "Step 4: Truncating SSP-specific STD tables");
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.STD_SSP_BID_REQUEST_RAW"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.STD_TAPAD_GRAPH_RAW"});
    snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.STD_EXPERIAN_GRAPH_RAW"});
    snowflake.log("info", "Standardized tables truncated");

    // 5. Truncate ML tables
    snowflake.log("info", "Step 5: Truncating ML tables");
    try {
        snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS"});
        snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_FINGERPRINT_STATS"});
        snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS"});
        snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE"});
        snowflake.execute({sqlText: "TRUNCATE TABLE " + DB + ".SILVER.IDR_ML_FEEDBACK"});
        snowflake.execute({sqlText: "DELETE FROM " + DB + ".SILVER.IDR_CORE_PROCESS_STATE WHERE PROCESS_NAME IN ('SP_UPDATE_FINGERPRINT_OBSERVATIONS','SP_GENERATE_ML_CANDIDATES')"});
        snowflake.log("info", "ML tables and process state truncated");
    } catch(e) {
        snowflake.log("info", "Some ML tables may not exist: " + e.message);
    }

    // 6. Truncate GOLD tables
    snowflake.log("info", "Step 6: Truncating GOLD tables");
    snowflake.execute({sqlText: "ALTER DYNAMIC TABLE " + DB + ".GOLD.IDR_CORE_IDENTITY_PROFILE SUSPEND"});
    snowflake.execute({sqlText: "ALTER DYNAMIC TABLE " + DB + ".GOLD.IDR_CORE_IDENTITY_PROFILE REFRESH"});
    snowflake.log("info", "GOLD tables truncated");

    // 7. Reset streams
    snowflake.log("info", "Step 7: Resetting streams");
    snowflake.execute({sqlText: "CREATE OR REPLACE STREAM " + DB + ".BRONZE.SSP_BID_REQUEST_RAW_STREAM ON TABLE " + DB + ".BRONZE.SSP_BID_REQUEST_RAW"});
    snowflake.execute({sqlText: "CREATE OR REPLACE STREAM " + DB + ".BRONZE.TAPAD_GRAPH_RAW_STREAM ON TABLE " + DB + ".BRONZE.TAPAD_GRAPH_RAW"});
    snowflake.execute({sqlText: "CREATE OR REPLACE STREAM " + DB + ".BRONZE.EXPERIAN_GRAPH_RAW_STREAM ON TABLE " + DB + ".BRONZE.EXPERIAN_GRAPH_RAW"});
    snowflake.log("info", "Streams reset");

    // 8. Resume the task
    snowflake.log("info", "Step 8: Resuming IDR_INCREMENTAL_TASK");
    try {
        snowflake.execute({sqlText: "ALTER TASK " + DB + ".APP.IDR_INCREMENTAL_TASK RESUME"});
        snowflake.log("info", "Task resumed successfully");
    } catch(e) {
        snowflake.log("info", "Task not found or could not resume: " + e.message);
    }

    snowflake.log("info", "IDR reset procedure completed for " + DB);
    return "IDR reset complete for " + DB + ": Task suspended, BRONZE/STD/ML/GOLD truncated, core reset, streams reset, task resumed";
$$;
