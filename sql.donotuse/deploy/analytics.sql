-- ============================================================
-- Analytics Deployment Script
-- Deploys semantic view for Cortex Analyst audience segmentation
-- ============================================================

USE ROLE ACCOUNTADMIN;
USE DATABASE IDR_DEMO;
USE WAREHOUSE COMPUTE_WH;

-- ============================================================
-- Step 1: Create stage for analytics models (if not exists)
-- ============================================================
CREATE STAGE IF NOT EXISTS IDR_DEMO.APP.ANALYTICS_MODELS
    DIRECTORY = (ENABLE = TRUE)
    COMMENT = 'Stage for Cortex Analyst semantic models';

-- ============================================================
-- Step 2: Upload semantic model YAML to stage
-- Run this from CLI:
--   snow stage copy analytics/traveler_segmentation.yaml @IDR_DEMO.APP.ANALYTICS_MODELS/ -c aws-east1 --overwrite
-- ============================================================

-- Verify file was uploaded
LIST @IDR_DEMO.APP.ANALYTICS_MODELS;

-- ============================================================
-- Step 3: Grant privilege (required for semantic view creation)
-- ============================================================
GRANT CREATE SEMANTIC VIEW ON SCHEMA IDR_DEMO.APP TO ROLE ACCOUNTADMIN;

-- ============================================================
-- Step 4: Create Semantic View from YAML
-- Use SYSTEM$CREATE_SEMANTIC_VIEW_FROM_YAML stored procedure
-- ============================================================
CALL SYSTEM$CREATE_SEMANTIC_VIEW_FROM_YAML(
    'IDR_DEMO.APP',
    (SELECT $1::VARCHAR FROM @IDR_DEMO.APP.ANALYTICS_MODELS/traveler_segmentation.yaml),
    FALSE
);

-- ============================================================
-- Step 5: Verify deployment
-- ============================================================
SHOW SEMANTIC VIEWS IN SCHEMA IDR_DEMO.APP;
DESCRIBE SEMANTIC VIEW IDR_DEMO.APP.TRAVELER_SEGMENTATION;

-- ============================================================
-- Step 6: Test with Cortex Analyst (via REST API or Python SDK)
-- ============================================================
-- Example Python code:
--
-- from snowflake.core import Root
-- root = Root(session)
-- sv = root.databases["IDR_DEMO"].schemas["APP"].semantic_views["TRAVELER_SEGMENTATION"]
-- response = sv.query(question="How many Gold members are there?")
-- print(response.sql)
