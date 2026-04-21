import os
import json as json_module
import logging
import queue
import threading
import time
from datetime import datetime, timedelta, timezone
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any, Tuple
from collections import defaultdict, deque
import snowflake.connector
from contextlib import asynccontextmanager, contextmanager
from concurrent.futures import ThreadPoolExecutor

logger = logging.getLogger(__name__)

IDR_DATABASE = os.getenv("IDR_DATABASE", "SSP_360")
# Default lookback for dashboard pipeline summary tiles and pipeline-sankey (minutes).
DASH_PIPELINE_FLOW_SUMMARY_MINUTES = 1440

SPCS_TOKEN_PATH = '/snowflake/session/token'

# Max pooled Snowflake sessions per process. Dashboard uses ~10 concurrent tasks; leave headroom.
# Set SNOWFLAKE_POOL_MAX=0 to disable pooling (fresh connect + close per with-block).
SNOWFLAKE_POOL_MAX = int(os.getenv("SNOWFLAKE_POOL_MAX", "16"))
# Open this many sessions at process start (parallel). First dashboard load still needs ~10 conns at
# once; pooling alone only helps the *second* request unless we warm. Set SNOWFLAKE_POOL_WARM=0 to
# skip (faster uvicorn start, cold first dashboard).
_default_pool_warm = min(14, SNOWFLAKE_POOL_MAX) if SNOWFLAKE_POOL_MAX > 0 else 0
SNOWFLAKE_POOL_WARM = int(os.getenv("SNOWFLAKE_POOL_WARM", str(_default_pool_warm)))


def is_running_in_spcs():
    return os.path.exists(SPCS_TOKEN_PATH)


def _new_snowflake_connection():
    if is_running_in_spcs():
        with open(SPCS_TOKEN_PATH, 'r') as f:
            token = f.read()
        return snowflake.connector.connect(
            host=os.getenv('SNOWFLAKE_HOST'),
            account=os.getenv('SNOWFLAKE_ACCOUNT'),
            token=token,
            authenticator='oauth',
            warehouse="IDR_DEMO_WH",
            database=IDR_DATABASE,
            schema="GOLD",
        )
    return snowflake.connector.connect(
        connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME", "aws-east1"),
        warehouse="IDR_DEMO_WH",
        database=IDR_DATABASE,
        schema="GOLD",
    )


class _SnowflakePool:
    """Thread-safe pool: reuse sessions across requests to avoid repeated auth / warehouse resume."""

    def __init__(self, max_size: int, factory):
        self._max_size = max(1, max_size)
        self._factory = factory
        self._idle: "queue.Queue" = queue.Queue(maxsize=self._max_size)
        self._lock = threading.Lock()
        self._live = 0

    def _discard(self, conn) -> None:
        try:
            if conn is not None and not conn.is_closed():
                conn.close()
        except Exception:
            pass
        with self._lock:
            self._live -= 1

    @contextmanager
    def checkout(self):
        conn = None
        try:
            try:
                conn = self._idle.get_nowait()
            except queue.Empty:
                with self._lock:
                    if self._live < self._max_size:
                        self._live += 1
                        created_here = True
                    else:
                        created_here = False
                if created_here:
                    try:
                        conn = self._factory()
                    except Exception:
                        with self._lock:
                            self._live -= 1
                        raise
                else:
                    conn = self._idle.get()
            if getattr(conn, "is_closed", lambda: False)():
                dead = conn
                conn = None
                self._discard(dead)
                conn = self._factory()
                with self._lock:
                    self._live += 1
            yield conn
        finally:
            if conn is None:
                return
            try:
                if conn.is_closed():
                    self._discard(conn)
                    return
                is_v = getattr(conn, "is_valid", None)
                if callable(is_v) and not is_v():
                    self._discard(conn)
                    return
            except Exception:
                self._discard(conn)
                return
            try:
                self._idle.put_nowait(conn)
            except queue.Full:
                self._discard(conn)

    def close_all(self) -> None:
        while True:
            try:
                c = self._idle.get_nowait()
            except queue.Empty:
                break
            self._discard(c)

    def warm(self, n: int) -> int:
        """Open up to n connections in parallel and place them on the idle queue (startup only)."""
        n = min(max(0, n), self._max_size)
        if n <= 0:
            return 0

        def _make():
            return self._factory()

        conns: List[Any] = []
        workers = min(n, 12)
        with ThreadPoolExecutor(max_workers=workers) as ex:
            futures = [ex.submit(_make) for _ in range(n)]
            for fut in futures:
                try:
                    conns.append(fut.result())
                except Exception:
                    logger.exception("Snowflake pool warm: connection failed")

        added = 0
        for c in conns:
            with self._lock:
                if self._live >= self._max_size:
                    try:
                        if c is not None and not c.is_closed():
                            c.close()
                    except Exception:
                        pass
                    continue
                self._live += 1
            try:
                self._idle.put_nowait(c)
                added += 1
            except queue.Full:
                self._discard(c)
        return added


_snowflake_pool: Optional[_SnowflakePool] = None
_snowflake_pool_lock = threading.Lock()


def _get_snowflake_pool() -> _SnowflakePool:
    global _snowflake_pool
    if _snowflake_pool is None:
        with _snowflake_pool_lock:
            if _snowflake_pool is None:
                _snowflake_pool = _SnowflakePool(SNOWFLAKE_POOL_MAX, _new_snowflake_connection)
    return _snowflake_pool


@contextmanager
def get_connection():
    if SNOWFLAKE_POOL_MAX <= 0:
        conn = _new_snowflake_connection()
        try:
            yield conn
        finally:
            try:
                if not conn.is_closed():
                    conn.close()
            except Exception:
                pass
        return
    with _get_snowflake_pool().checkout() as conn:
        yield conn


@asynccontextmanager
async def _ssp_app_lifespan(_app: FastAPI):
    if SNOWFLAKE_POOL_MAX > 0 and SNOWFLAKE_POOL_WARM > 0:
        pool = _get_snowflake_pool()
        n = min(SNOWFLAKE_POOL_WARM, SNOWFLAKE_POOL_MAX)
        t0 = time.perf_counter()
        added = pool.warm(n)
        logger.info(
            "Snowflake pool warm: %d/%d sessions ready in %.2fs (set SNOWFLAKE_POOL_WARM=0 to skip)",
            added,
            n,
            time.perf_counter() - t0,
        )
    yield
    global _snowflake_pool
    with _snowflake_pool_lock:
        p = _snowflake_pool
        _snowflake_pool = None
    if p is not None:
        try:
            p.close_all()
        except Exception:
            logger.exception("Snowflake pool shutdown")


app = FastAPI(title="SSP 360 API", version="1.0.0", lifespan=_ssp_app_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class IdentityProfile(BaseModel):
    identity_id: str
    display_name: Optional[str]
    primary_hem: Optional[str]
    primary_uid2: Optional[str]
    primary_rampid: Optional[str]
    primary_ppid: Optional[str]
    primary_device_id: Optional[str]
    primary_cookie: Optional[str]
    device_count: Optional[int]
    id_type_count: Optional[int]
    source_count: Optional[int]
    source_types: Optional[List[str]] = None
    geo_country: Optional[str]
    geo_metro: Optional[str]
    confidence_score: Optional[float]
    first_seen: Optional[str]
    last_seen: Optional[str]
    connected_cluster_count: Optional[int] = Field(
        default=None,
        description="Rows in IDR_ML_CANDIDATE_PAIRS involving this cluster (list endpoint).",
    )

class IdentityListResponse(BaseModel):
    identities: List[IdentityProfile]
    """Row count matching current filters (search); use for pagination."""
    total: int
    showing: int
    page: int = 1
    page_size: int = 25


class IdentityFilterSourceOption(BaseModel):
    """value and label are the configured source table name (filter expands to identifier_link.source_type)."""

    value: str
    label: str
    priority: Optional[int] = None


class IdentityFilterSourcesResponse(BaseModel):
    sources: List[IdentityFilterSourceOption]
    ui_mode: str  # "checkbox" | "multiselect"
    checkbox_threshold: int = 8


class LinkedIdentifier(BaseModel):
    identifier_type: str
    identifier_value: str
    source_system: str
    is_primary: bool

class IdentityDetail(BaseModel):
    profile: IdentityProfile
    identifiers: List[LinkedIdentifier]
    tapad_person_ids: Optional[str]
    experian_person_ids: Optional[str]
    household_ids: Optional[str]
    audience_segments: Optional[str]

class SourceRecord(BaseModel):
    record_id: str
    source: str
    name: Optional[str]
    identifiers: Optional[List[str]]

class MatchExplanation(BaseModel):
    match_id: str
    identifier_1: str
    identifier_2: str
    match_type: str
    match_rule: str
    rule_description: Optional[str]
    match_score: float
    weight: Optional[str]
    source_1: Optional[str]
    source_2: Optional[str]
    processed_at: Optional[str]
    match_details: Optional[dict]

class WeakLinkSignal(BaseModel):
    label: str
    value: str


class WeakLinkPairEvidence(BaseModel):
    """One row from SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE (fingerprint co-observation across clusters)."""

    evidence_type: str
    device_fingerprint: Optional[str] = None
    source_record_id_a: Optional[str] = None
    source_record_id_b: Optional[str] = None
    """Active IDR_CORE_CLUSTER.CLUSTER_ID containing SOURCE_RECORD_ID_A (from IDR_CORE_CLUSTER.SOURCE_RECORD_IDS)."""
    record_cluster_id_a: Optional[str] = None
    """Active IDR_CORE_CLUSTER.CLUSTER_ID containing SOURCE_RECORD_ID_B."""
    record_cluster_id_b: Optional[str] = None
    observed_at: Optional[str] = None
    publisher_id_a: Optional[str] = None
    publisher_id_b: Optional[str] = None
    fingerprint_rarity: Optional[float] = None
    """Populated for EVIDENCE_TYPE = SCORE_SNAPSHOT (ML_SCORE column)."""
    ml_score: Optional[float] = None
    """Populated for SCORE_SNAPSHOT: FEATURE_VALUES VARIANT (score_details-shaped JSON)."""
    score_snapshot_details: Optional[dict] = None


class WeakLink(BaseModel):
    pair_id: str
    cluster_id_a: str
    cluster_id_b: str
    ml_score: Optional[float] = None
    status: str
    ml_tier: Optional[str] = None
    confidence_level: Optional[str] = None
    fingerprint_overlap_count: int
    last_seen: Optional[str] = None
    score_details: Optional[dict] = None
    """Human-readable bullets derived from SCORE_DETAILS (feature importances, summary text, etc.)."""
    reasoning_lines: List[str] = Field(default_factory=list)
    """Short plain-English interpretation of the score and key signals."""
    english_summary: Optional[str] = None
    """Formatted key metrics for the UI (labels + display strings)."""
    signal_rows: List[WeakLinkSignal] = Field(default_factory=list)
    """Latest FINGERPRINT_MATCH row: participating source records / device for this pair."""
    fingerprint_match_evidence: Optional[WeakLinkPairEvidence] = None
    """Latest SCORE_SNAPSHOT row: ML score + FEATURE_VALUES for the edge (same pair as fingerprint match)."""
    score_snapshot_evidence: Optional[WeakLinkPairEvidence] = None
    """Graph/event nodes: at most one FINGERPRINT_MATCH (same as fingerprint_match_evidence when present)."""
    pair_evidence: List[WeakLinkPairEvidence] = Field(default_factory=list)
    """SOURCE_RECORD_IDS from SILVER.IDR_CORE_CLUSTER for cluster_id_a (active cluster); cluster \"events\"."""
    cluster_a_events: List[str] = Field(default_factory=list)
    """SOURCE_RECORD_IDS from SILVER.IDR_CORE_CLUSTER for cluster_id_b."""
    cluster_b_events: List[str] = Field(default_factory=list)


class ConnectedClusterGraphPair(BaseModel):
    """One ML candidate pair + resolved cluster members + latest evidence rows for the ego graph."""

    pair_id: str
    cluster_id_a: str
    cluster_id_b: str
    partner_cluster_id: str
    ml_score: Optional[float] = None
    status: str
    ml_tier: Optional[str] = None
    confidence_level: Optional[str] = None
    fingerprint_overlap_count: int = 0
    last_seen: Optional[str] = None
    score_details: Optional[dict] = None
    cluster_a_source_record_ids: List[str] = Field(default_factory=list)
    cluster_b_source_record_ids: List[str] = Field(default_factory=list)
    fingerprint_matches: List[WeakLinkPairEvidence] = Field(default_factory=list)
    score_snapshot: Optional[WeakLinkPairEvidence] = None


class ConnectedClustersGraphBundle(BaseModel):
    ego_cluster_id: str
    """BFS hop count from ego: 0 = ego, 1 = direct partners, 2+ = expanded neighbors."""
    cluster_depth: Dict[str, int] = Field(default_factory=dict)
    """First cluster that discovered this node in BFS (None for ego)."""
    cluster_parent: Dict[str, Optional[str]] = Field(default_factory=dict)
    pairs: List[ConnectedClusterGraphPair] = Field(default_factory=list)


class IDRExplanation(BaseModel):
    identity_id: str
    cluster_confidence: Optional[float] = None
    rules_applied: List[str]
    total_identifiers: int
    source_systems: List[str]
    matches: List[MatchExplanation]
    source_records: List[SourceRecord]


class AISummary(BaseModel):
    summary: str
    prompt: str

class ConfidenceBuckets(BaseModel):
    high: int
    medium: int
    low: int


class RunDelta(BaseModel):
    """Pipeline run stats from IDR_COMPLETE event_details (optional run_id = latest)."""

    run_id: Optional[str] = None
    new_clusters: Optional[int] = None
    updated_clusters: Optional[int] = None
    merged_clusters: Optional[int] = None
    # Cluster-to-cluster ML candidates from IDR_COMPLETE stages.ml_scoring
    candidate_matches: Optional[int] = None


class MergeSourceShare(BaseModel):
    label: str
    pct: float
    weight: float


class RuleDriver(BaseModel):
    rule_label: str
    count: int


class OperationalAlert(BaseModel):
    key: str
    title: str
    detail: str
    severity: str  # warn | info


class IdentityHealth(BaseModel):
    score: int
    summary: str


class DashboardStats(BaseModel):
    total_identities: int
    total_clusters: int
    total_source_records: int
    # 0 = all-time pipeline totals; >0 = would be lookback minutes (reserved / future use).
    pipeline_flow_window_minutes: int = Field(default=0)
    pipeline_events_ingested: int = 0
    pipeline_clusters_created: int = 0
    # 1 - (active_clusters / distinct source_record_ids on those clusters); None if N=0
    global_dedupe_ratio: Optional[float] = None
    avg_confidence: Optional[float]
    source_breakdown: Dict[str, int]
    id_type_breakdown: Dict[str, int]
    confidence_buckets: ConfidenceBuckets
    run_delta: RunDelta
    merge_source_shares: List[MergeSourceShare]
    rule_drivers: List[RuleDriver]
    alerts: List[OperationalAlert]
    health: IdentityHealth
    # Present only when GET /api/dashboard?profile=true (per parallel Snowflake task, milliseconds).
    timings_ms: Optional[Dict[str, float]] = None
    dashboard_wall_ms: Optional[float] = None


class MatchingRule(BaseModel):
    rule_id: str
    rule_name: str
    rule_description: Optional[str] = None
    rule_priority: Optional[int] = None
    match_type: Optional[str] = None
    anchor_field: Optional[str] = None
    fuzzy_algorithm: Optional[str] = None
    fuzzy_threshold: Optional[float] = None
    base_score: Optional[float] = None
    auto_match_threshold: Optional[float] = None
    require_cross_source: Optional[bool] = None
    require_different_record: Optional[bool] = None
    is_active: Optional[bool] = None


_rules_cache = None
_rules_cache_time = None

def get_matching_rules_map(conn):
    global _rules_cache, _rules_cache_time
    import time
    if _rules_cache and _rules_cache_time and (time.time() - _rules_cache_time) < 300:
        return _rules_cache
    cursor = conn.cursor()
    cursor.execute(f"""
        SELECT rule_id, rule_description, base_score, match_type
        FROM {IDR_DATABASE}.CONFIG.IDR_MATCHING_RULES 
        WHERE is_active = TRUE
    """)
    rules = {}
    for row in cursor.fetchall():
        rules[row[0]] = {
            "description": row[1] or f"{row[3]} matching rule",
            "weight": f"{int((row[2] or 1.0) * 100)}%"
        }
    _rules_cache = rules
    _rules_cache_time = time.time()
    return rules

def _detect_source_system(record_id: str) -> str:
    if record_id.startswith('TAPREC'):
        return 'TAPAD_GRAPH'
    elif record_id.startswith('EXPREC'):
        return 'EXPERIAN_GRAPH'
    return 'SSP_BID_REQUEST'


@app.get("/api/config/matching-rules", response_model=List[MatchingRule])
def get_config_matching_rules():
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT RULE_ID, RULE_NAME, RULE_DESCRIPTION, RULE_PRIORITY, MATCH_TYPE,
                   ANCHOR_FIELD, FUZZY_ALGORITHM, FUZZY_THRESHOLD, BASE_SCORE,
                   AUTO_MATCH_THRESHOLD, REQUIRE_CROSS_SOURCE, REQUIRE_DIFFERENT_RECORD, IS_ACTIVE
            FROM {IDR_DATABASE}.CONFIG.IDR_MATCHING_RULES
            ORDER BY RULE_PRIORITY ASC NULLS LAST
        """)
        rows = cursor.fetchall()
        return [
            MatchingRule(
                rule_id=r[0], rule_name=r[1], rule_description=r[2],
                rule_priority=r[3], match_type=r[4], anchor_field=r[5],
                fuzzy_algorithm=r[6], fuzzy_threshold=r[7], base_score=r[8],
                auto_match_threshold=r[9], require_cross_source=r[10],
                require_different_record=r[11], is_active=r[12],
            )
            for r in rows
        ]


@app.get("/health")
def health_check():
    return {"status": "healthy"}


def _friendly_table_merge_label(table_key: str) -> str:
    u = (table_key or "").upper()
    if "TAPAD" in u:
        return "Tapad Graph"
    if "EXPERIAN" in u:
        return "Experian Graph"
    if "BID" in u or "SSP" in u or u.startswith("STD_SSP"):
        return "SSP Bid Requests"
    return table_key or "Other"


def _merge_weights_from_idr_complete(d: Dict[str, Any]) -> Dict[str, float]:
    t = d.get("totals") or {}
    sr = t.get("source_records") or {}
    by_table = sr.get("by_table") or {}
    weights: Dict[str, float] = {}
    for tbl, info in by_table.items():
        ins = int(info.get("inserts") or 0) if isinstance(info, dict) else 0
        if ins <= 0:
            continue
        label = _friendly_table_merge_label(str(tbl))
        weights[label] = weights.get(label, 0.0) + float(ins)
    if not weights:
        # Same shape as _accumulate_idr_complete_sankey: many runs omit by_table but set standardize counts.
        stages = d.get("stages") or {}
        std_counts = (stages.get("standardize") or {}).get("table_counts") or {}
        for tbl, cnt in std_counts.items():
            if isinstance(cnt, (int, float)) and cnt > 0:
                tstr = str(tbl)
                full_name = tstr + "_RAW" if not tstr.endswith("_RAW") else tstr
                label = _friendly_table_merge_label(full_name)
                weights[label] = weights.get(label, 0.0) + float(cnt)
    return weights


def _merge_weights_from_source_breakdown(sb: Dict[str, Any]) -> Dict[str, float]:
    """Approximate merge-share buckets from IDENTIFIER_LINK source_type counts (dashboard source_breakdown)."""
    weights: Dict[str, float] = {}
    for raw_key, cnt in sb.items():
        try:
            n = int(cnt or 0)
        except (TypeError, ValueError):
            continue
        if n <= 0:
            continue
        k = str(raw_key or "").upper()
        if "TAPAD" in k:
            lbl = "Tapad Graph"
        elif "EXPERIAN" in k or k.startswith("EXP"):
            lbl = "Experian Graph"
        else:
            lbl = "SSP Bid Requests"
        weights[lbl] = weights.get(lbl, 0.0) + float(n)
    return weights


def _merge_weights_from_match_rows(rows: List[Tuple[Any, ...]]) -> Dict[str, float]:
    weights: Dict[str, float] = defaultdict(float)
    for new_id, matched_id in rows:
        s1 = _detect_source_system(str(new_id or ""))
        s2 = _detect_source_system(str(matched_id or ""))
        lbl1 = (
            "Tapad Graph"
            if s1 == "TAPAD_GRAPH"
            else "Experian Graph"
            if s1 == "EXPERIAN_GRAPH"
            else "SSP Bid Requests"
        )
        lbl2 = (
            "Tapad Graph"
            if s2 == "TAPAD_GRAPH"
            else "Experian Graph"
            if s2 == "EXPERIAN_GRAPH"
            else "SSP Bid Requests"
        )
        if lbl1 == lbl2:
            weights[lbl1] += 1.0
        else:
            weights[lbl1] += 0.5
            weights[lbl2] += 0.5
    return dict(weights)


def _weights_to_merge_shares(weights: Dict[str, float]) -> List[MergeSourceShare]:
    total = sum(weights.values())
    if total <= 0:
        return []
    order = ("SSP Bid Requests", "Tapad Graph", "Experian Graph")
    labels = [x for x in order if weights.get(x, 0) > 0] + sorted(
        k for k in weights if k not in order and weights[k] > 0
    )
    out: List[MergeSourceShare] = []
    for lbl in labels:
        w = weights.get(lbl, 0.0)
        if w <= 0:
            continue
        out.append(MergeSourceShare(label=lbl, pct=round(100.0 * w / total, 1), weight=w))
    return out


def _load_idr_complete_payload(cursor: Any, run_id: Optional[str]) -> Tuple[Optional[str], Dict[str, Any]]:
    try:
        if run_id and str(run_id).strip():
            cursor.execute(
                f"""
                SELECT event_id, TO_VARCHAR(event_details)
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                WHERE event_type = 'IDR_COMPLETE'
                  AND (run_id = %s OR event_id = %s)
                LIMIT 1
                """,
                (str(run_id).strip(), str(run_id).strip()),
            )
        else:
            cursor.execute(f"""
                SELECT event_id, TO_VARCHAR(event_details)
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                WHERE event_type = 'IDR_COMPLETE'
                ORDER BY event_timestamp DESC
                LIMIT 1
            """)
        row = cursor.fetchone()
        if not row:
            return None, {}
        return str(row[0]), _parse_snowflake_variant(row[1])
    except Exception:
        return None, {}


def _coerce_int_optional(v: Any) -> Optional[int]:
    if v is None:
        return None
    try:
        if isinstance(v, bool):
            return None
        return int(v)
    except (TypeError, ValueError):
        return None


def _stage_subtree(d: Dict[str, Any], stage_name_lower: str) -> Dict[str, Any]:
    """Resolve stages.<name> with case-insensitive key match (Snowflake / mixed JSON)."""
    stages = d.get("stages")
    if not isinstance(stages, dict):
        return {}
    if stage_name_lower in stages and isinstance(stages[stage_name_lower], dict):
        return stages[stage_name_lower]
    for k, v in stages.items():
        if isinstance(k, str) and k.lower() == stage_name_lower and isinstance(v, dict):
            return v
    return {}


def _candidate_matches_from_idr_complete(d: Dict[str, Any]) -> Optional[int]:
    """
    Cluster-to-cluster ML candidate count from IDR_COMPLETE event_details.
    Primary: stages.ml_scoring.ml_pairs_identified (fallback ml_pairs_scored).
    Also checks nested results.candidates.total_pairs from SP_GENERATE_ML_CANDIDATES-style payloads.
    """
    ml_st = _stage_subtree(d, "ml_scoring")
    for key in ("ml_pairs_identified", "ml_pairs_scored"):
        if key not in ml_st:
            continue
        n = _coerce_int_optional(ml_st.get(key))
        if n is not None:
            return n
    results = ml_st.get("results")
    if isinstance(results, dict):
        cand = results.get("candidates")
        if isinstance(cand, dict):
            for nk in ("total_pairs", "total", "pair_count", "pairs_generated"):
                if nk not in cand:
                    continue
                n = _coerce_int_optional(cand.get(nk))
                if n is not None:
                    return n
    return None


# --- Dashboard: one Snowflake connection per parallel task (connector is not shared across threads). ---
_DASH_PARALLEL_WORKERS = 13
# Default lookback for GET /api/pipeline-sankey when minutes is omitted (Data to Identity, etc.).
DASH_PIPELINE_FLOW_SUMMARY_MINUTES = 1440
# Optional cap for dashboard all-time aggregation (unset or empty = sum every IDR_COMPLETE row).
IDR_COMPLETE_ALL_TIME_CAP = os.getenv("IDR_COMPLETE_ALL_TIME_CAP", "").strip()


def _dash_submit(
    pool: ThreadPoolExecutor,
    name: str,
    timings_store: Optional[Dict[str, float]],
    timings_lock: threading.Lock,
    fn,
    *args,
    **kwargs,
):
    """Run fn in the pool; when timings_store is set, record wall time for this task under name."""

    def work():
        t0 = time.perf_counter()
        try:
            return fn(*args, **kwargs)
        finally:
            if timings_store is not None:
                dt_ms = (time.perf_counter() - t0) * 1000
                with timings_lock:
                    timings_store[name] = round(dt_ms, 2)

    return pool.submit(work)


def _dash_q_total_identities() -> Any:
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(f"SELECT COUNT(*) FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE")
        return cur.fetchone()[0]


def _dash_q_total_clusters() -> Any:
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(f"SELECT COUNT(*) FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER WHERE status = 'ACTIVE'")
        return cur.fetchone()[0]


def _dash_q_total_source_records() -> Any:
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT COUNT(DISTINCT fl.value::VARCHAR)
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                 TABLE(FLATTEN(c.source_record_ids)) fl
            WHERE c.status = 'ACTIVE'
            """
        )
        return cur.fetchone()[0]


