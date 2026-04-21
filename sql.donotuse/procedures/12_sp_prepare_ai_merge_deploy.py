import os
import snowflake.connector

conn = snowflake.connector.connect(connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME") or "aws-east1")
cur = conn.cursor()

sp_sql = """
CREATE OR REPLACE PROCEDURE IDR_DEMO.STAGING.SP_PREPARE_AI_MERGE(P_CANDIDATE_ID VARCHAR, P_REVIEWER VARCHAR DEFAULT 'system')
RETURNS VARCHAR
LANGUAGE SQL
EXECUTE AS CALLER
AS
DECLARE
    v_cluster_id_1 VARCHAR;
    v_cluster_id_2 VARCHAR;
    v_source_1 VARCHAR;
    v_source_2 VARCHAR;
    v_status VARCHAR;
    v_ai_score FLOAT;
    v_ai_reasoning VARCHAR;
    v_ai_identifier VARCHAR;
BEGIN
    SELECT cluster_id_1, cluster_id_2, status, ai_score, ai_reasoning
    INTO :v_cluster_id_1, :v_cluster_id_2, :v_status, :v_ai_score, :v_ai_reasoning
    FROM IDR_DEMO.STAGING.IDR_ML_AI_CANDIDATE_PAIRS 
    WHERE candidate_id = :p_candidate_id;
    
    IF (:v_status != 'MATCH') THEN
        RETURN 'Error: Candidate status must be MATCH to execute merge';
    END IF;
    
    SELECT SOURCE_RECORD_IDS[0]::VARCHAR INTO :v_source_1
    FROM IDR_DEMO.STAGING.IDR_CORE_CLUSTER 
    WHERE CLUSTER_ID = :v_cluster_id_1 AND STATUS = 'ACTIVE';
    
    SELECT SOURCE_RECORD_IDS[0]::VARCHAR INTO :v_source_2
    FROM IDR_DEMO.STAGING.IDR_CORE_CLUSTER 
    WHERE CLUSTER_ID = :v_cluster_id_2 AND STATUS = 'ACTIVE';
    
    IF (:v_source_1 IS NULL OR :v_source_2 IS NULL) THEN
        RETURN 'Error: One or both clusters not found or not active';
    END IF;
    
    SELECT OBJECT_CONSTRUCT(
        'type', 'AI_REVIEW',
        'candidate_id', :p_candidate_id,
        'ai_score', :v_ai_score,
        'ai_reasoning', :v_ai_reasoning,
        'reviewer', :p_reviewer
    )::VARCHAR INTO :v_ai_identifier;
    
    INSERT INTO IDR_DEMO.STAGING.IDR_CORE_MATCH_RESULTS 
        (new_source_record_id, matched_source_record_id, rule_name, match_score, identifier_1, identifier_2)
    VALUES 
        (:v_source_1, :v_source_2, 'AI_REVIEW_APPROVED', COALESCE(:v_ai_score, 1.0), :v_ai_identifier, :v_ai_identifier);
    
    RETURN 'Edge inserted: ' || :v_source_1 || ' <-> ' || :v_source_2;
END
"""

cur.execute(sp_sql)
print("SP_PREPARE_AI_MERGE reverted to original")
cur.close()
conn.close()
