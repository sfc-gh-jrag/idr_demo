# Data Standardization Layer

## Overview

The standardization layer sits between BRONZE (raw source data) and IDR processing. It applies consistent transformations to PII and identity-related columns based on Snowflake's automatic data classification.

## Architecture

```
BRONZE Tables                    SILVER STD_* Tables
┌─────────────────┐              ┌─────────────────────────────────┐
│ BOOKING         │              │ STD_BOOKING                     │
│ - BOOKING_EMAIL │──────────────│ - BOOKING_EMAIL (original)      │
│ - BOOKING_PHONE │    Tags +    │ - BOOKING_EMAIL_STD             │
│ - PASSENGER_*   │    Rules     │ - BOOKING_PHONE_STD             │
│                 │              │ - PASSENGER_FIRST_NAME_STD      │
│ [SEMANTIC_      │              │ - PASSENGER_FIRST_NAME_CANONICAL│
│  CATEGORY tags] │              │                                 │
└─────────────────┘              └─────────────────────────────────┘
```

## Naming Conventions (CRITICAL FOR DEPLOYMENT)

The standardization procedure uses **naming conventions** to automatically derive target column names. When deploying to a new environment, you MUST follow these conventions:

### Table Naming

| Source Table (BRONZE) | Standardized Table (SILVER) |
|-----------------------|-----------------------------|
| `{TABLE_NAME}` | `STD_{TABLE_NAME}` |

**Examples:**
- `BRONZE.BOOKING` → `SILVER.STD_BOOKING`
- `BRONZE.LOYALTY_MEMBER` → `SILVER.STD_LOYALTY_MEMBER`

### Column Naming

| Column Type | Convention | Example |
|-------------|------------|---------|
| **Original** | Same as source | `BOOKING_EMAIL` |
| **Standardized** | `{SOURCE_COLUMN}_STD` | `BOOKING_EMAIL_STD` |
| **Canonical** (NAME only) | `{SOURCE_COLUMN}_CANONICAL` | `FIRST_NAME_CANONICAL` |

**Examples:**
- `EMAIL` → `EMAIL_STD` (standardized)
- `FIRST_NAME` → `FIRST_NAME_STD` (standardized), `FIRST_NAME_CANONICAL` (canonical lookup)
- `BOOKING_PHONE` → `BOOKING_PHONE_STD`

### Metadata Columns (Required in all STD_* tables)

```sql
STD_PROCESSED_AT TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
STD_BATCH_ID VARCHAR,
IDR_PROCESSED BOOLEAN DEFAULT FALSE,
IDR_PROCESSED_AT TIMESTAMP_NTZ,
METADATA_ACTION VARCHAR(10),    -- INSERT/UPDATE/DELETE from stream
METADATA_ISUPDATE BOOLEAN
```

## Setup Steps for New Environment

### 1. Apply Classification to BRONZE Tables

```sql
-- Run SYSTEM$CLASSIFY with auto_tag to apply SEMANTIC_CATEGORY tags
CALL SYSTEM$CLASSIFY('YOUR_DB.BRONZE.YOUR_TABLE', {
    'auto_tag': true,
    'sample_count': 1000
});
```

### 2. Verify Classification Tags

```sql
SELECT 
    COLUMN_NAME,
    TAG_VALUE AS SEMANTIC_CATEGORY
FROM TABLE(YOUR_DB.INFORMATION_SCHEMA.TAG_REFERENCES_ALL_COLUMNS(
    'YOUR_DB.BRONZE.YOUR_TABLE', 'TABLE'))
WHERE TAG_NAME = 'SEMANTIC_CATEGORY';
```

### 3. Create STD_* Table Following Conventions

```sql
CREATE TABLE YOUR_DB.SILVER.STD_YOUR_TABLE (
    -- All original columns from BRONZE
    COLUMN1 VARCHAR,
    COLUMN2 VARCHAR,
    ...
    
    -- Standardized columns: {COLUMN}_STD for each tagged column
    COLUMN1_STD VARCHAR,    -- If COLUMN1 has SEMANTIC_CATEGORY tag
    COLUMN2_STD VARCHAR,    -- If COLUMN2 has SEMANTIC_CATEGORY tag
    
    -- Canonical columns: {COLUMN}_CANONICAL for NAME category only
    FIRST_NAME_CANONICAL VARCHAR,
    LAST_NAME_CANONICAL VARCHAR,
    
    -- Required metadata columns
    STD_PROCESSED_AT TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    STD_BATCH_ID VARCHAR,
    IDR_PROCESSED BOOLEAN DEFAULT FALSE,
    IDR_PROCESSED_AT TIMESTAMP_NTZ,
    METADATA_ACTION VARCHAR(10),
    METADATA_ISUPDATE BOOLEAN
);
```

### 4. Ensure IDR_CORE_STANDARDIZATION_RULES Table Exists

```sql
-- Run sql/procedures/00_standardization_rules.sql
-- This creates rules for each SEMANTIC_CATEGORY:
--   EMAIL → LOWER(TRIM({col}))
--   PHONE_NUMBER → E.164 format
--   NAME → UPPER, cleaned
--   DATE_OF_BIRTH → TRY_TO_DATE
--   etc.
```