def _dash_q_avg_confidence() -> Optional[float]:
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(f"SELECT AVG(CONFIDENCE_SCORE) FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE")
        row = cur.fetchone()
        avg_conf = row[0] if row else None
        return round(float(avg_conf), 3) if avg_conf is not None else None


def _dash_q_source_breakdown() -> Dict[str, Any]:
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT l.source_type, COUNT(DISTINCT l.source_record_id)
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l
            WHERE l.is_active = TRUE
            GROUP BY l.source_type
            """
        )
        return {r[0]: r[1] for r in cur.fetchall()}


def _dash_q_id_type_breakdown() -> Dict[str, Any]:
    with get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT e.identifier_type, COUNT(*)
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e
            WHERE e.is_active = TRUE
            GROUP BY e.identifier_type
            """
        )
        return {r[0]: r[1] for r in cur.fetchall()}


def _dash_q_confidence_buckets() -> ConfidenceBuckets:
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                SELECT
                    SUM(IFF(COALESCE(CONFIDENCE_SCORE, 0) >= 0.9, 1, 0)),
                    SUM(IFF(COALESCE(CONFIDENCE_SCORE, 0) >= 0.6 AND COALESCE(CONFIDENCE_SCORE, 0) < 0.9, 1, 0)),
                    SUM(IFF(COALESCE(CONFIDENCE_SCORE, 0) < 0.6, 1, 0))
                FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE
                """
            )
            hb, mb, lb = cur.fetchone()
            return ConfidenceBuckets(high=int(hb or 0), medium=int(mb or 0), low=int(lb or 0))
    except Exception:
        return ConfidenceBuckets(high=0, medium=0, low=0)


def _dash_q_idr_complete(run_id: Optional[str]) -> Tuple[Optional[str], Dict[str, Any]]:
    with get_connection() as conn:
        cur = conn.cursor()
        return _load_idr_complete_payload(cur, run_id)


def _dash_q_rule_drivers() -> List[RuleDriver]:
    out: List[RuleDriver] = []
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                SELECT COALESCE(r.RULE_NAME, mr.RULE_NAME) AS rule_label, COUNT(*) AS cnt
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_RESULTS mr
                LEFT JOIN {IDR_DATABASE}.CONFIG.IDR_MATCHING_RULES r
                  ON mr.RULE_NAME = r.RULE_ID
                WHERE mr.IS_ACTIVE = TRUE
                GROUP BY COALESCE(r.RULE_NAME, mr.RULE_NAME)
                ORDER BY cnt DESC
                LIMIT 8
                """
            )
            for lbl, cnt in cur.fetchall():
                out.append(RuleDriver(rule_label=str(lbl or "Unknown"), count=int(cnt)))
    except Exception:
        pass
    return out


def _dash_q_vendor_tension() -> int:
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                SELECT COUNT(*)
                FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE
                WHERE COALESCE(CONFIDENCE_SCORE, 0) < 0.6
                  AND TAPAD_PERSON_IDS IS NOT NULL
                  AND EXPERIAN_PERSON_IDS IS NOT NULL
                """
            )
            return int(cur.fetchone()[0] or 0)
    except Exception:
        return 0


def _dash_q_prob_n() -> int:
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                SELECT COUNT(DISTINCT c.cluster_id)
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c
                INNER JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_RESULTS mr
                  ON mr.IS_ACTIVE = TRUE
                INNER JOIN {IDR_DATABASE}.CONFIG.IDR_MATCHING_RULES r
                  ON mr.RULE_NAME = r.RULE_ID
                WHERE c.status = 'ACTIVE'
                  AND ARRAY_CONTAINS(mr.NEW_SOURCE_RECORD_ID::VARIANT, c.SOURCE_RECORD_IDS)
                  AND ARRAY_CONTAINS(mr.MATCHED_SOURCE_RECORD_ID::VARIANT, c.SOURCE_RECORD_IDS)
                  AND (
                    r.MATCH_TYPE = 'VECTOR'
                    OR r.RULE_ID IN ('SSP_R08', 'SSP_R09', 'SSP_R15')
                  )
                """
            )
            return int(cur.fetchone()[0] or 0)
    except Exception:
        return 0


