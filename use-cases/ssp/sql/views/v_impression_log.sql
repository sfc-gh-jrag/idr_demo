CREATE OR REPLACE VIEW SSP_360.APP.V_IMPRESSION_LOG AS
SELECT
    IMPRESSION_ID,
    AUCTION_ID,
    EVENT_TS,
    SCENARIO,
    RAW_PAYLOAD:buyer:dsp_id::TEXT                            AS DSP_ID,
    RAW_PAYLOAD:device:os::TEXT                               AS OS,
    CASE RAW_PAYLOAD:device:devicetype::INT
        WHEN 2 THEN 'Web'
        WHEN 3 THEN 'CTV'
        WHEN 4 THEN 'Mobile App'
        ELSE 'Unknown'
    END                                                        AS CHANNEL,
    RAW_PAYLOAD:auction:clearing_price::FLOAT                 AS CLEARING_PRICE_CPM,
    RAW_PAYLOAD:auction:deal_id::TEXT                         AS DEAL_ID,
    RAW_PAYLOAD:creative:creative_id::TEXT                    AS CREATIVE_ID,
    (RAW_PAYLOAD:device:ifa IS NOT NULL)::BOOLEAN             AS HAS_IFA,
    (ARRAY_SIZE(RAW_PAYLOAD:user:ext:eids::ARRAY) > 0)::BOOLEAN AS HAS_EIDS,
    INGESTED_AT
FROM SSP_360.BRONZE.SSP_IMPRESSION_LOG_RAW;
