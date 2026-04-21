# IDR Target State Architecture

This document describes the target state architecture for the Identity Resolution (IDR) system, based on the design decisions captured in `idr_considerations.md`.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                                  TARGET STATE ARCHITECTURE                               │
└─────────────────────────────────────────────────────────────────────────────────────────┘

                                    ┌─────────────────┐
                                    │   MANUAL        │
                                    │   OVERRIDES     │
                                    │   (UI/API)      │
                                    └────────┬────────┘
                                             │
                                             ▼
┌──────────────────┐    ┌──────────────────────────────────────┐    ┌──────────────────┐
│                  │    │            STAGING LAYER              │    │                  │
│   SOURCE LAYER   │    │                                       │    │  RESOLVED LAYER  │
│   (RAW_DATA)     │    │  ┌─────────────┐  ┌───────────────┐  │    │                  │
│                  │    │  │ TRAVELER_   │  │  IDR_MATCH_   │  │    │  ┌────────────┐  │
│ ┌──────────────┐ │    │  │ IDENTIFIERS │  │  LOG          │  │    │  │ TRAVELER_  │  │
│ │LOYALTY_MEMBER│─┼─S──│─▶│ (base table)│  │ (append-only) │  │    │  │ PROFILE    │  │
│ └──────────────┘ │ T  │  └──────┬──────┘  └───────┬───────┘  │    │  │ (DT)       │  │
│                  │ R  │         │                  │          │    │  └─────▲──────┘  │
│ ┌──────────────┐ │ E  │         ▼                  ▼          │    │        │         │
│ │   BOOKING    │─┼─A──│─▶┌─────────────┐  ┌───────────────┐  │    │  ┌─────┴──────┐  │
│ └──────────────┘ │ M  │  │ IDR_CORE_CLUSTER │  │ MANUAL_       │  │    │  │ CLUSTER_   │  │
│                  │ S  │  │ (current)   │  │ OVERRIDE      │  │    │  │ HISTORY    │  │
│ ┌──────────────┐ │    │  │             │  │               │  │    │  └────────────┘  │
│ │   FLIGHT     │ │    │  │ identifier_ │  └───────────────┘  │    │                  │
│ └──────────────┘ │    │  │ ids[] +     │                     │    │                  │
│                  │    │  │ match_ids[] │  ┌───────────────┐  │    │                  │
│ ┌──────────────┐ │    │  └─────────────┘  │  SOURCE_      │  │    │                  │
│ │ [FUTURE SRC] │ │    │                    │  PRIORITY     │  │    │                  │
│ └──────────────┘ │    │                    │  (config)     │  │    │                  │
│                  │    │                    └───────────────┘  │    │                  │
└──────────────────┘    └──────────────────────────────────────┘    └──────────────────┘
                                             │
                                             ▼
                                    ┌─────────────────┐
                                    │  TASK:          │
                                    │  SP_IDR_        │
                                    │  INCREMENTAL_   │
                                    │  BATCH          │
                                    │  (every 1 min)  │
                                    └─────────────────┘
```

---

## Processing Flow

### Stream-Based Change Detection

Multiple streams feed a single unified task:

```
┌──────────────────┐     ┌──────────────────┐
│ LOYALTY_MEMBER   │     │    BOOKING       │
│    STREAM        │     │    STREAM        │
└────────┬─────────┘     └────────┬─────────┘
         │                        │
         └────────────┬───────────┘
                      │
                      ▼
         ┌────────────────────────┐
         │   UNIFIED_BATCH_TABLE  │
         │   (temp staging)       │
         └────────────┬───────────┘
                      │
                      ▼
         ┌────────────────────────┐
         │  SP_IDR_INCREMENTAL_   │
         │  BATCH                 │
         │                        │
         │  1. Extract identifiers│
         │  2. Run matching       │
         │  3. Build clusters     │
         │  4. Update history     │
         └────────────────────────┘
