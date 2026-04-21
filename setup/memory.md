# IDR Setup Guide - Research Notes

Collected findings for building a comprehensive use-case setup guide.
Goal: support both new deployment databases (same travel schema) AND new industry verticals.

---

## 1. Project Structure Overview

```
idr_demo/
├── setup/              <-- THIS FOLDER (new)
├── sql/
│   ├── tables/         -- DDL for SILVER/GOLD tables
│   ├── tags/           -- Tag creation + application scripts
│   ├── procedures/     -- All 16 stored procedures + UDFs + seed data
│   ├── classification/ -- SYSTEM$CLASSIFY scripts
│   ├── deploy/         -- SPCS setup, master deploy orchestrator (stub)
│   ├── migrations/     -- Schema rename migrations (historical)
│   ├── scripts/        -- Ad-hoc query scripts
│   └── ddl.backup/     -- Legacy DDL (pre-refactor)
├── backend/            -- FastAPI Python API (main.py, ~2000 lines, 30+ endpoints)
├── use-cases/travel_360/frontend/  -- Travel 360 React + TypeScript + Vite (D3 graphs, AI review UI)
├── scripts/            -- Data generation (generate_data.py, deploy_sample_data.sh)
├── analytics/          -- Semantic view YAML (Cortex Analyst)
├── docs/               -- 7 documentation files
├── use-cases/travel_360/Dockerfile  -- Travel 360: Vite + FastAPI + nginx
├── use-cases/ssp/Dockerfile     -- SSP 360: Vite + FastAPI + nginx
└── spcs-spec.yaml      -- SPCS container service spec
```

---

## 2. Database Architecture

### Three Logical Databases

| Database | Purpose | Scope |
|----------|---------|-------|
| `IDR` | Shared engine | `CONFIG`, `PROCEDURES`, `UDFS` schemas. All 16 SPs live here. Callable by any deployment DB. |
| `TRAVEL_360` | Active deployment | Cloned from IDR_DEMO. Has BRONZE/SILVER/GOLD/APP schemas with travel data. |
| `IDR_DEMO` | Original reference | Untouched. SPCS services running against it. |

### Schema Layout (per deployment DB)

| Schema | Contents |
|--------|----------|
| `BRONZE` | Raw source tables, streams, sample data stage |
| `SILVER` | STD_* tables, IDR_CORE_ENTITY_IDENTIFIERS, IDR_CORE_IDENTIFIER_LINK, IDR_CORE_CLUSTER, IDR_CORE_MATCH_RESULTS, IDR_CORE_MATCH_LOG, IDR_CORE_CLUSTER_LOG, metadata caches, config tables, event logs, tags, UDFs, reference tables |
| `GOLD` | TRAVELER_PROFILE (DT or SP-built), IDENTIFIER_MAPPING, HOUSEHOLD, LOYALTY_MERGE_CANDIDATE |
| `APP` | Incremental task, application objects |

---

## 3. Deployment Components (Ordered)

### Phase 1: Foundation

| Step | Script/Action | Description |
|------|---------------|-------------|
| 1.1 | Create database | `CREATE DATABASE IF NOT EXISTS <DB_NAME>` |
| 1.2 | Create schemas | BRONZE, SILVER, GOLD, APP |
| 1.3 | Create IDR engine DB | `CREATE DATABASE IF NOT EXISTS IDR` with CONFIG, PROCEDURES, UDFS schemas |
| 1.4 | `sql/tags/idr_tags.sql` | Creates 6 IDR tags in SILVER schema: IDR_INCLUDE, IDR_SOURCE_ROLE, IDR_PRIORITY, IDR_PRIMARY_KEY, IDR_IDENTIFIER, IDR_EXTERNAL_KEY |

### Phase 2: Reference Data

