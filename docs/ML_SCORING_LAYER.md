# ML Scoring Layer — Architecture & Design

## 1. Design Philosophy

The ML scoring layer is a **strict second-pass** over the deterministic backbone. It never overrides deterministic matches — if two identifiers share the same HEM, UID2, or RampID, the deterministic engine resolves them first. The ML layer only evaluates pairs of clusters that share device fingerprints but lack a deterministic link.

The system produces **three-class `ML_TIER` labels**: `MERGE_PERSON` (score **>** 0.9), `HOUSEHOLD_LINK` (score **>** 0.6, excluding `MERGE_PERSON`), and `CANDIDATE_ONLY` (score ≤ 0.6). A **`CONFIDENCE_LEVEL`** lifecycle (`CANDIDATE` → `PROVISIONAL` → `RESOLVED`) adds temporal and anchor gates on top of those scores (see §9).

**Current product scope — informational only**  
In the codebase today, ML output is **not** wired to identity actions:

- **No auto-merge**: `ML_SCORE`, `ML_TIER`, or `CONFIDENCE_LEVEL` **do not** merge clusters, update `IDR_CORE_CLUSTER`, or create deterministic matches. Tier names such as `MERGE_PERSON` describe **model output**, not an executed merge.
- **No human-in-the-loop**: there is **no** review queue, task routing, or approve/reject flow bound to candidate pairs. Operators cannot confirm or reject ML suggestions through a first-class UI tied to this pipeline.
- **Purpose**: scores, explain payloads, event-log summaries, and any UI surfacing are for **analytics, transparency, demos, and training-data generation** (e.g. `SP_AUTO_LABEL_ML_PAIRS` → `IDR_ML_FEEDBACK` / `IDR_ML_TRAINING_DATA`).

## 2. Fingerprint Model

A **device fingerprint** is a hash of user-agent string, screen resolution, and other browser-surface signals. It approximates "same browser session" but is not identity — multiple people can share a device, and fingerprints can collide across different users with identical setups.

For the SSP deployment, fingerprints are produced when bid requests are standardized into `STD_SSP_BID_REQUEST_RAW` (custom standardize + embedding cache), then appended by **`SP_UPDATE_FINGERPRINT_OBSERVATIONS`** into `IDR_ML_FINGERPRINT_OBSERVATIONS` with per-event metadata: IP, geo, publisher, timestamp, and `SOURCE_EMBEDDING`.

## 3. Candidate Generation

**Stored procedure**: `SP_GENERATE_ML_CANDIDATES`

Candidates are generated incrementally:

1. **New observations** (since last watermark) are joined to clusters via `IDR_CORE_CLUSTER.SOURCE_RECORD_IDS`
2. **Cross-cluster fingerprint matches** are detected: new obs in cluster A shares a fingerprint with historical obs in cluster B
3. **Rarity-based fan-out guard**: fingerprints with `RARITY_SCORE < 0.5` (appearing in ~7+ clusters) are excluded to prevent common fingerprints from creating noise
4. Pairs are **MERGE**-d into `IDR_ML_CANDIDATE_PAIRS` (insert new, update existing with incremented overlap count)
5. Per-match **evidence rows** are inserted into `IDR_ML_CANDIDATE_PAIR_EVIDENCE` with publisher IDs and fingerprint rarity

**Pair-level aggregates** updated on each generate pass (for rows still `PENDING`): `DISTINCT_DAY_COUNT`, `DISTINCT_SESSION_COUNT`, and derived `EVIDENCE_VELOCITY` on `IDR_ML_CANDIDATE_PAIRS`. `LAST_EVIDENCE_AT` is refreshed when the MERGE updates an existing pair.

On **MERGE** update of an existing pair, `STATUS` is set back to **`PENDING`** so **`SP_ML_SCORE_CANDIDATES`** will re-score when new fingerprint evidence arrives (previous `ML_SCORE` / `ML_TIER` remain until the next score step).

## 4. Feature Store

**Runtime scoring** (`SP_ML_SCORE_CANDIDATES`) materializes features into a temporary table **`_ml_pair_features`** (same column logic as the view below). The view **`v_IDR_ML_PAIR_FEATURES`** ([`use-cases/ssp/sql/silver/ml_pair_features.sql`](../use-cases/ssp/sql/silver/ml_pair_features.sql)) is the maintained, queryable definition of those features for PENDING pairs. Features are grouped by category:

