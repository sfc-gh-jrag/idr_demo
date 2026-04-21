# IDR Logic and Optimization Notes

## Logic (current state)

### Extract (SP_EXTRACT_IDENTIFIERS)
- **Multi-value columns:** Comma-separated values are flattened to one row per value; each value gets its own identifier and link so matching can merge on any of them.
- **When _STD exists:** Raw and _STD are aligned by split position (`f_raw.seq = f_std.seq`). Empty raw or normalized tokens are excluded. For correct results, raw and _STD should have the same number of comma-separated values.
- **When _STD missing:** PHONE uses digits-only normalization; other types use UPPER(TRIM).

### Matching (SP_RUN_MATCHING)
- **Pivot:** `identifier_type` from IDR_CORE_ENTITY_IDENTIFIERS is normalized with `UPPER(TRIM(...))` in the CTE so CASE WHEN matches even if the table has mixed case (e.g. legacy data).
- **Incremental:** Only pairs where at least one side is in `_new_sources` (created since last successful run) are considered; old–old pairs are never re-matched.
- **require_cross_source:** Applied only when the rule has `require_cross_source = TRUE`; otherwise same-source (e.g. booking–booking) matches are allowed.

### Clusters (SP_UPDATE_CLUSTERS)
- **Connected components:** Implemented via iterative label propagation (not recursive CTE) for performance; converges in a bounded number of iterations.
- **Match edges:** Only `IDR_CORE_MATCH_RESULTS` rows with `is_active = TRUE` are used for the graph; `temp_match_rules` also filters `mr.is_active = TRUE` for match_details.

---

## Data model optimization suggestions

| Table | Suggestion | Reason |
|-------|------------|--------|
| **IDR_CORE_ENTITY_IDENTIFIERS** | Clustering key: `(identifier_type, identifier_value_normalized)` | MERGE and lookups join on type + normalized; cluster key matches UNIQUE. |
| **IDR_CORE_IDENTIFIER_LINK** | Clustering key: `(source_type, is_active, created_at)` or `(is_active, source_type)` | Extract and matching filter by is_active and source_type; incremental uses created_at. |
| **IDR_CORE_MATCH_RESULTS** | Clustering key: `(is_active)` or `(is_active, new_source_record_id)` | Update_clusters and matching filter is_active; NOT EXISTS checks (new, matched) pairs. |
| **IDR_CORE_CLUSTER** | Clustering key: `(status)** | Most reads filter status = 'ACTIVE'. |
| **IDR_CORE_EVENT_LOG** | Clustering key: `(event_type)** or by event timestamp if present | Progress and timing queries filter by event_type and time. |

**Notes:**
- Add clustering only after measuring; Snowflake may already choose good micro-partitions.
- Ensure `IDR_CORE_MATCH_RESULTS` has an `is_active` column (and optionally `rule_id`) if the INSERT uses them.

---

## Optional logic follow-ups

1. **require_different_record:** Rule column exists but is not used; `a.source_record_id < b.source_record_id` already ensures different records. No change needed unless you want explicit handling (e.g. skip when same record).
2. **Household rules:** Currently skipped in the rule loop (`matchType === "HOUSEHOLD" continue`); householdMatches is always 0. Revisit when household matching is implemented.
3. **Full re-match:** No built-in “run matching for all pairs” (ignore _new_sources); add a parameter or one-off script if you need to backfill edges for existing records.
