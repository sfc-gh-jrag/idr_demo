# IDR Data Model

## Entity Relationship Diagram

```mermaid
erDiagram
    %% ==================== BRONZE SCHEMA (Raw Data) ====================
    BRONZE_CUSTOMER_BASE["CUSTOMER_BASE"] {
        varchar LOYALTY_ID PK
        varchar EMAIL
        varchar PHONE
        varchar FIRST_NAME
        varchar LAST_NAME
        date DATE_OF_BIRTH
        varchar GENDER
        varchar CITY
        varchar STATE
        varchar POSTAL_CODE
        varchar TIER
        number LIFETIME_MILES
    }

    BRONZE_BOOKING["BOOKING"] {
        varchar BOOKING_ID PK
        varchar PNR
        varchar BOOKING_EMAIL
        varchar BOOKING_PHONE
        varchar LOYALTY_ID FK
        varchar PASSENGER_FIRST_NAME
        varchar PASSENGER_LAST_NAME
        date PASSENGER_DOB
        varchar FLIGHT_ID FK
        varchar BOOKING_STATUS
        number TOTAL_AMOUNT
    }

    %% ==================== SILVER SCHEMA (Standardization Config) ====================
    IDR_CORE_STANDARDIZATION_RULES {
        varchar SEMANTIC_CATEGORY PK
        varchar SQL_EXPRESSION
        varchar DESCRIPTION
        boolean IS_ACTIVE
    }

    IDR_CORE_NICKNAME_MAP {
        varchar NICKNAME PK
        varchar CANONICAL_NAME
    }

    %% ==================== SILVER SCHEMA (Standardized Data) ====================
    STD_BOOKING {
        varchar BOOKING_ID PK
        varchar BOOKING_EMAIL_STD
        varchar PASSENGER_FIRST_NAME_STD
        varchar PASSENGER_FIRST_NAME_CANONICAL
        varchar PASSENGER_LAST_NAME_STD
        varchar PASSENGER_LAST_NAME_CANONICAL
        varchar BOOKING_PHONE_STD
        varchar PASSENGER_DOB_STD
        varchar STD_BATCH_ID
    }

    STD_CUSTOMER_BASE {
        varchar LOYALTY_ID PK
        varchar EMAIL_STD
        varchar FIRST_NAME_STD
        varchar FIRST_NAME_CANONICAL
        varchar LAST_NAME_STD
        varchar LAST_NAME_CANONICAL
        varchar PHONE_STD
        varchar DATE_OF_BIRTH_STD
        varchar STD_BATCH_ID
    }

    %% ==================== SILVER SCHEMA (ID Graph) ====================
    IDR_CORE_ENTITY_IDENTIFIERS {
        varchar IDENTIFIER_ID PK
        varchar IDENTIFIER_TYPE
        varchar IDENTIFIER_VALUE
        varchar IDENTIFIER_VALUE_NORMALIZED
        boolean IS_ACTIVE
        timestamp CREATED_AT
        timestamp UPDATED_AT
    }

    IDR_CORE_IDENTIFIER_LINK {
        varchar LINK_ID PK
        varchar SOURCE_RECORD_ID FK
        varchar SOURCE_TYPE
        varchar IDENTIFIER_ID FK
        boolean IS_ACTIVE
        timestamp CREATED_AT
    }

    IDR_CORE_MATCH_RESULTS {
        varchar NEW_SOURCE_RECORD_ID FK
        varchar MATCHED_SOURCE_RECORD_ID FK
        varchar RULE_NAME FK
        float MATCH_SCORE
        varchar IDENTIFIER_1
        varchar IDENTIFIER_2
        boolean IS_ACTIVE
    }

    IDR_CORE_CLUSTER {
        varchar CLUSTER_ID PK
        varchar MATCH_ID FK
        variant SOURCE_RECORD_IDS
        variant IDENTIFIER_IDS
        varchar STATUS
        varchar MERGED_INTO FK
        timestamp CREATED_AT
        timestamp UPDATED_AT
        varchar BEST_EMAIL
        varchar BEST_PHONE
        varchar BEST_FIRST_NAME
        varchar BEST_LAST_NAME
        date BEST_DOB
        varchar BEST_CITY
        varchar BEST_ZIP
        varchar BLOCK_DOMAIN_SOUNDEX
        varchar BLOCK_PHONE7_SOUNDEX
        varchar BLOCK_ZIP3_SOUNDEX_FI
        varchar BLOCK_DOB_MMDD_SOUNDEX
        varchar BLOCK_EMAIL_LOCAL_DOB_YYMM
    }

    IDR_CORE_MATCH_LOG {
        varchar MATCH_ID PK
        array SOURCE_RECORD_IDS
        varchar DECISION
        boolean IS_CURRENT
        varchar SUPERSEDED_BY FK
        variant MATCH_DETAILS
        timestamp CREATED_AT
    }

    IDR_CORE_CLUSTER_LOG {
        varchar LOG_ID PK
        varchar CLUSTER_ID FK
        varchar EVENT_TYPE
        variant SOURCE_RECORD_IDS
        variant PREVIOUS_SOURCE_RECORD_IDS
        varchar MATCH_ID FK
        variant MERGED_FROM_CLUSTERS
        variant EVENT_DETAILS
        timestamp CREATED_AT
    }

    %% ==================== SILVER SCHEMA (Logging) ====================
    SP_EVENT_LOG {
        timestamp TIMESTAMP
        varchar VALUE
    }

    IDR_CORE_EVENT_LOG {
        varchar EVENT_ID PK
        varchar EVENT_TYPE
        variant EVENT_DETAILS
    }

    %% ==================== APP SCHEMA ====================
    IDR_MATCHING_RULES {
        varchar RULE_ID PK
        varchar RULE_NAME
        number RULE_PRIORITY
        varchar MATCH_TYPE
        float FUZZY_THRESHOLD
        boolean IS_ACTIVE
    }

    SOURCE_PRIORITY {
        varchar SOURCE_SYSTEM PK
        number PRIORITY
    }

    %% ==================== GOLD SCHEMA ====================
    TRAVELER_PROFILE {
        varchar TRAVELER_ID PK
        varchar FULL_NAME
        date DATE_OF_BIRTH
        varchar PRIMARY_EMAIL
        varchar PRIMARY_PHONE
        varchar PRIMARY_LOYALTY_ID
        varchar LOYALTY_TIER
        float CONFIDENCE_SCORE
    }

    %% ==================== RELATIONSHIPS (ordered for clean rendering) ====================
    %% Bronze to Silver standardization
    BRONZE_CUSTOMER_BASE ||--|| STD_CUSTOMER_BASE : "standardizes"
    BRONZE_BOOKING ||--|| STD_BOOKING : "standardizes"
    
    %% Standardization config (used during SP_STANDARDIZE_DATA)
    IDR_CORE_STANDARDIZATION_RULES ||..o{ STD_BOOKING : "transforms"
    IDR_CORE_STANDARDIZATION_RULES ||..o{ STD_CUSTOMER_BASE : "transforms"
                  IDR_CORE_NICKNAME_MAP ||..o{ STD_BOOKING : "canonical"
    IDR_CORE_NICKNAME_MAP ||..o{ STD_CUSTOMER_BASE : "canonical"
    
    %% Silver ID Graph flow
    STD_BOOKING ||--o{ IDR_CORE_IDENTIFIER_LINK : "extracts"
    STD_CUSTOMER_BASE ||--o{ IDR_CORE_IDENTIFIER_LINK : "extracts"
    IDR_CORE_IDENTIFIER_LINK }o--|| IDR_CORE_ENTITY_IDENTIFIERS : "references"
    
    IDR_CORE_ENTITY_IDENTIFIERS ||--o{ IDR_CORE_MATCH_RESULTS : "matches"
    IDR_MATCHING_RULES ||--o{ IDR_CORE_MATCH_RESULTS : "rules"
    
    IDR_CORE_MATCH_RESULTS }o--|| IDR_CORE_CLUSTER : "clusters"
    IDR_CORE_CLUSTER ||--|| IDR_CORE_MATCH_LOG : "audit"
    IDR_CORE_CLUSTER ||--o{ IDR_CORE_CLUSTER_LOG : "events"
    IDR_CORE_CLUSTER ||--o| IDR_CORE_CLUSTER : "merges"
    
    %% Gold output
    IDR_CORE_CLUSTER ||--|| TRAVELER_PROFILE : "resolves"
    SOURCE_PRIORITY ||..o{ TRAVELER_PROFILE : "priority"
```