def _dash_q_upgrade_n() -> int:
    try:
        with get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                SELECT COALESCE(SUM(event_details:total_upgraded::INT), 0)
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                WHERE event_type = 'ML_SCORE_UPGRADES'
                """
            )
            return int(cur.fetchone()[0] or 0)
    except Exception:
        return 0


def _dash_q_pipeline_flow_summary_cards() -> Tuple[int, int, int]:
    """(events_ingested, clusters_created, pipeline_flow_window_minutes).

    Sums every IDR_COMPLETE payload since Day-0 (optional IDR_COMPLETE_ALL_TIME_CAP env).
    Third value is always 0 meaning all-time (not a rolling window).
    """

    def _partition_events_from_by_source(by_source: Dict[str, int]) -> Tuple[int, int, int, int]:
        ssp = tapad = experian = 0
        for raw_key, v in by_source.items():
            k = str(raw_key).upper()
            n = int(v or 0)
            if "TAPAD" in k:
                tapad += n
            elif "EXPERIAN" in k:
                experian += n
            else:
                ssp += n
        return ssp, tapad, experian, ssp + tapad + experian

    window_flag = 0  # 0 => all-time totals for dashboard tiles
    try:
        totals, by_source, _, _ = _fetch_pipeline_sankey_state(
            run_id=None, all_time=True,
        )
        events = max(0, int(totals.get("inserts", 0)) + int(totals.get("deletes", 0)))
        _, _, _, summed = _partition_events_from_by_source(by_source)
        total_events = summed if summed > 0 else events
        created = int(totals.get("created", 0) or 0)
        return total_events, created, window_flag
    except Exception:
        return 0, 0, window_flag


@app.get("/api/dashboard", response_model=DashboardStats)
def get_dashboard(
    run_id: Optional[str] = Query(None, description="IDR_COMPLETE event_id for run-scoped deltas"),
    profile: bool = Query(
        False,
        description="If true, response includes timings_ms (per parallel query) and dashboard_wall_ms",
    ),
):
    t_wall = time.perf_counter()
    timings_store: Optional[Dict[str, float]] = {} if profile else None
    timings_lock = threading.Lock()

    confidence_buckets = ConfidenceBuckets(high=0, medium=0, low=0)
    run_delta = RunDelta()
    merge_source_shares: List[MergeSourceShare] = []
    rule_drivers: List[RuleDriver] = []
    alerts: List[OperationalAlert] = []
    health = IdentityHealth(score=0, summary="Loading…")

    with ThreadPoolExecutor(max_workers=_DASH_PARALLEL_WORKERS) as pool:
        f_ti = _dash_submit(pool, "total_identities", timings_store, timings_lock, _dash_q_total_identities)
        f_tc = _dash_submit(pool, "total_clusters", timings_store, timings_lock, _dash_q_total_clusters)
        f_tsr = _dash_submit(pool, "total_source_records", timings_store, timings_lock, _dash_q_total_source_records)
        f_avg = _dash_submit(pool, "avg_confidence", timings_store, timings_lock, _dash_q_avg_confidence)
        f_sb = _dash_submit(pool, "source_breakdown", timings_store, timings_lock, _dash_q_source_breakdown)
        f_itb = _dash_submit(pool, "id_type_breakdown", timings_store, timings_lock, _dash_q_id_type_breakdown)
        f_cb = _dash_submit(pool, "confidence_buckets", timings_store, timings_lock, _dash_q_confidence_buckets)
        f_ic = _dash_submit(pool, "idr_complete", timings_store, timings_lock, _dash_q_idr_complete, run_id)
        f_rd = _dash_submit(pool, "rule_drivers", timings_store, timings_lock, _dash_q_rule_drivers)
        f_vt = _dash_submit(pool, "vendor_tension", timings_store, timings_lock, _dash_q_vendor_tension)
        f_pn = _dash_submit(pool, "probabilistic_clusters", timings_store, timings_lock, _dash_q_prob_n)
        f_un = _dash_submit(pool, "ml_upgrade_clusters", timings_store, timings_lock, _dash_q_upgrade_n)
        f_pfs = _dash_submit(pool, "pipeline_flow_summary", timings_store, timings_lock, _dash_q_pipeline_flow_summary_cards)

        total_identities = f_ti.result()
        total_clusters = f_tc.result()
        total_source_records = f_tsr.result()
        avg_confidence = f_avg.result()
        source_breakdown = f_sb.result()
        id_type_breakdown = f_itb.result()
        confidence_buckets = f_cb.result() or confidence_buckets
        ev_id, d_complete = f_ic.result()
        rule_drivers = f_rd.result()
        vendor_tension = f_vt.result()
        prob_n = f_pn.result()
        upgrade_n = f_un.result()
        pipeline_events_ingested, pipeline_clusters_created, pipeline_flow_window_minutes = f_pfs.result()

    global_dedupe_ratio = None
    if total_source_records and int(total_source_records) > 0:
        global_dedupe_ratio = 1.0 - (float(total_clusters) / float(total_source_records))
        global_dedupe_ratio = max(0.0, min(1.0, global_dedupe_ratio))

    if d_complete:
        totals = d_complete.get("totals") or {}
        profiles = totals.get("profiles") or totals.get("records") or {}
        _cm = _candidate_matches_from_idr_complete(d_complete)
        run_delta = RunDelta(
            run_id=ev_id,
            new_clusters=int(profiles["created"]) if profiles.get("created") is not None else None,
            updated_clusters=int(profiles["updated"]) if profiles.get("updated") is not None else None,
            merged_clusters=int(profiles["merged"]) if profiles.get("merged") is not None else None,
            candidate_matches=int(_cm) if _cm is not None else None,
        )
        mw = _merge_weights_from_idr_complete(d_complete)
        merge_source_shares = _weights_to_merge_shares(mw)

    if not merge_source_shares:
        try:
            with get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute(
                    f"""
                    SELECT NEW_SOURCE_RECORD_ID, MATCHED_SOURCE_RECORD_ID
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_RESULTS
                    WHERE IS_ACTIVE = TRUE
                    """
                )
                merge_source_shares = _weights_to_merge_shares(_merge_weights_from_match_rows(cursor.fetchall()))
        except Exception:
            pass

    if not merge_source_shares and source_breakdown:
        merge_source_shares = _weights_to_merge_shares(_merge_weights_from_source_breakdown(source_breakdown))

    low_n = confidence_buckets.low
    if low_n > 0:
        alerts.append(
            OperationalAlert(
                key="low_confidence",
                title="Low-confidence cluster concentration",
                detail=f"{low_n} identities are below the 60% confidence threshold.",
                severity="warn",
            )
        )
    if vendor_tension > 0:
        alerts.append(
            OperationalAlert(
                key="vendor_tension",
                title="Vendor overlap review",
                detail=f"{vendor_tension} low-confidence identities include both Tapad and Experian graph signals — worth a quick review.",
                severity="info",
            )
        )
    if prob_n > 0:
        alerts.append(
            OperationalAlert(
                key="probabilistic",
                title="Probabilistic-heavy matches",
                detail=f"{prob_n} clusters include cookie, fingerprint, or vector similarity links — reinforce with deterministic IDs where possible.",
                severity="info",
            )
        )
    if upgrade_n > 0:
        alerts.append(
            OperationalAlert(
                key="ml_score_upgrades",
                title="ML score improvements detected",
                detail=f"{upgrade_n} candidate pair confidence upgrades recorded across all ML_SCORE_UPGRADES events.",
                severity="info",
            )
        )

    total_ip = max(1, total_identities)
    score = 100
    score -= min(38, int(38 * low_n / total_ip))
    score -= min(12, vendor_tension * 4)
    score -= min(10, prob_n * 2)
    score = max(0, min(100, score))
    hi = confidence_buckets.high
    if total_identities == 0:
        summary = "No resolved identities yet. Run the pipeline after loading bidstream and graph data."
    elif low_n > total_ip // 2:
        summary = (
            f"Health is strained: over half of identities sit below 60% confidence. "
            f"Strengthen deterministic anchors (HEM, UID2, graph person links) to lift the graph."
        )
    elif hi >= total_ip * 0.35:
        summary = (
            f"{hi} identities are high-confidence (≥90%), with strong deterministic anchors. "
            f"Use alerts to prioritize the remaining probabilistic edges."
        )
    else:
        summary = (
            f"Mixed graph: {confidence_buckets.medium} identities in the 60–90% band. "
            f"Vendor and fingerprint signals are doing work — merge in more first-party IDs to harden matches."
        )
    health = IdentityHealth(score=score, summary=summary)

    wall_ms = round((time.perf_counter() - t_wall) * 1000, 2)
    if profile and timings_store is not None:
        logger.info(
            "dashboard profile run_id=%s wall_ms=%s timings_ms=%s",
            run_id,
            wall_ms,
            dict(sorted(timings_store.items())),
        )

    return DashboardStats(
        total_identities=total_identities,
        total_clusters=total_clusters,
        total_source_records=total_source_records,
        pipeline_flow_window_minutes=pipeline_flow_window_minutes,
        pipeline_events_ingested=pipeline_events_ingested,
        pipeline_clusters_created=pipeline_clusters_created,
        global_dedupe_ratio=global_dedupe_ratio,
        avg_confidence=avg_confidence,
        source_breakdown=source_breakdown,
        id_type_breakdown=id_type_breakdown,
        confidence_buckets=confidence_buckets,
        run_delta=run_delta,
        merge_source_shares=merge_source_shares,
        rule_drivers=rule_drivers,
        alerts=alerts,
        health=health,
        timings_ms=dict(sorted(timings_store.items())) if profile and timings_store is not None else None,
        dashboard_wall_ms=wall_ms if profile else None,
    )


def _parse_pipe_delimited_sources(raw: Any) -> List[str]:
    if raw is None:
        return []
    s = str(raw).strip()
    if not s:
        return []
    return [p for p in s.split("|") if p]


def _identity_list_order_clause(sort_by: Optional[str], sort_dir: Optional[str]) -> str:
    """Build ORDER BY from a fixed whitelist (no user SQL)."""
    d = (sort_dir or "desc").lower()
    dir_sql = "DESC" if d == "desc" else "ASC"
    display_name_expr = (
        "COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE, "
        f"'Identity-' || LEFT(ip.IDENTITY_ID, 8))"
    )
    col_map: Dict[str, str] = {
        "confidence": "ip.CONFIDENCE_SCORE",
        "last_seen": "ip.LAST_SEEN",
        "first_seen": "ip.FIRST_SEEN",
        "display_name": display_name_expr,
        "identity_id": "ip.IDENTITY_ID",
        "source_count": "ip.SOURCE_COUNT",
        "device_count": "ip.DEVICE_COUNT",
        "id_type_count": "ip.ID_TYPE_COUNT",
        "connected_clusters": "COALESCE(wlc.connected_cluster_count, 0)",
    }
    key = (sort_by or "confidence").lower()
    if key not in col_map:
        key = "confidence"
    col = col_map[key]
    tie_break = "ip.SOURCE_COUNT DESC, ip.IDENTITY_ID ASC" if key == "confidence" else "ip.IDENTITY_ID ASC"
    return f"ORDER BY {col} {dir_sql} NULLS LAST, {tie_break}"


def _sanitize_identity_filter_source_types(raw: Optional[str]) -> List[str]:
    """Comma-separated source_type tokens; max 30; safe for IN (...)."""
    if not raw or not str(raw).strip():
        return []
    out: List[str] = []
    seen = set()
    for part in str(raw).split(","):
        p = part.strip()
        if not p or len(p) > 256:
            continue
        if not all(c.isalnum() or c in "_-." for c in p):
            continue
        if p not in seen:
            seen.add(p)
            out.append(p)
        if len(out) >= 30:
            break
    return out


def _link_source_type_candidates_for_metadata_table(table_name: str) -> List[str]:
    """Map cache TABLE_NAME to possible IDR_CORE_IDENTIFIER_LINK.source_type values (OR in IN list)."""
    t = (table_name or "").strip()
    if not t:
        return []
    out: List[str] = [t]
    if t.upper().startswith("STD_") and len(t) > 4:
        suf = t[4:]
        if suf and suf not in out:
            out.append(suf)
    return out


def _expand_metadata_table_names_for_link_source_in(table_names: List[str]) -> List[str]:
    seen = set()
    expanded: List[str] = []
    for name in table_names:
        for c in _link_source_type_candidates_for_metadata_table(name):
            if c not in seen:
                seen.add(c)
                expanded.append(c)
        if len(expanded) > 100:
            break
    return expanded


def _identity_list_filter_sql(
    confidence_band: Optional[str],
    connected_clusters: Optional[str],
    min_source_count: Optional[int],
    min_devices: Optional[int],
    filter_source_types: Optional[List[str]] = None,
) -> tuple[str, tuple]:
    """Returns SQL fragment starting with ' AND ...' plus bind values (empty if no filters)."""
    parts: List[str] = []
    params: List[Any] = []
    if confidence_band == "high":
        parts.append("ip.CONFIDENCE_SCORE >= %s")
        params.append(0.9)
    elif confidence_band == "medium":
        parts.append("(ip.CONFIDENCE_SCORE >= %s AND ip.CONFIDENCE_SCORE < %s)")
        params.extend([0.6, 0.9])
    elif confidence_band == "low":
        parts.append("(ip.CONFIDENCE_SCORE IS NULL OR ip.CONFIDENCE_SCORE < %s)")
        params.append(0.6)
    if connected_clusters == "yes":
        parts.append("COALESCE(wlc.connected_cluster_count, 0) > 0")
    elif connected_clusters == "no":
        parts.append("COALESCE(wlc.connected_cluster_count, 0) = 0")
    if min_source_count is not None:
        parts.append("ip.SOURCE_COUNT >= %s")
        params.append(int(min_source_count))
    if min_devices is not None:
        parts.append("ip.DEVICE_COUNT >= %s")
        params.append(int(min_devices))
    if filter_source_types:
        ph = ",".join(["%s"] * len(filter_source_types))
        parts.append(
            f"""ip.IDENTITY_ID IN (
                SELECT c.cluster_id
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                     LATERAL FLATTEN(input => c.source_record_ids) f
                JOIN {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK link
                  ON f.value::VARCHAR = link.source_record_id AND link.is_active = TRUE
                WHERE c.status = 'ACTIVE'
                  AND link.source_type IN ({ph})
                GROUP BY c.cluster_id
                HAVING COUNT(DISTINCT link.source_type) = {len(filter_source_types)}
            )"""
        )
        params.extend(filter_source_types)
    if not parts:
        return "", ()
    return " AND " + " AND ".join(parts), tuple(params)


def _identity_list_merge_filter_query_params(
    request: Request,
    confidence_band: Optional[str],
    connected_clusters: Optional[str],
    min_source_count: Optional[int],
    min_devices: Optional[int],
) -> Tuple[Optional[str], Optional[str], Optional[int], Optional[int]]:
    """Gateways or older clients may send camelCase; FastAPI only binds snake_case by default."""
    qp = request.query_params

    def first_nonempty(*keys: str) -> Optional[str]:
        for k in keys:
            if k not in qp:
                continue
            v = qp.get(k)
            if v is None:
                continue
            s = str(v).strip()
            if s == "":
                continue
            return s
        return None

    if confidence_band is None:
        confidence_band = first_nonempty("confidence_band", "confidenceBand")
    if connected_clusters is None:
        connected_clusters = first_nonempty("connected_clusters", "connectedClusters")

    if min_source_count is None:
        raw = first_nonempty("min_source_count", "minSourceCount")
        if raw is not None:
            try:
                min_source_count = int(raw)
            except ValueError:
                raise HTTPException(status_code=400, detail="min_source_count must be a positive integer")
    if min_devices is None:
        raw = first_nonempty("min_devices", "minDevices")
        if raw is not None:
            try:
                min_devices = int(raw)
            except ValueError:
                raise HTTPException(status_code=400, detail="min_devices must be a positive integer")

    if min_source_count is not None and not (1 <= min_source_count <= 50):
        raise HTTPException(status_code=400, detail="min_source_count must be between 1 and 50")
    if min_devices is not None and not (1 <= min_devices <= 200):
        raise HTTPException(status_code=400, detail="min_devices must be between 1 and 200")

    if confidence_band is not None:
        confidence_band = confidence_band.lower()
    if connected_clusters is not None:
        connected_clusters = connected_clusters.lower()

    return confidence_band, connected_clusters, min_source_count, min_devices


def _identity_list_filter_source_tokens(request: Request, explicit: Optional[str]) -> List[str]:
    raw = explicit
    if raw is None or (isinstance(raw, str) and raw.strip() == ""):
        raw = request.query_params.get("filter_source_types") or request.query_params.get("filterSourceTypes")
    return _sanitize_identity_filter_source_types(raw)


@app.get("/api/identity-filter-sources", response_model=IdentityFilterSourcesResponse)
def get_identity_filter_sources():
    CHECKBOX_THRESHOLD = 8
    sources: List[IdentityFilterSourceOption] = []
    try:
        with get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                f"SELECT TABLE_NAME FROM {IDR_DATABASE}.SILVER.IDR_CORE_TABLE_METADATA_CACHE ORDER BY PRIORITY NULLS LAST, TABLE_NAME"
            )
            for (tn,) in cursor.fetchall():
                name = str(tn).strip()
                if name:
                    sources.append(IdentityFilterSourceOption(value=name, label=name))
    except Exception as exc:
        logger.exception("get_identity_filter_sources failed: %s", exc)
    ui_mode = "checkbox" if len(sources) <= CHECKBOX_THRESHOLD else "multiselect"
    return IdentityFilterSourcesResponse(
        sources=sources,
        ui_mode=ui_mode,
        checkbox_threshold=CHECKBOX_THRESHOLD,
    )


@app.get("/api/identities", response_model=IdentityListResponse)
def list_identities(
    request: Request,
    response: Response,
    q: Optional[str] = Query(None, description="Search by identity ID, HEM, UID2, etc."),
    page: int = Query(1, ge=1, description="1-based page index"),
    page_size: int = Query(25, ge=1, le=100, description="Rows per page"),
    sort_by: Optional[str] = Query(
        "confidence",
        description="Sort field: confidence, last_seen, first_seen, display_name, identity_id, "
        "source_count, device_count, id_type_count, connected_clusters",
    ),
    sort_dir: Optional[str] = Query("desc", description="'asc' or 'desc'"),
    confidence_band: Optional[str] = Query(
        None,
        description="Filter by confidence: high (≥0.9), medium [0.6,0.9), low (<0.6 or null)",
    ),
    connected_clusters: Optional[str] = Query(
        None,
        description="Filter weak-link neighbors: yes (>0), no (=0)",
    ),
    min_source_count: Optional[int] = Query(None, ge=1, le=50, description="Minimum SOURCE_COUNT"),
    min_devices: Optional[int] = Query(None, ge=1, le=200, description="Minimum DEVICE_COUNT"),
    filter_source_types: Optional[str] = Query(
        None,
        description="Comma-separated configured source table names; expanded to match identifier_link.source_type (OR).",
    ),
):
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    response.headers["Pragma"] = "no-cache"

    confidence_band, connected_clusters, min_source_count, min_devices = _identity_list_merge_filter_query_params(
        request, confidence_band, connected_clusters, min_source_count, min_devices
    )

    if confidence_band is not None and confidence_band not in ("high", "medium", "low"):
        raise HTTPException(status_code=400, detail="confidence_band must be high, medium, or low")
    if connected_clusters is not None and connected_clusters not in ("yes", "no"):
        raise HTTPException(status_code=400, detail="connected_clusters must be yes or no")

    src_tokens = _identity_list_filter_source_tokens(request, filter_source_types)
    link_source_types = _expand_metadata_table_names_for_link_source_in(src_tokens)
    filter_sql, filter_params = _identity_list_filter_sql(
        confidence_band,
        connected_clusters,
        min_source_count,
        min_devices,
        filter_source_types=link_source_types if link_source_types else None,
    )

    with get_connection() as conn:
        cursor = conn.cursor()

        list_identities_ctes = f"""
            cluster_sources AS (
                SELECT
                    c.cluster_id AS identity_id,
                    LISTAGG(DISTINCT l.source_type, '|') WITHIN GROUP (ORDER BY l.source_type) AS source_types_raw
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                     LATERAL FLATTEN(input => c.source_record_ids) f
                JOIN {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l
                    ON f.value::VARCHAR = l.source_record_id AND l.is_active = TRUE
                WHERE c.status = 'ACTIVE'
                GROUP BY c.cluster_id
            ),
            weak_link_counts AS (
                SELECT e.identity_id, COUNT(*) AS connected_cluster_count
                FROM (
                    SELECT CLUSTER_ID_A AS identity_id
                    FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIRS
                    WHERE STATUS != 'STALE' AND (ML_SCORE IS NOT NULL OR SCORE_DETAILS IS NOT NULL)
                    UNION ALL
                    SELECT CLUSTER_ID_B AS identity_id
                    FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIRS
                    WHERE STATUS != 'STALE' AND (ML_SCORE IS NOT NULL OR SCORE_DETAILS IS NOT NULL)
                ) e
                GROUP BY e.identity_id
            )
        """

        base_cols = f"""
            ip.IDENTITY_ID,
            COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                     'Identity-' || LEFT(ip.IDENTITY_ID, 8)) AS display_name,
            ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_RAMPID, ip.PRIMARY_PPID,
            ip.PRIMARY_DEVICE_ID, ip.PRIMARY_COOKIE,
            ip.DEVICE_COUNT, ip.ID_TYPE_COUNT, ip.SOURCE_COUNT,
            ip.CONFIDENCE_SCORE,
            ip.FIRST_SEEN, ip.LAST_SEEN,
            cs.source_types_raw,
            COALESCE(wlc.connected_cluster_count, 0) AS connected_cluster_count
        """
        from_join = f"""
            FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip
            LEFT JOIN cluster_sources cs ON ip.IDENTITY_ID = cs.identity_id
            LEFT JOIN weak_link_counts wlc ON ip.IDENTITY_ID = wlc.identity_id
        """
        order_sql = _identity_list_order_clause(sort_by, sort_dir)
        offset = (page - 1) * page_size

        search_where = """
                WHERE UPPER(ip.IDENTITY_ID) LIKE %s
                   OR UPPER(COALESCE(ip.PRIMARY_HEM,'')) LIKE %s
                   OR UPPER(COALESCE(ip.PRIMARY_UID2,'')) LIKE %s
                   OR UPPER(COALESCE(ip.PRIMARY_RAMPID,'')) LIKE %s
                   OR UPPER(COALESCE(ip.PRIMARY_PPID,'')) LIKE %s
                   OR UPPER(COALESCE(ip.PRIMARY_COOKIE,'')) LIKE %s
                   OR UPPER(COALESCE(ip.PRIMARY_DEVICE_ID,'')) LIKE %s
                   OR ip.IDENTITY_ID IN (SELECT cluster_id FROM source_match)
        """

        if q:
            search_term = f"%{q.upper()}%"
            # One bind for source_match LIKE, seven for OR predicates (matches legacy list query).
            search_sql_params = (search_term,) * 8
            where_q = search_where + filter_sql
            count_params_q = search_sql_params + filter_params
            cursor.execute(
                f"""
                WITH {list_identities_ctes},
                source_match AS (
                    SELECT DISTINCT c.cluster_id
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                         LATERAL FLATTEN(input => c.source_record_ids) f
                    WHERE c.status = 'ACTIVE'
                      AND UPPER(f.value::VARCHAR) LIKE %s
                )
                SELECT COUNT(*) AS cnt
                {from_join}
                {where_q}
                """,
                count_params_q,
            )
            total_count = int(cursor.fetchone()[0])

            cursor.execute(
                f"""
                WITH {list_identities_ctes},
                source_match AS (
                    SELECT DISTINCT c.cluster_id
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                         LATERAL FLATTEN(input => c.source_record_ids) f
                    WHERE c.status = 'ACTIVE'
                      AND UPPER(f.value::VARCHAR) LIKE %s
                )
                SELECT {base_cols}
                {from_join}
                {where_q}
                {order_sql}
                LIMIT %s OFFSET %s
                """,
                (*count_params_q, page_size, offset),
            )
        else:
            no_q_where = ("WHERE 1=1" + filter_sql) if filter_sql else ""
            cursor.execute(
                f"""
                WITH {list_identities_ctes}
                SELECT COUNT(*) AS cnt
                {from_join}
                {no_q_where}
                """,
                filter_params,
            )
            total_count = int(cursor.fetchone()[0])

            cursor.execute(
                f"""
                WITH {list_identities_ctes}
                SELECT {base_cols}
                {from_join}
                {no_q_where}
                {order_sql}
                LIMIT %s OFFSET %s
                """,
                (*filter_params, page_size, offset),
            )

        rows = cursor.fetchall()
        identities = [IdentityProfile(
            identity_id=r[0],
            display_name=r[1],
            primary_hem=r[2],
            primary_uid2=r[3],
            primary_rampid=r[4],
            primary_ppid=r[5],
            primary_device_id=r[6],
            primary_cookie=r[7],
            device_count=r[8],
            id_type_count=r[9],
            source_count=r[10],
            source_types=_parse_pipe_delimited_sources(r[14]),
            geo_country=None,
            geo_metro=None,
            confidence_score=r[11],
            first_seen=str(r[12]) if r[12] else None,
            last_seen=str(r[13]) if r[13] else None,
            connected_cluster_count=int(r[15]) if r[15] is not None else 0,
        ) for r in rows]

        return IdentityListResponse(
            identities=identities,
            total=total_count,
            showing=len(identities),
            page=page,
            page_size=page_size,
        )


@app.get("/api/identities/{identity_id}", response_model=IdentityDetail)
def get_identity(identity_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT ip.IDENTITY_ID,
                   COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                            'Identity-' || LEFT(ip.IDENTITY_ID, 8)) AS display_name,
                   ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_RAMPID, ip.PRIMARY_PPID,
                   ip.PRIMARY_DEVICE_ID, ip.PRIMARY_COOKIE,
                   ip.DEVICE_COUNT, ip.ID_TYPE_COUNT, ip.SOURCE_COUNT,
                   ip.GEO_COUNTRY, ip.GEO_METRO, ip.CONFIDENCE_SCORE,
                   ip.FIRST_SEEN, ip.LAST_SEEN,
                   ip.TAPAD_PERSON_IDS, ip.EXPERIAN_PERSON_IDS, ip.HOUSEHOLD_IDS, ip.AUDIENCE_SEGMENTS
            FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip
            WHERE ip.IDENTITY_ID = %s
        """, (identity_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Identity profile not found")

        profile = IdentityProfile(
            identity_id=row[0],
            display_name=row[1],
            primary_hem=row[2],
            primary_uid2=row[3],
            primary_rampid=row[4],
            primary_ppid=row[5],
            primary_device_id=row[6],
            primary_cookie=row[7],
            device_count=row[8],
            id_type_count=row[9],
            source_count=row[10],
            geo_country=row[11],
            geo_metro=row[12],
            confidence_score=row[13],
            first_seen=str(row[14]) if row[14] else None,
            last_seen=str(row[15]) if row[15] else None,
        )

        cursor.execute(f"""
            SELECT DISTINCT e.identifier_type, e.identifier_value, l.source_type AS source_system,
                   CASE WHEN e.identifier_type IN ('HEM', 'UID2', 'RAMPID') THEN TRUE ELSE FALSE END as is_primary
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                 TABLE(FLATTEN(c.source_record_ids)) fl
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l ON fl.value::VARCHAR = l.source_record_id AND l.is_active = TRUE
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id AND e.is_active = TRUE
            WHERE c.cluster_id = %s
            ORDER BY e.identifier_type, is_primary DESC
        """, (identity_id,))
        identifiers = [LinkedIdentifier(
            identifier_type=r[0], identifier_value=r[1], source_system=r[2], is_primary=r[3]
        ) for r in cursor.fetchall()]

        return IdentityDetail(
            profile=profile,
            identifiers=identifiers,
            tapad_person_ids=str(row[16]) if row[16] else None,
            experian_person_ids=str(row[17]) if row[17] else None,
            household_ids=str(row[18]) if row[18] else None,
            audience_segments=str(row[19]) if row[19] else None,
        )


def _coerce_score_details_dict(raw: Any) -> Optional[Dict[str, Any]]:
    if raw is None:
        return None
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            return json_module.loads(raw)
        except Exception:
            return None
    return None


def _detail_key_norm(key: str) -> str:
    return str(key).lower().replace(" ", "_").replace("-", "_")


def _detail_lookup_ci(d: Dict[str, Any], *candidates: str) -> Any:
    if not d:
        return None
    lower_map = {_detail_key_norm(k): v for k, v in d.items()}
    for c in candidates:
        cn = _detail_key_norm(c)
        if cn in lower_map:
            return lower_map[cn]
    return None


def _pick_float(d: Dict[str, Any], *candidates: str) -> Optional[float]:
    v = _detail_lookup_ci(d, *candidates)
    if v is None:
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _pick_int(d: Dict[str, Any], *candidates: str) -> Optional[int]:
    v = _detail_lookup_ci(d, *candidates)
    if v is None:
        return None
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


_WEAK_LINK_SKIP_SIGNAL_KEYS = frozenset(
    {
        "summary",
        "explanation",
        "narrative",
        "reason",
        "rationale",
        "model_explanation",
        "feature_importances",
        "importances",
        "contributions",
        "shap",
        "shap_values",
        "top_features",
        "top_contributors",
        "features",
        "top_positive",
        "top_negative",
        "intercept",
        "tier",
        "shared_id_types_list",
        "prev_score",
        "score_delta",
        "prev_status",
        "prev_tier",
    }
)

_WEAK_LINK_METRIC_LABELS: Dict[str, str] = {
    "avg_embedding_similarity": "Avg embedding similarity",
    "avg_embedding_sim": "Avg embedding similarity",
    "max_embedding_similarity": "Max embedding similarity",
    "max_embedding_sim": "Max embedding similarity",
    "fingerprint_overlap": "Fingerprint overlap",
    "fingerprint_overlap_count": "Fingerprint overlap",
    "event_overlap": "Event overlap",
    "event_overlap_count": "Event overlap",
    "geo_overlap": "Geo overlap",
    "ip_overlap": "IP overlap",
    "ip_overlap_count": "IP overlap",
    "publisher_diversity": "Publisher diversity",
    "session_overlap": "Session overlap",
    "session_overlap_count": "Session overlap",
    "shared_id_types": "Shared identifier types",
    "shared_id_type_count": "Shared identifier types",
    "scored_at": "Scored at",
    "deterministic_near_miss": "Deterministic near-miss signal",
    "vendor_overlap": "Vendor overlap",
    "vendor_agreement": "Vendor agreement",
    "publisher_overlap": "Same-publisher overlap",
    "avg_fingerprint_rarity": "Avg fingerprint rarity",
    "min_fingerprint_rarity": "Min fingerprint rarity",
    "rarity_weighted_overlap": "Rarity-weighted overlap",
    "distinct_day_count": "Distinct overlap days",
    "distinct_session_count": "Distinct overlap sessions",
    "days_since_last_evidence": "Days since last evidence",
    "days_since_first_evidence": "Days since first evidence",
    "evidence_velocity": "Evidence velocity",
    "cluster_size_ratio": "Cluster size ratio",
    "has_deterministic_anchor": "Has deterministic anchor",
}


def _format_signal_value(key_norm: str, v: Any) -> str:
    if v is None:
        return "—"
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        fv = float(v)
        kn = key_norm
        if "embedding" in kn and "sim" in kn:
            if 0 <= fv <= 1:
                return f"{fv * 100:.3f}% similar"
            return f"{fv:.4g}"
        if kn == "scored_at":
            return str(v).strip()
        if kn in ("geo_overlap", "ip_overlap", "session_overlap") and fv in (0.0, 1.0):
            return "Yes" if fv >= 0.5 else "No"
        if abs(fv - round(fv)) < 1e-9 and abs(fv) < 1e12:
            return str(int(round(fv)))
        if abs(fv) >= 1000 or (abs(fv) < 0.01 and fv != 0):
            return f"{fv:.4g}"
        return f"{fv:.4f}".rstrip("0").rstrip(".")
    s = str(v).strip()
    return s if len(s) <= 120 else s[:117] + "…"


def _weak_link_signal_rows(d: Dict[str, Any]) -> List[WeakLinkSignal]:
    rows: List[WeakLinkSignal] = []
    priority_keys = [
        "fingerprint_overlap",
        "fingerprint_overlap_count",
        "event_overlap",
        "event_overlap_count",
        "avg_embedding_similarity",
        "avg_embedding_sim",
        "max_embedding_similarity",
        "max_embedding_sim",
        "geo_overlap",
        "ip_overlap",
        "ip_overlap_count",
        "session_overlap",
        "session_overlap_count",
        "publisher_diversity",
        "shared_id_types",
        "shared_id_type_count",
        "vendor_overlap",
        "vendor_agreement",
        "deterministic_near_miss",
        "scored_at",
    ]
    seen_norm: set = set()
    for pk in priority_keys:
        v = _detail_lookup_ci(d, pk)
        if v is None or isinstance(v, (dict, list)):
            continue
        nk = _detail_key_norm(pk)
        if nk in seen_norm:
            continue
        seen_norm.add(nk)
        label = _WEAK_LINK_METRIC_LABELS.get(nk, _humanize_feature_key(pk))
        rows.append(WeakLinkSignal(label=label, value=_format_signal_value(nk, v)))
    for k, v in d.items():
        nk = _detail_key_norm(k)
        if nk in seen_norm or nk in _WEAK_LINK_SKIP_SIGNAL_KEYS:
            continue
        if isinstance(v, (dict, list)):
            continue
        seen_norm.add(nk)
        label = _WEAK_LINK_METRIC_LABELS.get(nk, _humanize_feature_key(str(k)))
        rows.append(WeakLinkSignal(label=label, value=_format_signal_value(nk, v)))
    return rows[:18]


def _weak_link_english_summary(
    d: Dict[str, Any],
    ml_score: Optional[float],
    fingerprint_overlap_count: int,
) -> str:
    for key in ("summary", "explanation", "narrative"):
        v = d.get(key)
        if isinstance(v, str) and len(v.strip()) > 80:
            return v.strip()[:900]
    pct = int(round(ml_score * 100)) if ml_score is not None else None
    avg_e = _pick_float(
        d,
        "avg_embedding_similarity",
        "avg_embedding_sim",
    )
    max_e = _pick_float(
        d,
        "max_embedding_similarity",
        "max_embedding_sim",
    )
    fp_feat = _pick_int(
        d,
        "fingerprint_overlap",
        "fingerprint_overlap_count",
    )
    ev_o = _pick_int(d, "event_overlap", "event_overlap_count")
    geo = _pick_int(d, "geo_overlap")
    ip_o = _pick_int(d, "ip_overlap", "ip_overlap_count")
    sess = _pick_int(d, "session_overlap", "session_overlap_count")
    pub_div = _pick_int(d, "publisher_diversity")
    shared_types = _pick_int(d, "shared_id_types", "shared_id_type_count")

    parts: List[str] = []
    if pct is not None:
        parts.append(
            f"The ML model assigns about a {pct}% probability that these two clusters represent the same person."
        )
    else:
        parts.append(
            "This pair is flagged as a candidate link from shared signals; a model score is not stored yet."
        )

    sim_high = (
        avg_e is not None
        and max_e is not None
        and avg_e >= 0.95
        and max_e >= 0.95
    )
    overlap_bits: List[str] = []
    if fp_feat is not None and fp_feat > 0:
        overlap_bits.append(f"{fp_feat} overlapping device fingerprint(s)")
    if ev_o is not None and ev_o > 0:
        overlap_bits.append(f"{ev_o} overlapping event(s)")
    if sess is not None and sess > 0:
        overlap_bits.append("sessions that line up in time")
    if ip_o is not None and ip_o > 0:
        overlap_bits.append("shared IP context")
    if geo is not None and geo > 0:
        overlap_bits.append("shared geography")
    if pub_div is not None and pub_div > 1:
        overlap_bits.append(f"activity across {pub_div} publishers")
    shared_list = d.get("shared_id_types_list")
    if isinstance(shared_list, list) and len(shared_list) > 0:
        names = [str(s) for s in shared_list if s is not None and str(s).strip()]
        if names:
            overlap_bits.append(f"shared identifier types: {', '.join(names)}")
        elif shared_types is not None and shared_types > 0:
            overlap_bits.append(f"{shared_types} identifier type(s) in common")
    elif shared_types is not None and shared_types > 0:
        overlap_bits.append(f"{shared_types} identifier type(s) in common")

    if overlap_bits:
        parts.append(
            "Evidence includes "
            + _english_join(overlap_bits)
            + "."
        )

    if sim_high and pct is not None and pct >= 70:
        parts.append(
            "Behavioral patterns between these clusters are nearly identical, suggesting the same device or person."
        )
    elif sim_high and pct is not None and pct < 70:
        parts.append(
            "Embedding similarity is high, but the model considers this unreliable — "
            "likely because the underlying fingerprint patterns are too common to be distinctive."
        )
    elif pct is not None and pct >= 85:
        parts.append("The confidence is high — this link may be ready for merge after policy review.")
    elif pct is not None and 60 <= pct < 85:
        parts.append(
            "There is real signal, but not enough for an automatic merge. Consider confirming with additional deterministic IDs."
        )
    elif pct is not None and pct < 60:
        parts.append(
            "The confidence is low for an automatic merge. Treat this as exploratory unless other evidence confirms the link."
        )

    if fingerprint_overlap_count and not fp_feat:
        parts.append(
            f"Across the cluster pair there are {fingerprint_overlap_count} fingerprint overlap(s) recorded in the candidate table."
        )

    top_pos = d.get("top_positive")
    top_neg = d.get("top_negative")
    if isinstance(top_pos, list) and top_pos:
        drivers = []
        for item in top_pos[:3]:
            if isinstance(item, dict):
                feat = item.get("feature", "")
                contrib = item.get("contribution", 0)
                try:
                    contrib = float(contrib)
                except (TypeError, ValueError):
                    contrib = 0
                if feat and contrib > 0:
                    drivers.append(_humanize_feature_key(feat))
        if drivers:
            parts.append(f"Strongest signals supporting a match: {_english_join(drivers)}.")
    if isinstance(top_neg, list) and top_neg:
        drags = []
        for item in top_neg[:3]:
            if isinstance(item, dict):
                feat = item.get("feature", "")
                contrib = item.get("contribution", 0)
                try:
                    contrib = float(contrib)
                except (TypeError, ValueError):
                    contrib = 0
                if feat and contrib < 0:
                    drags.append(_humanize_feature_key(feat))
        if drags:
            parts.append(f"Factors reducing confidence: {_english_join(drags)}.")

    tier = d.get("tier")
    if isinstance(tier, str) and tier.strip():
        if tier == "MERGE_PERSON":
            parts.append("Recommendation: Strong match — likely the same person. Safe to merge automatically.")
        elif tier == "HOUSEHOLD_LINK":
            parts.append("Recommendation: Moderate match — possibly same person or same household. Manual review suggested before merging.")
        elif tier == "CANDIDATE_ONLY":
            parts.append("Recommendation: Weak match — not enough evidence to link. Keep separate unless new data arrives.")

    prev_score = d.get("prev_score")
    score_delta = d.get("score_delta")
    if prev_score is not None and score_delta is not None:
        try:
            ps = float(prev_score)
            sd = float(score_delta)
            direction = "up" if sd > 0 else "down"
            parts.append(f"Score moved {direction} from {ps:.0%} (delta {sd:+.1%}).")
        except (TypeError, ValueError):
            pass

    return " ".join(parts)


def _english_join(items: List[str]) -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} and {items[1]}"
    return ", ".join(items[:-1]) + f", and {items[-1]}"


def _cortex_complete_text(cursor: Any, prompt: str) -> str:
    """Call Snowflake Cortex COMPLETE. On failure logs the error and returns '' (UI shows Cortex unavailable)."""
    try:
        cursor.execute(
            "SELECT SNOWFLAKE.CORTEX.COMPLETE('claude-4-sonnet', %s)",
            (prompt,),
        )
        row = cursor.fetchone()
        if not row or row[0] is None:
            logger.warning(
                "SNOWFLAKE.CORTEX.COMPLETE returned no row or NULL (check Cortex enablement and model availability)."
            )
            return ""
        out = str(row[0]).strip()
        if not out:
            logger.warning("SNOWFLAKE.CORTEX.COMPLETE returned an empty string.")
        return out
    except Exception as e:
        logger.warning("SNOWFLAKE.CORTEX.COMPLETE failed: %s", e, exc_info=True)
        return ""


def _build_weak_link_object(
    wl: Tuple[Any, ...],
    identity_id: str,
    *,
    short_fp_message: bool = False,
) -> WeakLink:
    """Build WeakLink from IDR_ML_CANDIDATE_PAIRS row."""
    sd_raw = wl[6]
    sd = _coerce_score_details_dict(sd_raw)
    rlines = _weak_link_reasoning_lines(sd_raw)
    fp_c = int(wl[5]) if wl[5] is not None else 0
    ml_s = float(wl[3]) if wl[3] is not None else None
    sig_rows = _weak_link_signal_rows(sd) if sd else []
    if sd:
        eng = _weak_link_english_summary(sd, ml_s, fp_c)
    elif fp_c:
        eng = (
            f"This pair shares {fp_c} overlapping device fingerprint(s)."
            if short_fp_message
            else (
                f"This pair shares {fp_c} overlapping device fingerprint(s). "
                "Feature-level score details were not stored with this candidate."
            )
        )
    else:
        eng = "No stored explanation for this candidate pair."

    conf_level = str(wl[7]) if len(wl) > 7 and wl[7] else None
    tier = str(wl[8]) if len(wl) > 8 and wl[8] else None
    last_seen = _sf_ts_to_iso(wl[9]) if len(wl) > 9 and wl[9] else None

    return WeakLink(
        pair_id=wl[0],
        cluster_id_a=wl[1],
        cluster_id_b=wl[2],
        ml_score=ml_s,
        status=wl[4] or "PENDING",
        ml_tier=tier,
        confidence_level=conf_level,
        fingerprint_overlap_count=fp_c,
        last_seen=last_seen,
        score_details=sd,
        reasoning_lines=rlines,
        english_summary=eng,
        signal_rows=sig_rows,
    )


def _sf_ts_to_iso(val: Any) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, datetime):
        dt = val
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    s = str(val).strip()
    return s or None


