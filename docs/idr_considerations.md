# IDR Architecture Design Decisions

This document captures the key architectural decisions for the Identity Resolution (IDR) system. These decisions were made to support incremental updates, cluster evolution with lineage tracking, and a golden record that reflects IDR signals.

---

## Core Principles

| # | Principle | Description |
|---|-----------|-------------|
| 1 | **Incremental updates** | No TRUNCATE; append-only or merge patterns |
| 2 | **Cluster evolution + lineage** | Track splits/merges; know WHY changes happened |
| 3 | **Golden record from IDR signals** | Profile is DERIVED, not independently maintained |

---

## Decision 1: Cluster Merge Strategy

### Context
When the IDR system determines that two previously separate clusters (e.g., CLU-001 and CLU-002) actually represent the same real-world person, we need to consolidate them into a single traveler identity.

### Question
When two clusters merge, what should happen to the traveler_id?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| **Survivor wins** | One ID survives (e.g., CLU-001), the other (CLU-002) is marked as "merged into CLU-001". Downstream systems see only CLU-001. | Minimal disruption to downstream; clear lineage | Need to track "merged_into" references |
| Create new ID | Both old IDs retired, new CLU-003 created. Clean break. | Clean semantics | All downstream systems must update references; more churn |
| Keep both active | Both IDs remain valid and point to same resolved profile | Backward compatible | Adds complexity; which ID to use? |

### Decision
**Survivor wins**

### Rationale
This approach minimizes disruption to downstream systems while maintaining clear lineage. Systems that reference CLU-001 continue to work; systems referencing CLU-002 can follow the "merged_into" pointer.

---

## Decision 2: Survivor Selection Rule

### Context
When merging clusters, we need a deterministic rule to decide which traveler_id "survives" and which gets marked as merged.

### Question
How should we pick which traveler_id survives when clusters merge?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| **Oldest ID** | The traveler_id created first survives (CLU-001 beats CLU-002) | Stable, predictable, simple | May not reflect data quality |
| Highest confidence | The cluster with better match confidence survives | Data quality driven | Confidence can change; less stable |
| Most identifiers | The cluster with more linked identifiers/sources survives | Richer profile wins | Gaming potential; complexity |
| Has loyalty ID | Prefer the cluster that has a loyalty program membership | Business value driven | Not all travelers have loyalty |

### Decision
**Oldest ID**

### Rationale
Stability and predictability are paramount. Using the oldest ID ensures that long-standing customer references remain valid. This also prevents "ID churn" where the surviving ID could change based on fluctuating confidence scores or identifier counts.

---

## Decision 3: Lineage Tracking Depth

### Context
As clusters evolve over time (merges, splits, reassignments), we need to track the history for audit, debugging, and compliance purposes.

### Question
When a cluster changes, how much history do we need to preserve?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| One level back | Only track immediate parent. Know what it was before, but not full history chain. | Simple, low storage | Can't trace full history |
| **Full history** | Track complete history chain: CLU-005 <- CLU-003 <- CLU-001. Full audit trail. | Complete lineage; can trace any ID back to origin | More storage; query complexity |
| Event sourced | Keep full event log of every change. Can reconstruct state at any point in time. | Ultimate flexibility; time-travel queries | Highest complexity and storage |

### Decision
**Full history**

### Rationale
Regulatory compliance and customer service scenarios require the ability to trace how a traveler identity evolved. If a customer disputes their profile, we need to explain the full chain of events. Full history provides this without the complexity of full event sourcing.

### Example Lineage Chain
```
CLU-001 (created 2024-01-15)
    ^
    merged_into
    ^
CLU-003 (created 2024-06-20, merged 2024-08-10)
    ^
    merged_into  
    ^
CLU-007 (created 2025-01-05, merged 2025-02-01)
```

---

## Decision 4: Golden Record Freshness

### Context
The golden record (TRAVELER_PROFILE) is consumed by downstream applications (customer service UI, marketing systems, analytics). We need to balance freshness requirements against compute costs.