```

### Task Scheduling Behavior

- **Schedule**: Every 1 minute
- **Trigger**: `WHEN SYSTEM$STREAM_HAS_DATA('stream1') OR SYSTEM$STREAM_HAS_DATA('stream2')`
- **Execution**: Single instance (ALLOW_OVERLAPPING_EXECUTION = FALSE)
- **Accumulation**: Records accumulate in streams between task runs
- **Batch Processing**: All accumulated records processed together (no race conditions)

---

## Data Model (7 Tables)

### Schema Overview

| Schema | Purpose | Tables |
|--------|---------|--------|
| `RAW_DATA` | Source system data (as-is) | LOYALTY_MEMBER, BOOKING, FLIGHT |
| `STAGING` | IDR processing tables | TRAVELER_IDENTIFIERS, IDR_CORE_MATCH_LOG, IDR_CORE_CLUSTER, MANUAL_OVERRIDE, SOURCE_PRIORITY |
| `RESOLVED` | Golden records + history | TRAVELER_PROFILE (DT), CLUSTER_HISTORY |

---

### 1. STAGING.TRAVELER_IDENTIFIERS

Extracted identifiers with context attributes. Supports incremental updates via soft deletes.

```sql
CREATE TABLE STAGING.TRAVELER_IDENTIFIERS (
    identifier_id           VARCHAR NOT NULL PRIMARY KEY,
    
    identifier_type         VARCHAR NOT NULL,  -- EMAIL, PHONE, LOYALTY_ID, PASSPORT, NAME, etc.
    identifier_value        VARCHAR NOT NULL,
    identifier_value_normalized VARCHAR NOT NULL,
    
    source_system           VARCHAR NOT NULL,  -- LOYALTY_MEMBER, BOOKING
    source_id               VARCHAR NOT NULL,  -- Original PK (loyalty_id, booking_id)
    
    first_name              VARCHAR,
    last_name               VARCHAR,
    date_of_birth           DATE,
    gender                  VARCHAR,
    
    is_active               BOOLEAN DEFAULT TRUE,
    extracted_at            TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);
```

**Key Points:**
- `identifier_type` includes: EMAIL, PHONE, LOYALTY_ID, PASSPORT, NAME, etc.
- Name/DOB/Gender are **context attributes** (not identifier types) used for matching
- `source_id` links back to original record PK for metrics derivation

---

### 2. STAGING.IDR_CORE_MATCH_LOG

Append-only log of all match decisions. Never truncated.

```sql
CREATE TABLE STAGING.IDR_CORE_MATCH_LOG (
    match_id                VARCHAR NOT NULL PRIMARY KEY,
    
    identifier_id_1         VARCHAR NOT NULL,
    identifier_id_2         VARCHAR NOT NULL,
    
    match_type              VARCHAR NOT NULL,  -- DETERMINISTIC, FUZZY, HOUSEHOLD
    match_rule              VARCHAR NOT NULL,  -- R1_LOYALTY_ID, R2_PASSPORT, etc.
    match_score             FLOAT NOT NULL,
    match_details           VARIANT,
    
    decision                VARCHAR NOT NULL,  -- MATCHED, REJECTED, PENDING_REVIEW
    decision_reason         VARCHAR,
    
    is_manual_override      BOOLEAN DEFAULT FALSE,
    override_id             VARCHAR,           -- FK to MANUAL_OVERRIDE
    
    is_current              BOOLEAN DEFAULT TRUE,
    superseded_by           VARCHAR,
    superseded_at           TIMESTAMP_NTZ,
    
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);
```

**Key Points:**
- `is_current` flag supports versioning (new evidence supersedes old decisions)
- `match_rule` tracks which rule matched (R1-R13)
- Gender used as **conflict detector** (blocks match if different), not tie-breaker

---

### 3. STAGING.IDR_CORE_CLUSTER

Current cluster state with arrays for identifiers AND matches.

```sql
CREATE TABLE STAGING.IDR_CORE_CLUSTER (
    cluster_id              VARCHAR NOT NULL PRIMARY KEY,
    
    identifier_ids          ARRAY NOT NULL,    -- References TRAVELER_IDENTIFIERS.identifier_id
    match_ids               ARRAY NOT NULL,    -- References IDR_CORE_MATCH_LOG.match_id
    
    is_active               BOOLEAN DEFAULT TRUE,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    updated_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP()
);
```

**Key Points:**
- `identifier_ids[]` - All identifiers belonging to this cluster
- `match_ids[]` - All matches that formed/expanded this cluster (for audit trail)
- One cluster per person (Union-Find result)
- To get source PKs (booking_id, etc.): join through TRAVELER_IDENTIFIERS.source_id

---

### 4. RESOLVED.CLUSTER_HISTORY

Full lineage of all cluster changes (append-only).

```sql
CREATE TABLE RESOLVED.CLUSTER_HISTORY (
    history_id              VARCHAR NOT NULL PRIMARY KEY,
    
    cluster_id              VARCHAR NOT NULL,
    version                 INTEGER NOT NULL,
    
    identifier_ids          ARRAY NOT NULL,
    match_ids               ARRAY NOT NULL,
    
    change_type             VARCHAR NOT NULL,  -- CREATED, IDENTIFIER_ADDED, MERGE, SPLIT
    change_reason           VARCHAR,
    change_details          VARIANT,
    
    parent_cluster_id       VARCHAR,           -- For SPLIT: original cluster
    merged_from_cluster_id  VARCHAR,           -- For MERGE: absorbed cluster
    
    valid_from              TIMESTAMP_NTZ NOT NULL,
    valid_to                TIMESTAMP_NTZ,     -- NULL = current version
    
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    
    UNIQUE (cluster_id, version)
);
```

---

### 5. STAGING.MANUAL_OVERRIDE

Analyst decisions that affect IDR processing.

```sql
CREATE TABLE STAGING.MANUAL_OVERRIDE (
    override_id             VARCHAR NOT NULL PRIMARY KEY,
    
    override_type           VARCHAR NOT NULL,  -- APPROVE, REJECT, FORCE_LINK, FORCE_SPLIT
    
    match_id                VARCHAR,           -- For APPROVE, REJECT
    identifier_id_1         VARCHAR,           -- For FORCE_LINK
    identifier_id_2         VARCHAR,           -- For FORCE_LINK
    cluster_id              VARCHAR,           -- For FORCE_SPLIT
    split_identifier_ids    ARRAY,             -- Identifiers to split off
    
    reason                  VARCHAR NOT NULL,
    created_by              VARCHAR NOT NULL,
    created_at              TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    
    status                  VARCHAR DEFAULT 'ACTIVE'  -- ACTIVE, SUPERSEDED
);
```

---

### 6. STAGING.SOURCE_PRIORITY

Configuration table for source system ranking.

```sql
CREATE TABLE STAGING.SOURCE_PRIORITY (
    source_system           VARCHAR NOT NULL PRIMARY KEY,
    priority                INTEGER NOT NULL,  -- Lower = higher priority
    description             VARCHAR
);