## Schema Organization

| Schema | Tables | Purpose |
|--------|--------|---------|
| **BRONZE** | CUSTOMER_BASE, BOOKING | Source tables with CDC streams |
| **SILVER** | STD_BOOKING, STD_CUSTOMER_BASE, IDR_CORE_STANDARDIZATION_RULES, IDR_CORE_NICKNAME_MAP, IDR_CORE_ENTITY_IDENTIFIERS, IDR_CORE_IDENTIFIER_LINK, IDR_CORE_MATCH_RESULTS, IDR_CORE_CLUSTER, IDR_CORE_MATCH_LOG, IDR_CORE_CLUSTER_LOG, IDR_CORE_EVENT_LOG, SP_EVENT_LOG | Standardized data & ID Graph processing |
| **APP** | IDR_MATCHING_RULES, SOURCE_PRIORITY | Configuration |
| **GOLD** | TRAVELER_PROFILE | Final unified profiles (Dynamic Table) |

## Data Flow

```
┌─────────────────┐     ┌─────────────────┐
│  CUSTOMER_BASE  │     │     BOOKING     │      BRONZE (Raw)
└────────┬────────┘     └────────┬────────┘
         │ stream               │ stream
         ▼                      ▼
┌─────────────────┐     ┌─────────────────┐
│STD_CUSTOMER_BASE│     │   STD_BOOKING   │      SILVER (Standardized)
└────────┬────────┘     └────────┬────────┘
         │                      │
         │  IDR_CORE_STANDARDIZATION_RULES (tag-driven)
         │  IDR_CORE_NICKNAME_MAP (canonical names)
         │                      │
         └───────────┬──────────┘
                     ▼
         ┌───────────────────────┐
         │  IDR_CORE_ENTITY_IDENTIFIERS   │               SILVER (Identifiers)
         │    IDR_CORE_IDENTIFIER_LINK    │               SILVER (Links)
         └───────────┬───────────┘
                     │
    IDR_MATCHING_RULES                           APP (Config)
            │        │
            ▼        ▼
         ┌───────────────────────┐
         │    IDR_CORE_MATCH_RESULTS      │               SILVER (Edges)
         └───────────┬───────────┘
                     │
         ┌───────────┴───────────┐
         ▼                       ▼
┌─────────────────┐     ┌─────────────────┐
│   IDR_CORE_CLUSTER   │◄───►│  IDR_CORE_MATCH_LOG  │      SILVER (Clusters)
└────────┬────────┘     └─────────────────┘
         │                       │
         │              ┌────────┴────────┐
         │              │   IDR_CORE_CLUSTER_LOG   │      SILVER (Lineage)
         │              └─────────────────┘
         │
         │  SOURCE_PRIORITY (golden record)
         ▼
┌─────────────────────────┐
│    TRAVELER_PROFILE     │                      GOLD (Output)
│    (Dynamic Table)      │
└─────────────────────────┘

Logging: SP_EVENT_LOG (event table), IDR_CORE_EVENT_LOG (custom table)
```

