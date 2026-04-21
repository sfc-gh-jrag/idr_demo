-- ============================================================================
-- SSP_360: Source Priority + Source Config Seed
-- Deploy to: SSP_360.CONFIG.SOURCE_PRIORITY, SSP_360.CONFIG.IDR_SOURCE_CONFIG
-- ============================================================================

TRUNCATE TABLE CONFIG.SOURCE_PRIORITY;

INSERT INTO CONFIG.SOURCE_PRIORITY 
(SOURCE_SYSTEM, PRIORITY, DESCRIPTION, IS_ACTIVE, CREATED_AT)
VALUES
('SSP_BID_REQUEST', 1, 'First-party bidstream data with deterministic IDs (HEM, UID2, RAMPID)', TRUE, CURRENT_TIMESTAMP()),
('TAPAD_GRAPH', 2, 'Tapad cross-device identity graph — vendor-supplied person/household links', TRUE, CURRENT_TIMESTAMP()),
('EXPERIAN_GRAPH', 3, 'Experian identity graph — vendor-supplied person/household links', TRUE, CURRENT_TIMESTAMP());

TRUNCATE TABLE CONFIG.IDR_SOURCE_CONFIG;

INSERT INTO CONFIG.IDR_SOURCE_CONFIG 
(SOURCE_TABLE_NAME, PRIMARY_KEY_COLUMN, FRIENDLY_NAME, SOURCE_PREFIX, SOURCE_PRIORITY, HAS_LOCATION, LOCATION_COLUMNS, IS_ACTIVE, CREATED_AT)
SELECT 'SSP_BID_REQUEST', 'AUCTION_ID', 'Bid Request', 'BR', 1, TRUE, PARSE_JSON('{"lat":"GEO_LAT","lon":"GEO_LON","zip":"GEO_ZIP","country":"GEO_COUNTRY","metro":"GEO_METRO"}'), TRUE, CURRENT_TIMESTAMP()
UNION ALL
SELECT 'TAPAD_GRAPH', 'RECORD_ID', 'Tapad Graph', 'TP', 2, FALSE, NULL, TRUE, CURRENT_TIMESTAMP()
UNION ALL
SELECT 'EXPERIAN_GRAPH', 'RECORD_ID', 'Experian Graph', 'EX', 3, FALSE, NULL, TRUE, CURRENT_TIMESTAMP();