-- Initial Data
INSERT INTO STAGING.SOURCE_PRIORITY VALUES
('LOYALTY_MEMBER', 1, 'Customer-verified, account-based'),
('BOOKING', 2, 'Transaction data, may have agent entry');
```

---

### 7. RESOLVED.TRAVELER_PROFILE (Dynamic Table)

Golden record - automatically refreshed from cluster data.

```sql
CREATE OR REPLACE DYNAMIC TABLE RESOLVED.TRAVELER_PROFILE
    TARGET_LAG = '1 minute'
    WAREHOUSE = IDR_DEMO_WH
AS
WITH cluster_identifiers AS (
    SELECT 
        c.cluster_id,
        ti.identifier_id,
        ti.source_system,
        ti.source_id,
        ti.identifier_type,
        ti.identifier_value,
        ti.first_name,
        ti.last_name,
        ti.date_of_birth,
        ti.gender,
        ti.extracted_at,
        sp.priority
    FROM STAGING.IDR_CORE_CLUSTER c,
         LATERAL FLATTEN(c.identifier_ids) f
    JOIN STAGING.TRAVELER_IDENTIFIERS ti 
      ON f.value = ti.identifier_id AND ti.is_active = TRUE
    JOIN STAGING.SOURCE_PRIORITY sp 
      ON ti.source_system = sp.source_system
    WHERE c.is_active = TRUE
),

best_source AS (
    SELECT cluster_id, MIN(priority) as best_priority
    FROM cluster_identifiers
    GROUP BY cluster_id
),

profile_attrs AS (
    SELECT 
        ci.cluster_id,
        ci.first_name,
        ci.last_name,
        ci.date_of_birth,
        ci.gender,
        ci.source_system as primary_source,
        ROW_NUMBER() OVER (PARTITION BY ci.cluster_id ORDER BY ci.extracted_at DESC) as rn
    FROM cluster_identifiers ci
    JOIN best_source bs 
      ON ci.cluster_id = bs.cluster_id AND ci.priority = bs.best_priority
),

contact_info AS (
    SELECT 
        cluster_id,
        MAX(CASE WHEN identifier_type = 'EMAIL' THEN identifier_value END) as primary_email,
        MAX(CASE WHEN identifier_type = 'PHONE' THEN identifier_value END) as primary_phone,
        MAX(CASE WHEN identifier_type = 'LOYALTY_ID' THEN identifier_value END) as loyalty_id
    FROM cluster_identifiers
    GROUP BY cluster_id
),

booking_counts AS (
    SELECT 
        cluster_id,
        COUNT(DISTINCT source_id) as total_bookings
    FROM cluster_identifiers
    WHERE source_system = 'BOOKING'
    GROUP BY cluster_id
)

