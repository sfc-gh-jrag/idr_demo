import os
import json
import pickle
import base64
import numpy as np
import snowflake.connector
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from sklearn.model_selection import cross_val_score, LeaveOneOut
from sklearn.metrics import classification_report, roc_auc_score
FEATURE_COLS = [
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

conn = snowflake.connector.connect(
    connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME") or "aws-east1"
)
cur = conn.cursor()
cur.execute("SELECT * FROM SSP_360.SILVER.v_IDR_ML_TRAINING_VIEW")
rows = cur.fetchall()
cols = [d[0] for d in cur.description]

data = np.array(rows, dtype=float)
label_idx = cols.index("LABEL")
feat_idxs = [cols.index(c) for c in FEATURE_COLS]

X = data[:, feat_idxs]
y = data[:, label_idx].astype(int)

print(f"Training data: {X.shape[0]} rows, {X.shape[1]} features")
print(f"Label distribution: positive={y.sum()}, negative={len(y) - y.sum()}")

base_model = Pipeline([
    ('scaler', StandardScaler()),
    ('lr', LogisticRegression(
        C=1.0,
        max_iter=1000,
        random_state=42,
        class_weight='balanced',
    )),
])

loo = LeaveOneOut()
loo_scores = cross_val_score(base_model, X, y, cv=loo, scoring="accuracy")
print(f"\nLeave-One-Out CV accuracy: {loo_scores.mean():.4f} ({loo_scores.sum():.0f}/{len(loo_scores)})")

if X.shape[0] >= 10:
    cv5_scores = cross_val_score(base_model, X, y, cv=5, scoring="roc_auc")
    print(f"5-fold CV AUC: {cv5_scores.mean():.4f} (+/- {cv5_scores.std():.4f})")
    cv5_auc = float(cv5_scores.mean())
else:
    print("Too few samples for 5-fold CV, skipping")
    cv5_auc = 0.0

model = base_model
model.fit(X, y)

y_prob = model.predict_proba(X)[:, 1]
y_pred = model.predict(X)

print(f"\nTraining set AUC: {roc_auc_score(y, y_prob):.4f}")
print("\nClassification Report (training set):")
print(classification_report(y, y_pred, target_names=["negative", "positive"]))

lr = model.named_steps['lr']
coefs = lr.coef_[0]
ranked = sorted(zip(FEATURE_COLS, coefs), key=lambda x: -abs(x[1]))
print("Feature coefficients (abs ranked):")
for name, coef in ranked[:15]:
    direction = "+" if coef > 0 else "-"
    print(f"  {name:35s} {direction}{abs(coef):.4f}")

model_bytes = pickle.dumps(model)
model_b64 = base64.b64encode(model_bytes).decode("ascii")

print(f"\nSerialized model size: {len(model_bytes):,} bytes")

model_dir = os.path.dirname(os.path.abspath(__file__))
model_path = os.path.join(model_dir, "idr_classifier.pkl")
with open(model_path, "wb") as f:
    f.write(model_bytes)
print(f"Model saved to: {model_path}")

meta = {
    "feature_columns": FEATURE_COLS,
    "model_type": "Pipeline(StandardScaler+LogisticRegression)",
    "class_weight": "balanced",
    "training_rows": int(X.shape[0]),
    "loo_accuracy": float(loo_scores.mean()),
    "cv5_auc": cv5_auc,
    "training_auc": float(roc_auc_score(y, y_prob)),
    "model_size_bytes": len(model_bytes),
}
meta_path = os.path.join(model_dir, "model_metadata.json")
with open(meta_path, "w") as f:
    json.dump(meta, f, indent=2)
print(f"Metadata saved to: {meta_path}")

print(f"\nModel base64 length: {len(model_b64)} chars")
print("(Will be embedded in Snowflake UDF)")

cur.execute("PUT 'file://" + model_path + "' @SSP_360.APP.ML_MODELS OVERWRITE=TRUE AUTO_COMPRESS=FALSE")
print("Model uploaded to @SSP_360.APP.ML_MODELS")

conn.close()