### Overlap signals
| Feature | Description |
|---------|-------------|
| `FINGERPRINT_OVERLAP_COUNT` | **Breadth:** count of **distinct** `DEVICE_FINGERPRINT` values that appear on **both** clusters (same notion as the aggregate on `IDR_ML_CANDIDATE_PAIRS`). One hash → counts once no matter how many auctions. |
| `EVENT_OVERLAP_COUNT` | **Volume:** total **cross-cluster observation pairs** `(fa, fb)` with the same fingerprint, from `IDR_ML_FINGERPRINT_OBSERVATIONS` (A-side row in cluster A, B-side row in cluster B). The same shared hash with many events on each side yields a **large** count. |
| `CO_OCCURRENCE_TIME_SPAN_HRS` | Hours between first and last overlap |
| `SESSION_OVERLAP_COUNT` | Event pairs within 30-minute windows |

### 4.1 Breadth vs volume (how to read overlap metrics)

The model uses **both** “how many *kinds* of shared fingerprints” and “how *much* co-observed linking mass,” under different names. They answer different questions:

| Question | Meaning | Primary feature name |
|----------|---------|----------------------|
| How many **different** shared device fingerprints link this pair? | Breadth of the shared-FP set (intersection of unique hashes on each cluster) | **`FINGERPRINT_OVERLAP_COUNT`** |
| How many **linking observation pairs** exist across those clusters for shared FPs? | Volume / repetition of co-occurrence in the observation stream | **`EVENT_OVERLAP_COUNT`** |

**Temporal structure** of overlap (not duplicates of the above names) is captured separately, e.g. **`SESSION_OVERLAP_COUNT`**, **`DISTINCT_DAY_COUNT`**, **`DISTINCT_SESSION_COUNT`**, **`EVIDENCE_VELOCITY`**, **`CO_OCCURRENCE_TIME_SPAN_HRS`**.

**`IDR_ML_CANDIDATE_PAIR_EVIDENCE` (`FINGERPRINT_MATCH`) row count** is **not** the same as **`FINGERPRINT_OVERLAP_COUNT`** or **`EVENT_OVERLAP_COUNT`**. Evidence stores **deduplicated** rows per `(pair, fingerprint, source record A, source record B)` (see §11). **`EVENT_OVERLAP_COUNT`** is computed from a **full join** of observations across clusters and can be **much larger** when the same fingerprint repeats on many source records. **`FINGERPRINT_OVERLAP_COUNT`** is **distinct** hashes only.

**UI / demos:** Some views (e.g. Connected Clusters) highlight **distinct** overlap as “shared FP” count. Operators should treat **`SCORE_DETAILS`** (and training-feature parity with `v_IDR_ML_PAIR_FEATURES`) as the full story: **`EVENT_OVERLAP_COUNT`** and related features still influence **`ML_SCORE`** even when not shown on the graph.

### Publisher/source signals
| Feature | Description |
|---------|-------------|
| `PUBLISHER_DIVERSITY` | Distinct publishers across both clusters' overlapping observations |
| `PUBLISHER_OVERLAP` | Distinct publishers appearing in BOTH clusters (same-publisher signal) |
| `VENDOR_OVERLAP` | 1 if both clusters have vendor graph data (Tapad/Experian) |

### Cluster structure
| Feature | Description |
|---------|-------------|
| `C1_EVENT_COUNT` / `C2_EVENT_COUNT` | Event count per cluster |
| `C1_SOURCE_COUNT` / `C2_SOURCE_COUNT` | Distinct data sources per cluster |
| `C1_ID_TYPE_COUNT` / `C2_ID_TYPE_COUNT` | Distinct identifier types per cluster |
| `CLUSTER_SIZE_RATIO` | `MIN(c1,c2) / MAX(c1,c2)` — balanced clusters score higher |

### Identity signals
| Feature | Description |
|---------|-------------|
| `SHARED_ID_TYPE_COUNT` | Identifier types present in both clusters (e.g., both have HEM) |
| `DETERMINISTIC_NEAR_MISS` | Types with matching type but DIFFERENT values (near-miss signal) |
| `HAS_STRONG_SIGNAL_C1` / `HAS_STRONG_SIGNAL_C2` | 1 if cluster has HEM/UID2/RampID |
| `HAS_DETERMINISTIC_ANCHOR` | 1 if any deterministic ID value matches across clusters |

### Behavioral similarity
| Feature | Description |
|---------|-------------|
| `AVG_EMBEDDING_SIMILARITY` | Mean cosine similarity of behavioral embeddings |
| `MAX_EMBEDDING_SIMILARITY` | Peak cosine similarity |