SELECT 
    pa.cluster_id as traveler_id,
    pa.first_name,
    pa.last_name,
    pa.date_of_birth,
    pa.gender,
    ci.primary_email,
    ci.primary_phone,
    ci.loyalty_id,
    COALESCE(bc.total_bookings, 0) as total_bookings,
    pa.primary_source,
    CURRENT_TIMESTAMP() as last_updated
FROM profile_attrs pa
JOIN contact_info ci ON pa.cluster_id = ci.cluster_id
LEFT JOIN booking_counts bc ON pa.cluster_id = bc.cluster_id
WHERE pa.rn = 1;
```

**How `total_bookings` is derived:**
```
IDR_CORE_CLUSTER.identifier_ids[]
    ↓ (flatten + join)
TRAVELER_IDENTIFIERS (filter: source_system = 'BOOKING')
    ↓ (count distinct)
source_id = booking_id → total_bookings
```

---

## Cluster Lifecycle Operations

### 1. CREATED - New Cluster

When new identifiers don't match any existing cluster.

```
Before:
┌─────────────────────────────────────────┐
│           IDR_CORE_CLUSTER (empty)           │
└─────────────────────────────────────────┘

New booking: John Smith, john@email.com

After:
┌─────────────────────────────────────────┐
│  cluster_id: CLU001                     │
│  identifier_ids: [ID001, ID002]         │
│  match_ids: [M001]                      │
│  is_active: TRUE                        │
└─────────────────────────────────────────┘

CLUSTER_HISTORY:
  cluster_id: CLU001, version: 1
  change_type: CREATED
  identifier_ids: [ID001, ID002]
```

---

### 2. IDENTIFIER_ADDED - Expand Cluster

New identifier matches existing cluster.

```
Before:
┌─────────────────────────────────────────┐
│  CLU001: [ID001, ID002]                 │
│  match_ids: [M001]                      │
└─────────────────────────────────────────┘

New booking matches by email (john@email.com)

After:
┌─────────────────────────────────────────┐
│  CLU001: [ID001, ID002, ID003, ID004]   │
│  match_ids: [M001, M002]                │
└─────────────────────────────────────────┘

CLUSTER_HISTORY:
  cluster_id: CLU001, version: 2
  change_type: IDENTIFIER_ADDED
  change_details: {added: [ID003, ID004], match_id: M002}
```

---

### 3. MERGE - Combine Clusters

Two separate clusters discovered to be same person. **Oldest cluster survives.**

```
Before:
┌──────────────────┐    ┌──────────────────┐
│  CLU001 (older)  │    │  CLU002 (newer)  │
│  [ID001, ID002]  │    │  [ID005, ID006]  │
│  match_ids: [M1] │    │  match_ids: [M2] │
└──────────────────┘    └──────────────────┘

Match found: ID002 ↔ ID005 (same passport)

After:
┌──────────────────────────────────────────┐
│  CLU001 (ACTIVE)                         │
│  [ID001, ID002, ID005, ID006]            │
│  match_ids: [M1, M2, M3]                 │
└──────────────────────────────────────────┘

┌──────────────────────────────────────────┐
│  CLU002 (is_active: FALSE)               │
│  merged_into → CLU001                    │
└──────────────────────────────────────────┘

CLUSTER_HISTORY:
  - CLU001, v2: change_type=MERGE, merged_from=CLU002
  - CLU002, v2: change_type=MERGE, valid_to=NOW
```

---

### 4. SPLIT - Manual Override Separation

Analyst determines cluster contains two different people.

```
Before:
┌──────────────────────────────────────────┐
│  CLU001                                  │
│  [ID001, ID002, ID003]                   │
│  match_ids: [M1, M2]                     │
└──────────────────────────────────────────┘

Analyst: "ID003 is a different person"
MANUAL_OVERRIDE: {type: FORCE_SPLIT, split_ids: [ID003]}

After:
┌──────────────────┐    ┌──────────────────┐
│  CLU001          │    │  CLU003 (new)    │
│  [ID001, ID002]  │    │  [ID003]         │
│  match_ids: [M1] │    │  match_ids: []   │
└──────────────────┘    └──────────────────┘

CLUSTER_HISTORY:
  - CLU001, v2: change_type=SPLIT, removed=[ID003]
  - CLU003, v1: change_type=SPLIT, parent=CLU001

IDR_CORE_MATCH_LOG:
  - M2: is_current=FALSE, superseded_by=manual override
```

---

## Matching Logic

### How Matching Works

```
TRAVELER_IDENTIFIERS (self-join):

