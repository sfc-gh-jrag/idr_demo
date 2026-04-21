USE ROLE SYSADMIN;

CREATE OR REPLACE FUNCTION SSP_360.SILVER.IDR_ML_CLASSIFY(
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
    VENDOR_AGREEMENT NUMBER,
    AVG_EMBEDDING_SIMILARITY FLOAT,
    MAX_EMBEDDING_SIMILARITY FLOAT,
    GEO_OVERLAP NUMBER,
    IP_OVERLAP_COUNT NUMBER,
    DETERMINISTIC_NEAR_MISS NUMBER,
    SESSION_OVERLAP_COUNT NUMBER,
    HAS_STRONG_SIGNAL_C1 NUMBER,
    HAS_STRONG_SIGNAL_C2 NUMBER
)
RETURNS FLOAT
LANGUAGE PYTHON
RUNTIME_VERSION = '3.11'
PACKAGES = ('scikit-learn', 'numpy')
IMPORTS = ('@SSP_360.APP.ML_MODELS/idr_classifier.pkl')
HANDLER = 'predict'
AS
$$
import pickle, sys, os
import numpy as np

model = None

def load_model():
    global model
    if model is None:
        import_dir = sys._xoptions.get("snowflake_import_directory")
        with open(os.path.join(import_dir, "idr_classifier.pkl"), "rb") as f:
            model = pickle.load(f)
    return model

def predict(
    fingerprint_overlap_count, event_overlap_count, co_occurrence_time_span_hrs,
    publisher_diversity, c1_event_count, c2_event_count,
    c1_source_count, c2_source_count, c1_id_type_count, c2_id_type_count,
    shared_id_type_count, vendor_overlap, vendor_agreement,
    avg_embedding_similarity, max_embedding_similarity,
    geo_overlap, ip_overlap_count, deterministic_near_miss,
    session_overlap_count, has_strong_signal_c1, has_strong_signal_c2
):
    m = load_model()
    features = np.array([[
        float(fingerprint_overlap_count or 0), float(event_overlap_count or 0),
        float(co_occurrence_time_span_hrs or 0), float(publisher_diversity or 0),
        float(c1_event_count or 0), float(c2_event_count or 0),
        float(c1_source_count or 0), float(c2_source_count or 0),
        float(c1_id_type_count or 0), float(c2_id_type_count or 0),
        float(shared_id_type_count or 0), float(vendor_overlap or 0),
        float(vendor_agreement or 0), float(avg_embedding_similarity or 0),
        float(max_embedding_similarity or 0), float(geo_overlap or 0),
        float(ip_overlap_count or 0), float(deterministic_near_miss or 0),
        float(session_overlap_count or 0), float(has_strong_signal_c1 or 0),
        float(has_strong_signal_c2 or 0),
    ]])
    prob = m.predict_proba(features)[0, 1]
    return round(float(prob), 4)
$$;