### Geographic/IP
| Feature | Description |
|---------|-------------|
| `GEO_OVERLAP` | 1 if shared ZIP code |
| `IP_OVERLAP_COUNT` | Distinct shared IP addresses |

### Fingerprint rarity (IDF analog)
| Feature | Description |
|---------|-------------|
| `AVG_FINGERPRINT_RARITY` | Mean rarity of shared fingerprints |
| `MIN_FINGERPRINT_RARITY` | Rarity of the MOST common shared fingerprint |
| `RARITY_WEIGHTED_OVERLAP` | SUM(rarity) — more rare fingerprints = higher score |

### Temporal signals
| Feature | Description |
|---------|-------------|
| `DISTINCT_DAY_COUNT` | In **scoring**, computed from **fingerprint-matched** cross-side observation pairs (`fp_metrics`); the pair table’s `DISTINCT_DAY_COUNT` (from evidence) is used for **confidence promotion** gates |
| `DISTINCT_SESSION_COUNT` | 30-minute session buckets on overlap observations (`fp_metrics`) |
| `DAYS_SINCE_LAST_EVIDENCE` | Days from `LAST_OVERLAP_AT` on the candidate pair to now |
| `DAYS_SINCE_FIRST_EVIDENCE` | Days from `FIRST_OVERLAP_AT` on the candidate pair to now |
| `EVIDENCE_VELOCITY` | `FINGERPRINT_OVERLAP_COUNT` divided by span of first/last overlap days on the **pair row** (or overlap count if span is 0) |

## 5. Fingerprint Rarity / Exclusivity

**Table**: `IDR_ML_FINGERPRINT_STATS`

Rarity formula: `1.0 / LN(cluster_count + 1)`

| Clusters seen | Rarity score | Interpretation |
|:---:|:---:|---|
| 1 | ~1.44 | Very rare — strong identity signal |
| 3 | ~0.72 | Moderately rare |
| 7 | ~0.48 | Common — excluded from candidate generation |
| 20 | ~0.33 | Very common — noise |

Fingerprints appearing in 7+ clusters (`rarity < 0.5`) are filtered out during candidate generation to prevent fan-out explosion.

Rarity stats are refreshed incrementally after each `SP_UPDATE_FINGERPRINT_OBSERVATIONS` run via MERGE (only fingerprints touched in the last 5 minutes).

## 6. Model Training

**Script**: `use-cases/ssp/ml/train_classifier.py`

| Parameter | Value |
|-----------|-------|
| Algorithm | `Pipeline(StandardScaler + LogisticRegression)` |
| Features | 31 |
| Class weight | `balanced` (compensates for label imbalance) |
| Regularization | C=1.0 |
| Validation | Leave-One-Out CV + 5-fold AUC |
| Training data source | `v_IDR_ML_TRAINING_VIEW` over `IDR_ML_TRAINING_DATA` |

**Training data** comes from two auto-labeling sources:
- **Positive (label=1)**: `AUTO_MERGED` — both clusters deterministically merged into the same active cluster
- **Negative (label=0)**: `AUTO_STALE` — `ML_SCORE < 0.3`, `ML_TIER = 'CANDIDATE_ONLY'`, pair `CREATED_AT` older than 30 days (`SP_AUTO_LABEL_ML_PAIRS`)

The trained pipeline (scaler + model) is serialized to `idr_classifier.pkl` and uploaded to `@SSP_360.APP.ML_MODELS`.

## 7. Three-Class Classification

The UDF `IDR_ML_EXPLAIN` returns a probability score. After each score, `SP_ML_SCORE_CANDIDATES` sets **`ML_TIER`** with ordered `CASE` (strict inequalities):

| Tier | Implemented condition | Meaning (informational) |
|------|----------------------|-------------------------|
| `MERGE_PERSON` | `ML_SCORE` **>** `0.9` | Highest model tier — **label only**; does not trigger merge or review |
| `HOUSEHOLD_LINK` | `ML_SCORE` **>** `0.6` and not `MERGE_PERSON` | Middle tier — includes scores up to and including `0.9` |
| `CANDIDATE_ONLY` | `ML_SCORE` ≤ `0.6` | Lowest tier |

## 8. Explainability

Every scored pair gets a `SCORE_DETAILS` VARIANT containing:
- All 31+ feature values at scoring time
- `feature_importances`: per-feature contribution = `coefficient × scaled_value`
- `top_positive`: top 5 features supporting the match
- `top_negative`: top 3 features reducing confidence
- `intercept`: model bias term
- `tier`: classification tier

