# IDR (Identity Resolution) Pipeline - Setup Guide

This guide provides step-by-step instructions for deploying the tag-driven Identity Resolution pipeline on Snowflake.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Architecture Overview](#architecture-overview)
3. [Deployment Steps](#deployment-steps)
4. [Adding New Tables to IDR](#adding-new-tables-to-idr)
5. [Tag Reference](#tag-reference)
6. [Troubleshooting](#troubleshooting)

---

## Prerequisites

### Snowflake Account Requirements

| Requirement | Details |
|-------------|---------|
| **Snowflake Edition** | Enterprise or higher (for tags support) |
| **Roles Required** | SYSADMIN (objects), ACCOUNTADMIN (tags, classification) |
| **Warehouse** | XS or larger recommended |

### Required Privileges

```sql
-- Minimum privileges needed
GRANT CREATE DATABASE ON ACCOUNT TO ROLE SYSADMIN;
GRANT CREATE TAG ON SCHEMA <schema> TO ROLE SYSADMIN;
GRANT EXECUTE TASK ON ACCOUNT TO ROLE SYSADMIN;
```

### Database Structure

The solution uses the **Medallion Architecture** with four schemas:

| Schema | Purpose |
|--------|---------|
| `BRONZE` | Raw source data, streams |
| `SILVER` | Standardized data, IDR core tables, metadata views |
| `GOLD` | Golden records, resolved profiles |
| `APP` | Tasks, application objects |

---

## Architecture Overview

### Tag-Driven Discovery

The IDR pipeline uses Snowflake tags for dynamic table and column discovery. This eliminates hard-coded table/column names in stored procedures.

```
┌─────────────────────────────────────────────────────────────────┐
│                     TAG-DRIVEN ARCHITECTURE                      │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│   BRONZE Tables          Tags Applied           Metadata Cache   │
│   ┌──────────────┐      ┌─────────────┐      ┌───────────────┐  │
│   │ CUSTOMER_BASE│──────│IDR_INCLUDE  │──────│IDR_TABLE_     │  │
│   │ BOOKING      │      │IDR_PRIORITY │      │METADATA_CACHE │  │
│   │ [NEW_TABLE]  │      │IDR_SOURCE_  │      └───────────────┘  │
│   └──────────────┘      │ROLE         │             ▲           │
│                         └─────────────┘             │           │
│   BRONZE Columns        ┌─────────────┐      ┌──────┴────────┐  │
│   ┌──────────────┐      │IDR_IDENTIFIER│     │SP_REFRESH_    │  │
│   │ email        │──────│             │     │METADATA_CACHE │  │
│   │ loyalty_id   │      │             │      └──────┬────────┘  │
│   │ phone        │      └─────────────┘             │           │
│   └──────────────┘                           ┌──────┴────────┐  │
│                                              │IDR_COLUMN_    │  │
│                                              │METADATA_CACHE │  │
│                                              └───────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

### Metadata Cache as Abstraction Layer

The metadata cache tables provide a fast interface for stored procedures to discover IDR-enabled tables and columns.

| Table | Purpose |
|-------|---------|
| `IDR_CORE_TABLE_METADATA_CACHE` | Lists tables with `IDR_INCLUDE='TRUE'`, their priority, source role, and primary key |
| `IDR_CORE_COLUMN_METADATA_CACHE` | Lists columns with `IDR_IDENTIFIER` tags |

**Best Practice**: All stored procedures query these cache tables instead of calling `TAG_REFERENCES*` functions directly.

**Refresh cache** when tags change:
```sql
CALL IDR_DEMO.SILVER.SP_REFRESH_METADATA_CACHE();
```

### Important Limitation: TAG_REFERENCES Scope

> **Snowflake Limitation**: The `TAG_REFERENCES()` and `TAG_REFERENCES_ALL_COLUMNS()` functions only support **table-level scope**. Schema-level or database-level discovery is not supported.

**What this means:**
```sql
-- THIS DOES NOT WORK
SELECT * FROM TABLE(TAG_REFERENCES_ALL_COLUMNS('IDR_DEMO.BRONZE', 'SCHEMA'));

-- ONLY THIS WORKS (one table at a time)
SELECT * FROM TABLE(TAG_REFERENCES('IDR_DEMO.BRONZE.CUSTOMER_BASE', 'TABLE'));
```

**Implication**: The `SP_REFRESH_METADATA_CACHE` procedure uses explicit `UNION ALL` clauses for each table. When adding new tables to IDR, you must update the SP and re-run it.

---

## Deployment Steps

Execute the following scripts in order:

### Step 1: Create Database and Schemas

```sql
-- sql/setup/01_create_database.sql
CREATE DATABASE IF NOT EXISTS IDR_DEMO;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.BRONZE;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.SILVER;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.GOLD;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.APP;
```

### Step 2: Create IDR Tags

```bash
snow sql -c <connection> -f sql/tags/idr_tags.sql
```

This creates 7 tags:
- Table-level: `IDR_INCLUDE`, `IDR_SOURCE_ROLE`, `IDR_PRIORITY`, `IDR_PRIMARY_KEY`
- Column-level: `IDR_IDENTIFIER_TYPE`, `IDR_ATTRIBUTE`, `IDR_EXTERNAL_KEY`

### Step 3: Create Reference Tables

```bash
snow sql -c <connection> -f sql/tables/standardization_rules.sql
snow sql -c <connection> -f sql/tables/nickname_map.sql
```

### Step 4: Create Source Tables in BRONZE

Create your source tables (e.g., `CUSTOMER_BASE`, `BOOKING`) in the BRONZE schema.

### Step 5: Apply Tags to Source Tables

```sql
-- Table-level tags
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE SET TAG
    IDR_DEMO.SILVER.IDR_INCLUDE = 'TRUE',
    IDR_DEMO.SILVER.IDR_SOURCE_ROLE = 'BASE',
    IDR_DEMO.SILVER.IDR_PRIORITY = '1',
    IDR_DEMO.SILVER.IDR_PRIMARY_KEY = 'LOYALTY_ID';

-- Column-level tags (identifiers)
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN EMAIL 
    SET TAG IDR_DEMO.SILVER.IDR_IDENTIFIER_TYPE = 'EMAIL';
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN PHONE 
    SET TAG IDR_DEMO.SILVER.IDR_IDENTIFIER_TYPE = 'PHONE';
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN LOYALTY_ID 
    SET TAG IDR_DEMO.SILVER.IDR_IDENTIFIER_TYPE = 'LOYALTY_ID';

-- Column-level tags (attributes)
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN FIRST_NAME 
    SET TAG IDR_DEMO.SILVER.IDR_ATTRIBUTE = 'NAME_FIRST';
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN LAST_NAME 
    SET TAG IDR_DEMO.SILVER.IDR_ATTRIBUTE = 'NAME_LAST';
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN DATE_OF_BIRTH 
    SET TAG IDR_DEMO.SILVER.IDR_ATTRIBUTE = 'DOB';
ALTER TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE MODIFY COLUMN GENDER 
    SET TAG IDR_DEMO.SILVER.IDR_ATTRIBUTE = 'GENDER';
```

### Step 6: Create Metadata Cache Tables and Refresh SP

Deploy the cache tables and refresh procedure:

```bash
snow sql -c <connection> -f sql/tables/idr_table_metadata_cache.sql
snow sql -c <connection> -f sql/tables/idr_column_metadata_cache.sql
snow sql -c <connection> -f sql/procedures/00_sp_refresh_metadata_cache.sql
```

Then populate the cache:
```sql
CALL IDR_DEMO.SILVER.SP_REFRESH_METADATA_CACHE();
```

### Step 7: Create SILVER Tables

```bash
snow sql -c <connection> -f sql/tables/std_customer_base.sql
snow sql -c <connection> -f sql/tables/std_booking.sql
snow sql -c <connection> -f sql/tables/entity_identifiers.sql
snow sql -c <connection> -f sql/tables/idr_cluster.sql
```

### Step 8: Deploy Stored Procedures

```bash
snow sql -c <connection> -f sql/procedures/00_sp_standardize_data.sql
snow sql -c <connection> -f sql/procedures/01_sp_extract_identifiers.sql
snow sql -c <connection> -f sql/procedures/03_sp_run_matching.sql
snow sql -c <connection> -f sql/procedures/04_sp_update_clusters.sql
snow sql -c <connection> -f sql/procedures/05_sp_create_golden_records.sql
snow sql -c <connection> -f sql/procedures/06_sp_run_idr_pipeline.sql
```

### Step 9: Create Streams (Optional - for incremental processing)

```sql
CREATE OR REPLACE STREAM IDR_DEMO.BRONZE.CUSTOMER_BASE_STREAM 
    ON TABLE IDR_DEMO.BRONZE.CUSTOMER_BASE;
CREATE OR REPLACE STREAM IDR_DEMO.BRONZE.BOOKING_STREAM 
    ON TABLE IDR_DEMO.BRONZE.BOOKING;
```

### Step 10: Create Dynamic Table for Golden Records

```bash
snow sql -c <connection> -f sql/dynamic_tables/traveler_profile.sql
```

### Step 11: Test the Pipeline

```sql
-- Full historical run
CALL IDR_DEMO.SILVER.SP_RUN_IDR_PIPELINE(TRUE);

-- Incremental run (after loading new data)
CALL IDR_DEMO.SILVER.SP_RUN_IDR_PIPELINE(FALSE);
```

---

## Adding New Tables to IDR

When onboarding a new source table, follow these steps:

### Checklist

- [ ] Create table in BRONZE schema
- [ ] Apply table-level IDR tags
- [ ] Apply column-level IDR tags
- [ ] **Update `SP_REFRESH_METADATA_CACHE` procedure** (add UNION clauses for new table)
- [ ] **Run `CALL SP_REFRESH_METADATA_CACHE()`** to refresh cache
- [ ] Create corresponding `STD_*` table in SILVER
- [ ] Create stream on BRONZE table (if using incremental)
- [ ] Test with pipeline

### Step-by-Step Example: Adding `ORDER` Table

#### 1. Apply Table-Level Tags

```sql
ALTER TABLE IDR_DEMO.BRONZE.ORDER SET TAG
    IDR_DEMO.SILVER.IDR_INCLUDE = 'TRUE',
    IDR_DEMO.SILVER.IDR_SOURCE_ROLE = 'USE_CASE',
    IDR_DEMO.SILVER.IDR_PRIORITY = '3',
    IDR_DEMO.SILVER.IDR_PRIMARY_KEY = 'ORDER_ID';
```

#### 2. Apply Column-Level Tags

```sql
-- Identifier columns
ALTER TABLE IDR_DEMO.BRONZE.ORDER MODIFY COLUMN CUSTOMER_EMAIL 
    SET TAG IDR_DEMO.SILVER.IDR_IDENTIFIER_TYPE = 'EMAIL';
ALTER TABLE IDR_DEMO.BRONZE.ORDER MODIFY COLUMN CUSTOMER_PHONE 
    SET TAG IDR_DEMO.SILVER.IDR_IDENTIFIER_TYPE = 'PHONE';

-- Attribute columns
ALTER TABLE IDR_DEMO.BRONZE.ORDER MODIFY COLUMN CUSTOMER_FIRST_NAME 
    SET TAG IDR_DEMO.SILVER.IDR_ATTRIBUTE = 'NAME_FIRST';
ALTER TABLE IDR_DEMO.BRONZE.ORDER MODIFY COLUMN CUSTOMER_LAST_NAME 
    SET TAG IDR_DEMO.SILVER.IDR_ATTRIBUTE = 'NAME_LAST';
```

#### 3. Update SP_REFRESH_METADATA_CACHE

Edit `sql/procedures/00_sp_refresh_metadata_cache.sql` and add UNION clauses for the new table in **both** the table metadata and column metadata sections:

```sql
-- In table metadata section:
UNION ALL
SELECT OBJECT_DATABASE, OBJECT_SCHEMA, OBJECT_NAME, TAG_NAME, TAG_VALUE
FROM TABLE(IDR_DEMO.INFORMATION_SCHEMA.TAG_REFERENCES('IDR_DEMO.BRONZE.ORDER', 'TABLE'))
WHERE TAG_SCHEMA = 'SILVER'

-- In column metadata section:
UNION ALL
SELECT OBJECT_DATABASE, OBJECT_SCHEMA, OBJECT_NAME, COLUMN_NAME, TAG_NAME, TAG_VALUE
FROM TABLE(IDR_DEMO.INFORMATION_SCHEMA.TAG_REFERENCES_ALL_COLUMNS('IDR_DEMO.BRONZE.ORDER', 'TABLE'))
WHERE TAG_SCHEMA = 'SILVER' AND COLUMN_NAME IS NOT NULL
```

#### 4. Redeploy and Refresh Cache

```bash
snow sql -c <connection> -f sql/procedures/00_sp_refresh_metadata_cache.sql
```

Then refresh the cache:
```sql
CALL IDR_DEMO.SILVER.SP_REFRESH_METADATA_CACHE();
```

#### 5. Verify Discovery

```sql
-- Should show ORDER in the results
SELECT * FROM IDR_DEMO.SILVER.IDR_CORE_TABLE_METADATA_CACHE;
SELECT * FROM IDR_DEMO.SILVER.IDR_CORE_COLUMN_METADATA_CACHE WHERE TABLE_NAME = 'ORDER';
```

---

## Tag Reference

### Table-Level Tags

| Tag | Required | Values | Description |
|-----|----------|--------|-------------|
| `IDR_INCLUDE` | Yes | `TRUE`, `FALSE` | Whether table participates in IDR pipeline |
| `IDR_SOURCE_ROLE` | Yes | `BASE`, `USE_CASE` | `BASE` = identity anchor (e.g., customer master), `USE_CASE` = vertical data (e.g., booking, order) |
| `IDR_PRIORITY` | Yes | Integer (1=highest) | Source precedence for golden record attributes. Lower number = higher priority |
| `IDR_PRIMARY_KEY` | Yes | Column name | Column used as `source_record_id` in IDR_CORE_ENTITY_IDENTIFIERS |

### Column-Level Tags

| Tag | Required | Values | Description |
|-----|----------|--------|-------------|
| `IDR_IDENTIFIER_TYPE` | At least one | `EMAIL`, `PHONE`, `LOYALTY_ID`, `PNR`, `SSN`, `MRN`, `VIN`, etc. | Semantic type of identifier used for matching |
| `IDR_ATTRIBUTE` | Optional | `NAME_FIRST`, `NAME_LAST`, `DOB`, `GENDER`, `ADDRESS_LINE1`, etc. | Attribute category for golden record assembly |
| `IDR_EXTERNAL_KEY` | Optional | Target table name | For FK relationships pointing to BASE entity |

### Example Tag Application

```sql
-- Travel industry example
ALTER TABLE BRONZE.BOOKING MODIFY COLUMN PNR 
    SET TAG SILVER.IDR_IDENTIFIER_TYPE = 'PNR';

-- Healthcare example  
ALTER TABLE BRONZE.PATIENT MODIFY COLUMN MRN 
    SET TAG SILVER.IDR_IDENTIFIER_TYPE = 'MRN';

-- Retail example
ALTER TABLE BRONZE.CUSTOMER MODIFY COLUMN SSN 
    SET TAG SILVER.IDR_IDENTIFIER_TYPE = 'SSN';
```

---

## Troubleshooting

### Common Issues

#### 1. "No IDR-enabled tables found"

**Cause**: Tables don't have `IDR_INCLUDE='TRUE'` tag or cache hasn't been refreshed.

**Solution**:
```sql
-- Check if tags are applied
SELECT SYSTEM$GET_TAG('IDR_DEMO.SILVER.IDR_INCLUDE', 'IDR_DEMO.BRONZE.YOUR_TABLE', 'TABLE');

-- Check metadata cache
SELECT * FROM IDR_DEMO.SILVER.IDR_CORE_TABLE_METADATA_CACHE;

-- If table has tags but not in cache, refresh:
CALL IDR_DEMO.SILVER.SP_REFRESH_METADATA_CACHE();
```

#### 2. New table not appearing in metadata cache

**Cause**: Table not added to the UNION clause in `SP_REFRESH_METADATA_CACHE`, or cache not refreshed.

**Solution**: Follow [Adding New Tables to IDR](#adding-new-tables-to-idr) section, then run:
```sql
CALL IDR_DEMO.SILVER.SP_REFRESH_METADATA_CACHE();
```

#### 3. Column not discovered for extraction

**Cause**: Column missing `IDR_IDENTIFIER_TYPE` tag.

**Solution**:
```sql
-- Check column tags in cache
SELECT * FROM IDR_DEMO.SILVER.IDR_CORE_COLUMN_METADATA_CACHE 
WHERE TABLE_NAME = 'YOUR_TABLE';

-- Apply missing tag
ALTER TABLE IDR_DEMO.BRONZE.YOUR_TABLE MODIFY COLUMN YOUR_COLUMN 
    SET TAG IDR_DEMO.SILVER.IDR_IDENTIFIER_TYPE = 'EMAIL';
```

#### 4. Standardization not working for a column

**Cause**: Missing `SEMANTIC_CATEGORY` tag from `SYSTEM$CLASSIFY` or missing rule in `IDR_CORE_STANDARDIZATION_RULES`.

**Solution**:
```sql
-- Run classification
CALL SYSTEM$CLASSIFY('IDR_DEMO.BRONZE.YOUR_TABLE', {'auto_tag': true});

-- Check rules exist
SELECT * FROM IDR_DEMO.SILVER.IDR_CORE_STANDARDIZATION_RULES;
```

#### 5. Pipeline runs but no identifiers extracted

**Cause**: Primary key column mismatch or missing attribute tags.

**Solution**:
```sql
-- Verify primary key tag matches actual column name
SELECT PRIMARY_KEY_COLUMN FROM IDR_DEMO.SILVER.IDR_CORE_TABLE_METADATA_CACHE 
WHERE TABLE_NAME = 'YOUR_TABLE';

-- Verify column exists in source
DESCRIBE TABLE IDR_DEMO.BRONZE.YOUR_TABLE;
```

---

## Support

For issues or questions, check:
1. SP event logs: `SELECT * FROM IDR_DEMO.SILVER.SP_EVENT_LOG ORDER BY TIMESTAMP DESC LIMIT 100;`
2. Metadata cache tables for discovery state (`IDR_CORE_TABLE_METADATA_CACHE`, `IDR_CORE_COLUMN_METADATA_CACHE`)
3. Tag application via `SYSTEM$GET_TAG()` function
4. Refresh cache if tags changed: `CALL SP_REFRESH_METADATA_CACHE();`