def _weak_link_pair_evidence_from_row(row: Tuple[Any, ...]) -> WeakLinkPairEvidence:
    """Build WeakLinkPairEvidence from IDR_ML_CANDIDATE_PAIR_EVIDENCE SELECT row (11 columns)."""
    rarity = row[8]
    if rarity is not None:
        try:
            rarity = float(rarity)
        except (TypeError, ValueError):
            rarity = None
    ml_raw = row[9] if len(row) > 9 else None
    ml_f: Optional[float] = None
    if ml_raw is not None:
        try:
            ml_f = float(ml_raw)
        except (TypeError, ValueError):
            ml_f = None
    fv_raw = row[10] if len(row) > 10 else None
    fv = _coerce_score_details_dict(fv_raw) if fv_raw is not None else None
    return WeakLinkPairEvidence(
        evidence_type=str(row[1] or "EVIDENCE"),
        device_fingerprint=str(row[2]) if row[2] is not None else None,
        source_record_id_a=str(row[3]) if row[3] is not None else None,
        source_record_id_b=str(row[4]) if row[4] is not None else None,
        observed_at=_sf_ts_to_iso(row[5]),
        publisher_id_a=str(row[6]) if row[6] is not None else None,
        publisher_id_b=str(row[7]) if row[7] is not None else None,
        fingerprint_rarity=rarity,
        ml_score=ml_f,
        score_snapshot_details=fv,
    )


def _fetch_pair_evidence_by_pair_ids(
    cursor: Any, pair_ids: List[str]
) -> Dict[str, List[WeakLinkPairEvidence]]:
    """Load all IDR_ML_CANDIDATE_PAIR_EVIDENCE rows for the given pair IDs (most recent first per pair)."""
    if not pair_ids:
        return {}
    esc = "','".join(str(p).replace("'", "''") for p in pair_ids)
    out: Dict[str, List[WeakLinkPairEvidence]] = defaultdict(list)
    sql_full = f"""
            SELECT PAIR_ID, EVIDENCE_TYPE, DEVICE_FINGERPRINT, SOURCE_RECORD_ID_A, SOURCE_RECORD_ID_B,
                   OBSERVED_AT, PUBLISHER_ID_A, PUBLISHER_ID_B, FINGERPRINT_RARITY,
                   ML_SCORE, FEATURE_VALUES
            FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE
            WHERE PAIR_ID IN ('{esc}')
            ORDER BY PAIR_ID, OBSERVED_AT DESC NULLS LAST
            """
    sql_legacy = f"""
            SELECT PAIR_ID, EVIDENCE_TYPE, DEVICE_FINGERPRINT, SOURCE_RECORD_ID_A, SOURCE_RECORD_ID_B,
                   OBSERVED_AT, PUBLISHER_ID_A, PUBLISHER_ID_B, FINGERPRINT_RARITY
            FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE
            WHERE PAIR_ID IN ('{esc}')
            ORDER BY PAIR_ID, OBSERVED_AT DESC NULLS LAST
            """
    try:
        cursor.execute(sql_full)
        rows = cursor.fetchall()
    except Exception as exc:
        logger.debug("IDR_ML_CANDIDATE_PAIR_EVIDENCE full-column select failed, using legacy: %s", exc)
        try:
            cursor.execute(sql_legacy)
            rows = cursor.fetchall()
        except Exception as exc2:
            logger.debug("IDR_ML_CANDIDATE_PAIR_EVIDENCE fetch skipped: %s", exc2)
            return dict(out)
        for row in rows:
            pid = str(row[0])
            padded = tuple(row) + (None, None)
            out[pid].append(_weak_link_pair_evidence_from_row(padded))
        return dict(out)

    for row in rows:
        pid = str(row[0])
        out[pid].append(_weak_link_pair_evidence_from_row(row))
    return dict(out)


