USE ROLE ACCOUNTADMIN;

CREATE OR REPLACE FUNCTION SSP_360.SILVER.IDR_ML_EXPLAIN(
    FINGERPRINT_OVERLAP_COUNT NUMBER,
    EVENT_OVERLAP_COUNT NUMBER,
    CO_OCCURRENCE_TIME_SPAN_HRS NUMBER,
    PUBLISHER_DIVERSITY NUMBER,
    C1_EVENT_COUNT NUMBER,
    C2_EVENT_COUNT NUMBER,
    C1_SOURCE_COUNT NUMBER,
    C2_SOURCE_COUNT NUMBER,
    C1_ID_TYPE_COUNT NUMBER,
    C2_ID_TYPE_COUNT NUMBER,
    SHARED_ID_TYPE_COUNT NUMBER,
    VENDOR_OVERLAP NUMBER,
    PUBLISHER_OVERLAP NUMBER,
    AVG_EMBEDDING_SIMILARITY FLOAT,
    MAX_EMBEDDING_SIMILARITY FLOAT,
    GEO_OVERLAP NUMBER,
    IP_OVERLAP_COUNT NUMBER,
    DETERMINISTIC_NEAR_MISS NUMBER,
    SESSION_OVERLAP_COUNT NUMBER,
    HAS_STRONG_SIGNAL_C1 NUMBER,
    HAS_STRONG_SIGNAL_C2 NUMBER,
    AVG_FINGERPRINT_RARITY FLOAT,
    MIN_FINGERPRINT_RARITY FLOAT,
    RARITY_WEIGHTED_OVERLAP FLOAT,
    DISTINCT_DAY_COUNT NUMBER,
    DISTINCT_SESSION_COUNT NUMBER,
    DAYS_SINCE_LAST_EVIDENCE NUMBER,
    DAYS_SINCE_FIRST_EVIDENCE NUMBER,
    EVIDENCE_VELOCITY FLOAT,
    CLUSTER_SIZE_RATIO FLOAT,
    HAS_DETERMINISTIC_ANCHOR NUMBER
)
RETURNS VARIANT
LANGUAGE PYTHON
RUNTIME_VERSION = '3.11'
PACKAGES = ('scikit-learn','numpy','pandas')
HANDLER = 'explain'
IMPORTS = ('@SSP_360.APP.ML_MODELS/idr_classifier.pkl')
AS
$$
import pickle, sys, os
import numpy as np
import pandas as pd
from _snowflake import vectorized

model = None
FEATURE_NAMES = [
    "FINGERPRINT_OVERLAP_COUNT", "EVENT_OVERLAP_COUNT", "CO_OCCURRENCE_TIME_SPAN_HRS",
    "PUBLISHER_DIVERSITY", "C1_EVENT_COUNT", "C2_EVENT_COUNT", "C1_SOURCE_COUNT",
    "C2_SOURCE_COUNT", "C1_ID_TYPE_COUNT", "C2_ID_TYPE_COUNT", "SHARED_ID_TYPE_COUNT",
    "VENDOR_OVERLAP", "PUBLISHER_OVERLAP", "AVG_EMBEDDING_SIMILARITY",
    "MAX_EMBEDDING_SIMILARITY", "GEO_OVERLAP", "IP_OVERLAP_COUNT",
    "DETERMINISTIC_NEAR_MISS", "SESSION_OVERLAP_COUNT", "HAS_STRONG_SIGNAL_C1",
    "HAS_STRONG_SIGNAL_C2",
    "AVG_FINGERPRINT_RARITY", "MIN_FINGERPRINT_RARITY", "RARITY_WEIGHTED_OVERLAP",
    "DISTINCT_DAY_COUNT", "DISTINCT_SESSION_COUNT",
    "DAYS_SINCE_LAST_EVIDENCE", "DAYS_SINCE_FIRST_EVIDENCE",
    "EVIDENCE_VELOCITY", "CLUSTER_SIZE_RATIO", "HAS_DETERMINISTIC_ANCHOR",
]

def load_model():
    global model
    if model is None:
        import_dir = sys._xoptions.get("snowflake_import_directory")
        with open(os.path.join(import_dir, "idr_classifier.pkl"), "rb") as f:
            model = pickle.load(f)
    return model

@vectorized(input=pd.DataFrame, max_batch_size=1000)
def explain(df):
    m = load_model()
    features = df.values.astype(float)
    features = np.nan_to_num(features, nan=0.0)

    scaler = m.named_steps['scaler']
    lr = m.named_steps['lr']
    scaled = scaler.transform(features)
    coefs = lr.coef_[0]
    intercept = float(lr.intercept_[0])
    probs = m.predict_proba(features)[:, 1]

    results = []
    for i in range(len(df)):
        prob = float(probs[i])
        contributions = {}
        for j, name in enumerate(FEATURE_NAMES):
            contributions[name] = round(float(coefs[j] * scaled[i][j]), 4)

        sorted_contribs = sorted(contributions.items(), key=lambda x: -abs(x[1]))
        top_positive = [(k, v) for k, v in sorted_contribs if v > 0][:5]
        top_negative = [(k, v) for k, v in sorted_contribs if v < 0][:3]

        if prob > 0.9:
            tier = "MERGE_PERSON"
        elif prob > 0.6:
            tier = "HOUSEHOLD_LINK"
        else:
            tier = "CANDIDATE_ONLY"

        results.append({
            "score": round(prob, 4),
            "tier": tier,
            "intercept": round(intercept, 4),
            "feature_importances": contributions,
            "top_positive": top_positive,
            "top_negative": top_negative,
        })

    return pd.Series(results)
$$;
