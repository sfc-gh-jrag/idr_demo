CREATE OR REPLACE DYNAMIC TABLE SSP_360.SILVER.SSP_IMPRESSION_IDENTITY_BRIDGE
  TARGET_LAG = '5 minutes'
  REFRESH_MODE = AUTO
  INITIALIZE = ON_CREATE
  WAREHOUSE = IDR_DEMO_WH
AS
WITH imp_signals AS (
    SELECT
        i.IMPRESSION_ID,
        i.AUCTION_ID,
        i.EVENT_TS,
        i.SCENARIO,
        i.RAW_PAYLOAD:device:ifa::TEXT                                     AS IFA,
        i.RAW_PAYLOAD:user:id::TEXT                                        AS PPID,
        MAX(CASE WHEN e.value:source::TEXT = 'uidapi.com'
                 THEN e.value:uids[0]:id::TEXT END)                        AS UID2,
        MAX(CASE WHEN e.value:source::TEXT = 'pubmatic.com'
                 THEN e.value:uids[0]:id::TEXT END)                        AS COOKIE
    FROM SSP_360.BRONZE.SSP_IMPRESSION_LOG_RAW i,
    LATERAL FLATTEN(INPUT => i.RAW_PAYLOAD:user:ext:eids, OUTER => TRUE) e
    GROUP BY 1, 2, 3, 4, 5, 6
),
matched AS (
    SELECT
        s.IMPRESSION_ID,
        s.AUCTION_ID,
        s.EVENT_TS,
        s.SCENARIO,
        s.IFA,
        s.UID2,
        s.COOKIE,
        s.PPID,
        COALESCE(
            p_ifa.IDENTITY_ID,
            p_uid2.IDENTITY_ID,
            p_cookie.IDENTITY_ID,
            p_ppid.IDENTITY_ID
        )                                                                   AS IDENTITY_ID,
        CASE
            WHEN p_ifa.IDENTITY_ID    IS NOT NULL THEN 'IFA'
            WHEN p_uid2.IDENTITY_ID   IS NOT NULL THEN 'UID2'
            WHEN p_cookie.IDENTITY_ID IS NOT NULL THEN 'COOKIE'
            WHEN p_ppid.IDENTITY_ID   IS NOT NULL THEN 'PPID'
        END                                                                 AS MATCH_SIGNAL,
        COALESCE(
            p_ifa.CONFIDENCE_SCORE,   p_uid2.CONFIDENCE_SCORE,
            p_cookie.CONFIDENCE_SCORE, p_ppid.CONFIDENCE_SCORE
        )                                                                   AS CONFIDENCE_SCORE,
        COALESCE(
            p_ifa.DEVICE_COUNT,       p_uid2.DEVICE_COUNT,
            p_cookie.DEVICE_COUNT,    p_ppid.DEVICE_COUNT
        )                                                                   AS DEVICE_COUNT,
        COALESCE(
            p_ifa.ID_TYPE_COUNT,      p_uid2.ID_TYPE_COUNT,
            p_cookie.ID_TYPE_COUNT,   p_ppid.ID_TYPE_COUNT
        )                                                                   AS ID_TYPE_COUNT,
        COALESCE(
            p_ifa.GEO_METRO,          p_uid2.GEO_METRO,
            p_cookie.GEO_METRO,       p_ppid.GEO_METRO
        )                                                                   AS GEO_METRO,
        COALESCE(
            p_ifa.GEO_COUNTRY,        p_uid2.GEO_COUNTRY,
            p_cookie.GEO_COUNTRY,     p_ppid.GEO_COUNTRY
        )                                                                   AS GEO_COUNTRY
    FROM imp_signals s
    LEFT JOIN SSP_360.GOLD.IDR_CORE_IDENTITY_PROFILE p_ifa
        ON s.IFA    IS NOT NULL AND p_ifa.PRIMARY_DEVICE_ID = UPPER(s.IFA)
    LEFT JOIN SSP_360.GOLD.IDR_CORE_IDENTITY_PROFILE p_uid2
        ON s.UID2   IS NOT NULL AND p_uid2.PRIMARY_UID2     = UPPER(s.UID2)
    LEFT JOIN SSP_360.GOLD.IDR_CORE_IDENTITY_PROFILE p_cookie
        ON s.COOKIE IS NOT NULL AND p_cookie.PRIMARY_COOKIE = UPPER(s.COOKIE)
    LEFT JOIN SSP_360.GOLD.IDR_CORE_IDENTITY_PROFILE p_ppid
        ON s.PPID   IS NOT NULL AND p_ppid.PRIMARY_PPID     = UPPER(s.PPID)
)
SELECT * FROM matched;
