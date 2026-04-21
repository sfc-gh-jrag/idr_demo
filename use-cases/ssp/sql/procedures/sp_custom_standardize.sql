USE ROLE SYSADMIN;

CREATE OR REPLACE PROCEDURE SSP_360.APP.SP_CUSTOM_STANDARDIZE()
RETURNS VARCHAR
LANGUAGE JAVASCRIPT
EXECUTE AS CALLER
AS
$$
    var DB = 'SSP_360';
    var batchId = '';
    var results = {bid_request: 0, tapad: 0, experian: 0, cache_hits: 0, cache_misses: 0};
    var errors = [];
    
    try {
        snowflake.execute({sqlText: "USE DATABASE " + DB});
        
        var batchResult = snowflake.execute({sqlText: "SELECT UUID_STRING() AS BID"});
        batchResult.next();
        batchId = batchResult.getColumnValue('BID');
        
        snowflake.execute({sqlText:
            "CREATE TABLE IF NOT EXISTS " + DB + ".SILVER.IDR_EMBEDDING_CACHE (" +
            "  DEVICE_FINGERPRINT VARCHAR(64) NOT NULL," +
            "  SOURCE_EMBEDDING VECTOR(FLOAT, 768)," +
            "  CREATED_AT TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()," +
            "  CONSTRAINT PK_EMBED_CACHE PRIMARY KEY (DEVICE_FINGERPRINT))"
        });

        try {
            snowflake.execute({sqlText:
                "CREATE OR REPLACE TEMPORARY TABLE _batch_fingerprints AS " +
                "SELECT DISTINCT " +
                "  SHA2(LOWER(CONCAT_WS('|', " +
                "    COALESCE(RAW_PAYLOAD:device:ip::VARCHAR, ''), " +
                "    REGEXP_REPLACE(COALESCE(RAW_PAYLOAD:device:ua::VARCHAR, ''), '[^a-zA-Z0-9]', ''), " +
                "    COALESCE(RAW_PAYLOAD:device:geo:country::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:geo:zip::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:geo:metro::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:devicetype::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:os::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:make::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:model::VARCHAR, ''))), 256) AS DEVICE_FINGERPRINT, " +
                "  CONCAT_WS(' ', " +
                "    COALESCE(RAW_PAYLOAD:device:ip::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:ua::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:geo:country::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:geo:zip::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:geo:metro::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:devicetype::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:os::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:make::VARCHAR, ''), " +
                "    COALESCE(RAW_PAYLOAD:device:model::VARCHAR, '')) AS EMBED_INPUT " +
                "FROM " + DB + ".BRONZE._BATCH_SSP_BID_REQUEST_RAW"
            });

            var missResult = snowflake.execute({sqlText:
                "SELECT COUNT(*) AS CNT FROM _batch_fingerprints bf " +
                "LEFT JOIN " + DB + ".SILVER.IDR_EMBEDDING_CACHE ec ON bf.DEVICE_FINGERPRINT = ec.DEVICE_FINGERPRINT " +
                "WHERE ec.DEVICE_FINGERPRINT IS NULL"
            });
            missResult.next();
            results.cache_misses = missResult.getColumnValue('CNT');

            var totalFpResult = snowflake.execute({sqlText: "SELECT COUNT(*) AS CNT FROM _batch_fingerprints"});
            totalFpResult.next();
            results.cache_hits = totalFpResult.getColumnValue('CNT') - results.cache_misses;

            if (results.cache_misses > 0) {
                snowflake.execute({sqlText:
                    "INSERT INTO " + DB + ".SILVER.IDR_EMBEDDING_CACHE (DEVICE_FINGERPRINT, SOURCE_EMBEDDING) " +
                    "SELECT bf.DEVICE_FINGERPRINT, " +
                    "  SNOWFLAKE.CORTEX.EMBED_TEXT_768('snowflake-arctic-embed-m-v1.5', bf.EMBED_INPUT) " +
                    "FROM _batch_fingerprints bf " +
                    "LEFT JOIN " + DB + ".SILVER.IDR_EMBEDDING_CACHE ec ON bf.DEVICE_FINGERPRINT = ec.DEVICE_FINGERPRINT " +
                    "WHERE ec.DEVICE_FINGERPRINT IS NULL"
                });
            }

            var bidSql = "INSERT INTO " + DB + ".SILVER.STD_SSP_BID_REQUEST_RAW (" +
                "AUCTION_ID, SOURCE_FILE, RAW_PAYLOAD, EVENT_TS, INGESTED_AT, RECORD_HASH, SCENARIO, " +
                "PUBLISHER_ID, USER_ID, " +
                "DEVICE_IP, USER_AGENT, DEVICE_TYPE, DEVICE_MAKE, DEVICE_MODEL, OS, OS_VERSION, " +
                "GEO_COUNTRY, GEO_ZIP, GEO_LAT, GEO_LON, GEO_METRO, " +
                "HEM, UID2, RAMPID, PPID, DEVICE_ID, COOKIE, " +
                "HEM_STD, UID2_STD, RAMPID_STD, PPID_STD, DEVICE_ID_STD, COOKIE_STD, DEVICE_IP_STD, USER_AGENT_STD, " +
                "DEVICE_FINGERPRINT, SOURCE_EMBEDDING, " +
                "STD_PROCESSED_AT, STD_BATCH_ID, IDR_PROCESSED, METADATA_ACTION, METADATA_ISUPDATE" +
                ") SELECT " +
                "src.AUCTION_ID, " +
                "src.SOURCE_FILE, " +
                "src.RAW_PAYLOAD, " +
                "src.EVENT_TS, " +
                "src.INGESTED_AT, " +
                "src.RECORD_HASH, " +
                "src.SCENARIO, " +
                "src.RAW_PAYLOAD:app:publisher:id::VARCHAR, " +
                "src.RAW_PAYLOAD:user:id::VARCHAR, " +
                "src.RAW_PAYLOAD:device:ip::VARCHAR, " +
                "src.RAW_PAYLOAD:device:ua::VARCHAR, " +
                "src.RAW_PAYLOAD:device:devicetype::VARCHAR, " +
                "src.RAW_PAYLOAD:device:make::VARCHAR, " +
                "src.RAW_PAYLOAD:device:model::VARCHAR, " +
                "src.RAW_PAYLOAD:device:os::VARCHAR, " +
                "src.RAW_PAYLOAD:device:osv::VARCHAR, " +
                "src.RAW_PAYLOAD:device:geo:country::VARCHAR, " +
                "src.RAW_PAYLOAD:device:geo:zip::VARCHAR, " +
                "src.RAW_PAYLOAD:device:geo:lat::FLOAT, " +
                "src.RAW_PAYLOAD:device:geo:lon::FLOAT, " +
                "src.RAW_PAYLOAD:device:geo:metro::VARCHAR, " +
                "eids.HEM, " +
                "eids.UID2, " +
                "eids.RAMPID, " +
                "src.RAW_PAYLOAD:user:id::VARCHAR, " +
                "eids.DEVICE_ID, " +
                "eids.COOKIE, " +
                "UPPER(TRIM(eids.HEM)), " +
                "UPPER(TRIM(eids.UID2)), " +
                "UPPER(TRIM(eids.RAMPID)), " +
                "UPPER(TRIM(src.RAW_PAYLOAD:user:id::VARCHAR)), " +
                "UPPER(TRIM(eids.DEVICE_ID)), " +
                "UPPER(TRIM(eids.COOKIE)), " +
                "UPPER(TRIM(src.RAW_PAYLOAD:device:ip::VARCHAR)), " +
                "UPPER(TRIM(src.RAW_PAYLOAD:device:ua::VARCHAR)), " +
                "ec.DEVICE_FINGERPRINT, " +
                "ec.SOURCE_EMBEDDING, " +
                "CURRENT_TIMESTAMP(), " +
                "'" + batchId + "', " +
                "FALSE, " +
                "'INSERT', " +
                "FALSE " +
                "FROM " + DB + ".BRONZE._BATCH_SSP_BID_REQUEST_RAW src " +
                "LEFT JOIN (" +
                "  SELECT b.AUCTION_ID, " +
                "    MAX(CASE WHEN f.value:source::VARCHAR IN ('pubmatic.com') THEN f.value:uids[0]:id::VARCHAR END) AS HEM, " +
                "    MAX(CASE WHEN f.value:source::VARCHAR IN ('uidapi.com') THEN f.value:uids[0]:id::VARCHAR END) AS UID2, " +
                "    MAX(CASE WHEN f.value:source::VARCHAR IN ('liveramp.com') THEN f.value:uids[0]:id::VARCHAR END) AS RAMPID, " +
                "    MAX(CASE WHEN f.value:source::VARCHAR IN ('id5-sync.com') THEN f.value:uids[0]:id::VARCHAR END) AS DEVICE_ID, " +
                "    MAX(CASE WHEN f.value:source::VARCHAR NOT IN ('tapad.com','experian.com','pubmatic.com','uidapi.com','liveramp.com','id5-sync.com') " +
                "         AND f.value:uids[0]:id::VARCHAR LIKE 'PM-%' THEN f.value:uids[0]:id::VARCHAR END) AS COOKIE " +
                "  FROM " + DB + ".BRONZE._BATCH_SSP_BID_REQUEST_RAW b, " +
                "  LATERAL FLATTEN(INPUT => b.RAW_PAYLOAD:user:ext:eids, OUTER => TRUE) f " +
                "  GROUP BY b.AUCTION_ID" +
                ") eids ON src.AUCTION_ID = eids.AUCTION_ID " +
                "JOIN " + DB + ".SILVER.IDR_EMBEDDING_CACHE ec " +
                "  ON ec.DEVICE_FINGERPRINT = SHA2(LOWER(CONCAT_WS('|', " +
                "    COALESCE(src.RAW_PAYLOAD:device:ip::VARCHAR, ''), " +
                "    REGEXP_REPLACE(COALESCE(src.RAW_PAYLOAD:device:ua::VARCHAR, ''), '[^a-zA-Z0-9]', ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:geo:country::VARCHAR, ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:geo:zip::VARCHAR, ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:geo:metro::VARCHAR, ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:devicetype::VARCHAR, ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:os::VARCHAR, ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:make::VARCHAR, ''), " +
                "    COALESCE(src.RAW_PAYLOAD:device:model::VARCHAR, ''))), 256)";
            
            snowflake.execute({sqlText: bidSql});
            
            var cntResult = snowflake.execute({sqlText:
                "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.STD_SSP_BID_REQUEST_RAW WHERE STD_BATCH_ID = '" + batchId + "'"
            });
            cntResult.next();
            results.bid_request = cntResult.getColumnValue('CNT');
        } catch (e) {
            errors.push("BID_REQUEST: " + e.message);
        }
        
        try {
            var tapadSql = "INSERT INTO " + DB + ".SILVER.STD_TAPAD_GRAPH_RAW (" +
                "RECORD_ID, SOURCE_FILE, TAPAD_ID, PERSON_ID, HOUSEHOLD_ID, ID_TYPE, ID_VALUE, " +
                "LINK_TYPE, CONFIDENCE, FIRST_SEEN, LAST_SEEN, SCENARIO, INGESTED_AT, RAW_PAYLOAD, " +
                "TAPAD_ID_STD, PERSON_ID_STD, HOUSEHOLD_ID_STD, ID_VALUE_STD, " +
                "DEVICE_ID, COOKIE, IP, DEVICE_ID_STD, COOKIE_STD, IP_STD, " +
                "STD_PROCESSED_AT, STD_BATCH_ID, IDR_PROCESSED, METADATA_ACTION, METADATA_ISUPDATE" +
                ") SELECT " +
                "src.RECORD_ID, src.SOURCE_FILE, src.TAPAD_ID, src.PERSON_ID, src.HOUSEHOLD_ID, " +
                "src.ID_TYPE, src.ID_VALUE, src.LINK_TYPE, src.CONFIDENCE, " +
                "src.FIRST_SEEN, src.LAST_SEEN, src.SCENARIO, src.INGESTED_AT, src.RAW_PAYLOAD, " +
                "UPPER(TRIM(src.TAPAD_ID)), " +
                "UPPER(TRIM(src.PERSON_ID)), " +
                "UPPER(TRIM(src.HOUSEHOLD_ID)), " +
                "UPPER(TRIM(src.ID_VALUE)), " +
                "CASE WHEN src.ID_TYPE = 'DEVICE_ID' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'COOKIE' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'IP' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'DEVICE_ID' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CASE WHEN src.ID_TYPE = 'COOKIE' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CASE WHEN src.ID_TYPE = 'IP' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CURRENT_TIMESTAMP(), " +
                "'" + batchId + "', " +
                "FALSE, 'INSERT', FALSE " +
                "FROM " + DB + ".BRONZE._BATCH_TAPAD_GRAPH_RAW src";
            
            snowflake.execute({sqlText: tapadSql});
            
            var cntResult = snowflake.execute({sqlText:
                "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.STD_TAPAD_GRAPH_RAW WHERE STD_BATCH_ID = '" + batchId + "'"
            });
            cntResult.next();
            results.tapad = cntResult.getColumnValue('CNT');
        } catch (e) {
            errors.push("TAPAD: " + e.message);
        }
        
        try {
            var expSql = "INSERT INTO " + DB + ".SILVER.STD_EXPERIAN_GRAPH_RAW (" +
                "RECORD_ID, SOURCE_FILE, EXPERIAN_ID, PERSON_ID, HOUSEHOLD_ID, ID_TYPE, ID_VALUE, " +
                "LINK_TYPE, CONFIDENCE, SEGMENTS, FIRST_SEEN, LAST_SEEN, SCENARIO, INGESTED_AT, RAW_PAYLOAD, " +
                "EXPERIAN_ID_STD, PERSON_ID_STD, HOUSEHOLD_ID_STD, ID_VALUE_STD, " +
                "UID2, HEM, PPID, IP, UID2_STD, HEM_STD, PPID_STD, IP_STD, " +
                "STD_PROCESSED_AT, STD_BATCH_ID, IDR_PROCESSED, METADATA_ACTION, METADATA_ISUPDATE" +
                ") SELECT " +
                "src.RECORD_ID, src.SOURCE_FILE, src.EXPERIAN_ID, src.PERSON_ID, src.HOUSEHOLD_ID, " +
                "src.ID_TYPE, src.ID_VALUE, src.LINK_TYPE, src.CONFIDENCE, src.SEGMENTS, " +
                "src.FIRST_SEEN, src.LAST_SEEN, src.SCENARIO, src.INGESTED_AT, src.RAW_PAYLOAD, " +
                "UPPER(TRIM(src.EXPERIAN_ID)), " +
                "UPPER(TRIM(src.PERSON_ID)), " +
                "UPPER(TRIM(src.HOUSEHOLD_ID)), " +
                "UPPER(TRIM(src.ID_VALUE)), " +
                "CASE WHEN src.ID_TYPE = 'UID2' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'HEM' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'PPID' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'IP' THEN src.ID_VALUE END, " +
                "CASE WHEN src.ID_TYPE = 'UID2' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CASE WHEN src.ID_TYPE = 'HEM' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CASE WHEN src.ID_TYPE = 'PPID' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CASE WHEN src.ID_TYPE = 'IP' THEN UPPER(TRIM(src.ID_VALUE)) END, " +
                "CURRENT_TIMESTAMP(), " +
                "'" + batchId + "', " +
                "FALSE, 'INSERT', FALSE " +
                "FROM " + DB + ".BRONZE._BATCH_EXPERIAN_GRAPH_RAW src";
            
            snowflake.execute({sqlText: expSql});
            
            var cntResult = snowflake.execute({sqlText:
                "SELECT COUNT(*) AS CNT FROM " + DB + ".SILVER.STD_EXPERIAN_GRAPH_RAW WHERE STD_BATCH_ID = '" + batchId + "'"
            });
            cntResult.next();
            results.experian = cntResult.getColumnValue('CNT');
        } catch (e) {
            errors.push("EXPERIAN: " + e.message);
        }
        
    } catch (e) {
        errors.push("GLOBAL: " + e.message);
    }
    
    var total = results.bid_request + results.tapad + results.experian;
    var msg = "SP_CUSTOM_STANDARDIZE: batch=" + batchId +
              " | bid_request=" + results.bid_request +
              " tapad=" + results.tapad +
              " experian=" + results.experian +
              " total=" + total +
              " | cache_hits=" + results.cache_hits +
              " cache_misses=" + results.cache_misses;
    if (errors.length > 0) {
        msg += " | ERRORS: " + errors.join("; ");
    }
    return msg;
$$;