| Step | Script/Action | Description |
|------|---------------|-------------|
| 2.1 | `sql/procedures/00_standardization_rules.sql` | IDR_CORE_STANDARDIZATION_RULES table + seed data (rules per SEMANTIC_CATEGORY) |
| 2.2 | `sql/procedures/00_nickname_map_seed.sql` | IDR_CORE_NICKNAME_MAP table + seed (canonical name mappings) |
| 2.3 | `sql/procedures/01_jaro_winkler_udf.sql` | JARO_WINKLER_SIMILARITY UDF in SILVER schema |

### Phase 3: Source Tables (Use-Case Specific)

| Step | Script/Action | Description |
|------|---------------|-------------|
| 3.1 | Create BRONZE tables | Source tables specific to the use case (e.g., CUSTOMER_BASE, BOOKING for travel) |
| 3.2 | `sql/tags/apply_tags_demo.sql` | Apply IDR tags to source tables and columns |
| 3.3 | `sql/classification/classify_bronze_tables.sql` | Run SYSTEM$CLASSIFY for SEMANTIC_CATEGORY auto-tagging |

### Phase 4: SILVER Infrastructure

| Step | Script/Action | Description |
|------|---------------|-------------|
| 4.1 | `sql/tables/idr_table_metadata_cache.sql` | IDR_CORE_TABLE_METADATA_CACHE |
| 4.2 | `sql/tables/idr_column_metadata_cache.sql` | IDR_CORE_COLUMN_METADATA_CACHE |
| 4.3 | `sql/tables/entity_identifiers.sql` | IDR_CORE_ENTITY_IDENTIFIERS (identifier nodes) |
| 4.4 | `sql/tables/identifier_link.sql` | IDR_CORE_IDENTIFIER_LINK (source-to-identifier edges) |
| 4.5 | STD_* tables | Per-source standardized tables (e.g., STD_BOOKING, STD_CUSTOMER_BASE) |
| 4.6 | IDR_CORE_CLUSTER | Cluster table (created by procedures or DDL) |
| 4.7 | IDR_CORE_MATCH_RESULTS | Match results table |
| 4.8 | IDR_CORE_MATCH_LOG, IDR_CORE_CLUSTER_LOG | Audit/lineage tables |
| 4.9 | IDR_CORE_PROCESS_STATE | Pipeline state tracking |
| 4.10 | `sql/tables/sp_event_log.sql` | SP_EVENT_LOG event table + DB LOG_LEVEL setting |
| 4.11 | IDR_CORE_EVENT_LOG | Pipeline event log |

### Phase 5: Matching & AI Config (Use-Case Specific)

| Step | Script/Action | Description |
|------|---------------|-------------|
| 5.1 | IDR_MATCHING_RULES | Matching rules table + rules specific to the use case |
| 5.2 | `sql/procedures/08_ai_blocking_config.sql` | IDR_ML_AI_BLOCKING_CONFIG + AI_BLOCKING_STOPLIST + seed data |
| 5.3 | `sql/procedures/10_ai_evaluation_config.sql` | IDR_ML_AI_EVALUATION_CONFIG + IDR_ML_AI_CANDIDATE_PAIRS + IDR_ML_AI_EVALUATION_LOG |
| 5.4 | SOURCE_PRIORITY | Source precedence table for golden record assembly |

### Phase 6: Stored Procedures (Shared Engine)

All deployed to `IDR.PROCEDURES` with `DEPLOYMENT_DB VARCHAR` first parameter:

| SP | Language | Description |
|----|----------|-------------|
| SP_REFRESH_METADATA_CACHE | SQL | Refreshes tag-based metadata caches |
| SP_STANDARDIZE_DATA | JS | Standardizes a single BRONZE table |
| SP_STANDARDIZE_ALL_TABLES | JS | Wrapper: standardizes all IDR-enabled tables |
| SP_EXTRACT_IDENTIFIERS | JS | Batched extraction into IDR_CORE_ENTITY_IDENTIFIERS + IDR_CORE_IDENTIFIER_LINK |
| SP_RUN_MATCHING | JS | Rules-based matching from IDR_MATCHING_RULES |
| SP_UPDATE_CLUSTERS | SQL | Connected components via iterative label propagation |
| SP_BUILD_PROFILE_INDEX | SQL | Computes blocking tokens on IDR_CORE_CLUSTER |
| SP_CREATE_GOLDEN_RECORDS | SQL | Builds GOLD tables (TRAVELER_PROFILE, IDENTIFIER_MAPPING, etc.) |
| SP_RUN_IDR_PIPELINE | JS | Orchestrator: Standardize -> Extract -> Match -> Cluster -> Profile Index |
| SP_IDENTIFY_AI_CANDIDATES | JS | Blocking-based candidate pair generation for AI second pass |
| SP_AI_EVALUATE_CANDIDATES | SQL | Cortex LLM evaluation of candidate pairs |
| SP_PREPARE_AI_MERGE | SQL | Inserts AI-approved edge into IDR_CORE_MATCH_RESULTS |
| SP_EXECUTE_AI_MERGE | JS | Executes approved AI merge (runs cluster update) |
| SP_FINALIZE_AI_MERGE | JS | Finalizes merge + updates golden records |
| SP_RESET_IDR | JS | Full reset: truncate all tables, recreate streams/DT, resume task |
| SP_RUN_ALL_PIPELINES | JS | Multi-tenant: runs pipeline for all configured databases |

### Phase 7: Incremental Processing

| Step | Script/Action | Description |
|------|---------------|-------------|
| 7.1 | Create streams | BRONZE.{TABLE}_STREAM on each source table |
| 7.2 | Create task | APP.IDR_INCREMENTAL_TASK with SYSTEM$STREAM_HAS_DATA conditions |
| 7.3 | Dynamic table (optional) | GOLD.TRAVELER_PROFILE as a DT with TARGET_LAG |

### Phase 8: Sample Data & Verification

| Step | Script/Action | Description |
|------|---------------|-------------|
| 8.1 | Load sample data | Via scripts/generate_data.py or CSV stage load |
| 8.2 | Refresh metadata cache | `CALL IDR.PROCEDURES.SP_REFRESH_METADATA_CACHE('<DB>')` |
| 8.3 | Run pipeline | `CALL IDR.PROCEDURES.SP_RUN_IDR_PIPELINE('<DB>')` |
| 8.4 | Verify results | Check IDR_CORE_CLUSTER, IDR_CORE_MATCH_RESULTS, GOLD tables |

### Phase 9: Application (Optional)

| Step | Action | Description |
|------|--------|-------------|
| 9.1 | Backend | `IDR_DATABASE=<DB> SNOWFLAKE_CONNECTION_NAME=<conn> uvicorn main:app --port 8020` |
| 9.2 | Frontend | `npm install && npm run dev` (Vite on port 5173) |
| 9.3 | SPCS | Build Docker image, push to registry, create service |

---

## 4. Parameterization Pattern

### Stored Procedures
- All SPs take `DEPLOYMENT_DB VARCHAR` as first parameter
- SQL SPs: `DB VARCHAR DEFAULT DEPLOYMENT_DB;` + `EXECUTE IMMEDIATE 'USE DATABASE ' || DB`
- JS SPs: `var DB = DEPLOYMENT_DB;` + string concatenation for table refs
- Child SP calls: `CALL IDR.PROCEDURES.SP_*(DB, ...)`

### Backend
```python
IDR_DATABASE = os.getenv("IDR_DATABASE", "IDR_DEMO")
```
All queries use `IDR_DATABASE` variable for fully-qualified table names.

### Task
```sql
CREATE TASK <DB>.APP.IDR_INCREMENTAL_TASK
  WAREHOUSE = <WH>
  SCHEDULE = '1 MINUTE'
  WHEN SYSTEM$STREAM_HAS_DATA('<DB>.BRONZE.CUSTOMER_BASE_STREAM')
       OR SYSTEM$STREAM_HAS_DATA('<DB>.BRONZE.BOOKING_STREAM')
AS
  CALL IDR.PROCEDURES.SP_RUN_IDR_PIPELINE('<DB>')
```

