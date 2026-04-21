USE ROLE ACCOUNTADMIN;

CREATE OR REPLACE PROCEDURE SSP_360.APP.SP_GENERATE_ML_CANDIDATES("DEPLOYMENT_DB" VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    var startTime = new Date();
    var RARITY_THRESHOLD = 0.5;
    var TIME_WINDOW_DAYS = 30;

    snowflake.execute({sqlText: "USE DATABASE " + DB});
    snowflake.execute({sqlText: "USE SCHEMA SILVER"});

    var lastRunAt = '1970-01-01';
    try {
        var stateResult = snowflake.execute({sqlText:
            "SELECT TO_VARCHAR(LAST_RUN_AT, 'YYYY-MM-DD HH24:MI:SS.FF3') AS LR FROM " + DB + ".SILVER.IDR_CORE_PROCESS_STATE " +
            "WHERE PROCESS_NAME = 'SP_GENERATE_ML_CANDIDATES'"
        });
        if (stateResult.next()) {
            lastRunAt = stateResult.getColumnValue('LR');
        }
    } catch(e) {}

    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE _cluster_members AS " +
        "SELECT f.VALUE::VARCHAR AS SOURCE_RECORD_ID, c.CLUSTER_ID " +
        "FROM " + DB + ".SILVER.IDR_CORE_CLUSTER c, " +
        "LATERAL FLATTEN(INPUT => c.SOURCE_RECORD_IDS) f " +
        "WHERE c.STATUS = 'ACTIVE'"
    });

    var candidateSql =
        "MERGE INTO " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS tgt " +
        "USING ( " +
        "  WITH new_obs AS ( " +
        "    SELECT fo.DEVICE_FINGERPRINT, fo.SOURCE_RECORD_ID, fo.OBSERVED_AT, fo.PUBLISHER_ID " +
        "    FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
        "    WHERE fo.CREATED_AT > '" + lastRunAt + "'::TIMESTAMP_NTZ " +
        "  ), " +
        "  new_with_cluster AS ( " +
        "    SELECT n.DEVICE_FINGERPRINT, n.SOURCE_RECORD_ID, n.OBSERVED_AT, n.PUBLISHER_ID, cm.CLUSTER_ID " +
        "    FROM new_obs n " +
        "    JOIN _cluster_members cm ON n.SOURCE_RECORD_ID = cm.SOURCE_RECORD_ID " +
        "  ), " +
        "  hist_with_cluster AS ( " +
        "    SELECT fo.DEVICE_FINGERPRINT, fo.SOURCE_RECORD_ID, fo.OBSERVED_AT, fo.PUBLISHER_ID, cm.CLUSTER_ID " +
        "    FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
        "    JOIN _cluster_members cm ON fo.SOURCE_RECORD_ID = cm.SOURCE_RECORD_ID " +
        "    WHERE fo.OBSERVED_AT > DATEADD('day', -" + TIME_WINDOW_DAYS + ", CURRENT_TIMESTAMP()) " +
        "  ), " +
        "  safe_fingerprints AS ( " +
        "    SELECT h.DEVICE_FINGERPRINT " +
        "    FROM hist_with_cluster h " +
        "    LEFT JOIN " + DB + ".SILVER.IDR_ML_FINGERPRINT_STATS fs ON h.DEVICE_FINGERPRINT = fs.DEVICE_FINGERPRINT " +
        "    GROUP BY h.DEVICE_FINGERPRINT " +
        "    HAVING COALESCE(MIN(fs.RARITY_SCORE), 1.0) >= " + RARITY_THRESHOLD +
        "  ), " +
        "  pairs AS ( " +
        "    SELECT " +
        "      LEAST(n.CLUSTER_ID, h.CLUSTER_ID) AS cluster_id_a, " +
        "      GREATEST(n.CLUSTER_ID, h.CLUSTER_ID) AS cluster_id_b, " +
        "      COUNT(DISTINCT n.DEVICE_FINGERPRINT) AS new_overlap_count, " +
        "      MIN(LEAST(n.OBSERVED_AT, h.OBSERVED_AT)) AS first_overlap_at, " +
        "      MAX(GREATEST(n.OBSERVED_AT, h.OBSERVED_AT)) AS last_overlap_at " +
        "    FROM new_with_cluster n " +
        "    JOIN hist_with_cluster h " +
        "      ON n.DEVICE_FINGERPRINT = h.DEVICE_FINGERPRINT " +
        "      AND n.CLUSTER_ID != h.CLUSTER_ID " +
        "    JOIN safe_fingerprints sf ON n.DEVICE_FINGERPRINT = sf.DEVICE_FINGERPRINT " +
        "    GROUP BY 1, 2 " +
        "  ) " +
        "  SELECT * FROM pairs " +
        ") src " +
        "ON tgt.CLUSTER_ID_A = src.cluster_id_a AND tgt.CLUSTER_ID_B = src.cluster_id_b " +
        "WHEN MATCHED THEN UPDATE SET " +
        "  FINGERPRINT_OVERLAP_COUNT = tgt.FINGERPRINT_OVERLAP_COUNT + src.new_overlap_count, " +
        "  LAST_OVERLAP_AT = src.last_overlap_at, " +
        "  LAST_EVIDENCE_AT = CURRENT_TIMESTAMP(), " +
        "  STATUS = 'PENDING', " +
        "  UPDATED_AT = CURRENT_TIMESTAMP() " +
        "WHEN NOT MATCHED THEN INSERT " +
        "  (CLUSTER_ID_A, CLUSTER_ID_B, FINGERPRINT_OVERLAP_COUNT, FIRST_OVERLAP_AT, LAST_OVERLAP_AT, LAST_EVIDENCE_AT) " +
        "  VALUES (src.cluster_id_a, src.cluster_id_b, src.new_overlap_count, src.first_overlap_at, src.last_overlap_at, CURRENT_TIMESTAMP())";

    var mergeResult = snowflake.execute({sqlText: candidateSql});
    mergeResult.next();
    var inserted = mergeResult.getColumnValue('number of rows inserted');
    var updated = mergeResult.getColumnValue('number of rows updated');

    var evidenceSql =
        "INSERT INTO " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE " +
        "(PAIR_ID, EVIDENCE_TYPE, DEVICE_FINGERPRINT, SOURCE_RECORD_ID_A, SOURCE_RECORD_ID_B, OBSERVED_AT, " +
        " PUBLISHER_ID_A, PUBLISHER_ID_B, FINGERPRINT_RARITY) " +
        "SELECT DISTINCT p.PAIR_ID, 'FINGERPRINT_MATCH', n.DEVICE_FINGERPRINT, " +
        "  LEAST(n.SOURCE_RECORD_ID, h.SOURCE_RECORD_ID), GREATEST(n.SOURCE_RECORD_ID, h.SOURCE_RECORD_ID), " +
        "  GREATEST(n.OBSERVED_AT, h.OBSERVED_AT), " +
        "  n.PUBLISHER_ID, h.PUBLISHER_ID, " +
        "  fs.RARITY_SCORE " +
        "FROM ( " +
        "  SELECT fo.DEVICE_FINGERPRINT, fo.SOURCE_RECORD_ID, fo.OBSERVED_AT, fo.PUBLISHER_ID, cm.CLUSTER_ID " +
        "  FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
        "  JOIN _cluster_members cm ON fo.SOURCE_RECORD_ID = cm.SOURCE_RECORD_ID " +
        "  WHERE fo.CREATED_AT > '" + lastRunAt + "'::TIMESTAMP_NTZ " +
        ") n " +
        "JOIN ( " +
        "  SELECT fo.DEVICE_FINGERPRINT, fo.SOURCE_RECORD_ID, fo.OBSERVED_AT, fo.PUBLISHER_ID, cm.CLUSTER_ID " +
        "  FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
        "  JOIN _cluster_members cm ON fo.SOURCE_RECORD_ID = cm.SOURCE_RECORD_ID " +
        "  WHERE fo.OBSERVED_AT > DATEADD('day', -" + TIME_WINDOW_DAYS + ", CURRENT_TIMESTAMP()) " +
        ") h ON n.DEVICE_FINGERPRINT = h.DEVICE_FINGERPRINT AND n.CLUSTER_ID != h.CLUSTER_ID " +
        "JOIN " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS p " +
        "  ON p.CLUSTER_ID_A = LEAST(n.CLUSTER_ID, h.CLUSTER_ID) " +
        "  AND p.CLUSTER_ID_B = GREATEST(n.CLUSTER_ID, h.CLUSTER_ID) " +
        "LEFT JOIN " + DB + ".SILVER.IDR_ML_FINGERPRINT_STATS fs ON n.DEVICE_FINGERPRINT = fs.DEVICE_FINGERPRINT " +
        "WHERE NOT EXISTS ( " +
        "  SELECT 1 FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE e " +
        "  WHERE e.PAIR_ID = p.PAIR_ID " +
        "    AND e.DEVICE_FINGERPRINT = n.DEVICE_FINGERPRINT " +
        "    AND e.SOURCE_RECORD_ID_A = LEAST(n.SOURCE_RECORD_ID, h.SOURCE_RECORD_ID) " +
        "    AND e.SOURCE_RECORD_ID_B = GREATEST(n.SOURCE_RECORD_ID, h.SOURCE_RECORD_ID) " +
        ")";

    var evidenceRows = 0;
    try {
        snowflake.execute({sqlText: evidenceSql});
        var evResult = snowflake.execute({sqlText:
            "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE"
        });
        evResult.next();
        evidenceRows = evResult.getColumnValue('CNT');
    } catch(e) {}

    try {
        snowflake.execute({sqlText:
            "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS p SET " +
            "  DISTINCT_DAY_COUNT = sub.day_cnt, " +
            "  DISTINCT_SESSION_COUNT = sub.sess_cnt, " +
            "  EVIDENCE_VELOCITY = CASE WHEN DATEDIFF('day', p.FIRST_OVERLAP_AT, p.LAST_OVERLAP_AT) > 0 " +
            "    THEN p.FINGERPRINT_OVERLAP_COUNT / DATEDIFF('day', p.FIRST_OVERLAP_AT, p.LAST_OVERLAP_AT)::FLOAT " +
            "    ELSE p.FINGERPRINT_OVERLAP_COUNT::FLOAT END " +
            "FROM ( " +
            "  SELECT e.PAIR_ID, " +
            "    COUNT(DISTINCT DATE(e.OBSERVED_AT)) AS day_cnt, " +
            "    COUNT(DISTINCT DATE_TRUNC('hour', e.OBSERVED_AT)::VARCHAR || '-' || " +
            "          FLOOR(EXTRACT(MINUTE FROM e.OBSERVED_AT)/30)::VARCHAR) AS sess_cnt " +
            "  FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE e " +
            "  WHERE e.EVIDENCE_TYPE = 'FINGERPRINT_MATCH' " +
            "  GROUP BY e.PAIR_ID " +
            ") sub " +
            "WHERE p.PAIR_ID = sub.PAIR_ID AND p.STATUS = 'PENDING'"
        });
    } catch(e) {}

    var totalPairs = 0;
    try {
        var tpResult = snowflake.execute({sqlText: "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS"});
        tpResult.next();
        totalPairs = tpResult.getColumnValue('CNT');
    } catch(e) {}

    snowflake.execute({sqlText:
        "MERGE INTO " + DB + ".SILVER.IDR_CORE_PROCESS_STATE tgt " +
        "USING (SELECT 'SP_GENERATE_ML_CANDIDATES' AS PROCESS_NAME) src " +
        "ON tgt.PROCESS_NAME = src.PROCESS_NAME " +
        "WHEN MATCHED THEN UPDATE SET LAST_RUN_AT = CURRENT_TIMESTAMP(), LAST_RUN_STATUS = 'SUCCESS' " +
        "WHEN NOT MATCHED THEN INSERT (PROCESS_NAME, LAST_RUN_AT, LAST_RUN_STATUS) VALUES (src.PROCESS_NAME, CURRENT_TIMESTAMP(), 'SUCCESS')"
    });

    var duration = (new Date() - startTime);

    var q = String.fromCharCode(39);
    var details = {new_pairs: inserted, updated_pairs: updated, total_pairs: totalPairs, evidence_rows: evidenceRows, duration_ms: duration};
    var detailsJson = JSON.stringify(details).replace(/'/g, "''");
    snowflake.execute({sqlText:
        "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (EVENT_ID, EVENT_TYPE, EVENT_SOURCE, PROCESSING_TIME_MS, EVENT_DETAILS) " +
        "SELECT UUID_STRING(), 'ML_CANDIDATES', 'SP_GENERATE_ML_CANDIDATES', " + duration + ", PARSE_JSON(" + q + detailsJson + q + ")"
    });

    return JSON.stringify(details);
$$;
