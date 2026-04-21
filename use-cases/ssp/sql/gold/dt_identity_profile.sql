USE ROLE ACCOUNTADMIN;
USE DATABASE SSP_360;
USE WAREHOUSE IDR_DEMO_WH;
USE SCHEMA GOLD;

CREATE OR REPLACE DYNAMIC TABLE IDR_CORE_IDENTITY_PROFILE(
    IDENTITY_ID,
    PRIMARY_HEM,
    PRIMARY_UID2,
    PRIMARY_RAMPID,
    PRIMARY_DEVICE_ID,
    PRIMARY_COOKIE,
    PRIMARY_PPID,
    TAPAD_PERSON_IDS,
    EXPERIAN_PERSON_IDS,
    HOUSEHOLD_IDS,
    DEVICE_COUNT,
    ID_TYPE_COUNT,
    SOURCE_COUNT,
    FIRST_SEEN,
    LAST_SEEN,
    GEO_COUNTRY,
    GEO_METRO,
    AUDIENCE_SEGMENTS,
    CONFIDENCE_SCORE,
    RESOLVED_AT
)
TARGET_LAG = '1 minute'
REFRESH_MODE = AUTO
INITIALIZE = ON_CREATE
WAREHOUSE = IDR_DEMO_WH
AS
WITH cluster_members AS (
    SELECT c.cluster_id, flat_rec.value::VARCHAR AS source_record_id
    FROM SSP_360.SILVER.IDR_CORE_CLUSTER c,
    LATERAL FLATTEN(input => c.source_record_ids) flat_rec
    WHERE c.status = 'ACTIVE'
),
source_identifiers AS (
    SELECT cm.cluster_id, cm.source_record_id, l.source_type,
        e.identifier_type, e.identifier_value, e.identifier_value_normalized,
        e.created_at, e.updated_at
    FROM cluster_members cm
    JOIN SSP_360.SILVER.IDR_CORE_IDENTIFIER_LINK l ON cm.source_record_id = l.source_record_id AND l.is_active = TRUE
    JOIN SSP_360.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id AND e.is_active = TRUE
),
primary_hem AS (
    SELECT cluster_id, identifier_value_normalized AS val,
        ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY
            CASE WHEN source_type = 'SSP_BID_REQUEST_RAW' THEN 0 ELSE 1 END, identifier_value_normalized) AS rn
    FROM source_identifiers WHERE identifier_type = 'HEM'
),
primary_uid2 AS (
    SELECT cluster_id, identifier_value_normalized AS val,
        ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY
            CASE WHEN source_type = 'SSP_BID_REQUEST_RAW' THEN 0 ELSE 1 END, identifier_value_normalized) AS rn
    FROM source_identifiers WHERE identifier_type = 'UID2'
),
primary_rampid AS (
    SELECT cluster_id, identifier_value_normalized AS val,
        ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY
            CASE WHEN source_type = 'SSP_BID_REQUEST_RAW' THEN 0 ELSE 1 END, identifier_value_normalized) AS rn
    FROM source_identifiers WHERE identifier_type = 'RAMPID'
),
primary_device_id AS (
    SELECT cluster_id, identifier_value_normalized AS val,
        ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY
            CASE WHEN source_type = 'SSP_BID_REQUEST_RAW' THEN 0 ELSE 1 END, identifier_value_normalized) AS rn
    FROM source_identifiers WHERE identifier_type = 'DEVICE_ID'
),
primary_cookie AS (
    SELECT cluster_id, identifier_value_normalized AS val,
        ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY
            CASE WHEN source_type = 'SSP_BID_REQUEST_RAW' THEN 0 ELSE 1 END, identifier_value_normalized) AS rn
    FROM source_identifiers WHERE identifier_type = 'COOKIE'
),
primary_ppid AS (
    SELECT cluster_id, identifier_value_normalized AS val,
        ROW_NUMBER() OVER (PARTITION BY cluster_id ORDER BY identifier_value_normalized) AS rn
    FROM source_identifiers WHERE identifier_type = 'PPID'
),
tapad_persons AS (
    SELECT cluster_id, ARRAY_AGG(DISTINCT identifier_value_normalized) AS person_ids
    FROM source_identifiers
    WHERE identifier_type = 'TAPAD_PERSON' AND source_type = 'TAPAD_GRAPH_RAW'
    GROUP BY cluster_id
),
experian_persons AS (
    SELECT cluster_id, ARRAY_AGG(DISTINCT identifier_value_normalized) AS person_ids
    FROM source_identifiers
    WHERE identifier_type = 'EXPERIAN_PERSON' AND source_type = 'EXPERIAN_GRAPH_RAW'
    GROUP BY cluster_id
),
household_agg AS (
    SELECT cluster_id, ARRAY_AGG(DISTINCT identifier_value_normalized) AS hh_ids
    FROM source_identifiers
    WHERE identifier_type IN ('TAPAD_HOUSEHOLD', 'EXPERIAN_HOUSEHOLD')
    GROUP BY cluster_id
),
device_counts AS (
    SELECT cluster_id, COUNT(DISTINCT identifier_value_normalized) AS cnt
    FROM source_identifiers
    WHERE identifier_type IN ('DEVICE_ID', 'COOKIE')
    GROUP BY cluster_id
),
id_type_counts AS (
    SELECT cluster_id, COUNT(DISTINCT identifier_type) AS cnt
    FROM source_identifiers
    GROUP BY cluster_id
),
cluster_agg AS (
    SELECT si.cluster_id,
        COUNT(DISTINCT si.source_type) AS source_count,
        MIN(si.created_at) AS first_seen,
        MAX(COALESCE(si.updated_at, si.created_at)) AS last_seen
    FROM source_identifiers si
    GROUP BY si.cluster_id
),
-- Only matches that stitch records *inside* this cluster. Cross-cluster edges (one endpoint
-- outside the cluster) are not merge evidence for this identity — singletons then get NULL.
match_confidence AS (
    SELECT cm_new.cluster_id,
        AVG(m.MATCH_SCORE) AS avg_score,
        MIN(m.MATCH_SCORE) AS min_score,
        MAX(m.MATCH_SCORE) AS max_score
    FROM SSP_360.SILVER.IDR_CORE_MATCH_RESULTS m
    JOIN cluster_members cm_new ON cm_new.source_record_id = m.NEW_SOURCE_RECORD_ID
    JOIN cluster_members cm_matched
        ON cm_matched.source_record_id = m.MATCHED_SOURCE_RECORD_ID
        AND cm_matched.cluster_id = cm_new.cluster_id
    WHERE m.IS_ACTIVE = TRUE
      AND m.NEW_SOURCE_RECORD_ID != m.MATCHED_SOURCE_RECORD_ID
    GROUP BY cm_new.cluster_id
),
geo_ranked AS (
    SELECT cm.cluster_id, b.GEO_COUNTRY, b.GEO_METRO,
        ROW_NUMBER() OVER (PARTITION BY cm.cluster_id ORDER BY b.INGESTED_AT DESC) AS rn
    FROM cluster_members cm
    JOIN SSP_360.SILVER.STD_SSP_BID_REQUEST_RAW b ON cm.source_record_id = b.AUCTION_ID
    WHERE b.GEO_COUNTRY IS NOT NULL
),
segments_agg AS (
    SELECT cm.cluster_id,
        ARRAY_AGG(DISTINCT seg.value::VARCHAR) AS segments
    FROM cluster_members cm
    JOIN SSP_360.BRONZE.EXPERIAN_GRAPH_RAW eg ON cm.source_record_id = eg.RECORD_ID
    , LATERAL FLATTEN(input => eg.SEGMENTS) seg
    WHERE ARRAY_SIZE(eg.SEGMENTS) > 0
    GROUP BY cm.cluster_id
)
SELECT
    ca.cluster_id AS identity_id,
    ph.val AS primary_hem,
    pu.val AS primary_uid2,
    pr.val AS primary_rampid,
    pd.val AS primary_device_id,
    pc.val AS primary_cookie,
    pp.val AS primary_ppid,
    tp.person_ids AS tapad_person_ids,
    ep.person_ids AS experian_person_ids,
    ha.hh_ids AS household_ids,
    COALESCE(dc.cnt, 0) AS device_count,
    COALESCE(itc.cnt, 0) AS id_type_count,
    ca.source_count,
    ca.first_seen,
    ca.last_seen,
    gr.GEO_COUNTRY,
    gr.GEO_METRO,
    sa.segments AS audience_segments,
    mc.avg_score AS confidence_score,
    ca.last_seen AS resolved_at
