USE ROLE ACCOUNTADMIN;

CREATE OR REPLACE PROCEDURE SSP_360.APP.SP_AUTO_LABEL_ML_PAIRS("DEPLOYMENT_DB" VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    var positiveCount = 0;
    var negativeCount = 0;

    var positiveSql =
        "INSERT INTO " + DB + ".SILVER.IDR_ML_FEEDBACK (PAIR_ID, LABEL, LABEL_SOURCE, REASON) " +
        "SELECT cp.PAIR_ID, 1, 'AUTO_MERGED', 'Both clusters merged into same active cluster' " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
        "JOIN " + DB + ".SILVER.IDR_CORE_CLUSTER c_a ON cp.CLUSTER_ID_A = c_a.CLUSTER_ID " +
        "JOIN " + DB + ".SILVER.IDR_CORE_CLUSTER c_b ON cp.CLUSTER_ID_B = c_b.CLUSTER_ID " +
        "WHERE (c_a.STATUS = 'MERGED' AND c_b.STATUS = 'ACTIVE' AND c_a.MERGED_INTO = c_b.CLUSTER_ID) " +
        "   OR (c_b.STATUS = 'MERGED' AND c_a.STATUS = 'ACTIVE' AND c_b.MERGED_INTO = c_a.CLUSTER_ID) " +
        "   OR (c_a.STATUS = 'MERGED' AND c_b.STATUS = 'MERGED' AND c_a.MERGED_INTO = c_b.MERGED_INTO) " +
        "AND NOT EXISTS ( " +
        "  SELECT 1 FROM " + DB + ".SILVER.IDR_ML_FEEDBACK f " +
        "  WHERE f.PAIR_ID = cp.PAIR_ID AND f.LABEL_SOURCE = 'AUTO_MERGED' " +
        ")";

    try {
        var beforePos = snowflake.execute({sqlText: "SELECT COUNT(*) AS C FROM " + DB + ".SILVER.IDR_ML_FEEDBACK WHERE LABEL = 1"});
        beforePos.next();
        var bpc = beforePos.getColumnValue('C');
        snowflake.execute({sqlText: positiveSql});
        var afterPos = snowflake.execute({sqlText: "SELECT COUNT(*) AS C FROM " + DB + ".SILVER.IDR_ML_FEEDBACK WHERE LABEL = 1"});
        afterPos.next();
        positiveCount = afterPos.getColumnValue('C') - bpc;
    } catch(e) {}

    var negativeSql =
        "INSERT INTO " + DB + ".SILVER.IDR_ML_FEEDBACK (PAIR_ID, LABEL, LABEL_SOURCE, REASON) " +
        "SELECT cp.PAIR_ID, 0, 'AUTO_STALE', 'Low score candidate aged 30+ days without merge' " +
        "FROM " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp " +
        "WHERE cp.ML_SCORE < 0.3 " +
        "  AND cp.ML_TIER = 'CANDIDATE_ONLY' " +
        "  AND cp.CREATED_AT < DATEADD('day', -30, CURRENT_TIMESTAMP()) " +
        "  AND NOT EXISTS ( " +
        "    SELECT 1 FROM " + DB + ".SILVER.IDR_ML_FEEDBACK f " +
        "    WHERE f.PAIR_ID = cp.PAIR_ID AND f.LABEL_SOURCE = 'AUTO_STALE' " +
        "  )";

    try {
        var beforeNeg = snowflake.execute({sqlText: "SELECT COUNT(*) AS C FROM " + DB + ".SILVER.IDR_ML_FEEDBACK WHERE LABEL = 0"});
        beforeNeg.next();
        var bnc = beforeNeg.getColumnValue('C');
        snowflake.execute({sqlText: negativeSql});
        var afterNeg = snowflake.execute({sqlText: "SELECT COUNT(*) AS C FROM " + DB + ".SILVER.IDR_ML_FEEDBACK WHERE LABEL = 0"});
        afterNeg.next();
        negativeCount = afterNeg.getColumnValue('C') - bnc;
    } catch(e) {}

    var promoteSql =
        "INSERT INTO " + DB + ".SILVER.IDR_ML_TRAINING_DATA " +
        "(PAIR_ID, LABEL, LABEL_SOURCE, " +
        " FINGERPRINT_OVERLAP_COUNT, EVENT_OVERLAP_COUNT, CO_OCCURRENCE_TIME_SPAN_HRS, " +
        " PUBLISHER_DIVERSITY, C1_EVENT_COUNT, C2_EVENT_COUNT, C1_SOURCE_COUNT, C2_SOURCE_COUNT, " +
        " C1_ID_TYPE_COUNT, C2_ID_TYPE_COUNT, SHARED_ID_TYPE_COUNT, VENDOR_OVERLAP, VENDOR_AGREEMENT, " +
        " AVG_EMBEDDING_SIMILARITY, MAX_EMBEDDING_SIMILARITY, GEO_OVERLAP, IP_OVERLAP_COUNT, " +
        " DETERMINISTIC_NEAR_MISS, SESSION_OVERLAP_COUNT, HAS_STRONG_SIGNAL_C1, HAS_STRONG_SIGNAL_C2, " +
        " PUBLISHER_OVERLAP, AVG_FINGERPRINT_RARITY, MIN_FINGERPRINT_RARITY, RARITY_WEIGHTED_OVERLAP, " +
        " DISTINCT_DAY_COUNT, DISTINCT_SESSION_COUNT, DAYS_SINCE_LAST_EVIDENCE, DAYS_SINCE_FIRST_EVIDENCE, " +
        " EVIDENCE_VELOCITY, CLUSTER_SIZE_RATIO, HAS_DETERMINISTIC_ANCHOR) " +
        "SELECT f.PAIR_ID, f.LABEL, f.LABEL_SOURCE, " +
        " COALESCE(cp.SCORE_DETAILS:fingerprint_overlap::NUMBER, cp.FINGERPRINT_OVERLAP_COUNT), " +
        " COALESCE(cp.SCORE_DETAILS:event_overlap::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:co_occurrence_time_span_hrs::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:publisher_diversity::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:c1_event_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:c2_event_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:c1_source_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:c2_source_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:c1_id_type_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:c2_id_type_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:shared_id_types::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:vendor_overlap::NUMBER, 0), " +
        " 0, " +
        " COALESCE(cp.SCORE_DETAILS:avg_embedding_sim::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:max_embedding_sim::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:geo_overlap::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:ip_overlap::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:deterministic_near_miss::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:session_overlap::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:has_strong_signal_c1::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:has_strong_signal_c2::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:publisher_overlap::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:avg_fingerprint_rarity::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:min_fingerprint_rarity::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:rarity_weighted_overlap::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:distinct_day_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:distinct_session_count::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:days_since_last_evidence::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:days_since_first_evidence::NUMBER, 0), " +
        " COALESCE(cp.SCORE_DETAILS:evidence_velocity::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:cluster_size_ratio::FLOAT, 0), " +
        " COALESCE(cp.SCORE_DETAILS:has_deterministic_anchor::NUMBER, 0) " +
        "FROM " + DB + ".SILVER.IDR_ML_FEEDBACK f " +
        "JOIN " + DB + ".SILVER.IDR_ML_CANDIDATE_PAIRS cp ON f.PAIR_ID = cp.PAIR_ID " +
        "WHERE NOT EXISTS ( " +
        "  SELECT 1 FROM " + DB + ".SILVER.IDR_ML_TRAINING_DATA td " +
        "  WHERE td.PAIR_ID = f.PAIR_ID " +
        ")";

    var promotedCount = 0;
    try {
        var beforeTd = snowflake.execute({sqlText: "SELECT COUNT(*) AS C FROM " + DB + ".SILVER.IDR_ML_TRAINING_DATA"});
        beforeTd.next();
        var btc = beforeTd.getColumnValue('C');
        snowflake.execute({sqlText: promoteSql});
        var afterTd = snowflake.execute({sqlText: "SELECT COUNT(*) AS C FROM " + DB + ".SILVER.IDR_ML_TRAINING_DATA"});
        afterTd.next();
        promotedCount = afterTd.getColumnValue('C') - btc;
    } catch(e) {}

    return JSON.stringify({
        positive_labels: positiveCount,
        negative_labels: negativeCount,
        promoted_to_training: promotedCount
    });
$$;