The backend may translate feature keys to friendly names and plain-language copy for **display only**. An optional Cortex LLM narrative is likewise **explanatory**, not a decision or approval step.

## 9. Confidence Progression Lifecycle

Implemented in **`SP_ML_SCORE_CANDIDATES`** after scores are written. **`CONFIDENCE_LEVEL`** is separate from **`ML_TIER`** (model tier).

**Execution order (same run)**  
1. **Anchor catch-up** (pairs with `STATUS = 'SCORED'`, `HAS_DETERMINISTIC_ANCHOR = FALSE`): if HEM/UID2/RAMPID now match across clusters via active identifier links, set `HAS_DETERMINISTIC_ANCHOR = TRUE` and `STATUS = 'PENDING'` for a re-score.  
2. **Stale demotion**: `PROVISIONAL` → `CANDIDATE` if `COALESCE(LAST_EVIDENCE_AT, CREATED_AT) < now - 14 days` **and** `ML_SCORE < 0.5`.  
3. Snapshot previous score/tier for pairs that are `PENDING` with a prior `ML_SCORE` (re-score / upgrade tracking).  
4. Compute features and **UPDATE** all `PENDING` rows: new `ML_SCORE`, `ML_TIER`, `SCORE_DETAILS`, `STATUS = 'SCORED'`.  
5. **Confidence updates** (below).

```
    ┌──────────┐   gates below    ┌─────────────┐   see RESOLVED rule   ┌──────────┐
    │ CANDIDATE ├─────────────────►│ PROVISIONAL ├──────────────────────►│ RESOLVED │
    └──────────┘                    └──────┬──────┘                       └──────────┘
         ▲                                 │
         │   PROVISIONAL + ML_SCORE < 0.5  │   Step 2: PROVISIONAL + old evidence + ML_SCORE < 0.5
         └─────────────────────────────────┘
```

**Promotion gates (implemented)**  
- **CANDIDATE → PROVISIONAL**: `CONFIDENCE_LEVEL = 'CANDIDATE'` and `ML_SCORE >= 0.6` and  
  `(DISTINCT_DAY_COUNT >= 2 AND FINGERPRINT_OVERLAP_COUNT >= 2) OR (ML_SCORE >= 0.9 AND DISTINCT_DAY_COUNT >= 5)`  
  where **`DISTINCT_DAY_COUNT`** and **`FINGERPRINT_OVERLAP_COUNT`** are the columns on **`IDR_ML_CANDIDATE_PAIRS`** (updated from evidence in **`SP_GENERATE_ML_CANDIDATES`**).  
  Note: the second disjunct promotes high-scoring pairs with **five distinct calendar days** of evidence even when the first conjunct is not met.

- **→ RESOLVED**: `HAS_DETERMINISTIC_ANCHOR = TRUE` and `ML_SCORE >= 0.85` and `CONFIDENCE_LEVEL != 'RESOLVED'`.  
  There is **no** separate “`DISTINCT_DAY_COUNT >= 5` and `ML_SCORE >= 0.9` → RESOLVED” branch in SQL; that day/score combination is only used for **PROVISIONAL** promotion above.

**Demotion rules (implemented)**  
- **PROVISIONAL → CANDIDATE**: `ML_SCORE < 0.5` on the current score pass.  
- **PROVISIONAL → CANDIDATE (stale)**: as in step 2 — evidence older than **14 days** (by `LAST_EVIDENCE_AT` or `CREATED_AT`) **and** `ML_SCORE < 0.5`.

**Not a `CONFIDENCE_LEVEL` value**  
- **`AUTO_STALE`** is a **`LABEL_SOURCE`** in **`IDR_ML_FEEDBACK`** when **`SP_AUTO_LABEL_ML_PAIRS`** inserts negative training rows (`ML_SCORE < 0.3`, `ML_TIER = 'CANDIDATE_ONLY'`, pair age **30+ days**). It does **not** set a `STALE` confidence level on the pair row.

`CONFIDENCE_LEVEL` is stored on `IDR_ML_CANDIDATE_PAIRS` and may appear in the UI (e.g. badges). That is **cosmetic / informational** unless a future workflow is added; it does not enqueue work or change cluster membership.

## 10. Deterministic Anchor Re-evaluation

Before scoring, `SP_ML_SCORE_CANDIDATES` looks for **`IDR_CORE_IDENTIFIER_LINK`** + **`IDR_CORE_ENTITY_IDENTIFIERS`** evidence that the same normalized **HEM, UID2, or RAMPID** value appears in both clusters, for pairs with **`HAS_DETERMINISTIC_ANCHOR = FALSE`** and **`STATUS = 'SCORED'`** (already scored once). When found:

