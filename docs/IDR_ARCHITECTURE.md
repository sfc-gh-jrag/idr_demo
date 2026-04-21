# Identity Resolution (IDR) Architecture

## Overview

The IDR system resolves traveler identities by linking records from multiple source systems (Loyalty, Booking) into unified traveler profile using deterministic, canonical, fuzzy matching and AI-based rules.

---

## Database Schema Organization

```
IDR_DEMO
├── BRONZE            # Source system data (LOYALTY_MEMBER, BOOKING) with SEMANTIC_CATEGORY tags
├── SILVER            # Standardized tables (STD_*), IDR processing tables (identifiers, matches, clusters)
├── GOLD              # Golden records (TRAVELER_PROFILE Dynamic Table)
└── APP               # Configuration (matching rules, AI config, standardization rules)
```

---

## Data Flow Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           SOURCE SYSTEMS (BRONZE)                           │
├──────────────────────────────┬──────────────────────────────────────────────┤
│     LOYALTY_MEMBER           │              BOOKING                         │
│  (loyalty_id, email, phone,  │  (booking_id, pnr, loyalty_id, email,        │
│   name, dob, tier, miles)    │   phone, passenger_name, dob)                │
│                              │                                              │
│  [SEMANTIC_CATEGORY tags     │  [SEMANTIC_CATEGORY tags applied via         │
│   applied via SYSTEM$CLASSIFY]│   SYSTEM$CLASSIFY with auto_tag=true]       │
└──────────────┬───────────────┴──────────────────┬───────────────────────────┘
               │                                  │
               ▼                                  ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                       SP_STANDARDIZE_DATA (Step 0)                           │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Tag-driven, metadata-based standardization:                           │  │
│  │                                                                       │  │
│  │ 1. Read SEMANTIC_CATEGORY tags from BRONZE table columns              │  │
│  │ 2. Join with IDR_CORE_STANDARDIZATION_RULES to get transformation SQL          │  │
│  │ 3. Apply naming conventions to derive target column names             │  │
│  │ 4. Execute canonical name lookups for NAME category                   │  │
│  │                                                                       │  │
│  │ Parameters:                                                           │  │
│  │   HISTORICAL_REFRESH = FALSE → read from streams (incremental)        │  │
│  │   HISTORICAL_REFRESH = TRUE  → truncate + read from base tables       │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                      SILVER.STD_* Tables (Standardized)                      │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ STD_BOOKING:                                                          │  │
│  │   - Original columns (BOOKING_EMAIL, PASSENGER_FIRST_NAME, etc.)      │  │
│  │   - Standardized columns (BOOKING_EMAIL_STD, PASSENGER_FIRST_NAME_STD)│  │
│  │   - Canonical columns (PASSENGER_FIRST_NAME_CANONICAL for nicknames)  │  │
│  │                                                                       │  │
│  │ STD_LOYALTY_MEMBER:                                                   │  │
│  │   - Original columns (EMAIL, FIRST_NAME, PHONE, etc.)                 │  │
│  │   - Standardized columns (EMAIL_STD, FIRST_NAME_STD, PHONE_STD, etc.) │  │
│  │   - Canonical columns (FIRST_NAME_CANONICAL, LAST_NAME_CANONICAL)     │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                              STREAMS (CDC)                                   │
│         LOYALTY_MEMBER_STREAM              BOOKING_STREAM                    │
│         (captures INSERT/UPDATE/DELETE via METADATA$ACTION)                  │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                     SP_EXTRACT_IDENTIFIERS                                    │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ 1. Read from streams (new/changed/deleted records)                     │  │
│  │ 2. Extract identifiers: EMAIL, PHONE, LOYALTY_ID, PNR                  │  │
│  │ 3. Normalize values (lowercase, remove special chars)                  │  │
│  │ 4. Apply nickname → canonical mapping (BOB → ROBERT)                   │  │
│  │ 5. Handle deletes (set is_active = FALSE)                              │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                       TRAVELER_IDENTIFIERS                                    │
│  identifier_id | type | value_normalized | source_record_id | first_name_    │
│                |      |                  |                  | canonical      │
│  ─────────────────────────────────────────────────────────────────────────── │
│  BK-BK001-EMAIL| EMAIL| john@gmail.com   | BK00001          | JOHN           │
│  LM-LYL01-LID  | LID  | LYL000001        | LYL000001        | JONATHAN       │
│  (3,800 rows)                                                                │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                         SP_RUN_MATCHING                                       │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ 1. Read matching rules from APP.IDR_MATCHING_RULES                     │  │
│  │ 2. For each rule, generate SQL dynamically:                            │  │
│  │    - Self-join TRAVELER_IDENTIFIERS on anchor (EMAIL/PHONE/LID/PNR)    │  │
│  │    - Apply exact match conditions (name, dob)                          │  │
│  │    - Apply fuzzy conditions (Jaro-Winkler >= 0.85, SOUNDEX)            │  │
│  │ 3. Incremental: only process identifiers from last 5 minutes           │  │
│  │ 4. Insert edges into IDR_CORE_MATCH_RESULTS (with NOT EXISTS to avoid dupes)    │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                          IDR_CORE_MATCH_RESULTS                                        │
│  new_source_record_id | matched_source_record_id | rule_name | match_score   │
│  ─────────────────────────────────────────────────────────────────────────── │
│  BK00001              | LYL000001                | LID_MATCH | 1.0           │
│  BK00002              | BK00003                  | EMAIL_DOB | 0.95          │
│  (2,652 edges)                                                               │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                       SP_UPDATE_CLUSTERS                                      │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ Connected Components Algorithm (Union-Find via recursive CTE):         │  │
│  │                                                                        │  │
│  │ 1. Get all edges from IDR_CORE_MATCH_RESULTS                                    │  │
│  │ 2. Build connected components:                                         │  │
│  │    - Seed: each unique record_id as its own component                  │  │
│  │    - Iterate: propagate minimum component_id across edges              │  │
│  │    - Result: groups of connected records                               │  │
│  │                                                                        │  │
│  │ 3. Compare with existing clusters:                                     │  │
│  │    - CREATE: new component → new cluster                               │  │
│  │    - UPDATE: existing cluster + new members                            │  │
│  │    - MERGE: two clusters now connected → merge into one                │  │
│  │                                                                        │  │
│  │ 4. Log to IDR_CORE_MATCH_LOG (source of truth) and IDR_CORE_CLUSTER_LOG (audit)      │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                           IDR_CORE_CLUSTER                                         │
│  cluster_id | source_record_ids      | status | best_email      | best_name  │
│  ─────────────────────────────────────────────────────────────────────────── │
│  abc-123    | [BK001,BK002,LYL001]   | ACTIVE | john@gmail.com  | John Smith │
│  def-456    | [BK003]                | ACTIVE | jane@yahoo.com  | Jane Doe   │
│  (210 clusters)                                                              │
└──────────────────────────────────────────┬───────────────────────────────────┘
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│              RESOLVED.TRAVELER_PROFILE (Dynamic Table)                        │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ TARGET_LAG = 1 MINUTE                                                  │  │
│  │                                                                        │  │
│  │ Logic:                                                                 │  │
│  │ 1. Join IDR_CORE_CLUSTER → LOYALTY_MEMBER and BOOKING on source_record_ids  │  │
│  │ 2. Apply SOURCE_PRIORITY: LOYALTY (1) > BOOKING (2)                    │  │
│  │ 3. Select best attribute from highest priority source                  │  │
│  │ 4. Compute aggregates: total_bookings, total_flights, lifetime_miles   │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
│                                                                              │
│  traveler_id | full_name   | email          | loyalty_tier | total_bookings │
│  ─────────────────────────────────────────────────────────────────────────── │
│  abc-123     | John Smith  | john@gmail.com | PLATINUM     | 15             │
│  (205 profiles)                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## Matching Rules