---

## 5. What Varies Per Use Case vs Shared Engine

### Shared (IDR engine, lives in IDR database)
- All 16 stored procedures in IDR.PROCEDURES
- Jaro-Winkler UDF
- Standardization rules (SEMANTIC_CATEGORY based, industry-agnostic)
- Nickname map (name canonicalization)
- Core SILVER table schemas (IDR_CORE_ENTITY_IDENTIFIERS, IDR_CORE_IDENTIFIER_LINK, IDR_CORE_CLUSTER, IDR_CORE_MATCH_RESULTS, etc.)

### Use-Case Specific (lives in deployment DB)
- BRONZE source tables (different per industry)
- IDR tag applications (which columns are EMAIL, PHONE, NAME_FIRST, etc.)
- STD_* table DDL (mirrors BRONZE + _STD columns)
- IDR_MATCHING_RULES (which rules, thresholds, anchors)
- IDR_ML_AI_BLOCKING_CONFIG (blocking key strategies)
- SOURCE_PRIORITY (which source wins for golden record)
- Streams (one per BRONZE table)
- Task (WHEN conditions reference specific streams)
- Dynamic table / GOLD tables (column set depends on use case)
- GOLD schema tables (TRAVELER_PROFILE vs PATIENT_PROFILE vs SUBSCRIBER_PROFILE)

### Partially Shared
- SP_REFRESH_METADATA_CACHE: The UNION ALL clauses listing source tables must be customized per deployment (Snowflake TAG_REFERENCES limitation)
- SP_RESET_IDR: References specific BRONZE table names for TRUNCATE

---

## 6. Existing Documentation Inventory

| File | Status | Notes |
|------|--------|-------|
| `docs/SETUP_GUIDE.md` | Outdated | References old `IDR_DEMO.SILVER.SP_*` paths, not `IDR.PROCEDURES.SP_*(DB)`. 11-step guide. |
| `docs/IDR_ARCHITECTURE.md` | Good | 26K detailed architecture doc |
| `docs/IDR_DATA_MODEL.md` | Good | Complete ERD and table descriptions |
| `docs/STANDARDIZATION_LAYER.md` | Good | Standardization rules & patterns |
| `README.md` | Partially outdated | References old SP locations |

---

## 7. Key Design Decisions to Document

1. **Tag-driven discovery**: Tables/columns discovered via IDR tags, cached in metadata tables. No hardcoded table/column names in pipeline SPs (except SP_REFRESH_METADATA_CACHE which needs UNION ALL per table due to Snowflake limitation).

2. **EXECUTE IMMEDIATE in SQL SPs**: Used to parameterize database names without converting SQL SPs to JavaScript. Double-escaped single quotes (`''`) inside dynamic strings.

3. **RESULTSET/CURSOR pattern**: Used in SP_REFRESH_METADATA_CACHE for dynamic table references in RETURN statements where IDENTIFIER() doesn't work.

4. **IDR_MATCHING_RULES in SILVER schema**: Relocated from APP schema. All matching rules live alongside other IDR metadata in SILVER.

5. **getColumnValue case sensitivity**: Snowflake uppercases unquoted column aliases. JS SPs must use `getColumnValue('CNT')` not `getColumnValue('cnt')`.

6. **Email normalization gap**: Gmail dot-insensitivity (`william.walker773` = `williamwalker773`) not handled. Potential standardization rule enhancement.

7. **Nickname map gaps**: Missing cross-language equivalents (e.g., GUILLAUME = WILLIAM). Current map only has English nicknames.

---

## 8. Setup Config Template (Future)

A setup config file could parameterize:

```yaml
deployment:
  database_name: TRAVEL_360
  warehouse: IDR_DEMO_WH
  connection: aws-east1

engine:
  database: IDR
  schemas: [CONFIG, PROCEDURES, UDFS]

schemas:
  - BRONZE
  - SILVER
  - GOLD
  - APP

source_tables:
  - name: CUSTOMER_BASE
    schema: BRONZE
    primary_key: LOYALTY_ID
    source_role: BASE
    priority: 1
    stream: true
    tags:
      table: { IDR_INCLUDE: "TRUE", IDR_SOURCE_ROLE: "BASE", IDR_PRIORITY: "1", IDR_PRIMARY_KEY: "LOYALTY_ID" }
      columns:
        EMAIL: { IDR_IDENTIFIER: EMAIL, SEMANTIC_CATEGORY: EMAIL }
        PHONE: { IDR_IDENTIFIER: PHONE, SEMANTIC_CATEGORY: PHONE_NUMBER }
        LOYALTY_ID: { IDR_IDENTIFIER: LOYALTY_ID }
        FIRST_NAME: { IDR_IDENTIFIER: NAME_FIRST, SEMANTIC_CATEGORY: NAME }
        LAST_NAME: { IDR_IDENTIFIER: NAME_LAST, SEMANTIC_CATEGORY: NAME }
        DATE_OF_BIRTH: { IDR_IDENTIFIER: DOB, SEMANTIC_CATEGORY: DATE_OF_BIRTH }
        GENDER: { IDR_IDENTIFIER: GENDER }

  - name: BOOKING
    schema: BRONZE
    primary_key: BOOKING_ID
    source_role: USE_CASE
    priority: 2
    stream: true
    tags:
      table: { IDR_INCLUDE: "TRUE", IDR_SOURCE_ROLE: "USE_CASE", IDR_PRIORITY: "2", IDR_PRIMARY_KEY: "BOOKING_ID" }
      columns:
        BOOKING_EMAIL: { IDR_IDENTIFIER: EMAIL, SEMANTIC_CATEGORY: EMAIL }
        BOOKING_PHONE: { IDR_IDENTIFIER: PHONE, SEMANTIC_CATEGORY: PHONE_NUMBER }
        LOYALTY_ID: { IDR_IDENTIFIER: LOYALTY_ID, IDR_EXTERNAL_KEY: CUSTOMER_BASE }
        PNR: { IDR_IDENTIFIER: PNR }
        PASSENGER_FIRST_NAME: { IDR_IDENTIFIER: NAME_FIRST, SEMANTIC_CATEGORY: NAME }
        PASSENGER_LAST_NAME: { IDR_IDENTIFIER: NAME_LAST, SEMANTIC_CATEGORY: NAME }
        PASSENGER_DOB: { IDR_IDENTIFIER: DOB, SEMANTIC_CATEGORY: DATE_OF_BIRTH }
        PASSENGER_GENDER: { IDR_IDENTIFIER: GENDER }

matching_rules:
  - name: "Loyalty ID Match"
    type: DETERMINISTIC
    anchor: LOYALTY_ID
    priority: 1
  - name: "Email + Name + DOB"
    type: DETERMINISTIC
    anchor: EMAIL
    exact: [NAME_FIRST, NAME_LAST, DOB]
    priority: 2
  # ... etc

source_priority:
  - { source: CUSTOMER_BASE, priority: 1 }
  - { source: BOOKING, priority: 2 }

task:
  name: IDR_INCREMENTAL_TASK
  schema: APP
  schedule: "1 MINUTE"
  streams:
    - BRONZE.CUSTOMER_BASE_STREAM
    - BRONZE.BOOKING_STREAM
```

---

## 9. Open Questions for Future Guide

1. Should the setup script auto-generate STD_* table DDL from BRONZE table schemas + tag info?
2. Should SP_REFRESH_METADATA_CACHE be generated from the config (to handle the UNION ALL limitation)?
3. Should matching rules be seeded from config or configured via UI?
4. How to handle GOLD schema tables that vary per industry (TRAVELER_PROFILE vs PATIENT_PROFILE)?
5. Should the dynamic table DDL be auto-generated or templated?
6. Should the setup handle IDR engine deployment (IDR database) separately from use-case deployment?