1. `HAS_DETERMINISTIC_ANCHOR` is set to **TRUE**  
2. `STATUS` is set to **`PENDING`** so the pair is re-scored in the same procedure run  

After the new score is applied, the **confidence-update phase** may set **`CONFIDENCE_LEVEL = 'RESOLVED'`** if **`HAS_DETERMINISTIC_ANCHOR = TRUE`** and **`ML_SCORE >= 0.85`** (still **metadata only** — no merge or HITL).

Feature scoring also computes a `has_deterministic_anchor` flag into `IDR_ML_EXPLAIN` inputs from current cluster identifier overlap; the **column** `HAS_DETERMINISTIC_ANCHOR` on the pair row is updated by the pre-step above when a late anchor appears on **SCORED** pairs.

## 11. Evidence Model

`IDR_ML_CANDIDATE_PAIR_EVIDENCE` stores per-event evidence. **Row count** here is **not** interchangeable with **`FINGERPRINT_OVERLAP_COUNT`** or **`EVENT_OVERLAP_COUNT`** on the pair — see **§4.1**.

| Column | Description |
|--------|-------------|
| `PAIR_ID` | FK to IDR_ML_CANDIDATE_PAIRS |
| `EVIDENCE_TYPE` | `FINGERPRINT_MATCH` or `SCORE_SNAPSHOT` |
| `DEVICE_FINGERPRINT` | The fingerprint that matched (for FINGERPRINT_MATCH) |
| `SOURCE_RECORD_ID_A/B` | The source records from each cluster |
| `OBSERVED_AT` | Timestamp of the evidence |
| `ML_SCORE` | Score at time of snapshot (for SCORE_SNAPSHOT) |
| `FEATURE_VALUES` | Full feature vector at scoring time (for SCORE_SNAPSHOT) |
| `PUBLISHER_ID_A/B` | Publisher context per side |
| `FINGERPRINT_RARITY` | Rarity score at generation time |

Score snapshots (`EVIDENCE_TYPE = 'SCORE_SNAPSHOT'`) include `prev_score`, `score_delta`, and **`prev_tier`** (plus merged `SCORE_DETAILS`) when the pair was re-scored with a prior `ML_SCORE`. Rows inserted for very recent score updates also feed **`ML_SCORE_UPGRADES`** summary events in **`IDR_CORE_EVENT_LOG`** when scores increase vs. the snapshot.

## 12. Incremental Processing Model

| Component | Mode | Mechanism |
|-----------|------|-----------|
| SP_UPDATE_FINGERPRINT_OBSERVATIONS | Incremental | `IDR_CORE_PROCESS_STATE` watermark on `STD_PROCESSED_AT` |
| IDR_ML_FINGERPRINT_STATS | Incremental | MERGE for fingerprints with new obs rows in last **5 minutes** |
| SP_GENERATE_ML_CANDIDATES | Incremental | New×historical cross-join, MERGE pairs; **`STATUS = 'PENDING'`** on update |
| v_IDR_ML_PAIR_FEATURES | On-demand | View definition matches scoring features for ad-hoc / training alignment |
| SP_ML_SCORE_CANDIDATES | Incremental | Materializes `_ml_pair_features`, scores **`STATUS = 'PENDING'`** only, sets **`SCORED`**; rescored pairs contribute **`rescored` / `upgraded`** in returned JSON |
| SP_AUTO_LABEL_ML_PAIRS | Incremental | Inserts into `IDR_ML_FEEDBACK` then promotes labeled rows into `IDR_ML_TRAINING_DATA` |
| Confidence progression | Per run | Applied at end of `SP_ML_SCORE_CANDIDATES` |

**Pipeline hook**: [`engine/sql/procedures/06_sp_run_idr_pipeline.sql`](../engine/sql/procedures/06_sp_run_idr_pipeline.sql) runs **`SP_UPDATE_FINGERPRINT_OBSERVATIONS`** → **`SP_GENERATE_ML_CANDIDATES`** → **`SP_ML_SCORE_CANDIDATES`** after clustering (ML block may log `SKIPPED` on error).

**One-time backfill**: After deploying new features, a single reset+re-run populates new columns. Steady state is fully incremental.

## 13. Operational Thresholds