FROM cluster_agg ca
LEFT JOIN primary_hem ph ON ca.cluster_id = ph.cluster_id AND ph.rn = 1
LEFT JOIN primary_uid2 pu ON ca.cluster_id = pu.cluster_id AND pu.rn = 1
LEFT JOIN primary_rampid pr ON ca.cluster_id = pr.cluster_id AND pr.rn = 1
LEFT JOIN primary_device_id pd ON ca.cluster_id = pd.cluster_id AND pd.rn = 1
LEFT JOIN primary_cookie pc ON ca.cluster_id = pc.cluster_id AND pc.rn = 1
LEFT JOIN primary_ppid pp ON ca.cluster_id = pp.cluster_id AND pp.rn = 1
LEFT JOIN tapad_persons tp ON ca.cluster_id = tp.cluster_id
LEFT JOIN experian_persons ep ON ca.cluster_id = ep.cluster_id
LEFT JOIN household_agg ha ON ca.cluster_id = ha.cluster_id
LEFT JOIN device_counts dc ON ca.cluster_id = dc.cluster_id
LEFT JOIN id_type_counts itc ON ca.cluster_id = itc.cluster_id
LEFT JOIN match_confidence mc ON ca.cluster_id = mc.cluster_id
LEFT JOIN geo_ranked gr ON ca.cluster_id = gr.cluster_id AND gr.rn = 1
LEFT JOIN segments_agg sa ON ca.cluster_id = sa.cluster_id;