## ID Graph Components

| Component | Table | Description |
|-----------|-------|-------------|
| **Nodes** | IDR_CORE_ENTITY_IDENTIFIERS | Deduplicated identifier values (EMAIL, PHONE, etc.) |
| **Links** | IDR_CORE_IDENTIFIER_LINK | Maps source records to their identifiers |
| **Edges** | IDR_CORE_MATCH_RESULTS | Connections between matching records |
| **Clusters** | IDR_CORE_CLUSTER | Groups of records belonging to same person |
| **Audit** | IDR_CORE_MATCH_LOG | Full match history with MATCH_DETAILS JSON |
| **Lineage** | IDR_CORE_CLUSTER_LOG | Event history tracking CREATED, MERGED events |

## MATCH_DETAILS JSON Structure

The `MATCH_DETAILS` column in `IDR_CORE_MATCH_LOG` stores cluster composition and match rules:

```json
{
  "members": ["BK00001500", "BK00001501", "LYL800000000"],
  "rules": [
    {
      "rule": "Loyalty ID Match",
      "score": 1.0,
      "source_1": "BK00001500",
      "source_2": "BK00001501"
    },
    {
      "rule": "AI_REVIEW_APPROVED",
      "score": 0.85,
      "source_1": "BK00001500",
      "source_2": "LYL800000000",
      "type": "AI_REVIEW",
      "ai_reasoning": "High confidence name and DOB match",
      "reviewer": "cortex-analyst"
    }
  ]
}
```

| Field | Description |
|-------|-------------|
| `members` | Array of all source record IDs in the cluster |
| `rules` | Array of match rules that formed the cluster |
| `rules[].rule` | Name of the matching rule |
| `rules[].score` | Match confidence score (0-1) |
| `rules[].source_1` | First source record ID in the match pair |
| `rules[].source_2` | Second source record ID in the match pair |
| `rules[].type` | (AI only) "AI_REVIEW" for AI-approved matches |
| `rules[].ai_reasoning` | (AI only) Explanation from AI reviewer |
| `rules[].reviewer` | (AI only) AI model that approved the match |

