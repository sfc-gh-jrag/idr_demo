-- ============================================================================
-- IDR Demo: Orchestration Task and Pipeline Procedure
-- Scheduled task to process incremental changes from streams
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;
USE WAREHOUSE IDR_DEMO_WH;
USE SCHEMA STAGING;

-- -----------------------------------------------------------------------------
-- SP_RUN_IDR_PIPELINE: Wrapper procedure for task execution
-- Calls all three IDR steps in sequence
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE SP_RUN_IDR_PIPELINE()
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    snowflake.execute({sqlText: "CALL IDR_DEMO.STAGING.SP_EXTRACT_IDENTIFIERS()"});
    snowflake.execute({sqlText: "CALL IDR_DEMO.STAGING.SP_RUN_MATCHING()"});
    snowflake.execute({sqlText: "CALL IDR_DEMO.STAGING.SP_UPDATE_CLUSTERS()"});
    return "IDR Pipeline completed successfully";
$$;

-- -----------------------------------------------------------------------------
-- IDR_INCREMENTAL_TASK: Scheduled task for incremental processing
-- Runs every minute ONLY when streams have new data
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TASK IDR_INCREMENTAL_TASK
    WAREHOUSE = IDR_DEMO_WH
    SCHEDULE = '1 MINUTE'
    ALLOW_OVERLAPPING_EXECUTION = FALSE
WHEN
    SYSTEM$STREAM_HAS_DATA('IDR_DEMO.STAGING.LOYALTY_MEMBER_STREAM')
    OR SYSTEM$STREAM_HAS_DATA('IDR_DEMO.STAGING.BOOKING_STREAM')
    OR SYSTEM$STREAM_HAS_DATA('IDR_DEMO.STAGING.FLIGHT_STREAM')
AS
CALL IDR_DEMO.STAGING.SP_RUN_IDR_PIPELINE();

-- -----------------------------------------------------------------------------
-- Enable the task
-- Comment out for manual control during development/testing
-- -----------------------------------------------------------------------------
ALTER TASK IDR_INCREMENTAL_TASK RESUME;

-- -----------------------------------------------------------------------------
-- Useful commands for task management:
-- -----------------------------------------------------------------------------
-- Check task status:
--   SHOW TASKS LIKE 'IDR_INCREMENTAL_TASK' IN SCHEMA IDR_DEMO.STAGING;
--
-- View task history:
--   SELECT * FROM TABLE(INFORMATION_SCHEMA.TASK_HISTORY(
--       TASK_NAME => 'IDR_INCREMENTAL_TASK',
--       SCHEDULED_TIME_RANGE_START => DATEADD('hour', -1, CURRENT_TIMESTAMP())
--   )) ORDER BY SCHEDULED_TIME DESC;
--
-- Manually execute task:
--   EXECUTE TASK IDR_INCREMENTAL_TASK;
--
-- Suspend task:
--   ALTER TASK IDR_INCREMENTAL_TASK SUSPEND;
--
-- Resume task:
--   ALTER TASK IDR_INCREMENTAL_TASK RESUME;
-- -----------------------------------------------------------------------------
