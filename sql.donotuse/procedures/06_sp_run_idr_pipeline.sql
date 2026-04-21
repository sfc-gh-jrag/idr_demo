-- ============================================================================
-- IDR Demo: Main Pipeline Orchestrator
-- Calls all stages and collects metrics
-- Updated to include data standardization step
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE SCHEMA SILVER;

CREATE OR REPLACE PROCEDURE IDR.PROCEDURES.SP_RUN_IDR_PIPELINE(DEPLOYMENT_DB VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    var metrics = {
        start_time: new Date().toISOString(),
        stages: {},
        totals: {}
    };
    var pipelineStart = Date.now();
    var q = String.fromCharCode(39);
    
    // =========================================================================
    // Stage 0: Standardize Data (NEW)
    // Consumes BRONZE streams, applies standardization rules, writes to STD_* tables
    // =========================================================================
    var stdStart = Date.now();
    snowflake.execute({sqlText: "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (event_id, event_type, event_source, processing_time_ms, event_details) SELECT UUID_STRING(), 'IDR_STAGE_START', 'SP_RUN_IDR_PIPELINE', 0, PARSE_JSON(" + q + JSON.stringify({stage: "standardize", started_at: new Date().toISOString()}).replace(/'/g, "''") + q + ")"});
    var stdResult = snowflake.execute({sqlText: "CALL IDR.PROCEDURES.SP_STANDARDIZE_ALL_TABLES('" + DB + "', FALSE)"});
    stdResult.next();
    var stdOutput = stdResult.getColumnValue(1);
    
    // stdOutput is a VARIANT (JSON object)
    var stdParsed = typeof stdOutput === 'string' ? JSON.parse(stdOutput) : stdOutput;
    
    // Parse results from SP_STANDARDIZE_ALL_TABLES
    var bookingCount = 0;
    var loyaltyCount = 0;
    if (stdParsed.tables_processed) {
        for (var i = 0; i < stdParsed.tables_processed.length; i++) {
            var tbl = stdParsed.tables_processed[i];
            if (tbl.table === 'BOOKING') bookingCount = tbl.row_count;
            if (tbl.table === 'CUSTOMER_BASE') loyaltyCount = tbl.row_count;
        }
    }
    
    metrics.stages.standardize = {
        duration_ms: Date.now() - stdStart,
        booking_count: bookingCount,
        loyalty_count: loyaltyCount,
        total_rows: stdParsed.total_rows || 0,
        status: stdParsed.status
    };
    
    // =========================================================================
    // Stage 1: Extract Identifiers (now reads from STD_* tables)
    // =========================================================================
    var extractStart = Date.now();
    snowflake.execute({sqlText: "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (event_id, event_type, event_source, processing_time_ms, event_details) SELECT UUID_STRING(), 'IDR_STAGE_START', 'SP_RUN_IDR_PIPELINE', 0, PARSE_JSON(" + q + JSON.stringify({stage: "extract", started_at: new Date().toISOString()}).replace(/'/g, "''") + q + ")"});
    var extractResult = snowflake.execute({sqlText: "CALL IDR.PROCEDURES.SP_EXTRACT_IDENTIFIERS('" + DB + "')"});
    extractResult.next();
    var extractMsg = extractResult.getColumnValue(1);
    metrics.stages.extract = {
        duration_ms: Date.now() - extractStart,
        result: extractMsg
    };
    
    // Parse source record counts from extract result
    // Format: "Extracted from STD tables - Loyalty: X ins/Y del, Booking: Z ins/W del"
    var loyaltyInsMatch = extractMsg.match(/Loyalty:\s*(\d+)\s*ins/);
    var loyaltyDelMatch = extractMsg.match(/Loyalty:.*?(\d+)\s*del/);
    var bookingInsMatch = extractMsg.match(/Booking:\s*(\d+)\s*ins/);
    var bookingDelMatch = extractMsg.match(/Booking:.*?(\d+)\s*del/);
    
    metrics.totals.source_records = {
        loyalty_inserts: loyaltyInsMatch ? parseInt(loyaltyInsMatch[1]) : 0,
        loyalty_deletes: loyaltyDelMatch ? parseInt(loyaltyDelMatch[1]) : 0,
        booking_inserts: bookingInsMatch ? parseInt(bookingInsMatch[1]) : 0,
        booking_deletes: bookingDelMatch ? parseInt(bookingDelMatch[1]) : 0,
        total_inserts: (loyaltyInsMatch ? parseInt(loyaltyInsMatch[1]) : 0) + (bookingInsMatch ? parseInt(bookingInsMatch[1]) : 0),
        total_deletes: (loyaltyDelMatch ? parseInt(loyaltyDelMatch[1]) : 0) + (bookingDelMatch ? parseInt(bookingDelMatch[1]) : 0)
    };
    
    // Get identifier counts by type and source (using normalized model)
    var idCounts = snowflake.execute({sqlText: "SELECT e.identifier_type, l.source_type AS source_system, COUNT(*) as cnt FROM " + DB + ".SILVER.IDR_CORE_IDENTIFIER_LINK l JOIN " + DB + ".SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id WHERE l.is_active = TRUE AND e.is_active = TRUE GROUP BY 1, 2"});
    metrics.totals.identifiers = {by_type: {}, by_source: {}};
    var totalIdentifiers = 0;
    while (idCounts.next()) {
        var idType = idCounts.getColumnValue(1);
        var source = idCounts.getColumnValue(2);
        var cnt = idCounts.getColumnValue(3);
        totalIdentifiers += cnt;
        metrics.totals.identifiers.by_type[idType] = (metrics.totals.identifiers.by_type[idType] || 0) + cnt;
        metrics.totals.identifiers.by_source[source] = (metrics.totals.identifiers.by_source[source] || 0) + cnt;
    }
    metrics.totals.identifiers.total = totalIdentifiers;
    
    // =========================================================================
    // Stage 2: Run Matching
    // =========================================================================
    var matchStart = Date.now();
    snowflake.execute({sqlText: "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (event_id, event_type, event_source, processing_time_ms, event_details) SELECT UUID_STRING(), 'IDR_STAGE_START', 'SP_RUN_IDR_PIPELINE', 0, PARSE_JSON(" + q + JSON.stringify({stage: "match", started_at: new Date().toISOString()}).replace(/'/g, "''") + q + ")"});
    var matchResult = snowflake.execute({sqlText: "CALL IDR.PROCEDURES.SP_RUN_MATCHING('" + DB + "')"});
    matchResult.next();
    var matchMsg = matchResult.getColumnValue(1);
    metrics.stages.match = {
        duration_ms: Date.now() - matchStart,
        result: matchMsg
    };
    
    // Get match counts by rule
    var matchCounts = snowflake.execute({sqlText: "SELECT rule_name, COUNT(*) as cnt FROM " + DB + ".SILVER.IDR_CORE_MATCH_RESULTS WHERE is_active = TRUE GROUP BY 1"});
    metrics.totals.matches = {by_rule: {}, total: 0};
    while (matchCounts.next()) {
        var rule = matchCounts.getColumnValue(1);
        var cnt = matchCounts.getColumnValue(2);
        metrics.totals.matches.by_rule[rule] = cnt;
        metrics.totals.matches.total += cnt;
    }
    
    // =========================================================================
    // Stage 3: Update Clusters
    // =========================================================================
    var clusterStart = Date.now();
    snowflake.execute({sqlText: "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (event_id, event_type, event_source, processing_time_ms, event_details) SELECT UUID_STRING(), 'IDR_STAGE_START', 'SP_RUN_IDR_PIPELINE', 0, PARSE_JSON(" + q + JSON.stringify({stage: "cluster", started_at: new Date().toISOString()}).replace(/'/g, "''") + q + ")"});
    var clusterResult = snowflake.execute({sqlText: "CALL IDR.PROCEDURES.SP_UPDATE_CLUSTERS('" + DB + "')"});
    clusterResult.next();
    var clusterMsg = clusterResult.getColumnValue(1);
    metrics.stages.cluster = {
        duration_ms: Date.now() - clusterStart,
        result: clusterMsg
    };
    
    // Parse cluster/profile changes from result
    var createdMatch = clusterMsg.match(/(\d+) created/);
    var updatedMatch = clusterMsg.match(/(\d+) updated/);
    var mergedMatch = clusterMsg.match(/(\d+) merges/);
    
    metrics.totals.profiles = {
        created: createdMatch ? parseInt(createdMatch[1]) : 0,
        updated: updatedMatch ? parseInt(updatedMatch[1]) : 0,
        merged: mergedMatch ? parseInt(mergedMatch[1]) : 0
    };
    
    // Keep backward compatibility with old field name
    metrics.totals.records = metrics.totals.profiles;
    
    // Get cluster stats
    var clusterStats = snowflake.execute({sqlText: "SELECT status, COUNT(*) as cnt FROM " + DB + ".SILVER.IDR_CORE_CLUSTER GROUP BY 1"});
    metrics.totals.clusters = {by_status: {}, total: 0};
    while (clusterStats.next()) {
        var status = clusterStats.getColumnValue(1);
        var cnt = clusterStats.getColumnValue(2);
        metrics.totals.clusters.by_status[status] = cnt;
        metrics.totals.clusters.total += cnt;
    }
    
    // Get unique traveler count
    var travelerCount = snowflake.execute({sqlText: "SELECT COUNT(*) FROM " + DB + ".SILVER.IDR_CORE_CLUSTER WHERE status = " + q + "ACTIVE" + q});
    travelerCount.next();
    metrics.totals.active_travelers = travelerCount.getColumnValue(1);
    
    // =========================================================================
    // Stage 4: Build Profile Index (blocking tokens for AI second pass)
    // =========================================================================
    var profileStart = Date.now();
    snowflake.execute({sqlText: "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (event_id, event_type, event_source, processing_time_ms, event_details) SELECT UUID_STRING(), 'IDR_STAGE_START', 'SP_RUN_IDR_PIPELINE', 0, PARSE_JSON(" + q + JSON.stringify({stage: "profile_index", started_at: new Date().toISOString()}).replace(/'/g, "''") + q + ")"});
    var profileResult = snowflake.execute({sqlText: "CALL IDR.PROCEDURES.SP_BUILD_PROFILE_INDEX('" + DB + "', FALSE)"});
    profileResult.next();
    var profileMsg = profileResult.getColumnValue(1);
    metrics.stages.profile_index = {
        duration_ms: Date.now() - profileStart,
        result: profileMsg
    };
    
    // Parse profile index update count
    var profileUpdatedMatch = profileMsg.match(/Updated (\d+) clusters/);
    metrics.totals.profile_index = {
        clusters_updated: profileUpdatedMatch ? parseInt(profileUpdatedMatch[1]) : 0
    };
    
    // Calculate totals
    metrics.total_duration_ms = Date.now() - pipelineStart;
    metrics.end_time = new Date().toISOString();
    
    // Log to event table
    var uuidResult = snowflake.execute({sqlText: "SELECT UUID_STRING()"});
    uuidResult.next();
    var eventId = uuidResult.getColumnValue(1);
    
    // Sanitize metrics - remove problematic characters from result strings
    function sanitizeForJson(obj) {
        if (typeof obj === 'string') {
            return obj.replace(/[\n\r\t]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        } else if (typeof obj === 'object' && obj !== null) {
            if (Array.isArray(obj)) {
                return obj.map(sanitizeForJson);
            } else {
                var result = {};
                for (var key in obj) {
                    if (obj.hasOwnProperty(key)) {
                        result[key] = sanitizeForJson(obj[key]);
                    }
                }
                return result;
            }
        }
        return obj;
    }
    var sanitizedMetrics = sanitizeForJson(metrics);
    var metricsJson = JSON.stringify(sanitizedMetrics).replace(/'/g, "''");
    snowflake.execute({sqlText: "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (event_id, event_type, event_source, processing_time_ms, event_details) SELECT " + q + eventId + q + ", " + q + "IDR_COMPLETE" + q + ", " + q + "SP_RUN_IDR_PIPELINE" + q + ", " + metrics.total_duration_ms + ", PARSE_JSON(" + q + metricsJson + q + ")"});
    
    var stdBooking = metrics.stages.standardize.booking_count;
    var stdLoyalty = metrics.stages.standardize.loyalty_count;
    var srcIns = metrics.totals.source_records.total_inserts;
    var srcDel = metrics.totals.source_records.total_deletes;
    var profCreated = metrics.totals.profiles.created;
    var profUpdated = metrics.totals.profiles.updated;
    var profMerged = metrics.totals.profiles.merged;
    
    return "IDR Pipeline completed in " + metrics.total_duration_ms + "ms: Standardized(" + stdBooking + " bookings, " + stdLoyalty + " loyalty) Sources(" + srcIns + " ins, " + srcDel + " del) Profiles(" + profCreated + " new, " + profUpdated + " updated, " + profMerged + " merged) " + metrics.totals.active_travelers + " travelers";
$$;