## Standardization Layer

The standardization layer uses **SYSTEM$CLASSIFY** tags and convention-based naming:

| Convention | Pattern | Example |
|------------|---------|---------|
| Source Table | `BRONZE.{TABLE}` | `BRONZE.BOOKING` |
| Target Table | `SILVER.STD_{TABLE}` | `SILVER.STD_BOOKING` |
| Stream | `BRONZE.{TABLE}_STREAM` | `BRONZE.BOOKING_STREAM` |
| STD Column | `{COLUMN}_STD` | `EMAIL_STD` |
| Canonical Column | `{COLUMN}_CANONICAL` | `FIRST_NAME_CANONICAL` |

### IDR_CORE_STANDARDIZATION_RULES
Defines SQL transformations per SEMANTIC_CATEGORY tag:
- `NAME`: Uppercase, trim, remove special chars
- `EMAIL`: Lowercase, trim
- `PHONE_NUMBER`: Digits only
- `DATE_OF_BIRTH`: ISO format
- `POSTAL_CODE`: Uppercase, alphanumeric only

### IDR_CORE_NICKNAME_MAP
Canonical name lookups for NAME columns (e.g., "BILL" → "WILLIAM").

## Table Descriptions

### BRONZE.CUSTOMER_BASE
Loyalty program members with demographic and contact information. Primary key: `LOYALTY_ID`.

### BRONZE.BOOKING
Flight bookings with passenger details, PNR, and loyalty associations. Primary key: `BOOKING_ID`.

### SILVER.STD_BOOKING / STD_CUSTOMER_BASE
Standardized versions of source tables with `*_STD` and `*_CANONICAL` columns for tagged fields. Populated via `SP_STANDARDIZE_DATA` using tag-driven transformations.

### SILVER.IDR_CORE_ENTITY_IDENTIFIERS
Deduplicated identifier values. Each unique (type, normalized_value) pair appears once. Types include EMAIL, PHONE, LOYALTY_ID, NAME_FIRST, NAME_LAST, DOB, etc.

### SILVER.IDR_CORE_IDENTIFIER_LINK
Links source records to deduplicated identifiers. Multiple source records can share the same identifier (e.g., same email across bookings).

### SILVER.IDR_CORE_MATCH_RESULTS
Edge table storing confirmed matches between source records. Contains the rule that triggered the match, the match score, and the specific identifier pair used (`IDENTIFIER_1`, `IDENTIFIER_2`).

### SILVER.IDR_CORE_CLUSTER
Cluster assignments with denormalized "best" values for blocking and profile generation. Contains arrays of all `SOURCE_RECORD_IDS` and `IDENTIFIER_IDS` in each cluster. Includes multiple blocking keys for efficient candidate generation.

### SILVER.IDR_CORE_MATCH_LOG
Audit log with full match details in JSON format (`MATCH_DETAILS`). Tracks cluster merges via `SUPERSEDED_BY` for lineage. The `MATCH_DETAILS` variant contains `members` array and `rules` array with explicit `source_1`/`source_2` record IDs.

### SILVER.IDR_CORE_CLUSTER_LOG
Event log tracking cluster lifecycle events (CREATED, MERGED, SPLIT). Contains `SOURCE_RECORD_IDS`, `PREVIOUS_SOURCE_RECORD_IDS` for diff analysis, `MATCH_ID` reference, and `MERGED_FROM_CLUSTERS` for merge lineage.

### SILVER.SP_EVENT_LOG
Event table for stored procedure logging via `snowflake.log()`. Query with:
```sql
SELECT TIMESTAMP, VALUE AS MESSAGE FROM IDR_DEMO.SILVER.SP_EVENT_LOG ORDER BY TIMESTAMP DESC;
```

### APP.IDR_MATCHING_RULES
Configuration table defining matching rules: priority, match type (deterministic/fuzzy), fields to compare, algorithms, and thresholds.

### APP.SOURCE_PRIORITY
Defines which source system's data takes precedence for golden record creation (lower priority = higher precedence).

### GOLD.TRAVELER_PROFILE
Dynamic table that materializes unified traveler profiles from IDR_CORE_CLUSTER with 1-minute target lag. Uses SOURCE_PRIORITY for golden record selection.
