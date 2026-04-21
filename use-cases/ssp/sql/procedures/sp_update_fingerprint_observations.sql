USE ROLE ACCOUNTADMIN;

CREATE OR REPLACE PROCEDURE SSP_360.APP.SP_UPDATE_FINGERPRINT_OBSERVATIONS("DEPLOYMENT_DB" VARCHAR)
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = DEPLOYMENT_DB;
    var startTime = new Date();

    var beforeResult = snowflake.execute({sqlText: "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS"});
    beforeResult.next();
    var beforeCount = beforeResult.getColumnValue('CNT');

    var insertSql = "INSERT INTO " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS (" +
        "DEVICE_FINGERPRINT, SOURCE_RECORD_ID, SOURCE_TYPE, OBSERVED_AT, " +
        "DEVICE_IP, USER_AGENT, GEO_COUNTRY, GEO_ZIP, GEO_METRO, PUBLISHER_ID, SOURCE_EMBEDDING" +
        ") SELECT " +
        "s.DEVICE_FINGERPRINT, " +
        "s.AUCTION_ID, " +
        "'SSP_BID_REQUEST_RAW', " +
        "s.STD_PROCESSED_AT, " +
        "s.DEVICE_IP, " +
        "s.USER_AGENT, " +
        "s.GEO_COUNTRY, " +
        "s.GEO_ZIP, " +
        "s.GEO_METRO, " +
        "s.PUBLISHER_ID, " +
        "s.SOURCE_EMBEDDING " +
        "FROM " + DB + ".SILVER.STD_SSP_BID_REQUEST_RAW s " +
        "WHERE s.DEVICE_FINGERPRINT IS NOT NULL " +
        "AND s.STD_PROCESSED_AT > COALESCE(" +
        "  (SELECT LAST_RUN_AT FROM " + DB + ".SILVER.IDR_CORE_PROCESS_STATE WHERE PROCESS_NAME = 'SP_UPDATE_FINGERPRINT_OBSERVATIONS'), " +
        "  '1970-01-01'::TIMESTAMP_NTZ)";

    snowflake.execute({sqlText: insertSql});

    var afterResult = snowflake.execute({sqlText: "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS"});
    afterResult.next();
    var afterCount = afterResult.getColumnValue('CNT');
    var newRows = afterCount - beforeCount;

    if (newRows > 0) {
        snowflake.execute({sqlText:
            "CREATE OR REPLACE TEMPORARY TABLE _tmp_cluster_members_fp AS " +
            "SELECT f.value::VARCHAR AS source_record_id, c.CLUSTER_ID " +
            "FROM " + DB + ".SILVER.IDR_CORE_CLUSTER c, " +
            "LATERAL FLATTEN(input => c.SOURCE_RECORD_IDS) f " +
            "WHERE c.STATUS = 'ACTIVE'"
        });

        snowflake.execute({sqlText:
            "MERGE INTO " + DB + ".SILVER.IDR_ML_FINGERPRINT_STATS tgt " +
            "USING ( " +
            "  SELECT fo.DEVICE_FINGERPRINT, " +
            "    COUNT(*) AS evt_count, " +
            "    COUNT(DISTINCT cm.CLUSTER_ID) AS clust_count, " +
            "    MIN(fo.OBSERVED_AT) AS first_seen, " +
            "    MAX(fo.OBSERVED_AT) AS last_seen " +
            "  FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS fo " +
            "  JOIN _tmp_cluster_members_fp cm " +
            "    ON fo.SOURCE_RECORD_ID = cm.source_record_id " +
            "  WHERE fo.DEVICE_FINGERPRINT IN ( " +
            "    SELECT DISTINCT DEVICE_FINGERPRINT FROM " + DB + ".SILVER.IDR_ML_FINGERPRINT_OBSERVATIONS " +
            "    WHERE CREATED_AT > DATEADD('minute', -5, CURRENT_TIMESTAMP()) " +
            "  ) " +
            "  GROUP BY fo.DEVICE_FINGERPRINT " +
            ") src ON tgt.DEVICE_FINGERPRINT = src.DEVICE_FINGERPRINT " +
            "WHEN MATCHED THEN UPDATE SET " +
            "  CLUSTER_COUNT = src.clust_count, " +
            "  EVENT_COUNT = src.evt_count, " +
            "  FIRST_SEEN_AT = src.first_seen, " +
            "  LAST_SEEN_AT = src.last_seen, " +
            "  RARITY_SCORE = 1.0 / LN(src.clust_count + 1), " +
            "  UPDATED_AT = CURRENT_TIMESTAMP() " +
            "WHEN NOT MATCHED THEN INSERT " +
            "  (DEVICE_FINGERPRINT, CLUSTER_COUNT, EVENT_COUNT, FIRST_SEEN_AT, LAST_SEEN_AT, RARITY_SCORE) " +
            "  VALUES (src.DEVICE_FINGERPRINT, src.clust_count, src.evt_count, src.first_seen, src.last_seen, 1.0 / LN(src.clust_count + 1))"
        });

        snowflake.execute({sqlText: "DROP TABLE IF EXISTS _tmp_cluster_members_fp"});
    }

    snowflake.execute({sqlText:
        "MERGE INTO " + DB + ".SILVER.IDR_CORE_PROCESS_STATE tgt " +
        "USING (SELECT 'SP_UPDATE_FINGERPRINT_OBSERVATIONS' AS PROCESS_NAME) src " +
        "ON tgt.PROCESS_NAME = src.PROCESS_NAME " +
        "WHEN MATCHED THEN UPDATE SET LAST_RUN_AT = CURRENT_TIMESTAMP(), LAST_RUN_STATUS = 'SUCCESS' " +
        "WHEN NOT MATCHED THEN INSERT (PROCESS_NAME, LAST_RUN_AT, LAST_RUN_STATUS) VALUES (src.PROCESS_NAME, CURRENT_TIMESTAMP(), 'SUCCESS')"
    });

    var duration = (new Date() - startTime);

    var q = String.fromCharCode(39);
    var details = {new_rows: newRows, total_rows: afterCount, duration_ms: duration};
    var detailsJson = JSON.stringify(details).replace(/'/g, "''");
    snowflake.execute({sqlText:
        "INSERT INTO " + DB + ".SILVER.IDR_CORE_EVENT_LOG (EVENT_ID, EVENT_TYPE, EVENT_SOURCE, PROCESSING_TIME_MS, EVENT_DETAILS) " +
        "SELECT UUID_STRING(), 'ML_FINGERPRINTS', 'SP_UPDATE_FINGERPRINT_OBSERVATIONS', " + duration + ", PARSE_JSON(" + q + detailsJson + q + ")"
    });

    return JSON.stringify(details);
$$;