### Question
How fresh does the golden record need to be after source data changes?

### Options Considered

| Option | Description | Use Case | Cost |
|--------|-------------|----------|------|
| Real-time (seconds) | Updates within seconds of source data change | Call center needs instant view | High - continuous processing |
| **Near real-time (1-5 min)** | Updates within minutes | Most operational use cases | Medium - scheduled micro-batches |
| Periodic (hourly) | Updates within an hour | Reporting, analytics | Low - hourly jobs |
| Batch (daily/on-demand) | Manual trigger or overnight | Cost-sensitive, historical analysis | Lowest - daily batch |

### Decision
**Near real-time (1-5 min)**

### Rationale
A 1-5 minute delay is acceptable for most customer service and operational scenarios while keeping compute costs manageable. This can be achieved with Snowflake Dynamic Tables (TARGET_LAG = '1 minute') or Tasks scheduled at short intervals.

### Implementation Options
- Dynamic Table with `TARGET_LAG = '1 minute'`
- Stream + Task triggered every 1-5 minutes
- Hybrid: DT for aggregates, Task for IDR logic

---

## Decision 5: Manual Override Capability

### Context
Automated matching rules may produce incorrect results. Business users may have additional context (customer called in, legal requirement) that the algorithm doesn't have.

### Question
Should analysts be able to manually override IDR decisions?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| Yes - approve/reject only | Analysts can approve/reject matches in PENDING_REVIEW status | Controlled intervention | Limited flexibility |
| **Yes - full override** | Analysts can also force-link or force-split clusters regardless of algorithm | Maximum flexibility for edge cases | Risk of inconsistent decisions |
| No - fully automated | IDR is fully automated. No human intervention. | Consistency; no manual bottleneck | Can't handle edge cases |

### Decision
**Yes - full override**

### Rationale
Real-world identity resolution encounters edge cases that algorithms cannot handle: legal name changes, identity theft corrections, corporate travel coordinators using shared emails, etc. Full override capability ensures these can be resolved.

### Override Types Supported
1. **Approve match** - Confirm a PENDING_REVIEW match
2. **Reject match** - Reject a PENDING_REVIEW or even auto-matched pair
3. **Force link** - Manually link two identifiers/clusters that algorithm didn't match
4. **Force split** - Manually separate a cluster into two distinct travelers

---

## Decision 6: Override Durability