Rules are configured in `APP.IDR_MATCHING_RULES` and processed by `SP_RUN_MATCHING`:

| Priority | Rule Name | Match Type | Logic |
|----------|-----------|------------|-------|
| 10 | Loyalty ID Match | DETERMINISTIC | Same LOYALTY_ID |
| 40 | PNR + Name + DOB | DETERMINISTIC | Same PNR AND first_name AND last_name AND dob |
| 60 | Email + Name + DOB | DETERMINISTIC | Same EMAIL AND first_name AND last_name AND dob |
| 70 | Phone + Name + DOB | DETERMINISTIC | Same PHONE AND first_name AND last_name AND dob |
| 80 | Email + Canonical Name | FUZZY_NICKNAME | Same EMAIL, canonical_first_name (BOB=ROBERT), last_name, dob |
| 90 | Phone + Canonical Name | FUZZY_NICKNAME | Same PHONE, canonical_first_name, last_name, dob |
| 110 | Email + Jaro-Winkler | FUZZY_SPELLING | Same EMAIL, JAROWINKLER(first_name) >= 0.85, last_name, dob |
| 120 | Phone + Jaro-Winkler | FUZZY_SPELLING | Same PHONE, JAROWINKLER(first_name) >= 0.85, last_name, dob |
| 200 | Household PNR | HOUSEHOLD | Same PNR (links family members) |

---

## AI Second Pass (Probabilistic Matching)

For cases that deterministic rules miss, an AI-powered second pass evaluates potential matches:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    SP_BUILD_PROFILE_INDEX                                    │
│  Adds blocking tokens to IDR_CORE_CLUSTER for efficient candidate generation:    │
│  - LAST_NAME_SOUNDEX, EMAIL_DOMAIN, PHONE_LAST7, ZIP3                       │
│  - Composite keys: BLOCK_ZIP3_SOUNDEX_FI, BLOCK_DOMAIN_SOUNDEX              │
└──────────────────────────────────────────┬──────────────────────────────────┘
                                           │
                                           ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                   SP_IDENTIFY_AI_CANDIDATES                                  │