ID001 (LOYALTY, john@email.com)  ←──┐
ID002 (LOYALTY, 555-1234)           │ Same source, same cluster
ID003 (BOOKING, john@email.com) ←───┼── EMAIL MATCH (R5) → M001
ID004 (BOOKING, 555-1234)       ←───┴── PHONE MATCH (R6) → M002

Condition: a.identifier_id < b.identifier_id
  - Avoids duplicate pairs (A↔B and B↔A)
  - Ensures deterministic pair ordering
```

### Current Matching Rules (R1-R13)

| Rule | Type | Match Criteria |
|------|------|----------------|
| R1 | DETERMINISTIC | Same LOYALTY_ID |
| R2 | DETERMINISTIC | Same PASSPORT |
| R3 | DETERMINISTIC | Same KNOWN_TRAVELER_NUMBER |
| R4 | DETERMINISTIC | Same REDRESS_NUMBER |
| R5 | DETERMINISTIC | Same normalized EMAIL |
| R6 | DETERMINISTIC | Same normalized PHONE |
| R7 | COMPOSITE | Email + DOB match |
| R8 | COMPOSITE | Phone + DOB match |
| R9 | FUZZY | Name (Jaro-Winkler ≥ 0.92) + DOB |
| R10 | FUZZY | Nickname resolution + DOB |
| R11-R13 | FUZZY | Various composite matches |

**Gender as Conflict Detector**: If `gender_a != gender_b`, match is blocked (not used as tie-breaker).

---

## Task Orchestration

```sql
CREATE OR REPLACE TASK STAGING.IDR_INCREMENTAL_TASK
    WAREHOUSE = IDR_DEMO_WH
    SCHEDULE = '1 MINUTE'
    ALLOW_OVERLAPPING_EXECUTION = FALSE
WHEN
    SYSTEM$STREAM_HAS_DATA('STAGING.LOYALTY_MEMBER_STREAM')
    OR SYSTEM$STREAM_HAS_DATA('STAGING.BOOKING_STREAM')
AS
CALL STAGING.SP_IDR_INCREMENTAL_BATCH();

ALTER TASK STAGING.IDR_INCREMENTAL_TASK RESUME;
```

### SP_IDR_INCREMENTAL_BATCH Pseudo-Logic

```sql
BEGIN TRANSACTION;

-- 1. Consume all streams into unified batch table
INSERT INTO BATCH_STAGING SELECT * FROM LOYALTY_MEMBER_STREAM;
INSERT INTO BATCH_STAGING SELECT * FROM BOOKING_STREAM;

-- 2. Extract identifiers (MERGE pattern)
MERGE INTO TRAVELER_IDENTIFIERS ...;

-- 3. Run matching on new/changed identifiers
INSERT INTO IDR_CORE_MATCH_LOG ...;

-- 4. Build/update clusters (Union-Find)
-- Handle: CREATE, IDENTIFIER_ADDED, MERGE
UPDATE IDR_CORE_CLUSTER ...;

-- 5. Record history
INSERT INTO CLUSTER_HISTORY ...;

COMMIT;
END;
```

---

## Future Considerations

### Data Retention & Cleanup Strategy

> **TODO**: Define cleanup strategy for TRAVELER_IDENTIFIERS as records accumulate over time with soft deletes.

Options to evaluate:
- Archive records older than X months where `is_active = FALSE`
- Partition by date for efficient pruning
- Separate hot/cold storage tiers

---

## Migration Plan

### Phase 1: Schema Changes (Non-Breaking)
1. Add new columns to existing tables (`is_active`, `is_current`, `match_ids`)
2. Create new tables (MANUAL_OVERRIDE, SOURCE_PRIORITY, CLUSTER_HISTORY)
3. Create streams on source tables

### Phase 2: Procedure Updates
1. Create incremental SP_IDR_INCREMENTAL_BATCH
2. Test with sample data
3. Run parallel with existing batch process

### Phase 3: Cutover
1. Run final batch to ensure data consistency
2. Switch to incremental task
3. Disable old batch procedures
4. Create Dynamic Table for TRAVELER_PROFILE

### Phase 4: Cleanup
1. Remove deprecated procedures
2. Update UI to use new schema

---

## Next Steps

1. [x] Review and align on target architecture
2. [ ] Create migration scripts
3. [ ] Implement Phase 1 schema changes
4. [ ] Develop SP_IDR_INCREMENTAL_BATCH
5. [ ] Create Dynamic Table
6. [ ] Test end-to-end
7. [ ] Execute migration
