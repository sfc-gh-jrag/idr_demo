# IDR Demo - Identity Resolution on Snowflake

An Identity Resolution (IDR) pipeline built on Snowflake, demonstrating how to unify customer records from multiple source systems into a single golden profile.

## Introduction

Identity Resolution is the process of matching and merging records that belong to the same real-world entity (person) across different data sources. This project implements an IDR pipeline for an airline, resolving traveler identities using booking and loyalty program data.
However, this solution is extensible and can be implemented for any industry/vertical.

Key capabilities:
- **Incremental matching** on newly ingested data against previously resolved identities
- **Deterministic matching** on exact identifiers (email, phone, loyalty ID)
- **Canonical matching** using nicknames and known aliases for names
- **Fuzzy matching** using Jaro-Winkler similarity for names
- **AI-assisted review** for ambiguous match candidates using Cortex LLM
- **Real-time processing** via Snowflake Streams and Dynamic Tables
- **Full lineage tracking** with cluster event history

## Overview

The pipeline processes two source systems:
- **BOOKING** - Flight reservation records with passenger details
- **CUSTOMER_BASE** - Loyalty program member profiles

Records flow through a medallion architecture:

| Layer | Purpose |
|-------|---------|
| **Bronze** | Raw source data with CDC streams |
| **Silver** | Standardized data, ID graph, match results, clusters |
| **Gold** | Unified traveler profiles (Dynamic Table) |

### Pipeline Stages

1. **Standardization** - Normalize emails, phones, names using tag-driven rules
2. **Identifier Extraction** - Extract and deduplicate identifiers into graph nodes
3. **Matching** - Apply deterministic and fuzzy matching rules with blocking
4. **Clustering** - Group matched records using connected components
5. **Golden Record** - Select best values per field using source priority

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              BRONZE LAYER                                │
│  ┌─────────────────┐     ┌─────────────────┐                            │
│  │  CUSTOMER_BASE  │     │     BOOKING     │   Raw source tables        │
│  └────────┬────────┘     └────────┬────────┘   with CDC streams         │
└───────────┼────────────────────────┼────────────────────────────────────┘
            │                        │
            ▼                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                              SILVER LAYER                                │
│  ┌─────────────────┐     ┌─────────────────┐                            │
│  │STD_CUSTOMER_BASE│     │   STD_BOOKING   │   Standardized data        │
│  └────────┬────────┘     └────────┬────────┘                            │
│           └───────────┬───────────┘                                      │
│                       ▼                                                  │
│           ┌───────────────────────┐                                      │
│           │  IDR_CORE_ENTITY_IDENTIFIERS   │   Deduplicated identifier nodes     │
│           │    IDR_CORE_IDENTIFIER_LINK    │   Source record → identifier links  │
│           └───────────┬───────────┘                                      │
│                       ▼                                                  │
│           ┌───────────────────────┐                                      │
│           │    IDR_CORE_MATCH_RESULTS      │   Edges between matching records    │
│           └───────────┬───────────┘                                      │
│                       ▼                                                  │
│           ┌───────────────────────┐     ┌─────────────────┐             │
│           │     IDR_CORE_CLUSTER       │────▶│  IDR_CORE_MATCH_LOG  │  Audit      │
│           └───────────┬───────────┘     │   IDR_CORE_CLUSTER_LOG   │  Lineage    │
│                       │                 └─────────────────┘             │
└───────────────────────┼─────────────────────────────────────────────────┘
                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                               GOLD LAYER                                 │
│           ┌───────────────────────┐                                      │
│           │   TRAVELER_PROFILE    │   Unified golden records            │
│           │    (Dynamic Table)    │   Auto-refreshes on changes         │
│           └───────────────────────┘                                      │
└─────────────────────────────────────────────────────────────────────────┘
```

### Stored Procedures

| Procedure | Description |
|-----------|-------------|
| `SP_STANDARDIZE_DATA` | Tag-driven normalization of source columns |
| `SP_EXTRACT_IDENTIFIERS` | Build identifier graph from standardized data |
| `SP_RUN_MATCHING` | Execute matching rules with blocking strategies |
| `SP_UPDATE_CLUSTERS` | Form clusters via connected components |
| `SP_CREATE_GOLDEN_RECORDS` | Select best values for unified profile |
| `SP_RUN_IDR_PIPELINE` | Orchestrate full pipeline execution |
| `SP_IDENTIFY_AI_CANDIDATES` | Find ambiguous matches for AI review |
| `SP_AI_EVALUATE_CANDIDATES` | LLM-based match evaluation |
| `SP_PREPARE_AI_MERGE` | Apply AI-approved merges |

### Frontend Application

A React + TypeScript web application for:
- Viewing unified traveler profiles
- Exploring identity graphs with D3.js visualization
- Reviewing AI match candidates
- Tracking resolution history and cluster lineage

## Setup

### Prerequisites

- Snowflake account with ACCOUNTADMIN access
- Node.js 18+ (frontend)
- Python 3.10+ (backend)
- Snowflake CLI (`snow`) configured

### Database Setup

1. Create the database and schemas:
```sql
CREATE DATABASE IF NOT EXISTS IDR_DEMO;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.BRONZE;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.SILVER;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.GOLD;
CREATE SCHEMA IF NOT EXISTS IDR_DEMO.APP;
```

2. Deploy stored procedures:
```bash
cd sql/procedures
for f in *.sql; do snow sql -f "$f"; done
```

3. Load sample data:
```sql
COPY INTO IDR_DEMO.BRONZE.CUSTOMER_BASE FROM @IDR_DEMO.BRONZE.SAMPLE_DATA_STAGE/loyalty/;
COPY INTO IDR_DEMO.BRONZE.BOOKING FROM @IDR_DEMO.BRONZE.SAMPLE_DATA_STAGE/bookings/;
```

4. Run the pipeline:
```sql
CALL IDR_DEMO.SILVER.SP_RUN_IDR_PIPELINE();
```

### Backend Setup

```bash
cd backend
pip install -r requirements.txt
SNOWFLAKE_CONNECTION_NAME=<your-connection> python -m uvicorn main:app --reload --port 8000
```

### Frontend Setup

**Travel (Travel 360) UI** — default **http://localhost:5174** (`vite` port in `use-cases/travel_360/frontend/vite.config.ts`).

```bash
cd use-cases/travel_360/frontend
npm install
npm run dev
```

**SSP 360 UI** ([use-cases/ssp/frontend](use-cases/ssp/frontend)) — runs on **http://localhost:5175** by default (`vite` port in that app’s `vite.config.ts`).

```bash
cd use-cases/ssp/frontend
npm install
npm run dev
```

Use separate terminals if you run Travel and SSP dev servers at the same time.

### Docker (per use-case)

Each packaged app has its own multi-stage Dockerfile (Vite static build + FastAPI + nginx on port **8080**). Build with the use-case directory as context (from the repo root):

**Travel 360**

```bash
docker build -f use-cases/travel_360/Dockerfile -t traveler360:latest use-cases/travel_360
```

**SSP 360**

```bash
docker build -f use-cases/ssp/Dockerfile -t ssp360:latest use-cases/ssp
```

`subscriber_360` is SQL/config only today; add a `Dockerfile` under that use-case when it ships an app.

## Documentation

- [Data Model](docs/IDR_DATA_MODEL.md) - Complete ERD and table descriptions
- [Matching Rules](docs/MATCHING_RULES.md) - Rule configuration and blocking strategies
- [AI Review](docs/AI_REVIEW.md) - LLM-assisted match evaluation