def _curate_weak_link_pair_evidence(
    ev_list: List[WeakLinkPairEvidence],
) -> Tuple[Optional[WeakLinkPairEvidence], Optional[WeakLinkPairEvidence], List[WeakLinkPairEvidence]]:
    """
    Pick one FINGERPRINT_MATCH (latest by observed_at) and one SCORE_SNAPSHOT (latest).
    pair_evidence for the UI graph is only the fingerprint row (0 or 1 items).
    """
    def et(e: WeakLinkPairEvidence) -> str:
        return (e.evidence_type or "").strip().upper()

    fps = [e for e in ev_list if et(e) == "FINGERPRINT_MATCH"]
    snaps = [e for e in ev_list if et(e) == "SCORE_SNAPSHOT"]

    def obs_key(e: WeakLinkPairEvidence) -> str:
        return e.observed_at or ""

    fp_best = max(fps, key=obs_key) if fps else None
    snap_best = max(snaps, key=obs_key) if snaps else None
    graph_ev = [fp_best] if fp_best else []
    return fp_best, snap_best, graph_ev


def _source_record_id_to_cluster_map(cursor: Any, record_ids: List[str]) -> Dict[str, str]:
    """Map source_record_id -> CLUSTER_ID via IDR_CORE_CLUSTER.SOURCE_RECORD_IDS (first match if duplicates)."""
    uniq = sorted({str(r).strip() for r in record_ids if r and str(r).strip()})
    if not uniq:
        return {}
    esc = "','".join(x.replace("'", "''") for x in uniq)
    out: Dict[str, str] = {}
    try:
        cursor.execute(
            f"""
            SELECT f.VALUE::VARCHAR AS source_record_id, c.CLUSTER_ID
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                 LATERAL FLATTEN(INPUT => c.SOURCE_RECORD_IDS) f
            WHERE c.STATUS = 'ACTIVE'
              AND f.VALUE::VARCHAR IN ('{esc}')
            """
        )
        for row in cursor.fetchall():
            rid, cid = str(row[0]), str(row[1])
            if rid and rid not in out:
                out[rid] = cid
    except Exception as exc:
        logger.debug("IDR_CORE_CLUSTER source_record lookup skipped: %s", exc)
    return out


def _cluster_id_to_events_map(cursor: Any, cluster_ids: List[str]) -> Dict[str, List[str]]:
    """cluster_id -> ordered unique SOURCE_RECORD_IDS from IDR_CORE_CLUSTER (ACTIVE only)."""
    uniq = sorted({str(c).strip() for c in cluster_ids if c and str(c).strip()})
    if not uniq:
        return {}
    esc = "','".join(x.replace("'", "''") for x in uniq)
    seen: Dict[str, set] = defaultdict(set)
    out: Dict[str, List[str]] = defaultdict(list)
    try:
        cursor.execute(
            f"""
            SELECT c.CLUSTER_ID, f.VALUE::VARCHAR AS source_record_id
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c,
                 LATERAL FLATTEN(INPUT => c.SOURCE_RECORD_IDS) f
            WHERE c.STATUS = 'ACTIVE'
              AND c.CLUSTER_ID IN ('{esc}')
            ORDER BY c.CLUSTER_ID, source_record_id
            """
        )
        for row in cursor.fetchall():
            cid, rid = str(row[0]), str(row[1]) if row[1] is not None else ""
            rid = rid.strip()
            if not rid or rid in seen[cid]:
                continue
            seen[cid].add(rid)
            out[cid].append(rid)
    except Exception as exc:
        logger.debug("IDR_CORE_CLUSTER SOURCE_RECORD_IDS list skipped: %s", exc)
    return dict(out)


def _enrich_pair_evidence_record_clusters(
    cursor: Any, by_pair: Dict[str, List[WeakLinkPairEvidence]]
) -> Dict[str, List[WeakLinkPairEvidence]]:
    all_ids: List[str] = []
    for lst in by_pair.values():
        for ev in lst:
            if ev.source_record_id_a:
                all_ids.append(ev.source_record_id_a)
            if ev.source_record_id_b:
                all_ids.append(ev.source_record_id_b)
    cmap = _source_record_id_to_cluster_map(cursor, all_ids)
    new_bucket: Dict[str, List[WeakLinkPairEvidence]] = {}
    for pid, lst in by_pair.items():
        enriched: List[WeakLinkPairEvidence] = []
        for ev in lst:
            ca = cmap.get(ev.source_record_id_a) if ev.source_record_id_a else None
            cb = cmap.get(ev.source_record_id_b) if ev.source_record_id_b else None
            enriched.append(
                ev.model_copy(
                    update={
                        "record_cluster_id_a": ca,
                        "record_cluster_id_b": cb,
                    }
                )
            )
        new_bucket[pid] = enriched
    return new_bucket


def _fetch_latest_pair_evidence_by_type(
    cursor: Any, pair_ids: List[str]
) -> Dict[str, List[WeakLinkPairEvidence]]:
    """Latest row per (PAIR_ID, EVIDENCE_TYPE) via QUALIFY; falls back to full fetch + Python curation."""
    if not pair_ids:
        return {}
    esc = "','".join(str(p).replace("'", "''") for p in pair_ids)
    out: Dict[str, List[WeakLinkPairEvidence]] = defaultdict(list)
    sql_qualify = f"""
            SELECT PAIR_ID, EVIDENCE_TYPE, DEVICE_FINGERPRINT, SOURCE_RECORD_ID_A, SOURCE_RECORD_ID_B,
                   OBSERVED_AT, PUBLISHER_ID_A, PUBLISHER_ID_B, FINGERPRINT_RARITY,
                   ML_SCORE, FEATURE_VALUES
            FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIR_EVIDENCE
            WHERE PAIR_ID IN ('{esc}')
            QUALIFY ROW_NUMBER() OVER (
                PARTITION BY PAIR_ID, EVIDENCE_TYPE
                ORDER BY OBSERVED_AT DESC NULLS LAST
            ) = 1
            """
    try:
        cursor.execute(sql_qualify)
        rows = cursor.fetchall()
    except Exception as exc:
        logger.debug("IDR_ML_CANDIDATE_PAIR_EVIDENCE QUALIFY failed, using legacy fetch: %s", exc)
        return _fetch_pair_evidence_by_pair_ids(cursor, pair_ids)

    for row in rows:
        pid = str(row[0])
        out[pid].append(_weak_link_pair_evidence_from_row(row))
    return dict(out)


def _build_connected_clusters_graph_bundle(
    cursor: Any, ego_cluster_id: str, max_depth: int = 1
) -> ConnectedClustersGraphBundle:
    """
    BFS over undirected ML candidate edges up to ``max_depth`` hops from ego.
    depth=1: pairs incident on ego only (legacy behavior).
    depth=2+: also pairs touching expanded frontier clusters; returns cluster_depth / cluster_parent for layout.
    Frontier queries (non-ego) omit pairs involving the ego cluster so neighbors-of-neighbors are outward-only
    (ego already owns its incident pairs at the first hop; repeating them wastes LIMIT and confuses expansion).
    """
    max_depth = max(1, min(3, int(max_depth)))
    visited_depth: Dict[str, int] = {ego_cluster_id: 0}
    cluster_parent: Dict[str, Optional[str]] = {ego_cluster_id: None}
    collected_rows: Dict[str, Tuple[Any, ...]] = {}
    q: deque = deque([ego_cluster_id])
    pair_sql_ego = f"""
            SELECT PAIR_ID, CLUSTER_ID_A, CLUSTER_ID_B, ML_SCORE, STATUS,
                   FINGERPRINT_OVERLAP_COUNT, SCORE_DETAILS, CONFIDENCE_LEVEL, ML_TIER,
                   COALESCE(LAST_EVIDENCE_AT, LAST_OVERLAP_AT, UPDATED_AT) AS LAST_SEEN
            FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIRS
            WHERE (CLUSTER_ID_A = %s OR CLUSTER_ID_B = %s)
              AND STATUS != 'STALE'
            ORDER BY COALESCE(ML_SCORE, 0) DESC, FINGERPRINT_OVERLAP_COUNT DESC NULLS LAST
            LIMIT 40
            """
    pair_sql_expand = f"""
            SELECT PAIR_ID, CLUSTER_ID_A, CLUSTER_ID_B, ML_SCORE, STATUS,
                   FINGERPRINT_OVERLAP_COUNT, SCORE_DETAILS, CONFIDENCE_LEVEL, ML_TIER,
                   COALESCE(LAST_EVIDENCE_AT, LAST_OVERLAP_AT, UPDATED_AT) AS LAST_SEEN
            FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIRS
            WHERE (CLUSTER_ID_A = %s OR CLUSTER_ID_B = %s)
              AND CLUSTER_ID_A <> %s
              AND CLUSTER_ID_B <> %s
              AND STATUS != 'STALE'
            ORDER BY COALESCE(ML_SCORE, 0) DESC, FINGERPRINT_OVERLAP_COUNT DESC NULLS LAST
            LIMIT 40
            """

    try:
        while q:
            c = q.popleft()
            d = visited_depth[c]
            if d >= max_depth:
                continue
            if c == ego_cluster_id:
                cursor.execute(pair_sql_ego, (c, c))
            else:
                cursor.execute(pair_sql_expand, (c, c, ego_cluster_id, ego_cluster_id))
            for r in cursor.fetchall():
                pid = str(r[0])
                ca, cb = str(r[1]), str(r[2])
                neighbor = cb if ca == c else ca
                if neighbor in visited_depth:
                    # Both endpoints already known — lateral edge (e.g. L1↔L1).
                    # Skip: we only want outward expansion edges that discover new clusters.
                    continue
                collected_rows[pid] = r
                visited_depth[neighbor] = d + 1
                cluster_parent[neighbor] = c
                if d + 1 < max_depth:
                    q.append(neighbor)
    except Exception as exc:
        logger.warning("connected-clusters-graph: BFS IDR_ML_CANDIDATE_PAIRS failed: %s", exc)
        return ConnectedClustersGraphBundle(
            ego_cluster_id=ego_cluster_id,
            cluster_depth={ego_cluster_id: 0},
            cluster_parent={ego_cluster_id: None},
            pairs=[],
        )

    pair_rows = list(collected_rows.values())
    if not pair_rows:
        return ConnectedClustersGraphBundle(
            ego_cluster_id=ego_cluster_id,
            cluster_depth={ego_cluster_id: 0},
            cluster_parent={ego_cluster_id: None},
            pairs=[],
        )

    cluster_ids: set = set(visited_depth.keys())
    for r in pair_rows:
        cluster_ids.add(str(r[1]))
        cluster_ids.add(str(r[2]))

    pair_ids = [str(r[0]) for r in pair_rows]

    evmap = _cluster_id_to_events_map(cursor, list(cluster_ids))
    raw_bucket = _fetch_latest_pair_evidence_by_type(cursor, pair_ids)
    enriched = _enrich_pair_evidence_record_clusters(cursor, raw_bucket)

    pairs_out: List[ConnectedClusterGraphPair] = []
    for r in pair_rows:
        pid = str(r[0])
        ca, cb = str(r[1]), str(r[2])
        if ego_cluster_id in (ca, cb):
            partner = cb if ca == ego_cluster_id else ca
        else:
            da, db = visited_depth.get(ca, 99), visited_depth.get(cb, 99)
            partner = cb if da >= db else ca
        ev_list = enriched.get(pid, [])
        fp_all = [
            e
            for e in ev_list
            if (e.evidence_type or "").strip().upper() == "FINGERPRINT_MATCH"
            and e.source_record_id_a
            and e.source_record_id_b
        ]
        fp_best = max(fp_all, key=lambda e: e.observed_at or "") if fp_all else None
        fps = [fp_best] if fp_best else []
        snaps = [e for e in ev_list if (e.evidence_type or "").strip().upper() == "SCORE_SNAPSHOT"]
        snap_best = max(snaps, key=lambda e: e.observed_at or "") if snaps else None

        pairs_out.append(
            ConnectedClusterGraphPair(
                pair_id=pid,
                cluster_id_a=ca,
                cluster_id_b=cb,
                partner_cluster_id=partner,
                ml_score=float(r[3]) if r[3] is not None else None,
                status=str(r[4] or "PENDING"),
                ml_tier=str(r[8]) if len(r) > 8 and r[8] else None,
                confidence_level=str(r[7]) if len(r) > 7 and r[7] else None,
                fingerprint_overlap_count=int(r[5]) if r[5] is not None else 0,
                last_seen=_sf_ts_to_iso(r[9]) if len(r) > 9 and r[9] else None,
                score_details=_coerce_score_details_dict(r[6]) if r[6] is not None else None,
                cluster_a_source_record_ids=list(evmap.get(ca, [])),
                cluster_b_source_record_ids=list(evmap.get(cb, [])),
                fingerprint_matches=fps,
                score_snapshot=snap_best,
            )
        )

    return ConnectedClustersGraphBundle(
        ego_cluster_id=ego_cluster_id,
        cluster_depth=dict(visited_depth),
        cluster_parent=cluster_parent,
        pairs=pairs_out,
    )


def _attach_pair_evidence_to_weak_links(cursor: Any, weak_links: List[WeakLink]) -> List[WeakLink]:
    if not weak_links:
        return weak_links
    bucket = _fetch_pair_evidence_by_pair_ids(cursor, [str(w.pair_id) for w in weak_links])
    bucket = _enrich_pair_evidence_record_clusters(cursor, bucket)
    all_cids: List[str] = []
    for w in weak_links:
        all_cids.append(str(w.cluster_id_a))
        all_cids.append(str(w.cluster_id_b))
    evmap = _cluster_id_to_events_map(cursor, all_cids)
    out: List[WeakLink] = []
    for w in weak_links:
        raw = bucket.get(str(w.pair_id), [])
        fp_ev, snap_ev, graph_ev = _curate_weak_link_pair_evidence(raw)
        ca, cb = str(w.cluster_id_a), str(w.cluster_id_b)
        updates: dict = {
            "pair_evidence": graph_ev,
            "fingerprint_match_evidence": fp_ev,
            "score_snapshot_evidence": snap_ev,
            "cluster_a_events": evmap.get(ca, []),
            "cluster_b_events": evmap.get(cb, []),
        }
        if snap_ev and snap_ev.score_snapshot_details:
            sd_patch = dict(w.score_details) if w.score_details else {}
            ps = snap_ev.score_snapshot_details.get("prev_score")
            sd = snap_ev.score_snapshot_details.get("score_delta")
            pt = snap_ev.score_snapshot_details.get("prev_tier")
            if ps is not None:
                sd_patch["prev_score"] = ps
            if sd is not None:
                sd_patch["score_delta"] = sd
            if pt is not None:
                sd_patch["prev_tier"] = pt
            if ps is not None or sd is not None:
                updates["score_details"] = sd_patch
        out.append(w.model_copy(update=updates))
    return out


_FEATURE_FRIENDLY_NAMES: Dict[str, str] = {
    "fingerprint_overlap_count": "Shared device fingerprints",
    "event_overlap_count": "Overlapping events",
    "co_occurrence_time_span_hrs": "Time window of co-occurrence",
    "publisher_diversity": "Number of publishers seen on",
    "c1_event_count": "Activity volume (cluster A)",
    "c2_event_count": "Activity volume (cluster B)",
    "c1_source_count": "Data sources (cluster A)",
    "c2_source_count": "Data sources (cluster B)",
    "c1_id_type_count": "Identifier variety (cluster A)",
    "c2_id_type_count": "Identifier variety (cluster B)",
    "shared_id_type_count": "Shared identifier types",
    "vendor_overlap": "Vendor data overlap",
    "vendor_agreement": "Vendor agreement",
    "publisher_overlap": "Same-publisher overlap",
    "avg_embedding_similarity": "Average behavioral similarity",
    "max_embedding_similarity": "Peak behavioral similarity",
    "geo_overlap": "Geographic overlap",
    "ip_overlap_count": "Shared IP addresses",
    "deterministic_near_miss": "Near-miss on deterministic IDs",
    "session_overlap_count": "Overlapping sessions",
    "has_strong_signal_c1": "Strong signal present (cluster A)",
    "has_strong_signal_c2": "Strong signal present (cluster B)",
    "avg_fingerprint_rarity": "Average fingerprint rarity",
    "min_fingerprint_rarity": "Min fingerprint rarity",
    "rarity_weighted_overlap": "Rarity-weighted overlap",
    "distinct_day_count": "Distinct overlap days",
    "distinct_session_count": "Distinct overlap sessions",
    "days_since_last_evidence": "Days since last evidence",
    "days_since_first_evidence": "Days since first evidence",
    "evidence_velocity": "Evidence velocity (overlaps/day)",
    "cluster_size_ratio": "Cluster size ratio",
    "has_deterministic_anchor": "Has deterministic anchor",
}


def _humanize_feature_key(key: str) -> str:
    nk = str(key).strip().lower()
    friendly = _FEATURE_FRIENDLY_NAMES.get(nk)
    if friendly:
        return friendly
    s = nk.replace("_", " ").strip()
    return s.title()[:80] if s else key


def _is_flat_ml_feature_payload(d: Dict[str, Any]) -> bool:
    """True when SCORE_DETAILS is only scalar metrics (avoid duplicating signal_rows bullets)."""
    if not d or len(d) < 2:
        return False
    for k, v in d.items():
        nk = _detail_key_norm(k)
        if nk in _WEAK_LINK_SKIP_SIGNAL_KEYS:
            return False
        if isinstance(v, (dict, list)):
            return False
    return True


