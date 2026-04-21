-- ============================================================================
-- SSP_360: Matching Rules Seed
-- Deploy to: SSP_360.CONFIG.IDR_MATCHING_RULES
-- 15 AdTech identity matching rules (R01-R13 deterministic, R15 vector, R16 PPID)
-- ============================================================================

TRUNCATE TABLE CONFIG.IDR_MATCHING_RULES;

INSERT INTO CONFIG.IDR_MATCHING_RULES 
(RULE_ID, RULE_NAME, RULE_DESCRIPTION, RULE_PRIORITY, MATCH_TYPE, ANCHOR_FIELD, EXACT_MATCH_FIELDS, FUZZY_MATCH_FIELD, FUZZY_ALGORITHM, FUZZY_THRESHOLD, BASE_SCORE, REQUIRE_CROSS_SOURCE, REQUIRE_DIFFERENT_RECORD, IS_ACTIVE, CREATED_AT)
VALUES
('SSP_R01', 'HEM Exact Match', 'Two records share the same hashed email — deterministic link', 10, 'DETERMINISTIC', 'HEM', NULL, NULL, 'NONE', NULL, 1.0, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R02', 'UID2 Exact Match', 'Two records share the same UID2 token — deterministic link', 20, 'DETERMINISTIC', 'UID2', NULL, NULL, 'NONE', NULL, 1.0, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R03', 'RAMPID Exact Match', 'Two records share the same LiveRamp RAMPID — deterministic link', 30, 'DETERMINISTIC', 'RAMPID', NULL, NULL, 'NONE', NULL, 1.0, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R04', 'PERSON_ID Exact Match', 'Two records share the same graph vendor person ID — deterministic link', 40, 'DETERMINISTIC', 'PERSON_ID', NULL, NULL, 'NONE', NULL, 0.98, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R05', 'DEVICE_ID Exact Match', 'Two records share the same device ID (id5-sync) — deterministic link', 50, 'DETERMINISTIC', 'DEVICE_ID', NULL, NULL, 'NONE', NULL, 0.95, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R06', 'HEM + DEVICE_ID Cross-link', 'Same HEM with matching device ID — cross-source reinforcement', 60, 'DETERMINISTIC', 'HEM', 'DEVICE_ID', NULL, 'NONE', NULL, 0.99, TRUE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R07', 'HEM + UID2 Cross-link', 'Same HEM with matching UID2 — cross-source reinforcement', 70, 'DETERMINISTIC', 'HEM', 'UID2', NULL, 'NONE', NULL, 0.99, TRUE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R08', 'COOKIE Exact Match', 'Two records share the same publisher cookie — probabilistic', 80, 'DETERMINISTIC', 'COOKIE', NULL, NULL, 'NONE', NULL, 0.85, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R09', 'IP + User Agent Fingerprint', 'Same device IP with matching user agent — probabilistic device fingerprint', 90, 'DETERMINISTIC', 'DEVICE_IP', 'USER_AGENT', NULL, 'NONE', NULL, 0.80, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R10', 'HOUSEHOLD_ID Exact Match', 'Two records share the same household ID — household-level link', 100, 'DETERMINISTIC', 'HOUSEHOLD_ID', NULL, NULL, 'NONE', NULL, 0.90, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R11', 'HEM + RAMPID Cross-link', 'Same HEM with matching RAMPID — cross-source reinforcement', 110, 'DETERMINISTIC', 'HEM', 'RAMPID', NULL, 'NONE', NULL, 0.99, TRUE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R12', 'UID2 + DEVICE_ID Cross-link', 'Same UID2 with matching device ID — cross-source reinforcement', 120, 'DETERMINISTIC', 'UID2', 'DEVICE_ID', NULL, 'NONE', NULL, 0.97, TRUE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R13', 'PERSON_ID + HEM Cross-link', 'Same person ID with matching HEM — graph-to-bidstream reinforcement', 130, 'DETERMINISTIC', 'PERSON_ID', 'HEM', NULL, 'NONE', NULL, 0.99, TRUE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R15', 'Device Fingerprint Vector', 'Vector similarity on device fingerprint embedding — probabilistic device match', 150, 'VECTOR', 'HEM', NULL, NULL, 'snowflake-arctic-embed-l-v2.0', 0.88, 0.90, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP()),
('SSP_R16', 'PPID Exact Match', 'Two records share the same publisher-provided ID — deterministic cross-source link', 145, 'DETERMINISTIC', 'PPID', NULL, NULL, 'NONE', NULL, 0.95, FALSE, TRUE, TRUE, CURRENT_TIMESTAMP());
