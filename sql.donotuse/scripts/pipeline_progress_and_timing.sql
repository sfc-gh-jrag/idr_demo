-- ============================================================================
-- Pipeline progress and timing diagnostics
-- Run these in Snowflake to check progress and find where the pipeline is slow.
-- ============================================================================

USE DATABASE IDR_DEMO;
USE SCHEMA SILVER;

-- ----------------------------------------------------------------------------
-- 1. CHECK PROGRESS (while pipeline is running)
-- ----------------------------------------------------------------------------
-- Latest stage start: which stage the pipeline is currently in
SELECT 
    event_details:stage::STRING AS current_stage,
    event_details:started_at::STRING AS stage_started_at,
    TIMESTAMPDIFF('second', event_details:started_at::TIMESTAMP, CURRENT_TIMESTAMP()) AS seconds_in_stage
FROM IDR_DEMO.SILVER.IDR_CORE_EVENT_LOG
WHERE event_type = 'IDR_STAGE_START'
ORDER BY event_details:started_at::TIMESTAMP DESC
LIMIT 1;

-- Pipeline stages in order (last run)
SELECT 
    event_details:stage::STRING AS stage,
    event_details:started_at::STRING AS started_at
FROM IDR_DEMO.SILVER.IDR_CORE_EVENT_LOG
WHERE event_type = 'IDR_STAGE_START'
  AND event_details:started_at::TIMESTAMP > DATEADD('hour', -2, CURRENT_TIMESTAMP())
ORDER BY event_details:started_at::TIMESTAMP;

-- ----------------------------------------------------------------------------
-- 2. SNOWFLAKE QUERY HISTORY (see what is running / just ran)
-- ----------------------------------------------------------------------------
-- Currently running queries (your session or all)
SELECT 
    query_id,
    query_text,
    execution_status,
    total_elapsed_time / 1000 AS elapsed_seconds,
    start_time
FROM TABLE(INFORMATION_SCHEMA.QUERY_HISTORY())
WHERE execution_status = 'RUNNING'
ORDER BY start_time DESC
LIMIT 20;

-- Recent queries from the last 60 minutes (see which stage / statement took long)
SELECT 
    query_id,
    LEFT(query_text, 120) AS query_preview,
    execution_status,
    total_elapsed_time / 1000 AS elapsed_seconds,
    start_time,
    end_time
FROM TABLE(INFORMATION_SCHEMA.QUERY_HISTORY(RESULT_LIMIT => 100))
WHERE start_time > DATEADD('minute', -60, CURRENT_TIMESTAMP())
  AND (query_text ILIKE '%SP_RUN_IDR_PIPELINE%' 
       OR query_text ILIKE '%SP_STANDARDIZE%' 
       OR query_text ILIKE '%SP_EXTRACT_IDENTIFIERS%'
       OR query_text ILIKE '%SP_RUN_MATCHING%'
       OR query_text ILIKE '%SP_UPDATE_CLUSTERS%'
       OR query_text ILIKE '%SP_BUILD_PROFILE_INDEX%'
       OR query_text ILIKE '%_source_attributes%'
       OR query_text ILIKE '%IDR_CORE_MATCH_RESULTS%'
       OR query_text ILIKE '%connected_components%')
ORDER BY start_time DESC;

-- ----------------------------------------------------------------------------
-- 3. AFTER RUN: per-stage timing from last IDR_COMPLETE event
-- ----------------------------------------------------------------------------
SELECT 
    e.event_details:stages:standardize:duration_ms::INT / 1000.0 AS standardize_sec,
    e.event_details:stages:extract:duration_ms::INT / 1000.0 AS extract_sec,
    e.event_details:stages:match:duration_ms::INT / 1000.0 AS match_sec,
    e.event_details:stages:cluster:duration_ms::INT / 1000.0 AS cluster_sec,
    e.event_details:stages:profile_index:duration_ms::INT / 1000.0 AS profile_index_sec,
    e.processing_time_ms / 1000.0 AS total_sec,
    e.event_details:start_time::STRING AS started,
    e.event_details:end_time::STRING AS ended
FROM IDR_DEMO.SILVER.IDR_CORE_EVENT_LOG e
WHERE event_type = 'IDR_COMPLETE'
ORDER BY e.event_details:end_time::TIMESTAMP DESC NULLS LAST
LIMIT 1;

-- Full metrics JSON from last run
SELECT event_id, event_type, processing_time_ms, event_details
FROM IDR_DEMO.SILVER.IDR_CORE_EVENT_LOG
WHERE event_type = 'IDR_COMPLETE'
ORDER BY event_id DESC
LIMIT 1;

-- ----------------------------------------------------------------------------
-- 4. TABLE ROW COUNTS (sanity check and progress)
-- ----------------------------------------------------------------------------
SELECT 'IDR_CORE_IDENTIFIER_LINK' AS tbl, COUNT(*) AS cnt FROM IDR_DEMO.SILVER.IDR_CORE_IDENTIFIER_LINK WHERE is_active = TRUE
UNION ALL SELECT 'IDR_CORE_ENTITY_IDENTIFIERS', COUNT(*) FROM IDR_DEMO.SILVER.IDR_CORE_ENTITY_IDENTIFIERS WHERE is_active = TRUE
UNION ALL SELECT 'IDR_CORE_MATCH_RESULTS', COUNT(*) FROM IDR_DEMO.SILVER.IDR_CORE_MATCH_RESULTS WHERE is_active = TRUE
UNION ALL SELECT 'IDR_CORE_CLUSTER', COUNT(*) FROM IDR_DEMO.SILVER.IDR_CORE_CLUSTER
UNION ALL SELECT 'STD_BOOKING', COUNT(*) FROM IDR_DEMO.SILVER.STD_BOOKING
UNION ALL SELECT 'STD_CUSTOMER_BASE', COUNT(*) FROM IDR_DEMO.SILVER.STD_CUSTOMER_BASE;