def _weak_link_reasoning_lines(score_details: Any) -> List[str]:
    """Turn ML SCORE_DETAILS VARIANT into short UI bullets (Cortex / custom payloads)."""
    d = _coerce_score_details_dict(score_details)
    if not d:
        return []
    if _is_flat_ml_feature_payload(d):
        return []
    lines: List[str] = []
    for key in ("summary", "explanation", "narrative", "reason", "rationale", "model_explanation"):
        v = d.get(key)
        if isinstance(v, str) and v.strip():
            t = v.strip()
            if len(t) > 600:
                t = t[:597] + "…"
            lines.append(t)
    fi = d.get("feature_importances") or d.get("importances") or d.get("contributions") or d.get("shap") or d.get("shap_values")
    if isinstance(fi, dict):
        items: List[Tuple[str, float]] = []
        for k, v in fi.items():
            try:
                fv = float(v)
            except (TypeError, ValueError):
                continue
            items.append((str(k), fv))
        items.sort(key=lambda x: abs(x[1]), reverse=True)
        for k, fv in items[:10]:
            hk = _humanize_feature_key(k)
            direction = "supporting" if fv > 0 else "reducing"
            strength = abs(fv)
            if strength > 0.5:
                level = "strongly"
            elif strength > 0.2:
                level = "moderately"
            else:
                level = "slightly"
            lines.append(f"{hk}: {level} {direction} the match")
    top = d.get("top_features") or d.get("top_contributors")
    if isinstance(top, list):
        for item in top[:10]:
            if isinstance(item, dict):
                nm = item.get("name") or item.get("feature") or item.get("key") or item.get("field")
                val = item.get("value") or item.get("importance") or item.get("weight") or item.get("score")
                if nm is not None and val is not None:
                    try:
                        fv = float(val)
                        direction = "supporting" if fv > 0 else "reducing"
                        strength = abs(fv)
                        if strength > 0.5:
                            level = "strongly"
                        elif strength > 0.2:
                            level = "moderately"
                        else:
                            level = "slightly"
                        lines.append(f"{_humanize_feature_key(str(nm))}: {level} {direction} the match")
                    except (TypeError, ValueError):
                        lines.append(f"{nm}: {val}")
            elif isinstance(item, (list, tuple)) and len(item) >= 2:
                try:
                    fv = float(item[1])
                    nm = str(item[0])
                    direction = "supporting" if fv > 0 else "reducing"
                    strength = abs(fv)
                    if strength > 0.5:
                        level = "strongly"
                    elif strength > 0.2:
                        level = "moderately"
                    else:
                        level = "slightly"
                    lines.append(f"{_humanize_feature_key(nm)}: {level} {direction} the match")
                except (TypeError, ValueError):
                    lines.append(f"{item[0]}: {item[1]}")
    feats = d.get("features")
    if isinstance(feats, dict) and not lines:
        for k, v in list(feats.items())[:12]:
            hk = _humanize_feature_key(str(k))
            if isinstance(v, (int, float)):
                lines.append(f"{hk}: {float(v):.4g}")
            elif v is not None:
                lines.append(f"{hk}: {str(v)[:120]}")
    out: List[str] = []
    seen = set()
    for ln in lines:
        if ln not in seen:
            seen.add(ln)
            out.append(ln)
        if len(out) >= 14:
            break
    return out


@app.get("/api/identities/{identity_id}/idr-explanation", response_model=IDRExplanation)
def get_idr_explanation(identity_id: str):
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()

        cursor.execute(f"""
            SELECT c.cluster_id, c.source_record_ids, c.identifier_ids, c.match_id,
                   TO_VARCHAR(m.match_details) as match_details
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG m ON c.match_id = m.match_id AND m.is_current = TRUE
            WHERE c.cluster_id = %s AND c.status = 'ACTIVE'
        """, (identity_id,))
        cluster = cursor.fetchone()

        if not cluster:
            raise HTTPException(status_code=404, detail="Cluster not found")

        raw_src_ids = cluster[1]
        if isinstance(raw_src_ids, str) and raw_src_ids.startswith('['):
            source_record_ids = json_module.loads(raw_src_ids)
        elif isinstance(raw_src_ids, list):
            source_record_ids = raw_src_ids
        else:
            source_record_ids = []

        raw_ids = cluster[2]
        if isinstance(raw_ids, str) and raw_ids.startswith('['):
            identifier_ids = json_module.loads(raw_ids)
        elif isinstance(raw_ids, list):
            identifier_ids = raw_ids
        else:
            identifier_ids = []

        match_details_raw = cluster[4]
        match_details = {}
        if match_details_raw:
            try:
                match_details = json_module.loads(match_details_raw)
            except:
                pass

        rules_used = []
        edge_scores = []
        if match_details.get('rules'):
            rules_used = list(set([r.get('rule', '') for r in match_details['rules']]))
            edge_scores = [float(r.get('score', 1.0)) for r in match_details['rules'] if r.get('score') is not None]

        if edge_scores:
            cluster_confidence = min(edge_scores)
        elif len(source_record_ids) > 1:
            cluster_confidence = 1.0
        else:
            cluster_confidence = None

        source_systems = list(set([_detect_source_system(sr) for sr in source_record_ids]))

        matching_rules = get_matching_rules_map(conn)

        matches = []
        if len(source_record_ids) > 1:
            source_list = "','".join(source_record_ids)
            cursor.execute(f"""
                SELECT NEW_SOURCE_RECORD_ID, MATCHED_SOURCE_RECORD_ID, RULE_NAME, MATCH_SCORE,
                       IDENTIFIER_1, IDENTIFIER_2, CREATED_AT
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_RESULTS
                WHERE IS_ACTIVE = TRUE
                  AND NEW_SOURCE_RECORD_ID IN ('{source_list}')
                  AND MATCHED_SOURCE_RECORD_ID IN ('{source_list}')
            """)
            match_results_rows = cursor.fetchall()

            if match_results_rows:
                for i, r in enumerate(match_results_rows):
                    rule_name = r[2] or 'unknown'
                    rule_meta = matching_rules.get(rule_name, {"description": rule_name, "weight": "N/A"})
                    src1 = _detect_source_system(r[0])
                    src2 = _detect_source_system(r[1])

                    if rule_name == 'AI_REVIEW_APPROVED':
                        ai_info = {}
                        if r[4]:
                            try:
                                ai_info = json_module.loads(r[4])
                            except:
                                pass
                        matches.append(MatchExplanation(
                            match_id=f"{cluster[3]}-ai-{i}",
                            identifier_1=r[0],
                            identifier_2=r[1],
                            match_type='AI_REVIEW',
                            match_rule='AI_REVIEW_APPROVED',
                            rule_description=f"AI Review approved by {ai_info.get('reviewer', 'unknown')}",
                            match_score=float(r[3]) if r[3] else float(ai_info.get('ai_score', 0.65)),
                            weight="AI",
                            source_1=src1,
                            source_2=src2,
                            processed_at=str(r[6]) if r[6] else None,
                            match_details={"ai_reasoning": ai_info.get('ai_reasoning', ''), "reviewer": ai_info.get('reviewer', '')}
                        ))
                    else:
                        matches.append(MatchExplanation(
                            match_id=f"{cluster[3]}-{i}",
                            identifier_1=r[0],
                            identifier_2=r[1],
                            match_type='IDENTITY',
                            match_rule=rule_name,
                            rule_description=rule_meta["description"],
                            match_score=float(r[3]) if r[3] else 1.0,
                            weight=rule_meta["weight"],
                            source_1=src1,
                            source_2=src2,
                            processed_at=str(r[6]) if r[6] else None,
                            match_details={"identifier_1": r[4], "identifier_2": r[5]}
                        ))
            else:
                cursor.execute(f"""
                    SELECT MATCH_DETAILS
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG
                    WHERE MATCH_ID = '{cluster[3]}'
                      AND IS_CURRENT = TRUE
                """)
                log_row = cursor.fetchone()
                if log_row and log_row[0]:
                    md = log_row[0] if isinstance(log_row[0], dict) else json_module.loads(log_row[0])
                    if md.get('rules'):
                        def extract_record_id(identifier_id):
                            if not identifier_id:
                                return None
                            parts = identifier_id.split('-')
                            if len(parts) >= 2:
                                return parts[1]
                            return None

                        for i, rule_info in enumerate(md['rules']):
                            rule_name = rule_info.get('rule', 'unknown')
                            if rule_name == 'AI_REVIEW_APPROVED':
                                continue
                            id1_raw = rule_info.get('id1', '')
                            id2_raw = rule_info.get('id2', '')
                            rec1 = extract_record_id(id1_raw)
                            rec2 = extract_record_id(id2_raw)
                            if not rec1 or not rec2 or rec1 == rec2:
                                continue
                            rule_meta = matching_rules.get(rule_name, {"description": rule_name, "weight": "N/A"})
                            src1 = _detect_source_system(rec1)
                            src2 = _detect_source_system(rec2)
                            matches.append(MatchExplanation(
                                match_id=f"{cluster[3]}-{i}",
                                identifier_1=rec1,
                                identifier_2=rec2,
                                match_type='IDENTITY',
                                match_rule=rule_name,
                                rule_description=rule_meta["description"],
                                match_score=float(rule_info.get('score', 1.0)),
                                weight=rule_meta["weight"],
                                source_1=src1,
                                source_2=src2,
                                processed_at=None,
                                match_details={"identifier_1": id1_raw, "identifier_2": id2_raw}
                            ))

        source_records = []
        if source_record_ids:
            src_list = "','".join(source_record_ids)
            cursor.execute(f"""
                SELECT DISTINCT l.source_record_id, l.source_type, e.identifier_type, e.identifier_value
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l
                JOIN {IDR_DATABASE}.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e ON l.identifier_id = e.identifier_id AND e.is_active = TRUE
                WHERE l.is_active = TRUE AND l.source_record_id IN ('{src_list}')
                ORDER BY l.source_record_id, e.identifier_type
            """)
            sr_map = {}
            for r in cursor.fetchall():
                rid = r[0]
                if rid not in sr_map:
                    sr_map[rid] = {"record_id": rid, "source": r[1], "identifiers": []}
                sr_map[rid]["identifiers"].append(f"{r[2]}={r[3]}")
            for rid, info in sr_map.items():
                source_records.append(SourceRecord(
                    record_id=info["record_id"],
                    source=info["source"],
                    name=', '.join(info["identifiers"][:3]),
                    identifiers=info["identifiers"],
                ))

        return IDRExplanation(
            identity_id=identity_id,
            cluster_confidence=cluster_confidence,
            rules_applied=rules_used,
            total_identifiers=len(identifier_ids),
            source_systems=source_systems,
            matches=matches,
            source_records=source_records,
        )