### 5. Ensure IDR_CORE_NICKNAME_MAP Table Exists (for canonical lookups)

```sql
-- Required for NAME columns to map nicknames to canonical names
-- e.g., BOB → ROBERT, MIKE → MICHAEL
```

## Semantic Categories Supported

| Category | Transformation | Example |
|----------|---------------|---------|
| `EMAIL` | `LOWER(TRIM({col}))` | `John@Gmail.COM` → `john@gmail.com` |
| `PHONE_NUMBER` | E.164 format | `(555) 123-4567` → `+15551234567` |
| `NAME` | `UPPER(TRIM(REGEXP_REPLACE(...)))` | `john` → `JOHN` |
| `DATE_OF_BIRTH` | `TRY_TO_DATE({col})` | `1990-01-15` → `1990-01-15` |
| `GENDER` | `UPPER(LEFT(TRIM({col}), 1))` | `Male` → `M` |
| `STREET_ADDRESS` | `UPPER(TRIM({col}))` | `123 Main St` → `123 MAIN ST` |
| `CITY` | `UPPER(TRIM({col}))` | `new york` → `NEW YORK` |
| `ADMINISTRATIVE_AREA_1` | `UPPER(TRIM({col}))` | `ny` → `NY` |
| `POSTAL_CODE` | `UPPER(TRIM(REGEXP_REPLACE(...)))` | `10001-1234` → `100011234` |
| `COUNTRY` | `UPPER(TRIM({col}))` | `usa` → `USA` |

## Running Standardization

### Single Table
```sql
-- Standardize a specific table (incremental from stream)
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_DATA('BOOKING');
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_DATA('LOYALTY_MEMBER');

-- Standardize a specific table (historical full refresh)
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_DATA('BOOKING', TRUE);
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_DATA('LOYALTY_MEMBER', TRUE);
```

### All Tables
```sql
-- Process all configured tables (incremental)
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_ALL_TABLES();

-- Process all configured tables (historical full refresh)
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_ALL_TABLES(TRUE);
```

### Adding a New Table
To add a new source table to the standardization process:
1. Create the BRONZE table with source data
2. Run `SYSTEM$CLASSIFY` with `auto_tag: true`
3. Create `SILVER.STD_{TABLE_NAME}` following naming conventions
4. Add table name to the `tables` array in `SP_STANDARDIZE_ALL_TABLES`
5. Call `SP_STANDARDIZE_DATA('NEW_TABLE', TRUE)` for initial load

## Files

| File | Purpose |
|------|---------|
| `sql/classification/classify_bronze_tables.sql` | SYSTEM$CLASSIFY script |
| `sql/procedures/00_standardization_rules.sql` | IDR_CORE_STANDARDIZATION_RULES table + seed data |
| `sql/procedures/00_sp_standardize_data.sql` | Main standardization procedure |
| `sql/tables/std_booking.sql` | STD_BOOKING table DDL |
| `sql/tables/std_loyalty_member.sql` | STD_LOYALTY_MEMBER table DDL |

## Adding a New Source Table

1. Create BRONZE table with source data
2. Run `SYSTEM$CLASSIFY` with `auto_tag: true`
3. Create `SILVER.STD_{TABLE_NAME}` following naming conventions
4. Add table name to the `tables` array in `SP_STANDARDIZE_ALL_TABLES`
5. Call `SP_STANDARDIZE_DATA('NEW_TABLE_NAME', TRUE)` for initial load

**Example for a new CUSTOMER table:**
```sql
-- Step 1: Create source table (already exists)
-- BRONZE.CUSTOMER

-- Step 2: Classify
CALL SYSTEM$CLASSIFY('IDR_DEMO.BRONZE.CUSTOMER', {'auto_tag': true});

-- Step 3: Create STD table with naming conventions
CREATE TABLE IDR_DEMO.SILVER.STD_CUSTOMER (
    -- All original columns from BRONZE.CUSTOMER
    CUSTOMER_ID VARCHAR,
    EMAIL VARCHAR,
    PHONE VARCHAR,
    ...
    
    -- STD columns: {COLUMN}_STD for each tagged column
    EMAIL_STD VARCHAR,
    PHONE_STD VARCHAR,
    ...
    
    -- CANONICAL columns: {COLUMN}_CANONICAL for NAME columns only
    FIRST_NAME_CANONICAL VARCHAR,
    LAST_NAME_CANONICAL VARCHAR,
    
    -- Required metadata
    STD_PROCESSED_AT TIMESTAMP_NTZ DEFAULT CURRENT_TIMESTAMP(),
    STD_BATCH_ID VARCHAR,
    IDR_PROCESSED BOOLEAN DEFAULT FALSE,
    IDR_PROCESSED_AT TIMESTAMP_NTZ,
    METADATA_ACTION VARCHAR(10),
    METADATA_ISUPDATE BOOLEAN
);

-- Step 4: Update SP_STANDARDIZE_ALL_TABLES to include 'CUSTOMER'
-- (edit the tables array in the procedure)

-- Step 5: Run initial load
CALL IDR_DEMO.SILVER.SP_STANDARDIZE_DATA('CUSTOMER', TRUE);
```