| Threshold | Value | Purpose |
|-----------|-------|---------|
| `MERGE_PERSON` | `ML_SCORE` **>** `0.9` | Highest `ML_TIER` (informational; no auto-merge) |
| `HOUSEHOLD_LINK` | `ML_SCORE` **>** `0.6`, not `MERGE_PERSON` | Middle `ML_TIER` (informational) |
| `CANDIDATE_ONLY` | `ML_SCORE` ≤ `0.6` | Lowest `ML_TIER` (informational) |
| Rarity fan-out threshold | `RARITY_SCORE >= 0.5` | Candidate generation (`SP_GENERATE_ML_CANDIDATES`) |
| Time window for historical obs | 30 days | Join horizon for historical fingerprint rows |
| PROVISIONAL promotion | `ML_SCORE >= 0.6` and `(DISTINCT_DAY_COUNT >= 2 AND FINGERPRINT_OVERLAP_COUNT >= 2) OR (ML_SCORE >= 0.9 AND DISTINCT_DAY_COUNT >= 5)` | From `CANDIDATE` only; **metadata**, not a review assignment |
| RESOLVED promotion | `HAS_DETERMINISTIC_ANCHOR` and `ML_SCORE >= 0.85` | No other RESOLVED path in SQL; **metadata** only |
| PROVISIONAL demotion (score) | `ML_SCORE < 0.5` | After re-score |
| PROVISIONAL demotion (stale) | `COALESCE(LAST_EVIDENCE_AT, CREATED_AT)` older than **14 days** and `ML_SCORE < 0.5` | Before scoring in same run |
| `AUTO_STALE` negative label | `ML_SCORE < 0.3`, `ML_TIER = 'CANDIDATE_ONLY'`, `CREATED_AT` **30+ days** ago | `SP_AUTO_LABEL_ML_PAIRS` → `IDR_ML_FEEDBACK` |
| `IDR_ML_FINGERPRINT_STATS` refresh | Observations with `CREATED_AT` in last **5 minutes** | MERGE scope |

## 14. Object Inventory

### Tables
| Object | Schema | Purpose |
|--------|--------|---------|
| `IDR_ML_CANDIDATE_PAIRS` | SILVER | Cluster pair candidates with scores, tiers, and confidence level |
| `IDR_ML_CANDIDATE_PAIR_EVIDENCE` | SILVER | Per-event evidence and score snapshots |
| `IDR_ML_FINGERPRINT_OBSERVATIONS` | SILVER | Per-event fingerprint + metadata |
| `IDR_ML_FINGERPRINT_STATS` | SILVER | Per-fingerprint rarity/cardinality |
| `IDR_ML_TRAINING_DATA` | SILVER | Labeled training rows (31 features + label) |
| `IDR_ML_FEEDBACK` | SILVER | Labels for training (auto today; no product UI for manual review) |
| `IDR_CORE_PROCESS_STATE` | SILVER | Watermarks for incremental processing |
| `IDR_CORE_EVENT_LOG` | SILVER | Pipeline event log |

### Views
| Object | Schema | Purpose |
|--------|--------|---------|
| `v_IDR_ML_PAIR_FEATURES` | SILVER | On-demand feature computation for PENDING pairs (33 columns) |
| `v_IDR_ML_TRAINING_VIEW` | SILVER | Training data projection (31 features + label) |

### UDFs
| Object | Schema | Purpose |
|--------|--------|---------|
| `IDR_ML_EXPLAIN` | SILVER | Python UDF: 31-param → VARIANT (score, tier, feature importances) |

### Stored Procedures
| Object | Schema | Purpose |
|--------|--------|---------|
| `SP_UPDATE_FINGERPRINT_OBSERVATIONS` | APP | Extract fingerprint obs + refresh IDR_ML_FINGERPRINT_STATS |
| `SP_GENERATE_ML_CANDIDATES` | APP | Incremental candidate generation with rarity fan-out |
| `SP_ML_SCORE_CANDIDATES` | APP | Score PENDING pairs, anchor re-eval, confidence progression |
| `SP_AUTO_LABEL_ML_PAIRS` | APP | Auto-label positive/negative + promote to training data |
| `SP_RESET_IDR` | APP | Reset pipeline (truncates ML tables except IDR_ML_TRAINING_DATA) |

### Stages
| Object | Schema | Purpose |
|--------|--------|---------|
| `ML_MODELS` | APP | Stores `idr_classifier.pkl` |

### Training Script
| File | Purpose |
|------|---------|
| `use-cases/ssp/ml/train_classifier.py` | Train, evaluate, serialize, upload model to stage |