│  Uses IDR_ML_AI_BLOCKING_CONFIG to generate candidate pairs:                       │
│  - Self-join IDR_CORE_CLUSTER on composite blocking keys                         │
│  - Exclude already-matched pairs and stoplist values                        │
│  - Output to IDR_ML_AI_CANDIDATE_PAIRS (status = PENDING)                          │
└──────────────────────────────────────────┬──────────────────────────────────┘
                                           │
                                           ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                   SP_AI_EVALUATE_CANDIDATES                                  │
│  Uses Cortex COMPLETE (claude-4-sonnet) with structured prompt:           │
│                                                                             │
│  Thresholds (from IDR_ML_AI_EVALUATION_CONFIG):                                    │
│  - score >= 0.95 → MATCH (auto-merge)                                       │
│  - score >= 0.60 → REVIEW (human review)                                    │
│  - score <  0.60 → NO_MATCH (reject)                                        │
└──────────────────────────────────────────┬──────────────────────────────────┘
                                           │
                                           ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                     SP_PREPARE_AI_MERGE                                      │
│  For approved matches (user confirms or auto-merge):                        │
│  - Insert edge into IDR_CORE_MATCH_RESULTS with AI metadata                          │
│  - Trigger SP_UPDATE_CLUSTERS to merge the clusters                         │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Orchestration

### Task-based Automation

```sql
CREATE TASK IDR_INCREMENTAL_TASK
  WAREHOUSE = IDR_DEMO_WH
  SCHEDULE = '1 MINUTE'
  WHEN SYSTEM$STREAM_HAS_DATA('LOYALTY_MEMBER_STREAM')
    OR SYSTEM$STREAM_HAS_DATA('BOOKING_STREAM')
AS
  CALL SP_RUN_IDR_PIPELINE();
```

### Pipeline Orchestrator (SP_RUN_IDR_PIPELINE)

```javascript
// Pseudo-code
function SP_RUN_IDR_PIPELINE() {
  1. CALL SP_EXTRACT_IDENTIFIERS()     // Extract from streams
  2. CALL SP_RUN_MATCHING()            // Generate match edges
  3. CALL SP_UPDATE_CLUSTERS()         // Build/merge clusters
  4. CALL SP_BUILD_PROFILE_INDEX()     // Compute blocking tokens
  5. Log metrics to IDR_CORE_EVENT_LOG
}
```

---

## Key Tables Summary

| Table | Schema | Purpose |
|-------|--------|---------|
| LOYALTY_MEMBER | RAW_DATA | Source: loyalty program members |
| BOOKING | RAW_DATA | Source: flight bookings |
| TRAVELER_IDENTIFIERS | STAGING | Normalized identifiers (EMAIL, PHONE, LID, PNR) |
| IDR_CORE_MATCH_RESULTS | STAGING | Pairwise match edges from rules |
| IDR_CORE_CLUSTER | STAGING | Resolved clusters with source_record_ids |
| IDR_CORE_MATCH_LOG | STAGING | Match decision audit log (source of truth) |
| IDR_CORE_CLUSTER_LOG | STAGING | Cluster change history |
| IDR_CORE_NICKNAME_MAP | STAGING | Nickname→canonical mapping |
| IDR_ML_AI_CANDIDATE_PAIRS | STAGING | AI second pass candidates |
| TRAVELER_PROFILE | RESOLVED | Golden record (Dynamic Table) |
| IDR_MATCHING_RULES | APP | Matching rule configuration |

---

## Stored Procedures Summary

| Procedure | Purpose |
|-----------|---------|
| SP_STANDARDIZE_DATA | Tag-driven data standardization (Step 0) |
| SP_EXTRACT_IDENTIFIERS | Stream-based identifier extraction and normalization |
| SP_RUN_MATCHING | Rule-based pairwise matching |
| SP_UPDATE_CLUSTERS | Union-Find connected components clustering |
| SP_BUILD_PROFILE_INDEX | Compute blocking tokens for AI candidates |
| SP_RUN_IDR_PIPELINE | Main orchestrator |
| SP_IDENTIFY_AI_CANDIDATES | Generate AI candidate pairs via blocking |
| SP_AI_EVALUATE_CANDIDATES | Cortex AI scoring |
| SP_PREPARE_AI_MERGE | Insert approved AI matches |
| SP_RESET_IDR_DEMO | Full reset utility |

---

## File Locations

```
/Users/punshah/projects/idr_demo/
├── sql/
│   ├── procedures/           # Stored procedure definitions
│   │   ├── 01_sp_extract_identifiers.sql
│   │   ├── 02_sp_run_matching.sql
│   │   ├── 03_sp_run_matching_incremental.sql
│   │   ├── 04_sp_update_clusters.sql
│   │   ├── 05_sp_create_golden_records.sql
│   │   └── 06_sp_run_idr_pipeline.sql
│   ├── ddl.backup/           # Table/view DDL backups
│   └── deploy/               # Deployment scripts
├── backend/                  # FastAPI backend
│   └── main.py
├── use-cases/travel_360/frontend/  # Travel 360 React frontend
└── data/                     # Sample data files
```
