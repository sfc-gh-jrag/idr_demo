-- ============================================================================
-- SPCS Deployment Setup for Traveler 360 Application
-- ============================================================================

USE ROLE SYSADMIN;
USE DATABASE IDR_DEMO;

-- Create compute pool for the application
CREATE COMPUTE POOL IF NOT EXISTS TRAVELER360_POOL
  MIN_NODES = 1
  MAX_NODES = 1
  INSTANCE_FAMILY = CPU_X64_XS
  AUTO_RESUME = TRUE
  AUTO_SUSPEND_SECS = 300
  COMMENT = 'Compute pool for Traveler 360 application';

-- Create image repository
CREATE IMAGE REPOSITORY IF NOT EXISTS IDR_DEMO.APP.IMAGES;

-- Get repository URL (run this to get the URL for docker push)
SHOW IMAGE REPOSITORIES IN SCHEMA IDR_DEMO.APP;

-- After pushing the image, create the service:
-- CREATE SERVICE IDR_DEMO.APP.TRAVELER360_SERVICE
--   IN COMPUTE POOL TRAVELER360_POOL
--   FROM SPECIFICATION_FILE = 'spcs-spec.yaml'
--   EXTERNAL_ACCESS_INTEGRATIONS = (...)
--   COMMENT = 'Traveler 360 Identity Resolution Application';

-- Check service status
-- DESCRIBE SERVICE IDR_DEMO.APP.TRAVELER360_SERVICE;
-- SELECT SYSTEM$GET_SERVICE_STATUS('IDR_DEMO.APP.TRAVELER360_SERVICE');

-- Get service endpoint
-- SHOW ENDPOINTS IN SERVICE IDR_DEMO.APP.TRAVELER360_SERVICE;
