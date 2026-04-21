USE ROLE ACCOUNTADMIN;

CREATE OR REPLACE PROCEDURE SSP_360.APP.SP_ML_SCORE_CANDIDATES("DEPLOYMENT_DB" VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    var startTime = new Date();

    snowflake.execute({sqlText: "USE DATABASE " + DB});
    snowflake.execute({sqlText: "USE SCHEMA SILVER"});

    // --- Pre-step: Materialize cluster members for all relevant pairs (PENDING + SCORED) ---
    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE _ml_cluster_members AS " +
        "SELECT c.CLUSTER_ID, f.VALUE::VARCHAR AS SOURCE_RECORD_ID " +
        "FROM " + DB + ".SILVER.IDR_CORE_CLUSTER c, " +
        "     LATERAL FLATTEN(INPUT => c.SOURCE_RECORD_IDS) f " +
        "WHERE c.STATUS = 'ACTIVE' " +
        "  AND c.CLUSTER_ID IN ( " +
        "    SELECT CLUSTER_ID_A FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS WHERE STATUS IN ('PENDING','SCORED') " +
        "    UNION " +
        "    SELECT CLUSTER_ID_B FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS WHERE STATUS IN ('PENDING','SCORED') " +
        "  )"
    });

    // --- Step 0a: Mark pairs referencing merged/dissolved clusters as STALE ---
    // Uses a temp table + JOIN-based UPDATE to avoid IN-subquery issues in Snowflake.
    try {
        snowflake.execute({sqlText:
            "CREATE OR REPLACE TEMPORARY TABLE _stale_pairs AS " +
            "SELECT DISTINCT p.PAIR_ID " +
            "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS p " +
            "LEFT JOIN (SELECT DISTINCT CLUSTER_ID FROM _ml_cluster_members) ca " +
            "  ON p.CLUSTER_ID_A = ca.CLUSTER_ID " +
            "LEFT JOIN (SELECT DISTINCT CLUSTER_ID FROM _ml_cluster_members) cb " +
            "  ON p.CLUSTER_ID_B = cb.CLUSTER_ID " +
            "WHERE p.STATUS IN ('PENDING', 'SCORED') " +
            "  AND (ca.CLUSTER_ID IS NULL OR cb.CLUSTER_ID IS NULL)"
        });

        snowflake.execute({sqlText:
            "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS p " +
            "SET p.STATUS = 'STALE', p.UPDATED_AT = CURRENT_TIMESTAMP() " +
            "FROM _stale_pairs sp WHERE p.PAIR_ID = sp.PAIR_ID"
        });
    } catch(e) {
        snowflake.execute({sqlText:
            "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG " +
            "(EVENT_ID, EVENT_TYPE, EVENT_SOURCE, PROCESSING_TIME_MS, EVENT_DETAILS) " +
            "SELECT UUID_STRING(), 'ML_STALE_CLEANUP_ERROR', 'SP_ML_SCORE_CANDIDATES', 0, " +
            "PARSE_JSON('{\"error\": \"' + String(e).replace(/'/g, \"''\").replace(/\"/g, '\\\\\"').substring(0, 500) + '\"}')"
        });
    }

    // --- Step 0b: Deterministic anchor check (set-based via temp table) ---
    try {
        snowflake.execute({sqlText:
            "CREATE OR REPLACE TEMPORARY TABLE _anchor_hits AS " +
            "SELECT DISTINCT p.PAIR_ID " +
            "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS p " +
            "JOIN _ml_cluster_members cma ON cma.CLUSTER_ID = p.CLUSTER_ID_A " +
            "JOIN " + DB + ".SILVER.IDR_CORE_IDENTIFIER_LINK ila ON cma.SOURCE_RECORD_ID = ila.SOURCE_RECORD_ID AND ila.IS_ACTIVE = TRUE " +
            "JOIN " + DB + ".SILVER.IDR_CORE_ENTITY_IDENTIFIERS eia ON ila.IDENTIFIER_ID = eia.IDENTIFIER_ID AND eia.IDENTIFIER_TYPE IN ('HEM','UID2','RAMPID') " +
            "JOIN _ml_cluster_members cmb ON cmb.CLUSTER_ID = p.CLUSTER_ID_B " +
            "JOIN " + DB + ".SILVER.IDR_CORE_IDENTIFIER_LINK ilb ON cmb.SOURCE_RECORD_ID = ilb.SOURCE_RECORD_ID AND ilb.IS_ACTIVE = TRUE " +
            "JOIN " + DB + ".SILVER.IDR_CORE_ENTITY_IDENTIFIERS eib ON ilb.IDENTIFIER_ID = eib.IDENTIFIER_ID " +
            "  AND eib.IDENTIFIER_TYPE = eia.IDENTIFIER_TYPE " +
            "  AND eib.IDENTIFIER_VALUE_NORMALIZED = eia.IDENTIFIER_VALUE_NORMALIZED " +
            "WHERE p.HAS_DETERMINISTIC_ANCHOR = FALSE AND p.STATUS = 'SCORED'"
        });

        snowflake.execute({sqlText:
            "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS p " +
            "SET HAS_DETERMINISTIC_ANCHOR = TRUE, STATUS = 'PENDING', UPDATED_AT = CURRENT_TIMESTAMP() " +
            "FROM _anchor_hits ah WHERE p.PAIR_ID = ah.PAIR_ID"
        });
    } catch(e) {}

    // --- Step 0c: Stale demotion ---
    try {
        snowflake.execute({sqlText:
            "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
            "SET CONFIDENCE_LEVEL = 'CANDIDATE', UPDATED_AT = CURRENT_TIMESTAMP() " +
            "WHERE CONFIDENCE_LEVEL = 'PROVISIONAL' " +
            "  AND COALESCE(LAST_EVIDENCE_AT, CREATED_AT) < DATEADD('day', -14, CURRENT_TIMESTAMP()) " +
            "  AND ML_SCORE < 0.5"
        });
    } catch(e) {}

    // --- Step 1: Snapshot pre-score values for delta tracking ---
    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE ML_RESCORE_SNAPSHOT AS " +
        "SELECT PAIR_ID, ML_SCORE AS PREV_SCORE, ML_TIER AS PREV_TIER " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
        "WHERE STATUS = 'PENDING' AND ML_SCORE IS NOT NULL"
    });

    // --- Step 1b: Materialize pair observations per side (equi-join instead of IN) ---
    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE _ml_pair_obs_a AS " +
        "SELECT cp.PAIR_ID, cp.CLUSTER_ID_A, cp.CLUSTER_ID_B, " +
        "       fo.DEVICE_FINGERPRINT, fo.SOURCE_RECORD_ID, fo.OBSERVED_AT, " +
        "       fo.DEVICE_IP, fo.GEO_ZIP, fo.PUBLISHER_ID, fo.SOURCE_EMBEDDING " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
        "JOIN _ml_cluster_members cm ON cm.CLUSTER_ID = cp.CLUSTER_ID_A " +
        "JOIN " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
        "  ON cm.SOURCE_RECORD_ID = fo.SOURCE_RECORD_ID " +
        "WHERE cp.STATUS = 'PENDING'"
    });

    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE _ml_pair_obs_b AS " +
        "SELECT cp.PAIR_ID, cp.CLUSTER_ID_A, cp.CLUSTER_ID_B, " +
        "       fo.DEVICE_FINGERPRINT, fo.SOURCE_RECORD_ID, fo.OBSERVED_AT, " +
        "       fo.DEVICE_IP, fo.GEO_ZIP, fo.PUBLISHER_ID, fo.SOURCE_EMBEDDING " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
        "JOIN _ml_cluster_members cm ON cm.CLUSTER_ID = cp.CLUSTER_ID_B " +
        "JOIN " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
        "  ON cm.SOURCE_RECORD_ID = fo.SOURCE_RECORD_ID " +
        "WHERE cp.STATUS = 'PENDING'"
    });

    // --- Step 1c: Materialize cluster identifier types (avoids double-scan in feature query) ---
    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE _ml_cluster_id_types AS " +
        "SELECT cm.CLUSTER_ID, ei.IDENTIFIER_TYPE, ei.IDENTIFIER_VALUE_NORMALIZED " +
        "FROM _ml_cluster_members cm " +
        "JOIN " + DB + ".SILVER.IDR_CORE_IDENTIFIER_LINK il ON cm.SOURCE_RECORD_ID = il.SOURCE_RECORD_ID AND il.IS_ACTIVE = TRUE " +
        "JOIN " + DB + ".SILVER.IDR_CORE_ENTITY_IDENTIFIERS ei ON il.IDENTIFIER_ID = ei.IDENTIFIER_ID"
    });

    // --- Step 1d: Materialize all features (replaces v_IDR_ML_PAIR_FEATURES view) ---
    snowflake.execute({sqlText:
        "CREATE OR REPLACE TEMPORARY TABLE _ml_pair_features AS " +
        "WITH candidate_pairs AS ( " +
        "    SELECT PAIR_ID, CLUSTER_ID_A, CLUSTER_ID_B, " +
        "           FINGERPRINT_OVERLAP_COUNT, FIRST_OVERLAP_AT, LAST_OVERLAP_AT, STATUS " +
        "    FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
        "    WHERE STATUS = 'PENDING' " +
        "), " +
        "cluster_sizes AS ( " +
        "    SELECT CLUSTER_ID, COUNT(*) AS event_count " +
        "    FROM _ml_cluster_members GROUP BY CLUSTER_ID " +
        "), " +
        "cluster_id_info AS ( " +
        "    SELECT CLUSTER_ID, " +
        "           COUNT(DISTINCT IDENTIFIER_TYPE) AS id_type_count, " +
        "           MAX(CASE WHEN IDENTIFIER_TYPE IN ('HEM','UID2','RAMPID') THEN 1 ELSE 0 END) AS has_strong_signal " +
        "    FROM _ml_cluster_id_types " +
        "    GROUP BY CLUSTER_ID " +
        "), " +
        "cluster_source_info AS ( " +
        "    SELECT cm.CLUSTER_ID, " +
        "           COUNT(DISTINCT il.SOURCE_TYPE) AS source_count, " +
        "           MAX(CASE WHEN il.SOURCE_TYPE IN ('TAPAD_GRAPH_RAW','EXPERIAN_GRAPH_RAW') THEN 1 ELSE 0 END) AS has_vendor " +
        "    FROM _ml_cluster_members cm " +
        "    JOIN " + DB + ".SILVER.IDR_CORE_IDENTIFIER_LINK il ON cm.SOURCE_RECORD_ID = il.SOURCE_RECORD_ID AND il.IS_ACTIVE = TRUE " +
        "    GROUP BY cm.CLUSTER_ID " +
        "), " +
        "pair_id_and_anchor AS ( " +
        "    SELECT cp.PAIR_ID, " +
        "           COUNT(DISTINCT CASE WHEN a.IDENTIFIER_VALUE_NORMALIZED = b.IDENTIFIER_VALUE_NORMALIZED THEN a.IDENTIFIER_TYPE END) AS shared_id_type_count, " +
        "           ARRAY_AGG(DISTINCT CASE WHEN a.IDENTIFIER_VALUE_NORMALIZED = b.IDENTIFIER_VALUE_NORMALIZED THEN a.IDENTIFIER_TYPE END) AS shared_id_types_list, " +
        "           COUNT(DISTINCT CASE WHEN a.IDENTIFIER_TYPE IN ('HEM','UID2','RAMPID','DEVICE_ID','COOKIE','PPID') " +
        "                                AND a.IDENTIFIER_VALUE_NORMALIZED != b.IDENTIFIER_VALUE_NORMALIZED THEN a.IDENTIFIER_TYPE END) AS deterministic_near_miss, " +
        "           MAX(CASE WHEN a.IDENTIFIER_VALUE_NORMALIZED = b.IDENTIFIER_VALUE_NORMALIZED " +
        "                     AND a.IDENTIFIER_TYPE IN ('HEM','UID2','RAMPID') THEN 1 ELSE 0 END) AS has_deterministic_anchor " +
        "    FROM candidate_pairs cp " +
        "    JOIN _ml_cluster_id_types a ON cp.CLUSTER_ID_A = a.CLUSTER_ID " +
        "    JOIN _ml_cluster_id_types b ON cp.CLUSTER_ID_B = b.CLUSTER_ID AND a.IDENTIFIER_TYPE = b.IDENTIFIER_TYPE " +
        "    GROUP BY cp.PAIR_ID " +
        "), " +
        "fp_matched_obs AS ( " +
        "    SELECT a.PAIR_ID, a.DEVICE_FINGERPRINT, " +
        "           a.OBSERVED_AT AS OBS_AT_A, b.OBSERVED_AT AS OBS_AT_B, " +
        "           a.PUBLISHER_ID AS PUB_A, b.PUBLISHER_ID AS PUB_B, " +
        "           a.DEVICE_IP AS IP_A, b.DEVICE_IP AS IP_B, " +
        "           a.GEO_ZIP AS ZIP_A, b.GEO_ZIP AS ZIP_B, " +
        "           a.SOURCE_EMBEDDING AS EMB_A, b.SOURCE_EMBEDDING AS EMB_B " +
        "    FROM _ml_pair_obs_a a " +
        "    JOIN _ml_pair_obs_b b " +
        "      ON a.PAIR_ID = b.PAIR_ID " +
        "      AND a.DEVICE_FINGERPRINT = b.DEVICE_FINGERPRINT " +
        "), " +
        "fp_metrics AS ( " +
        "    SELECT PAIR_ID, " +
        "           COUNT(*) AS event_overlap_count, " +
        "           COUNT(DISTINCT COALESCE(PUB_A, PUB_B)) AS publisher_diversity, " +
        "           COUNT(DISTINCT PUB_A) AS shared_publisher_count, " +
        "           COUNT(DISTINCT DATE(OBS_AT_A)) AS distinct_day_count, " +
        "           COUNT(DISTINCT DATE_TRUNC('hour', OBS_AT_A)::VARCHAR || '-' || " +
        "                 FLOOR(EXTRACT(MINUTE FROM OBS_AT_A)/30)::VARCHAR) AS distinct_session_count " +
        "    FROM fp_matched_obs " +
        "    GROUP BY PAIR_ID " +
        "), " +
        "obs_dedup_a AS ( " +
        "    SELECT PAIR_ID, DEVICE_IP, GEO_ZIP, " +
        "           DATE_TRUNC('hour', OBSERVED_AT)::VARCHAR || '-' || FLOOR(EXTRACT(MINUTE FROM OBSERVED_AT)/30)::VARCHAR AS TIME_SLOT " +
        "    FROM _ml_pair_obs_a " +
        "    GROUP BY PAIR_ID, DEVICE_IP, GEO_ZIP, TIME_SLOT " +
        "), " +
        "obs_dedup_b AS ( " +
        "    SELECT PAIR_ID, DEVICE_IP, GEO_ZIP, " +
        "           DATE_TRUNC('hour', OBSERVED_AT)::VARCHAR || '-' || FLOOR(EXTRACT(MINUTE FROM OBSERVED_AT)/30)::VARCHAR AS TIME_SLOT " +
        "    FROM _ml_pair_obs_b " +
        "    GROUP BY PAIR_ID, DEVICE_IP, GEO_ZIP, TIME_SLOT " +
        "), " +
        "geo_ip_metrics AS ( " +
        "    SELECT a.PAIR_ID, " +
        "           MAX(CASE WHEN a.GEO_ZIP = b.GEO_ZIP AND a.GEO_ZIP IS NOT NULL THEN 1 ELSE 0 END) AS geo_overlap, " +
        "           COUNT(DISTINCT CASE WHEN a.DEVICE_IP = b.DEVICE_IP AND a.DEVICE_IP IS NOT NULL THEN a.DEVICE_IP END) AS ip_overlap_count, " +
        "           COUNT(DISTINCT a.TIME_SLOT) AS session_overlap_count " +
        "    FROM obs_dedup_a a " +
        "    JOIN obs_dedup_b b " +
        "      ON a.PAIR_ID = b.PAIR_ID " +
        "      AND a.TIME_SLOT = b.TIME_SLOT " +
        "    GROUP BY a.PAIR_ID " +
        "), " +
        "embedding_sim AS ( " +
        "    SELECT PAIR_ID, " +
        "           AVG(VECTOR_COSINE_SIMILARITY(EMB_A, EMB_B)) AS avg_embedding_similarity, " +
        "           MAX(VECTOR_COSINE_SIMILARITY(EMB_A, EMB_B)) AS max_embedding_similarity " +
        "    FROM fp_matched_obs " +
        "    WHERE EMB_A IS NOT NULL AND EMB_B IS NOT NULL " +
        "    GROUP BY PAIR_ID " +
        "), " +
        "fingerprint_rarity AS ( " +
        "    SELECT cp.PAIR_ID, " +
        "           AVG(fs.RARITY_SCORE) AS avg_fingerprint_rarity, " +
        "           MIN(fs.RARITY_SCORE) AS min_fingerprint_rarity, " +
        "           SUM(fs.RARITY_SCORE) AS rarity_weighted_overlap " +
        "    FROM candidate_pairs cp " +
        "    JOIN " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE e " +
        "      ON cp.PAIR_ID = e.PAIR_ID AND e.EVIDENCE_TYPE = 'FINGERPRINT_MATCH' " +
        "    JOIN " + DB + ".SILVER.IDR_ML_FINGERPRINT_STATS fs " +
        "      ON e.DEVICE_FINGERPRINT = fs.DEVICE_FINGERPRINT " +
        "    GROUP BY cp.PAIR_ID " +
        ") " +
        "SELECT " +
        "    cp.PAIR_ID, cp.CLUSTER_ID_A, cp.CLUSTER_ID_B, cp.STATUS, " +
        "    cp.FINGERPRINT_OVERLAP_COUNT, " +
        "    COALESCE(fm.event_overlap_count, 0) AS EVENT_OVERLAP_COUNT, " +
        "    COALESCE(DATEDIFF('hour', cp.FIRST_OVERLAP_AT, cp.LAST_OVERLAP_AT), 0) AS CO_OCCURRENCE_TIME_SPAN_HRS, " +
        "    COALESCE(fm.publisher_diversity, 0) AS PUBLISHER_DIVERSITY, " +
        "    COALESCE(cs_a.event_count, 0) AS C1_EVENT_COUNT, " +
        "    COALESCE(cs_b.event_count, 0) AS C2_EVENT_COUNT, " +
        "    COALESCE(csi_a.source_count, 0) AS C1_SOURCE_COUNT, " +
        "    COALESCE(csi_b.source_count, 0) AS C2_SOURCE_COUNT, " +
        "    COALESCE(ci_a.id_type_count, 0) AS C1_ID_TYPE_COUNT, " +
        "    COALESCE(ci_b.id_type_count, 0) AS C2_ID_TYPE_COUNT, " +
        "    COALESCE(pia.shared_id_type_count, 0) AS SHARED_ID_TYPE_COUNT, " +
        "    CASE WHEN COALESCE(csi_a.has_vendor, 0) = 1 AND COALESCE(csi_b.has_vendor, 0) = 1 THEN 1 ELSE 0 END AS VENDOR_OVERLAP, " +
        "    COALESCE(fm.shared_publisher_count, 0) AS PUBLISHER_OVERLAP, " +
        "    COALESCE(es.avg_embedding_similarity, 0) AS AVG_EMBEDDING_SIMILARITY, " +
        "    COALESCE(es.max_embedding_similarity, 0) AS MAX_EMBEDDING_SIMILARITY, " +
        "    COALESCE(gim.geo_overlap, 0) AS GEO_OVERLAP, " +
        "    COALESCE(gim.ip_overlap_count, 0) AS IP_OVERLAP_COUNT, " +
        "    COALESCE(pia.deterministic_near_miss, 0) AS DETERMINISTIC_NEAR_MISS, " +
        "    COALESCE(gim.session_overlap_count, 0) AS SESSION_OVERLAP_COUNT, " +
        "    COALESCE(ci_a.has_strong_signal, 0) AS HAS_STRONG_SIGNAL_C1, " +
        "    COALESCE(ci_b.has_strong_signal, 0) AS HAS_STRONG_SIGNAL_C2, " +
        "    COALESCE(fr.avg_fingerprint_rarity, 0) AS AVG_FINGERPRINT_RARITY, " +
        "    COALESCE(fr.min_fingerprint_rarity, 0) AS MIN_FINGERPRINT_RARITY, " +
        "    COALESCE(fr.rarity_weighted_overlap, 0) AS RARITY_WEIGHTED_OVERLAP, " +
        "    COALESCE(fm.distinct_day_count, 0) AS DISTINCT_DAY_COUNT, " +
        "    COALESCE(fm.distinct_session_count, 0) AS DISTINCT_SESSION_COUNT, " +
        "    COALESCE(DATEDIFF('day', cp.LAST_OVERLAP_AT, CURRENT_TIMESTAMP()), 0) AS DAYS_SINCE_LAST_EVIDENCE, " +
        "    COALESCE(DATEDIFF('day', cp.FIRST_OVERLAP_AT, CURRENT_TIMESTAMP()), 0) AS DAYS_SINCE_FIRST_EVIDENCE, " +
        "    CASE WHEN COALESCE(DATEDIFF('day', cp.FIRST_OVERLAP_AT, cp.LAST_OVERLAP_AT), 0) > 0 " +
        "         THEN cp.FINGERPRINT_OVERLAP_COUNT / DATEDIFF('day', cp.FIRST_OVERLAP_AT, cp.LAST_OVERLAP_AT)::FLOAT " +
        "         ELSE cp.FINGERPRINT_OVERLAP_COUNT::FLOAT END AS EVIDENCE_VELOCITY, " +
        "    LEAST(COALESCE(cs_a.event_count, 1), COALESCE(cs_b.event_count, 1))::FLOAT / " +
        "        GREATEST(COALESCE(cs_a.event_count, 1), COALESCE(cs_b.event_count, 1))::FLOAT AS CLUSTER_SIZE_RATIO, " +
        "    COALESCE(pia.has_deterministic_anchor, 0) AS HAS_DETERMINISTIC_ANCHOR, " +
        "    COALESCE(pia.shared_id_types_list, ARRAY_CONSTRUCT()) AS SHARED_ID_TYPES_LIST " +
        "FROM candidate_pairs cp " +
        "LEFT JOIN cluster_sizes cs_a ON cp.CLUSTER_ID_A = cs_a.CLUSTER_ID " +
        "LEFT JOIN cluster_sizes cs_b ON cp.CLUSTER_ID_B = cs_b.CLUSTER_ID " +
        "LEFT JOIN cluster_id_info ci_a ON cp.CLUSTER_ID_A = ci_a.CLUSTER_ID " +
        "LEFT JOIN cluster_id_info ci_b ON cp.CLUSTER_ID_B = ci_b.CLUSTER_ID " +
        "LEFT JOIN cluster_source_info csi_a ON cp.CLUSTER_ID_A = csi_a.CLUSTER_ID " +
        "LEFT JOIN cluster_source_info csi_b ON cp.CLUSTER_ID_B = csi_b.CLUSTER_ID " +
        "LEFT JOIN pair_id_and_anchor pia ON cp.PAIR_ID = pia.PAIR_ID " +
        "LEFT JOIN fp_metrics fm ON cp.PAIR_ID = fm.PAIR_ID " +
        "LEFT JOIN geo_ip_metrics gim ON cp.PAIR_ID = gim.PAIR_ID " +
        "LEFT JOIN embedding_sim es ON cp.PAIR_ID = es.PAIR_ID " +
        "LEFT JOIN fingerprint_rarity fr ON cp.PAIR_ID = fr.PAIR_ID"
    });

    // --- Step 2: Score all PENDING pairs via IDR_ML_EXPLAIN from temp table ---
    var scoreSql =
        "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
        "SET " +
        "  ML_SCORE = f.EXPLAIN_RESULT:score::FLOAT, " +
        "  SCORE_DETAILS = OBJECT_CONSTRUCT(" +
        "    'fingerprint_overlap', f.FINGERPRINT_OVERLAP_COUNT, " +
        "    'event_overlap', f.EVENT_OVERLAP_COUNT, " +
        "    'avg_embedding_sim', f.AVG_EMBEDDING_SIMILARITY, " +
        "    'max_embedding_sim', f.MAX_EMBEDDING_SIMILARITY, " +
        "    'geo_overlap', f.GEO_OVERLAP, " +
        "    'ip_overlap', f.IP_OVERLAP_COUNT, " +
        "    'shared_id_types', f.SHARED_ID_TYPE_COUNT, " +
        "    'shared_id_types_list', f.SHARED_ID_TYPES_LIST, " +
        "    'vendor_overlap', f.VENDOR_OVERLAP, " +
        "    'publisher_diversity', f.PUBLISHER_DIVERSITY, " +
        "    'publisher_overlap', f.PUBLISHER_OVERLAP, " +
        "    'session_overlap', f.SESSION_OVERLAP_COUNT, " +
        "    'avg_fingerprint_rarity', f.AVG_FINGERPRINT_RARITY, " +
        "    'min_fingerprint_rarity', f.MIN_FINGERPRINT_RARITY, " +
        "    'rarity_weighted_overlap', f.RARITY_WEIGHTED_OVERLAP, " +
        "    'distinct_day_count', f.DISTINCT_DAY_COUNT, " +
        "    'distinct_session_count', f.DISTINCT_SESSION_COUNT, " +
        "    'days_since_last_evidence', f.DAYS_SINCE_LAST_EVIDENCE, " +
        "    'days_since_first_evidence', f.DAYS_SINCE_FIRST_EVIDENCE, " +
        "    'evidence_velocity', f.EVIDENCE_VELOCITY, " +
        "    'cluster_size_ratio', f.CLUSTER_SIZE_RATIO, " +
        "    'has_deterministic_anchor', f.HAS_DETERMINISTIC_ANCHOR, " +
        "    'feature_importances', f.EXPLAIN_RESULT:feature_importances, " +
        "    'top_positive', f.EXPLAIN_RESULT:top_positive, " +
        "    'top_negative', f.EXPLAIN_RESULT:top_negative, " +
        "    'intercept', f.EXPLAIN_RESULT:intercept, " +
        "    'tier', f.EXPLAIN_RESULT:tier::VARCHAR, " +
        "    'scored_at', CURRENT_TIMESTAMP()::VARCHAR " +
        "  ), " +
        "  ML_TIER = CASE " +
        "    WHEN f.HAS_DETERMINISTIC_ANCHOR = 1 AND f.EXPLAIN_RESULT:score::FLOAT > 0.9 THEN 'MERGE_PERSON' " +
        "    WHEN f.EXPLAIN_RESULT:score::FLOAT > 0.6 THEN 'HOUSEHOLD_LINK' " +
        "    ELSE 'CANDIDATE_ONLY' " +
        "  END, " +
        "  STATUS = 'SCORED', " +
        "  UPDATED_AT = CURRENT_TIMESTAMP() " +
        "FROM ( " +
        "  SELECT PAIR_ID, " +
        "    FINGERPRINT_OVERLAP_COUNT, EVENT_OVERLAP_COUNT, " +
        "    AVG_EMBEDDING_SIMILARITY, MAX_EMBEDDING_SIMILARITY, " +
        "    GEO_OVERLAP, IP_OVERLAP_COUNT, SHARED_ID_TYPE_COUNT, " +
        "    SHARED_ID_TYPES_LIST, " +
        "    VENDOR_OVERLAP, PUBLISHER_DIVERSITY, PUBLISHER_OVERLAP, SESSION_OVERLAP_COUNT, " +
        "    AVG_FINGERPRINT_RARITY, MIN_FINGERPRINT_RARITY, RARITY_WEIGHTED_OVERLAP, " +
        "    DISTINCT_DAY_COUNT, DISTINCT_SESSION_COUNT, " +
        "    DAYS_SINCE_LAST_EVIDENCE, DAYS_SINCE_FIRST_EVIDENCE, " +
        "    EVIDENCE_VELOCITY, CLUSTER_SIZE_RATIO, HAS_DETERMINISTIC_ANCHOR, " +
        "    " + DB + ".SILVER.IDR_ML_EXPLAIN( " +
        "      FINGERPRINT_OVERLAP_COUNT, EVENT_OVERLAP_COUNT, CO_OCCURRENCE_TIME_SPAN_HRS, " +
        "      PUBLISHER_DIVERSITY, C1_EVENT_COUNT, C2_EVENT_COUNT, " +
        "      C1_SOURCE_COUNT, C2_SOURCE_COUNT, C1_ID_TYPE_COUNT, C2_ID_TYPE_COUNT, " +
        "      SHARED_ID_TYPE_COUNT, VENDOR_OVERLAP, PUBLISHER_OVERLAP, " +
        "      AVG_EMBEDDING_SIMILARITY, MAX_EMBEDDING_SIMILARITY, GEO_OVERLAP, " +
        "      IP_OVERLAP_COUNT, DETERMINISTIC_NEAR_MISS, SESSION_OVERLAP_COUNT, " +
        "      HAS_STRONG_SIGNAL_C1, HAS_STRONG_SIGNAL_C2, " +
        "      AVG_FINGERPRINT_RARITY, MIN_FINGERPRINT_RARITY, RARITY_WEIGHTED_OVERLAP, " +
        "      DISTINCT_DAY_COUNT, DISTINCT_SESSION_COUNT, " +
        "      DAYS_SINCE_LAST_EVIDENCE, DAYS_SINCE_FIRST_EVIDENCE, " +
        "      EVIDENCE_VELOCITY, CLUSTER_SIZE_RATIO, HAS_DETERMINISTIC_ANCHOR " +
        "    ) AS EXPLAIN_RESULT " +
        "  FROM _ml_pair_features " +
        ") f " +
        "WHERE cp.PAIR_ID = f.PAIR_ID";

    snowflake.execute({sqlText: scoreSql});

    // --- Step 3: Confidence progression ---
    snowflake.execute({sqlText:
        "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
        "SET CONFIDENCE_LEVEL = 'RESOLVED' " +
        "WHERE HAS_DETERMINISTIC_ANCHOR = TRUE AND ML_SCORE >= 0.85 " +
        "  AND CONFIDENCE_LEVEL != 'RESOLVED'"
    });

    snowflake.execute({sqlText:
        "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
        "SET CONFIDENCE_LEVEL = 'PROVISIONAL' " +
        "WHERE CONFIDENCE_LEVEL = 'CANDIDATE' " +
        "  AND ML_SCORE >= 0.6 " +
        "  AND ( " +
        "    (DISTINCT_DAY_COUNT >= 2 AND FINGERPRINT_OVERLAP_COUNT >= 2) " +
        "    OR (ML_SCORE >= 0.9 AND DISTINCT_DAY_COUNT >= 5) " +
        "  )"
    });

    snowflake.execute({sqlText:
        "UPDATE " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
        "SET CONFIDENCE_LEVEL = 'CANDIDATE' " +
        "WHERE CONFIDENCE_LEVEL = 'PROVISIONAL' AND ML_SCORE < 0.5"
    });

    // --- Step 4: Stats and delta tracking ---
    var statsResult = snowflake.execute({sqlText:
        "SELECT ML_TIER, COUNT(*) AS cnt, AVG(ML_SCORE) AS avg_score " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS " +
        "WHERE ML_SCORE IS NOT NULL " +
        "GROUP BY ML_TIER"
    });

    var distribution = {};
    var totalScored = 0;
    var weightedSum = 0;
    while (statsResult.next()) {
        var st = statsResult.getColumnValue('ML_TIER');
        var cnt = statsResult.getColumnValue('CNT');
        var avg = statsResult.getColumnValue('AVG_SCORE');
        distribution[st] = cnt;
        totalScored += cnt;
        weightedSum += cnt * avg;
    }
    var avgScore = totalScored > 0 ? Math.round((weightedSum / totalScored) * 10000) / 10000 : 0;

    var rescoreCount = 0;
    try {
        var rcResult = snowflake.execute({sqlText: "SELECT COUNT(*) AS CNT FROM ML_RESCORE_SNAPSHOT"});
        rcResult.next();
        rescoreCount = rcResult.getColumnValue('CNT');
    } catch(e) {}

    snowflake.execute({sqlText:
        "INSERT INTO " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE " +
        "(PAIR_ID, EVIDENCE_TYPE, ML_SCORE, FEATURE_VALUES, OBSERVED_AT) " +
        "SELECT cp.PAIR_ID, 'SCORE_SNAPSHOT', cp.ML_SCORE, " +
        "  CASE WHEN rs.PAIR_ID IS NOT NULL THEN " +
        "    OBJECT_INSERT(OBJECT_INSERT(OBJECT_INSERT(" +
        "      COALESCE(cp.SCORE_DETAILS, OBJECT_CONSTRUCT()), " +
        "      'prev_score', rs.PREV_SCORE), " +
        "      'score_delta', cp.ML_SCORE - rs.PREV_SCORE), " +
        "      'prev_tier', rs.PREV_TIER) " +
        "  ELSE cp.SCORE_DETAILS END, " +
        "  CURRENT_TIMESTAMP() " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
        "LEFT JOIN ML_RESCORE_SNAPSHOT rs ON cp.PAIR_ID = rs.PAIR_ID " +
        "WHERE cp.ML_SCORE IS NOT NULL AND cp.UPDATED_AT > DATEADD('minute', -5, CURRENT_TIMESTAMP())"
    });

    // --- Step 5: Upgrade tracking ---
    var upgradedCount = 0;
    var statusPromotions = 0;
    var maxDelta = 0;
    var avgDelta = 0;
    var promotedPairs = [];
    try {
        var upgResult = snowflake.execute({sqlText:
            "SELECT COUNT(*) AS total_upgraded, " +
            "  COUNT(CASE WHEN rs.PREV_TIER != cp.ML_TIER THEN 1 END) AS status_promotions, " +
            "  COALESCE(MAX(cp.ML_SCORE - rs.PREV_SCORE), 0) AS max_delta, " +
            "  COALESCE(AVG(cp.ML_SCORE - rs.PREV_SCORE), 0) AS avg_delta " +
            "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
            "JOIN ML_RESCORE_SNAPSHOT rs ON cp.PAIR_ID = rs.PAIR_ID " +
            "WHERE cp.ML_SCORE > rs.PREV_SCORE"
        });
        if (upgResult.next()) {
            upgradedCount = upgResult.getColumnValue('TOTAL_UPGRADED');
            statusPromotions = upgResult.getColumnValue('STATUS_PROMOTIONS');
            maxDelta = Math.round(upgResult.getColumnValue('MAX_DELTA') * 10000) / 10000;
            avgDelta = Math.round(upgResult.getColumnValue('AVG_DELTA') * 10000) / 10000;
        }

        if (statusPromotions > 0) {
            var promResult = snowflake.execute({sqlText:
                "SELECT cp.PAIR_ID, rs.PREV_TIER, cp.ML_TIER AS NEW_TIER, " +
                "  ROUND(rs.PREV_SCORE, 4) AS PREV_SCORE, ROUND(cp.ML_SCORE, 4) AS NEW_SCORE " +
                "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
                "JOIN ML_RESCORE_SNAPSHOT rs ON cp.PAIR_ID = rs.PAIR_ID " +
                "WHERE cp.ML_SCORE > rs.PREV_SCORE AND rs.PREV_TIER != cp.ML_TIER " +
                "ORDER BY (cp.ML_SCORE - rs.PREV_SCORE) DESC LIMIT 50"
            });
            while (promResult.next()) {
                promotedPairs.push({
                    pair_id: promResult.getColumnValue('PAIR_ID'),
                    prev_tier: promResult.getColumnValue('PREV_TIER'),
                    new_tier: promResult.getColumnValue('NEW_TIER'),
                    prev_score: promResult.getColumnValue('PREV_SCORE'),
                    new_score: promResult.getColumnValue('NEW_SCORE')
                });
            }
        }
    } catch(e) {}

    if (upgradedCount > 0) {
        var q2 = String.fromCharCode(39);
        var upgDetails = {
            total_upgraded: upgradedCount,
            status_promotions: statusPromotions,
            max_delta: maxDelta,
            avg_delta: avgDelta,
            promoted_pairs: promotedPairs
        };
        var upgJson = JSON.stringify(upgDetails).replace(/'/g, "''");
        snowflake.execute({sqlText:
            "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (EVENT_ID, EVENT_TYPE, EVENT_SOURCE, PROCESSING_TIME_MS, EVENT_DETAILS) " +
            "SELECT UUID_STRING(), 'ML_SCORE_UPGRADES', 'SP_ML_SCORE_CANDIDATES', 0, PARSE_JSON(" + q2 + upgJson + q2 + ")"
        });
    }

    var confResult = snowflake.execute({sqlText:
        "SELECT CONFIDENCE_LEVEL, COUNT(*) AS cnt " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS WHERE ML_SCORE IS NOT NULL GROUP BY CONFIDENCE_LEVEL"
    });
    var confDist = {};
    while (confResult.next()) {
        confDist[confResult.getColumnValue('CONFIDENCE_LEVEL')] = confResult.getColumnValue('CNT');
    }

    var duration = (new Date() - startTime);

    var q = String.fromCharCode(39);
    var details = {
        pairs_scored: totalScored,
        rescored: rescoreCount,
        upgraded: upgradedCount,
        status_promotions: statusPromotions,
        distribution: distribution,
        confidence_distribution: confDist,
        avg_score: avgScore,
        duration_ms: duration
    };
    var detailsJson = JSON.stringify(details).replace(/'/g, "''");
    snowflake.execute({sqlText:
        "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (EVENT_ID, EVENT_TYPE, EVENT_SOURCE, PROCESSING_TIME_MS, EVENT_DETAILS) " +
        "SELECT UUID_STRING(), 'ML_SCORED', 'SP_ML_SCORE_CANDIDATES', " + duration + ", PARSE_JSON(" + q + detailsJson + q + ")"
    });

    return JSON.stringify(details);
$$;