@app.get("/api/identities/{identity_id}/weak-links", response_model=List[WeakLink])
def get_weak_links(identity_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        try:
            cursor.execute(f"""
                SELECT PAIR_ID, CLUSTER_ID_A, CLUSTER_ID_B, ML_SCORE, STATUS,
                       FINGERPRINT_OVERLAP_COUNT, SCORE_DETAILS, CONFIDENCE_LEVEL, ML_TIER,
                       COALESCE(LAST_EVIDENCE_AT, LAST_OVERLAP_AT, UPDATED_AT) AS LAST_SEEN
                FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIRS
                WHERE (CLUSTER_ID_A = %s OR CLUSTER_ID_B = %s)
                  AND STATUS != 'STALE'
                  AND (ML_SCORE IS NOT NULL OR SCORE_DETAILS IS NOT NULL)
                ORDER BY COALESCE(ML_SCORE, 0) DESC, FINGERPRINT_OVERLAP_COUNT DESC NULLS LAST
                LIMIT 20
            """, (identity_id, identity_id))
            rows = cursor.fetchall()
            results = [_build_weak_link_object(wl, identity_id, short_fp_message=True) for wl in rows]
            results = _attach_pair_evidence_to_weak_links(cursor, results)
            return results
        finally:
            cursor.close()


@app.get(
    "/api/identities/{identity_id}/connected-clusters-graph",
    response_model=ConnectedClustersGraphBundle,
)
def get_connected_clusters_graph(
    identity_id: str,
    depth: int = Query(1, ge=1, le=3, description="BFS hops from ego: 1=direct partners only, 2–3 include neighbors of frontier"),
):
    """Ego-network payload: candidate pairs, cluster members, latest FP + score evidence (no ML_SCORE filter on pairs)."""
    with get_connection() as conn:
        cursor = conn.cursor()
        try:
            return _build_connected_clusters_graph_bundle(cursor, identity_id, max_depth=depth)
        finally:
            cursor.close()


class SourceRecordIdentifier(BaseModel):
    type: str
    value: str

class SourceRecordDetail(BaseModel):
    record_id: str
    source_type: str
    identifiers: List[SourceRecordIdentifier]
    created_at: Optional[str]
    raw_payload_json: Optional[str] = None
    raw_payload_origin: Optional[str] = None
    source_attributes: Optional[Dict[str, Any]] = None


def _lookup_source_data(cursor, source_type: str, record_id: str) -> Tuple[Optional[str], Optional[str], Optional[Dict[str, Any]]]:
    """Return (raw_json, origin, attributes) for a source record."""
    db = IDR_DATABASE
    st = source_type.replace("_RAW", "")

    def _raw(sql: str, params: tuple) -> Optional[str]:
        try:
            cursor.execute(sql, params)
            row = cursor.fetchone()
            if row and row[0]:
                return str(row[0])
        except Exception:
            return None
        return None

    def _row_dict(sql: str, params: tuple) -> Optional[Dict[str, Any]]:
        try:
            cursor.execute(sql, params)
            row = cursor.fetchone()
            if not row:
                return None
            cols = [d[0] for d in cursor.description]
            return {c: (str(v) if v is not None else None) for c, v in zip(cols, row)}
        except Exception:
            return None

    if st == "SSP_BID_REQUEST":
        attrs = _row_dict(
            f"SELECT * EXCLUDE (RAW_PAYLOAD) FROM {db}.BRONZE.SSP_BID_REQUEST_RAW WHERE AUCTION_ID = %s LIMIT 1",
            (record_id,),
        )
        raw_json = _raw(
            f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.BRONZE.SSP_BID_REQUEST_RAW WHERE AUCTION_ID = %s LIMIT 1",
            (record_id,),
        )
        if raw_json or attrs:
            return raw_json, "bronze", attrs
        attrs = _row_dict(
            f"SELECT * EXCLUDE (RAW_PAYLOAD) FROM {db}.SILVER.STD_SSP_BID_REQUEST_RAW WHERE AUCTION_ID = %s LIMIT 1",
            (record_id,),
        )
        raw_json = _raw(
            f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.SILVER.STD_SSP_BID_REQUEST_RAW WHERE AUCTION_ID = %s LIMIT 1",
            (record_id,),
        )
        if raw_json or attrs:
            return raw_json, "silver_std", attrs
        return None, "not_found", None

    if st == "TAPAD_GRAPH":
        attrs = _row_dict(
            f"SELECT * EXCLUDE (RAW_PAYLOAD) FROM {db}.BRONZE.TAPAD_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        raw_json = _raw(
            f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.BRONZE.TAPAD_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        if raw_json or attrs:
            return raw_json, "bronze", attrs
        attrs = _row_dict(
            f"SELECT * EXCLUDE (RAW_PAYLOAD) FROM {db}.SILVER.STD_TAPAD_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        raw_json = _raw(
            f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.SILVER.STD_TAPAD_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        if raw_json or attrs:
            return raw_json, "silver_std", attrs
        return None, "not_found", None

    if st == "EXPERIAN_GRAPH":
        attrs = _row_dict(
            f"SELECT * EXCLUDE (RAW_PAYLOAD) FROM {db}.BRONZE.EXPERIAN_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        raw_json = _raw(
            f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.BRONZE.EXPERIAN_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        if raw_json or attrs:
            return raw_json, "bronze", attrs
        attrs = _row_dict(
            f"SELECT * EXCLUDE (RAW_PAYLOAD) FROM {db}.SILVER.STD_EXPERIAN_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        raw_json = _raw(
            f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.SILVER.STD_EXPERIAN_GRAPH_RAW WHERE RECORD_ID = %s LIMIT 1",
            (record_id,),
        )
        if raw_json or attrs:
            return raw_json, "silver_std", attrs
        return None, "not_found", None

    raw_json = _raw(
        f"SELECT TO_VARCHAR(RAW_PAYLOAD) FROM {db}.BRONZE.SSP_BID_REQUEST_RAW WHERE AUCTION_ID = %s LIMIT 1",
        (record_id,),
    )
    if raw_json:
        return raw_json, "bronze", None
    return None, "not_found", None


@app.get("/api/identities/{identity_id}/source-records", response_model=List[SourceRecordDetail])
def get_source_records(identity_id: str):
    import json as json_module
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT c.source_record_ids
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER c
            WHERE c.cluster_id = %s AND c.status = 'ACTIVE'
        """, (identity_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Cluster not found")

        raw = row[0]
        if isinstance(raw, str) and raw.startswith('['):
            source_record_ids = json_module.loads(raw)
        elif isinstance(raw, list):
            source_record_ids = raw
        else:
            source_record_ids = []

        if not source_record_ids:
            return []

        src_list = "','".join(source_record_ids)
        cursor.execute(f"""
            WITH record_first_seen AS (
                SELECT l.source_record_id, MIN(l.created_at) AS first_seen
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l
                WHERE l.is_active = TRUE AND l.source_record_id IN ('{src_list}')
                GROUP BY l.source_record_id
            )
            SELECT l.source_record_id, l.source_type, e.identifier_type, e.identifier_value,
                   rfs.first_seen AS created_at
            FROM {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l
            JOIN {IDR_DATABASE}.SILVER.IDR_CORE_ENTITY_IDENTIFIERS e
              ON l.identifier_id = e.identifier_id AND e.is_active = TRUE
            JOIN record_first_seen rfs ON rfs.source_record_id = l.source_record_id
            WHERE l.is_active = TRUE AND l.source_record_id IN ('{src_list}')
            ORDER BY rfs.first_seen ASC NULLS LAST, l.source_record_id, e.identifier_type
        """)
        sr_map = {}
        for r in cursor.fetchall():
            rid = r[0]
            if rid not in sr_map:
                sr_map[rid] = {
                    "record_id": rid,
                    "source_type": r[1],
                    "identifiers": [],
                    "created_at": str(r[4]) if r[4] else None,
                }
            sr_map[rid]["identifiers"].append(SourceRecordIdentifier(type=r[2], value=r[3]))

        out: List[SourceRecordDetail] = []
        for info in sr_map.values():
            out.append(
                SourceRecordDetail(
                    record_id=info["record_id"],
                    source_type=info["source_type"],
                    identifiers=info["identifiers"],
                    created_at=info["created_at"],
                )
            )
        return out


@app.get("/api/source-record/{record_id}/payload")
def get_source_record_payload(record_id: str, source_type: str = "SSP_BID_REQUEST_RAW"):
    with get_connection() as conn:
        cursor = conn.cursor()
        raw_json, raw_origin, attrs = _lookup_source_data(cursor, source_type, record_id)
        return {
            "raw_payload_json": raw_json,
            "raw_payload_origin": raw_origin,
            "source_attributes": attrs,
        }


@app.get("/api/identities/{identity_id}/lineage")
def get_identity_lineage(identity_id: str):
    import json as json_module

    with get_connection() as conn:
        cursor = conn.cursor()

        cursor.execute(f"""
            WITH target AS (
                SELECT cluster_id FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER
                WHERE cluster_id = %s AND status = 'ACTIVE'
            ),
            main_log AS (
                SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids,
                       cl.previous_source_record_ids, cl.merged_from_clusters,
                       cl.event_details, cl.created_at, cl.match_id,
                       'MAIN' AS _cat
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                WHERE cl.cluster_id = %s
            ),
            absorbed AS (
                SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids,
                       cl.previous_source_record_ids, cl.merged_from_clusters,
                       cl.event_details, cl.created_at, cl.match_id,
                       'ABSORBED' AS _cat
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                WHERE cl.merged_from_clusters = %s
            ),
            merged_ids AS (
                SELECT DISTINCT merged_from_clusters AS mid
                FROM main_log WHERE merged_from_clusters IS NOT NULL
            ),
            merged_log AS (
                SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids,
                       cl.previous_source_record_ids, cl.merged_from_clusters,
                       cl.event_details, cl.created_at, cl.match_id,
                       'MERGED' AS _cat
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                INNER JOIN merged_ids m ON cl.cluster_id = m.mid
            ),
            all_logs AS (
                SELECT * FROM main_log UNION ALL
                SELECT * FROM absorbed UNION ALL
                SELECT * FROM merged_log
            )
            SELECT a.log_id, a.cluster_id, a.event_type, a.source_record_ids,
                   a.previous_source_record_ids, a.merged_from_clusters,
                   a.event_details, a.created_at, a.match_id, a._cat,
                   TO_VARCHAR(ml.match_details) AS match_details,
                   t.cluster_id AS _valid
            FROM all_logs a
            LEFT JOIN {IDR_DATABASE}.SILVER.IDR_CORE_MATCH_LOG ml ON a.match_id = ml.match_id
            CROSS JOIN target t
            ORDER BY a._cat, a.created_at ASC
        """, (identity_id, identity_id, identity_id))
        all_rows = cursor.fetchall()


        if not all_rows:
            return {"cluster_id": None, "lineage": [], "merged_clusters": [], "source_records": {}}

        cluster_id = all_rows[0][11]

        lineage_rows = []
        merged_into_rows = []
        merged_lineage = []
        match_details_map = {}
        all_record_ids = set()

        for row in all_rows:
            cat = row[9]
            if cat == 'MAIN':
                lineage_rows.append(row)
            elif cat == 'ABSORBED':
                merged_into_rows.append(row)
            elif cat == 'MERGED':
                merged_lineage.append(row)
            if row[8] and row[10]:
                match_details_map[row[8]] = row[10]
            if cat in ('MAIN', 'MERGED'):
                for col_idx in (3, 4):
                    val = row[col_idx]
                    if val:
                        try:
                            ids = json_module.loads(val) if val.startswith('[') else val.split(',')
                            all_record_ids.update(ids)
                        except:
                            all_record_ids.update(val.split(','))

        source_records = {}
        if all_record_ids:
            id_list = list(all_record_ids)
            ph = ','.join(['%s'] * len(id_list))
            cursor.execute(f"""
                SELECT DISTINCT l.source_record_id, l.source_type
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_IDENTIFIER_LINK l
                WHERE l.is_active = TRUE AND l.source_record_id IN ({ph})
            """, tuple(id_list))
            for r in cursor.fetchall():
                source_records[r[0]] = {
                    "record_id": r[0],
                    "source": r[1],
                    "name": r[0][:12] + "..."
                }


        def format_row(row):
            event_details = row[6]
            if isinstance(event_details, str):
                try:
                    event_details = json_module.loads(event_details)
                except:
                    event_details = None
            match_detail = None
            mid = row[8]
            if mid and mid in match_details_map:
                try:
                    match_detail = json_module.loads(match_details_map[mid])
                except:
                    pass
            return {
                "log_id": row[0],
                "cluster_id": row[1],
                "event_type": row[2],
                "source_record_ids": row[3],
                "previous_source_record_ids": row[4],
                "merged_from_clusters": row[5],
                "event_details": event_details if isinstance(event_details, dict) else None,
                "created_at": row[7].isoformat() if row[7] else None,
                "match_id": mid,
                "match_details": match_detail
            }


        return {
            "cluster_id": cluster_id,
            "lineage": [format_row(r) for r in lineage_rows],
            "merged_clusters": [format_row(r) for r in merged_lineage],
            "absorbed_into": [format_row(r) for r in merged_into_rows],
            "source_records": source_records
        }


@app.get("/api/identities/{identity_id}/ai-summary", response_model=AISummary)
def get_identity_ai_summary(identity_id: str):
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(f"""
            SELECT ip.IDENTITY_ID,
                   COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                            'Identity-' || LEFT(ip.IDENTITY_ID, 8)),
                   ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_RAMPID, ip.PRIMARY_PPID,
                   ip.PRIMARY_DEVICE_ID, ip.PRIMARY_COOKIE,
                   ip.DEVICE_COUNT, ip.ID_TYPE_COUNT, ip.SOURCE_COUNT,
                   ip.GEO_COUNTRY, ip.GEO_METRO, ip.CONFIDENCE_SCORE,
                   ip.FIRST_SEEN, ip.LAST_SEEN
            FROM {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip
            WHERE ip.IDENTITY_ID = %s
        """, (identity_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Identity profile not found")

        id_types = []
        if row[2]: id_types.append("HEM")
        if row[3]: id_types.append("UID2")
        if row[4]: id_types.append("RampID")
        if row[5]: id_types.append("PPID")
        if row[6]: id_types.append("Device ID")
        if row[7]: id_types.append("Cookie")

        prompt = f"""You are an identity resolution analyst for a Supply-Side Platform (SSP). Generate a brief 2-3 sentence profile summary for this resolved identity cluster. Be professional and highlight key insights about identity graph completeness and cross-device reach.

Identity Profile:
- Display Name: {row[1]}
- Identity Types Present: {', '.join(id_types) if id_types else 'None'}
- Device Count: {row[8] or 0}
- ID Type Count: {row[9] or 0}
- Source Count: {row[10] or 0}
- Geo: {row[12] or 'Unknown'}, {row[11] or 'Unknown'}
- Confidence Score: {row[13] or 'N/A'}
- First Seen: {row[14] or 'N/A'}
- Last Seen: {row[15] or 'N/A'}

Write a concise summary focusing on identity completeness, cross-device linkage quality, and addressability:"""

        cursor.execute(f"""
            SELECT SNOWFLAKE.CORTEX.COMPLETE('claude-4-sonnet', %s)
        """, (prompt,))
        result = cursor.fetchone()
        return AISummary(summary=result[0].strip(), prompt=prompt)


class GenerateSourceItem(BaseModel):
    source: str
    count: int


class GenerateRequest(BaseModel):
    sources: List[GenerateSourceItem]
    record_scale: float = 1.0


class PipelineRunRecord(BaseModel):
    run_id: str
    status: str
    started_at: Optional[str] = None
    completed_at: Optional[str] = None
    records_processed: Optional[int] = None
    clusters_created: Optional[int] = None
    clusters_updated: Optional[int] = None
    clusters_merged: Optional[int] = None
    duration_seconds: Optional[float] = None
    ml_pairs: Optional[int] = None
    ml_upgraded: Optional[int] = None


class TaskRunRecord(BaseModel):
    task_name: str
    state: str
    scheduled_time: Optional[str] = None
    completed_time: Optional[str] = None
    duration_seconds: Optional[float] = None
    query_id: Optional[str] = None
    error_code: Optional[str] = None
    error_message: Optional[str] = None
    return_value: Optional[str] = None


def _parse_snowflake_variant(raw: Any) -> Dict[str, Any]:
    if raw is None:
        return {}
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            return json_module.loads(raw)
        except Exception:
            return {}
    return {}


def _accumulate_idr_complete_sankey(
    d: Dict[str, Any],
    totals: Dict[str, int],
    by_source: Dict[str, int],
    by_match_rule: Dict[str, int],
) -> None:
    t = d.get("totals") or {}
    sr = t.get("source_records") or {}
    pr = t.get("profiles") or t.get("records") or {}
    mt = t.get("matches") or {}
    totals["inserts"] += sr.get("total_inserts") or 0
    totals["deletes"] += sr.get("total_deletes") or 0
    totals["created"] += pr.get("created") or 0
    totals["updated"] += pr.get("updated") or 0
    totals["merged"] += pr.get("merged") or 0
    _cm = _candidate_matches_from_idr_complete(d)
    totals["ml_pairs"] = totals.get("ml_pairs", 0) + (_cm if _cm is not None else 0)
    ml_s = _stage_subtree(d, "ml_scoring")
    totals["ml_upgraded"] = totals.get("ml_upgraded", 0) + (ml_s.get("ml_upgraded") or 0)
    if isinstance(mt, dict):
        totals["matches"] += mt.get("total") or 0
        for rule, cnt in (mt.get("by_rule") or {}).items():
            by_match_rule[rule] = by_match_rule.get(rule, 0) + (cnt or 0)
    by_table = sr.get("by_table") or {}
    for tbl, info in by_table.items():
        ins = info.get("inserts") or 0 if isinstance(info, dict) else 0
        by_source[tbl] = by_source.get(tbl, 0) + ins
    if not by_table:
        stages = d.get("stages") or {}
        std_counts = (stages.get("standardize") or {}).get("table_counts") or {}
        for tbl, cnt in std_counts.items():
            if isinstance(cnt, (int, float)) and cnt > 0:
                full_name = tbl + "_RAW" if not tbl.endswith("_RAW") else tbl
                by_source[full_name] = by_source.get(full_name, 0) + int(cnt)
                totals["inserts"] += int(cnt)


def _pipeline_run_from_event_row(event_id: str, processing_time_ms: Any, details_raw: Any, run_id_col: Any = None) -> PipelineRunRecord:
    d = _parse_snowflake_variant(details_raw)
    totals = d.get("totals") or {}
    profiles = totals.get("profiles") or totals.get("records") or {}
    source_records = totals.get("source_records") or {}
    started = d.get("start_time")
    ended = d.get("end_time")
    rec_proc = source_records.get("total_inserts")
    if rec_proc is None:
        rec_proc = source_records.get("total")
    dur_sec = None
    if processing_time_ms is not None:
        try:
            dur_sec = float(processing_time_ms) / 1000.0
        except (TypeError, ValueError):
            pass
    ml_pairs_val = _candidate_matches_from_idr_complete(d)
    ml_scoring = _stage_subtree(d, "ml_scoring")
    ml_upgraded_val = ml_scoring.get("ml_upgraded")
    return PipelineRunRecord(
        run_id=str(run_id_col) if run_id_col else str(event_id),
        status="COMPLETED",
        started_at=str(started) if started else None,
        completed_at=str(ended) if ended else None,
        records_processed=int(rec_proc) if rec_proc is not None else None,
        clusters_created=int(profiles.get("created")) if profiles.get("created") is not None else None,
        clusters_updated=int(profiles.get("updated")) if profiles.get("updated") is not None else None,
        clusters_merged=int(profiles.get("merged")) if profiles.get("merged") is not None else None,
        duration_seconds=dur_sec,
        ml_pairs=int(ml_pairs_val) if ml_pairs_val is not None else None,
        ml_upgraded=int(ml_upgraded_val) if ml_upgraded_val is not None else None,
    )


@app.post("/api/generate")
def post_generate_demo_data(req: GenerateRequest):
    import random
    import tempfile
    import traceback
    from pathlib import Path
    from ssp_data_generator import GeneratorState, IDRDemoGenerator

    if not req.sources:
        raise HTTPException(status_code=400, detail="At least one source is required")

    state_dir = Path(__file__).parent / ".generator_state"
    state_dir.mkdir(exist_ok=True)
    state_path = state_dir / "state.json"

    # Single batch per request (UI no longer exposes multi-wave runs).
    waves_requested = 1

    try:
        state = GeneratorState.from_path(state_path)
        all_summaries = []
        load_results = {"bid_requests": 0, "tapad_graph": 0, "experian_graph": 0, "impression_logs": 0}

        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_path = Path(tmp_dir)

            with get_connection() as conn:
                for _ in range(waves_requested):
                    rng = random.Random(82 + state.wave_num)
                    gen = IDRDemoGenerator(rng, conn, IDR_DATABASE, state=state, record_scale=req.record_scale)
                    gen.run()
                    wave_dir = tmp_path / f"wave_{state.wave_num:03d}"
                    gen.write_outputs(wave_dir)
                    all_summaries.append(gen.summary)
                    state.wave_num += 1

                state_path.write_text(state.to_json(), encoding="utf-8")

                stage_path = f"@{IDR_DATABASE}.BRONZE.SAMPLE_DATA_STAGE"

                cursor = conn.cursor()

                for wave_dir in sorted(tmp_path.iterdir()):
                    if not wave_dir.is_dir():
                        continue

                    bid_file = wave_dir / "ssp_bid_requests.jsonl"
                    if bid_file.exists():
                        cursor.execute(f"PUT 'file://{bid_file}' '{stage_path}/generated/' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")
                        cursor.execute(f"""
                            COPY INTO {IDR_DATABASE}.BRONZE.SSP_BID_REQUEST_RAW
                            (AUCTION_ID, SOURCE_FILE, RAW_PAYLOAD, EVENT_TS, INGESTED_AT, RECORD_HASH, SCENARIO)
                            FROM (
                                SELECT
                                    $1:AUCTION_ID::TEXT,
                                    $1:SOURCE_FILE::TEXT,
                                    $1:RAW_PAYLOAD::VARIANT,
                                    $1:RAW_PAYLOAD:ext:auction_ts::TIMESTAMP_NTZ,
                                    CURRENT_TIMESTAMP(),
                                    SHA2($1:RAW_PAYLOAD::VARCHAR),
                                    $1:RAW_PAYLOAD:_scenario::TEXT
                                FROM {stage_path}/generated/{bid_file.name}
                            )
                            FILE_FORMAT = (TYPE = JSON STRIP_OUTER_ARRAY = FALSE)
                            ON_ERROR = 'CONTINUE'
                            FORCE = TRUE
                        """)
                        r = cursor.fetchone()
                        load_results["bid_requests"] += (r[3] if r else 0)

                    tapad_file = wave_dir / "tapad_graph.csv"
                    if tapad_file.exists():
                        cursor.execute(f"PUT 'file://{tapad_file}' '{stage_path}/generated/' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")
                        cursor.execute(f"""
                            COPY INTO {IDR_DATABASE}.BRONZE.TAPAD_GRAPH_RAW
                            FROM {stage_path}/generated/{tapad_file.name}
                            FILE_FORMAT = (TYPE = CSV PARSE_HEADER = TRUE FIELD_OPTIONALLY_ENCLOSED_BY = '"' EMPTY_FIELD_AS_NULL = TRUE ERROR_ON_COLUMN_COUNT_MISMATCH = FALSE)
                            MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
                            ON_ERROR = 'CONTINUE'
                            FORCE = TRUE
                        """)
                        r = cursor.fetchone()
                        load_results["tapad_graph"] += (r[3] if r else 0)

                    experian_file = wave_dir / "experian_graph.csv"
                    if experian_file.exists():
                        cursor.execute(f"PUT 'file://{experian_file}' '{stage_path}/generated/' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")
                        cursor.execute(f"""
                            COPY INTO {IDR_DATABASE}.BRONZE.EXPERIAN_GRAPH_RAW
                            FROM {stage_path}/generated/{experian_file.name}
                            FILE_FORMAT = (TYPE = CSV PARSE_HEADER = TRUE FIELD_OPTIONALLY_ENCLOSED_BY = '"' EMPTY_FIELD_AS_NULL = TRUE ERROR_ON_COLUMN_COUNT_MISMATCH = FALSE)
                            MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
                            ON_ERROR = 'CONTINUE'
                            FORCE = TRUE
                        """)
                        r = cursor.fetchone()
                        load_results["experian_graph"] += (r[3] if r else 0)

                    impression_file = wave_dir / "ssp_impression_logs.jsonl"
                    if impression_file.exists():
                        cursor.execute(f"PUT 'file://{impression_file}' '{stage_path}/generated/' AUTO_COMPRESS=FALSE OVERWRITE=TRUE")
                        cursor.execute(f"""
                            COPY INTO {IDR_DATABASE}.BRONZE.SSP_IMPRESSION_LOG_RAW
                            (IMPRESSION_ID, AUCTION_ID, SOURCE_FILE, RAW_PAYLOAD, EVENT_TS, INGESTED_AT, RECORD_HASH, SCENARIO)
                            FROM (
                                SELECT
                                    $1:IMPRESSION_ID::TEXT,
                                    $1:AUCTION_ID::TEXT,
                                    $1:SOURCE_FILE::TEXT,
                                    $1:RAW_PAYLOAD::VARIANT,
                                    $1:RAW_PAYLOAD:timestamp::TIMESTAMP_NTZ,
                                    CURRENT_TIMESTAMP(),
                                    SHA2($1:RAW_PAYLOAD::VARCHAR),
                                    $1:RAW_PAYLOAD:_scenario::TEXT
                                FROM {stage_path}/generated/{impression_file.name}
                            )
                            FILE_FORMAT = (TYPE = JSON STRIP_OUTER_ARRAY = FALSE)
                            ON_ERROR = 'CONTINUE'
                            FORCE = TRUE
                        """)
                        r = cursor.fetchone()
                        load_results["impression_logs"] += (r[3] if r else 0)

        totals = {"bid_requests": 0, "impressions": 0, "tapad_links": 0, "experian_links": 0, "households": 0, "people": 0, "devices": 0}
        wave_info: Dict[str, Any] = {}
        for s in all_summaries:
            c = s.get("created", {})
            totals["bid_requests"] += c.get("bid_requests", 0)
            totals["impressions"] += c.get("impressions", 0)
            totals["tapad_links"] += c.get("tapad_links", 0)
            totals["experian_links"] += c.get("experian_links", 0)
            totals["households"] += c.get("households", 0)
            totals["people"] += c.get("people", 0)
            totals["devices"] += c.get("devices", 0)
            wave_info = {
                "wave_num": s.get("wave_num", 0),
                "active_persons": s.get("active_persons", 0),
                "returning_persons": s.get("returning_persons", 0),
                "new_persons": s.get("new_persons", 0),
            }

        return {
            "message": "Generated data and loaded into SSP_360 bronze tables.",
            "waves": waves_requested,
            "generated": totals,
            "loaded": load_results,
            **wave_info,
        }
    except Exception:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail="Data generation failed. Check backend logs.")


@app.get("/api/run-history", response_model=List[PipelineRunRecord])
def get_pipeline_run_history(minutes: int = Query(default=1440, ge=1, le=43200)):
    """IDR pipeline completions from SILVER.IDR_CORE_EVENT_LOG (IDR_COMPLETE), when deployed."""
    out: List[PipelineRunRecord] = []
    try:
        with get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(f"""
                SELECT event_id, processing_time_ms, TO_VARCHAR(event_details), run_id
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                WHERE event_type = 'IDR_COMPLETE'
                  AND event_timestamp >= DATEADD('minute', -{minutes}, CURRENT_TIMESTAMP())
                ORDER BY event_timestamp DESC
                LIMIT 200
            """)
            for row in cursor.fetchall():
                out.append(_pipeline_run_from_event_row(row[0], row[1], row[2], run_id_col=row[3]))
    except Exception:
        import traceback
        traceback.print_exc()
        return []
    def sort_key(r: PipelineRunRecord) -> str:
        return r.completed_at or r.started_at or ""
    out.sort(key=sort_key, reverse=True)
    return out


def _fetch_pipeline_sankey_state(
    minutes: int = DASH_PIPELINE_FLOW_SUMMARY_MINUTES,
    run_id: Optional[str] = None,
    limit: int = 10_000,
    all_time: bool = False,
) -> Tuple[Dict[str, int], Dict[str, int], Dict[str, int], int]:
    """Load IDR_COMPLETE payloads and aggregate like the pipeline-sankey API.

    Windowed mode (not all_time): only the newest ``limit`` completions inside the minutes window
    are summed — not necessarily every run in that window.

    When all_time is True (and run_id is None), sums every IDR_COMPLETE row by default; set env
    IDR_COMPLETE_ALL_TIME_CAP to a positive integer to cap rows (oldest-first when capped).
    """
    totals: Dict[str, int] = {
        "inserts": 0,
        "deletes": 0,
        "created": 0,
        "updated": 0,
        "merged": 0,
        "matches": 0,
        "ml_pairs": 0,
        "ml_upgraded": 0,
    }
    by_source: Dict[str, int] = {}
    by_match_rule: Dict[str, int] = {}
    run_count = 0
    try:
        with get_connection() as conn:
            cursor = conn.cursor()
            if run_id:
                cursor.execute(
                    f"""
                    SELECT TO_VARCHAR(event_details)
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                    WHERE event_type = 'IDR_COMPLETE'
                      AND (run_id = %s OR event_id = %s)
                    LIMIT 1
                    """,
                    (run_id, run_id),
                )
            elif all_time:
                cap_raw = IDR_COMPLETE_ALL_TIME_CAP
                cap = int(cap_raw) if cap_raw.isdigit() and int(cap_raw) > 0 else 0
                limit_clause = f"LIMIT {cap}" if cap > 0 else ""
                cursor.execute(
                    f"""
                    SELECT TO_VARCHAR(event_details)
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                    WHERE event_type = 'IDR_COMPLETE'
                    ORDER BY event_timestamp ASC
                    {limit_clause}
                    """
                )
            else:
                cursor.execute(
                    f"""
                    SELECT TO_VARCHAR(event_details)
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
                    WHERE event_type = 'IDR_COMPLETE'
                      AND event_timestamp >= DATEADD('minute', -{minutes}, CURRENT_TIMESTAMP())
                    ORDER BY event_timestamp DESC
                    LIMIT {limit}
                    """
                )
            for (raw,) in cursor.fetchall():
                d = _parse_snowflake_variant(raw)
                _accumulate_idr_complete_sankey(d, totals, by_source, by_match_rule)
                run_count += 1
    except Exception:
        import traceback

        traceback.print_exc()
    return totals, by_source, by_match_rule, run_count


@app.get("/api/pipeline-sankey")
def get_pipeline_sankey(
    minutes: int = Query(default=DASH_PIPELINE_FLOW_SUMMARY_MINUTES, ge=1, le=43200),
    run_id: Optional[str] = Query(
        default=None,
        description="When set, aggregate only this IDR_COMPLETE event (event_id). Ignores minutes window.",
    ),
    max_completions: int = Query(
        10_000,
        ge=1,
        le=500_000,
        description="Max IDR_COMPLETE rows in the time window (newest first). Increase for long windows.",
    ),
):
    totals, by_source, by_match_rule, run_count = _fetch_pipeline_sankey_state(
        minutes=minutes,
        run_id=run_id,
        limit=max_completions,
    )
    return {"totals": totals, "by_source": by_source, "by_match_rule": by_match_rule, "run_count": run_count}


def _normalize_ts_for_ntz(value: Any) -> Optional[datetime]:
    """Normalize Snowflake / JSON timestamps to naive UTC for comparison with IDR_CORE_CLUSTER_LOG (NTZ)."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value
    s = str(value).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    if " " in s and "T" not in s:
        s = s.replace(" ", "T", 1)
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is not None:
            return dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt
    except ValueError:
        return None


def _cluster_log_time_bounds_for_complete_run(cursor: Any, run_id: str) -> Optional[Tuple[datetime, datetime]]:
    """Time window for IDR_CORE_CLUSTER_LOG rows tied to one IDR_COMPLETE event (avoids brittle query-string dates)."""
    cursor.execute(
        f"""
        SELECT event_timestamp, TO_VARCHAR(event_details)
        FROM {IDR_DATABASE}.SILVER.IDR_CORE_EVENT_LOG
        WHERE event_type = 'IDR_COMPLETE'
          AND (run_id = %s OR event_id = %s)
        LIMIT 1
        """,
        (run_id, run_id),
    )
    row = cursor.fetchone()
    if not row:
        return None
    d = _parse_snowflake_variant(row[1])
    points: List[datetime] = []
    for v in (row[0], d.get("start_time"), d.get("end_time")):
        dt = _normalize_ts_for_ntz(v)
        if dt is not None:
            points.append(dt)
    if not points:
        return None
    # Generous slack: IDR_CORE_CLUSTER_LOG rows may lag pipeline-reported start/end or sit in a different NTZ interpretation.
    return (min(points) - timedelta(hours=6), max(points) + timedelta(hours=6))


def _ml_pair_distinct_clusters_rows(
    cursor: Any,
    lo: datetime,
    hi: datetime,
) -> List[Tuple[Any, ...]]:
    """Distinct cluster IDs that appear on IDR_ML_CANDIDATE_PAIRS within [lo, hi] on pair activity time.

    Include all candidate rows in the window — not only rows with ML_SCORE/SCORE_DETAILS — so the
    drilldown aligns with IDR_COMPLETE ``ml_pairs_identified`` (most pairs are PENDING until scored).
    """
    cursor.execute(
        f"""
        WITH scoped AS (
            SELECT CLUSTER_ID_A AS ca, CLUSTER_ID_B AS cb,
                   COALESCE(UPDATED_AT, CREATED_AT) AS ts
            FROM {IDR_DATABASE}.SILVER.IDR_ML_CANDIDATE_PAIRS
            WHERE COALESCE(UPDATED_AT, CREATED_AT) >= %s
              AND COALESCE(UPDATED_AT, CREATED_AT) <= %s
        ),
        all_c AS (
            SELECT ca AS cluster_id, ts FROM scoped
            UNION ALL
            SELECT cb, ts FROM scoped
        ),
        agg AS (
            SELECT cluster_id, COUNT(*) AS pair_involvements, MAX(ts) AS last_ts
            FROM all_c
            GROUP BY cluster_id
        )
        SELECT agg.cluster_id, agg.pair_involvements, agg.last_ts,
               ip.IDENTITY_ID,
               COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                        'Identity-' || LEFT(TO_VARCHAR(agg.cluster_id), 8)) AS display_name
        FROM agg
        LEFT JOIN {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip
          ON TO_VARCHAR(agg.cluster_id) = TO_VARCHAR(ip.IDENTITY_ID)
        ORDER BY last_ts DESC
        LIMIT 2000
        """,
        (lo, hi),
    )
    return cursor.fetchall()


@app.get("/api/pipeline/run-clusters")
def get_pipeline_run_clusters(
    event_type: str = Query(
        ...,
        description="CREATED, UPDATED, MERGED, or ML_PAIRS (distinct clusters in IDR_ML_CANDIDATE_PAIRS for the window)",
    ),
    minutes: Optional[int] = Query(
        default=None,
        ge=1,
        le=43200,
        description="Same lookback as pipeline-sankey / run-history (recommended)",
    ),
    timestamp: Optional[str] = Query(
        default=None,
        description="Optional anchor for a narrow window (only if minutes is omitted)",
    ),
    window_ms: int = Query(default=60000, ge=1000, le=86_400_000),
    run_id: Optional[str] = Query(
        default=None,
        description="IDR_COMPLETE event_id; scopes drilldown using that row's timestamps and payload",
    ),
    run_start: Optional[str] = Query(
        default=None,
        description="Pipeline run start (ISO); use with run_end to scope drilldown to that run's window",
    ),
    run_end: Optional[str] = Query(
        default=None,
        description="Pipeline run end (ISO); use with run_start from IDR_COMPLETE start_time/end_time",
    ),
):
    """IDR_CORE_CLUSTER_LOG rows for Sankey drill-down; ML_PAIRS returns distinct clusters from IDR_ML_CANDIDATE_PAIRS."""
    et = event_type.upper()
    if et == "ML_PAIRS":

        def _ts_iso(v: Any) -> Optional[str]:
            if v is None:
                return None
            if hasattr(v, "isoformat"):
                try:
                    return v.isoformat()
                except Exception:
                    return str(v)
            return str(v)

        def _rows_to_results(rows: List[Tuple[Any, ...]]) -> List[Dict[str, Any]]:
            out: List[Dict[str, Any]] = []
            for row in rows:
                cid_raw = row[0]
                pair_n = int(row[1]) if row[1] is not None else 0
                iid_raw = row[3]
                cluster_id_str = (str(cid_raw).strip() if cid_raw is not None else "") or (
                    str(iid_raw).strip() if iid_raw is not None else ""
                )
                out.append(
                    {
                        "log_id": None,
                        "cluster_id": cluster_id_str or None,
                        "event_type": "ML_PAIR",
                        "source_record_count": pair_n,
                        "created_at": _ts_iso(row[2]),
                        "identity_id": str(iid_raw) if iid_raw is not None else None,
                        "name": str(row[4]) if row[4] is not None else None,
                    }
                )
            return out

        with get_connection() as conn:
            cursor = conn.cursor()
            ml_rows: List[Tuple[Any, ...]] = []
            if (run_id or "").strip():
                bounds = _cluster_log_time_bounds_for_complete_run(cursor, (run_id or "").strip())
                if bounds:
                    lo, hi = bounds
                    ml_rows = _ml_pair_distinct_clusters_rows(cursor, lo, hi)
            elif (run_start or "").strip() and (run_end or "").strip():
                rs = (run_start or "").strip()
                re = (run_end or "").strip()
                cursor.execute(
                    """
                    SELECT DATEADD('minute', -15, LEAST(%s::TIMESTAMP_NTZ, %s::TIMESTAMP_NTZ)),
                           DATEADD('minute', 30, GREATEST(%s::TIMESTAMP_NTZ, %s::TIMESTAMP_NTZ))
                    """,
                    (rs, re, rs, re),
                )
                b = cursor.fetchone()
                if b and b[0] is not None and b[1] is not None:
                    ml_rows = _ml_pair_distinct_clusters_rows(cursor, b[0], b[1])
            elif minutes is not None:
                m = max(1, min(int(minutes), 43200))
                cursor.execute(
                    f"""
                    WITH bounds AS (
                        SELECT DATEADD('minute', -{m}, CURRENT_TIMESTAMP()) AS lo,
                               CURRENT_TIMESTAMP() AS hi
                    )
                    SELECT lo, hi FROM bounds
                    """
                )
                b = cursor.fetchone()
                if b:
                    ml_rows = _ml_pair_distinct_clusters_rows(cursor, b[0], b[1])
            elif timestamp:
                w = max(1000, min(int(window_ms), 86_400_000))
                margin_ms = w + 60000
                cursor.execute(
                    f"""
                    SELECT DATEADD(millisecond, -{margin_ms}, %s::TIMESTAMP_NTZ),
                           DATEADD(minute, 1, %s::TIMESTAMP_NTZ)
                    """,
                    (timestamp, timestamp),
                )
                b = cursor.fetchone()
                if b and b[0] is not None and b[1] is not None:
                    ml_rows = _ml_pair_distinct_clusters_rows(cursor, b[0], b[1])
            else:
                raise HTTPException(
                    status_code=400,
                    detail="Provide `run_id`, or `run_start` and `run_end`, or `minutes`, or `timestamp` with `window_ms`.",
                )
            return _rows_to_results(ml_rows)

    type_map = {
        "CREATED": ("CREATED",),
        "MERGED": ("MERGED",),
        "UPDATED": ("UPDATED", "MEMBERS_ADDED"),
    }
    db_types = type_map.get(et)
    if not db_types:
        return []
    placeholders = ",".join(["%s"] * len(db_types))
    with get_connection() as conn:
        cursor = conn.cursor()
        # Prefer run_id: bounds from IDR_CORE_EVENT_LOG (same source as Run History / Sankey single-run filter).
        if (run_id or "").strip():
            bounds = _cluster_log_time_bounds_for_complete_run(cursor, (run_id or "").strip())
            if bounds is None:
                rows = []
            else:
                lo, hi = bounds
                cursor.execute(
                    f"""
                    SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids, cl.created_at,
                           ip.IDENTITY_ID,
                           COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                                    'Identity-' || LEFT(cl.cluster_id, 8)) AS display_name
                    FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                    LEFT JOIN {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip ON cl.cluster_id = ip.IDENTITY_ID
                    WHERE cl.event_type IN ({placeholders})
                      AND cl.created_at >= %s
                      AND cl.created_at <= %s
                    ORDER BY cl.created_at DESC
                    LIMIT 2000
                    """,
                    (*db_types, lo, hi),
                )
                rows = cursor.fetchall()
        elif (run_start or "").strip() and (run_end or "").strip():
            rs = (run_start or "").strip()
            re = (run_end or "").strip()
            cursor.execute(
                f"""
                SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids, cl.created_at,
                       ip.IDENTITY_ID,
                       COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                                'Identity-' || LEFT(cl.cluster_id, 8)) AS display_name
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                LEFT JOIN {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip ON cl.cluster_id = ip.IDENTITY_ID
                WHERE cl.event_type IN ({placeholders})
                  AND cl.created_at >= DATEADD('minute', -15, LEAST(%s::TIMESTAMP_NTZ, %s::TIMESTAMP_NTZ))
                  AND cl.created_at <= DATEADD('minute', 30, GREATEST(%s::TIMESTAMP_NTZ, %s::TIMESTAMP_NTZ))
                ORDER BY cl.created_at DESC
                LIMIT 2000
                """,
                (*db_types, rs, re, rs, re),
            )
            rows = cursor.fetchall()
        elif minutes is not None:
            m = max(1, min(int(minutes), 43200))
            cursor.execute(
                f"""
                SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids, cl.created_at,
                       ip.IDENTITY_ID,
                       COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                                'Identity-' || LEFT(cl.cluster_id, 8)) AS display_name
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                LEFT JOIN {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip ON cl.cluster_id = ip.IDENTITY_ID
                WHERE cl.event_type IN ({placeholders})
                  AND cl.created_at >= DATEADD('minute', -{m}, CURRENT_TIMESTAMP())
                ORDER BY cl.created_at DESC
                LIMIT 2000
                """,
                (*db_types,),
            )
            rows = cursor.fetchall()
        elif timestamp:
            w = max(1000, min(int(window_ms), 86_400_000))
            margin_ms = w + 60000
            cursor.execute(
                f"""
                SELECT cl.log_id, cl.cluster_id, cl.event_type, cl.source_record_ids, cl.created_at,
                       ip.IDENTITY_ID,
                       COALESCE(ip.PRIMARY_HEM, ip.PRIMARY_UID2, ip.PRIMARY_PPID, ip.PRIMARY_COOKIE,
                                'Identity-' || LEFT(cl.cluster_id, 8)) AS display_name
                FROM {IDR_DATABASE}.SILVER.IDR_CORE_CLUSTER_LOG cl
                LEFT JOIN {IDR_DATABASE}.GOLD.IDR_CORE_IDENTITY_PROFILE ip ON cl.cluster_id = ip.IDENTITY_ID
                WHERE cl.event_type IN ({placeholders})
                  AND cl.created_at >= DATEADD(millisecond, -{margin_ms}, %s::TIMESTAMP_NTZ)
                  AND cl.created_at <= DATEADD(minute, 1, %s::TIMESTAMP_NTZ)
                ORDER BY cl.created_at DESC
                LIMIT 2000
                """,
                (*db_types, timestamp, timestamp),
            )
            rows = cursor.fetchall()
        else:
            raise HTTPException(
                status_code=400,
                detail="Provide `run_id`, or `run_start` and `run_end`, or `minutes`, or `timestamp` with `window_ms`.",
            )

    def _ts_iso(v: Any) -> Optional[str]:
        if v is None:
            return None
        if hasattr(v, "isoformat"):
            try:
                return v.isoformat()
            except Exception:
                return str(v)
        return str(v)

    results = []
    for row in rows:
        src_ids = []
        raw_src = row[3]
        if raw_src:
            try:
                s = raw_src if isinstance(raw_src, str) else str(raw_src)
                src_ids = json_module.loads(s) if s.strip().startswith("[") else s.split(",")
            except Exception:
                try:
                    src_ids = str(raw_src).split(",")
                except Exception:
                    src_ids = []
        cid_raw = row[1]
        iid_raw = row[5]
        cluster_id_str = (str(cid_raw).strip() if cid_raw is not None else "") or (
            str(iid_raw).strip() if iid_raw is not None else ""
        )
        results.append(
            {
                "log_id": str(row[0]) if row[0] is not None else None,
                "cluster_id": cluster_id_str or None,
                "event_type": str(row[2]) if row[2] is not None else "",
                "source_record_count": len(src_ids),
                "created_at": _ts_iso(row[4]),
                "identity_id": str(iid_raw) if iid_raw is not None else None,
                "name": str(row[6]) if row[6] is not None else None,
            }
        )
    return results


@app.get("/api/task-runs", response_model=List[TaskRunRecord])
def get_task_runs(limit: int = Query(default=500, le=1000), minutes: int = Query(default=1440, ge=1, le=43200)):
    out: List[TaskRunRecord] = []
    try:
        with get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(f"""
                SELECT name, state, scheduled_time, completed_time, return_value,
                       error_code, error_message,
                       DATEDIFF('second', query_start_time, completed_time) as duration_seconds,
                       query_id
                FROM TABLE({IDR_DATABASE}.INFORMATION_SCHEMA.TASK_HISTORY(
                    TASK_NAME => 'IDR_INCREMENTAL_TASK',
                    SCHEDULED_TIME_RANGE_START => DATEADD('minute', -{minutes}, CURRENT_TIMESTAMP()),
                    RESULT_LIMIT => {limit}
                ))
                ORDER BY scheduled_time DESC
            """)
            for row in cursor.fetchall():
                st = str(row[1]) if row[1] else "UNKNOWN"
                if st not in ("SUCCEEDED", "FAILED", "EXECUTING"):
                    continue
                dur = None
                if row[7] is not None:
                    try:
                        dur = float(row[7])
                    except (TypeError, ValueError):
                        pass
                out.append(TaskRunRecord(
                    task_name=str(row[0]) if row[0] else "IDR_INCREMENTAL_TASK",
                    state=str(row[1]) if row[1] else "UNKNOWN",
                    scheduled_time=str(row[2]) if row[2] else None,
                    completed_time=str(row[3]) if row[3] else None,
                    return_value=str(row[4]) if row[4] else None,
                    error_code=str(row[5]) if row[5] else None,
                    error_message=str(row[6]) if row[6] else None,
                    duration_seconds=dur,
                    query_id=str(row[8]) if row[8] else None,
                ))
    except Exception:
        import traceback
        traceback.print_exc()
    return out


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)