### Context
When an analyst manually overrides a decision (e.g., force-splits a cluster because they know it's two different people), we need to decide how the system handles future data that might contradict this.

### Question
Should manual decisions be permanent or can new data override them?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| Permanent | Manual decisions are permanent. New data won't re-link what an analyst split. | Respects human judgment | May miss legitimate corrections |
| **Override with strong signal** | Manual decisions hold until stronger evidence appears (e.g., same passport found) | Balanced approach | Need to define "strong signal" |
| Time-limited | Manual decisions expire after a time period and get re-evaluated | Ensures review | Creates unpredictable behavior |

### Decision
**Override with strong signal**

### Rationale
Human decisions should be respected, but not at the cost of ignoring definitive evidence. If an analyst splits CLU-001 into two people, but later a booking shows both have the same passport number, the system should flag this for re-review.

### Strong Signal Definition

| Signal | Strength | Can Override Manual Decision? |
|--------|----------|------------------------------|
| Same Passport Number | Very High | Yes |
| Same Loyalty ID | Very High | Yes |
| Same Known Traveler Number | High | Yes |
| Same Email + Phone + DOB | Medium | Flag for review |
| Fuzzy name match | Low | No |

---

## Decision 7: Conflict Resolution Strategy

### Context
When multiple sources provide different values for the same attribute (e.g., LOYALTY says DOB is 1985-03-15, BOOKING says 1985-03-51), we need a deterministic way to pick the "golden" value.

### Question
How should we resolve conflicting attribute values?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| Most recent | Latest data assumed most accurate | Simple; captures updates | Recent data may have errors |
| **Source priority** | Source system priority (e.g., LOYALTY > BOOKING) | Trusted sources win | All attributes use same priority |
| Majority wins | If 3 sources say 'John' and 1 says 'Jon', use 'John' | Democratic | May perpetuate common errors |
| Attribute-specific | Different rules for different attributes | Most accurate | Complex to maintain |

### Decision
**Source priority**

### Rationale
Source priority provides a clear, auditable rule. Loyalty data is typically higher quality because it's customer-provided and verified. Booking data may have typos from rushed reservations.

---

## Decision 8: Source System Priority

### Context
Given the source priority strategy, we need to define the explicit ranking of source systems.

### Question
What should the source system priority order be?

### Options Considered

| Option | Description |
|--------|-------------|
| **LOYALTY > BOOKING** | LOYALTY_MEMBER is most trusted (verified customer data), then BOOKING (transaction data) |
| Attribute-dependent | Depends on the attribute. Loyalty best for tier/miles, Booking best for travel docs. |
| Custom ranking | Define custom ranking based on business context |

### Decision
**LOYALTY > BOOKING**

### Rationale
Loyalty program data is typically entered by the customer themselves, verified through account creation, and updated deliberately. Booking data is often entered quickly during purchase, may be entered by third parties (travel agents), and more prone to errors.

### Source Priority Table

| Rank | Source System | Rationale |
|------|---------------|-----------|
| 1 | LOYALTY_MEMBER | Customer-verified, account-based |
| 2 | BOOKING | Transaction data, may have agent entry |
| 3 | WEB_SESSION | Behavioral, less verified |
| 4 | CALL_CENTER | Agent-entered, variable quality |

---

## Decision 9: New Source Integration

### Context
The IDR system will need to integrate additional source systems over time (e.g., CALL_CENTER, MOBILE_APP, PARTNER_AIRLINE).

### Question
How should new sources integrate with IDR?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| **Code-based (procedures)** | Adding a new source requires code changes to extraction procedures | Full control over transformations; testable | Slower to add; requires deployment |
| Config-driven (metadata) | Source mappings defined in a config table | Fast to add new sources | Limited transformation capability |
| Hybrid | Config for simple mappings, code for complex transformations | Best of both | Two patterns to maintain |

### Decision
**Code-based (procedures)**

### Rationale
Each source system has unique data quality characteristics, field mappings, and normalization requirements. Code-based integration ensures proper handling of these nuances and allows thorough testing before deployment.

### New Source Onboarding Process
1. Analyze source data structure and quality
2. Define identifier extraction logic
3. Create/modify SP_EXTRACT_IDENTIFIERS procedure
4. Add source to priority ranking table
5. Test with sample data
6. Deploy and run incremental IDR

---

## Decision 10: Golden Record Schema Extensibility

### Context
The golden record will need to accommodate new attributes over time as business requirements evolve.

### Question
How should the schema handle future attribute additions?

### Options Considered

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| Hybrid (columns + JSON) | Fixed columns for known attributes, plus a JSON column for flexible/future attributes | Flexibility for unknowns | JSON harder to query/index |
| EAV (Entity-Attribute-Value) | All resolved attributes stored as key-value pairs | Maximum flexibility | Complex queries; poor performance |
| **Fixed schema** | Fixed columns only. Schema changes needed for new attributes. | Simple queries; type safety; best performance | Requires migration for new attributes |

### Decision
**Fixed schema**

### Rationale
Fixed schema provides the best query performance, type safety, and is easiest for downstream consumers to understand. Schema changes in Snowflake are low-risk operations. The added discipline of explicit schema changes ensures new attributes are properly considered.

### Schema Evolution Process
1. Define new attribute requirements
2. Determine source priority for new attribute
3. Add column to TRAVELER_PROFILE (or Dynamic Table definition)
4. Update golden record generation logic
5. Backfill existing records if needed

---

## Decision Summary

| # | Area | Decision | Key Implication |
|---|------|----------|-----------------|
| 1 | Cluster Merge | Survivor wins | Need `merged_into` tracking |
| 2 | Survivor Selection | Oldest ID | Stable, predictable IDs |
| 3 | Lineage Depth | Full history | Complete audit trail |
| 4 | Freshness | Near real-time (1-5 min) | Dynamic Table or frequent Task |
| 5 | Manual Override | Full override | Support force-link and force-split |
| 6 | Override Durability | Strong signal can override | Define signal strength hierarchy |
| 7 | Conflict Resolution | Source priority | LOYALTY > BOOKING |
| 8 | Source Priority | LOYALTY > BOOKING | Clear hierarchy |
| 9 | New Sources | Code-based | Procedure modifications |
| 10 | Schema | Fixed | Explicit columns, migrations |

---

## Decision 11: Processing Architecture

### Context
We need to decide how to handle incremental updates from multiple source tables.

### Question
How should the system process changes from multiple source streams?

### Decision
**Single task with unified batch processing**

### Rationale
- Multiple streams (LOYALTY_MEMBER_STREAM, BOOKING_STREAM) feed a single task
- Task runs every 1 minute, only when streams have data
- Records accumulate in streams between task runs (no race conditions)
- Atomic transaction ensures consistency across all operations

---

## Decision 12: Cluster Data Storage

### Context
We need to track which matches formed each cluster for audit purposes.

### Question
Should IDR_CORE_CLUSTER store references to the matches that formed it?

### Decision
**Store both identifier_ids[] AND match_ids[] arrays**

### Rationale
- `identifier_ids[]` - All identifiers in the cluster
- `match_ids[]` - All match decisions that built the cluster
- Enables audit trail without querying match log
- Supports UI display of "why these identifiers are grouped"

---

## Decision 13: Metric Derivation (total_bookings)

### Context
The golden record needs running counters like `total_bookings` that update with source data.

### Question
How should derived metrics like total_bookings be calculated?

### Decision
**Derive through TRAVELER_IDENTIFIERS join in Dynamic Table**

### Rationale
Path: `IDR_CORE_CLUSTER.identifier_ids[]` → `TRAVELER_IDENTIFIERS (source_system='BOOKING')` → `COUNT DISTINCT source_id`

This keeps data normalized while Dynamic Table handles automatic refresh.

---

## Decision 14: Data Retention

### Context
With soft deletes, TRAVELER_IDENTIFIERS will grow over time.

### Question
How should we handle data retention and cleanup?

### Decision
**Deferred - to be designed separately**

### Rationale
Cleanup strategy requires analysis of:
- Regulatory requirements for data retention
- Query patterns on historical data
- Storage cost considerations

> **TODO**: Define cleanup strategy as separate design document.

---

## Decision Summary

| # | Area | Decision | Key Implication |
|---|------|----------|-----------------|
| 1 | Cluster Merge | Survivor wins | Need `merged_into` tracking |
| 2 | Survivor Selection | Oldest ID | Stable, predictable IDs |
| 3 | Lineage Depth | Full history | Complete audit trail |
| 4 | Freshness | Near real-time (1-5 min) | Dynamic Table or frequent Task |
| 5 | Manual Override | Full override | Support force-link and force-split |
| 6 | Override Durability | Strong signal can override | Define signal strength hierarchy |
| 7 | Conflict Resolution | Source priority | LOYALTY > BOOKING |
| 8 | Source Priority | LOYALTY > BOOKING | Clear hierarchy |
| 9 | New Sources | Code-based | Procedure modifications |
| 10 | Schema | Fixed | Explicit columns, migrations |
| 11 | Processing | Single unified task | Streams → batch → atomic processing |
| 12 | Cluster Storage | identifier_ids[] + match_ids[] | Full audit trail in cluster |
| 13 | Metrics | Derived via DT join | total_bookings from source_id count |
| 14 | Retention | Deferred | Separate design needed |

---

## Next Steps

Architecture documented in `idr_target_architecture.md`. Ready for implementation.
