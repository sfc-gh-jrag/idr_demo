import { useEffect, useMemo, useState } from 'react';
import { ListOrdered, BookOpen } from 'lucide-react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  fetchIdentity,
  fetchIDRExplanation,
  fetchWeakLinks,
  fetchLineage,
  fetchAISummary,
  fetchSourceRecords,
  fetchConnectedClustersGraph,
  graphBundlePairToWeakLink,
  fetchMatchingRules,
} from '../api';
import type { SourceRecordDetail, WeakLink, LineageResponse, LineageEvent, MatchingRule } from '../api';
import { IDRForceGraph } from '../components/IDRForceGraph';
import { ConnectedClustersGraph } from '../components/ConnectedClustersGraph';
import CopyButton from '../components/CopyButton';
import SourceRecordModal from '../components/SourceRecordModal';
import CompareView from '../components/CompareView';
import { aggregateLinkedIdentifiersByValue } from '../utils/linkedIdentifiers';

type Tab = 'overview' | 'sources' | 'idr' | 'connected' | 'lineage' | 'ai';

const TAB_LABELS: Record<Tab, string> = {
  overview: 'Overview',
  sources: 'Sources',
  idr: 'IDR Explanation',
  connected: 'Connected Clusters',
  lineage: 'Resolution History',
  ai: 'AI Summary',
};

const TAB_ORDER: Tab[] = ['overview', 'sources', 'idr', 'connected', 'lineage', 'ai'];

/** Placeholder token for UI areas not backed by API data yet. */
const LOREM = '{lorem}';

function CcLorem({ title }: { title?: string }) {
  return (
    <span className="cc-lorem" title={title}>
      {LOREM}
    </span>
  );
}

function weakLinkPartnerId(identityId: string, wl: WeakLink): string {
  return wl.cluster_id_a === identityId ? wl.cluster_id_b : wl.cluster_id_a;
}

/** DOM id for scrolling from the sidebar jump list to a candidate card. */
function connectedClusterCardDomId(pairId: string): string {
  return `cc-candidate-${pairId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

function scrollToConnectedClusterCard(pairId: string) {
  document.getElementById(connectedClusterCardDomId(pairId))?.scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
}

function scorePriorityLabel(ml: number | null): string {
  if (ml == null) return 'Unscored';
  if (ml >= 0.85) return 'High priority';
  if (ml >= 0.5) return 'Medium priority';
  return 'Low priority';
}

function tierOf(wl: WeakLink): string {
  return wl.ml_tier || (wl.score_details?.tier as string) || 'CANDIDATE_ONLY';
}

function isStrongCandidate(wl: WeakLink): boolean {
  if (tierOf(wl) === 'MERGE_PERSON') return true;
  return wl.ml_score != null && wl.ml_score >= 0.8;
}

function needsReviewBucket(wl: WeakLink): boolean {
  if (isStrongCandidate(wl)) return false;
  return wl.status === 'PENDING' || wl.ml_score == null || (wl.ml_score != null && wl.ml_score < 0.8);
}

function computeConnectedKpis(links: WeakLink[]): {
  strong: number;
  needsReview: number;
  avgScoreDisplay: string;
  commonSignalDisplay: string;
} {
  const strong = links.filter(isStrongCandidate).length;
  const needsReview = links.filter(needsReviewBucket).length;
  const scored = links.map(w => w.ml_score).filter((s): s is number => s != null);
  const avgScoreDisplay =
    scored.length > 0 ? `${Math.round((scored.reduce((a, b) => a + b, 0) / scored.length) * 100)}%` : LOREM;
  const labelCounts = new Map<string, number>();
  for (const wl of links) {
    for (const row of wl.signal_rows ?? []) {
      const k = row.label.trim() || LOREM;
      labelCounts.set(k, (labelCounts.get(k) ?? 0) + 1);
    }
  }
  let commonSignalDisplay = LOREM;
  let best = 0;
  for (const [label, c] of labelCounts) {
    if (c > best) {
      best = c;
      commonSignalDisplay = label;
    }
  }
  if (best === 0 && links.length > 0) commonSignalDisplay = LOREM;
  return { strong, needsReview, avgScoreDisplay, commonSignalDisplay };
}

function formatWeakLinkLastSeen(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function ConnectedClusterCandidateCard({ wl, identityId }: { wl: WeakLink; identityId: string }) {
  const partner = weakLinkPartnerId(identityId, wl);
  const score = wl.ml_score;
  const scorePct = score == null ? null : `${(score * 100).toFixed(0)}%`;
  const tier = tierOf(wl);
  const tierPretty = tier.replace(/_/g, ' ');
  const statusPretty = wl.status?.replace(/_/g, ' ') || tierPretty;
  const needsReviewChip = needsReviewBucket(wl) && tier !== 'MERGE_PERSON';

  const prevScore = wl.score_details?.prev_score != null ? Number(wl.score_details.prev_score) : null;
  const scoreDelta = wl.score_details?.score_delta != null ? Number(wl.score_details.score_delta) : null;
  const hasTrend = prevScore != null && scoreDelta != null && !isNaN(prevScore) && !isNaN(scoreDelta);
  const trendUp = hasTrend && scoreDelta! > 0;
  const trendDown = hasTrend && scoreDelta! < 0;

  const whyFlagged =
    wl.english_summary?.trim() ||
    (wl.reasoning_lines && wl.reasoning_lines[0]?.trim()) ||
    null;

  return (
    <article className="cc-candidate-card" id={connectedClusterCardDomId(wl.pair_id)}>
      <header className="cc-card-head">
        <div className="cc-card-title-row">
          <div className="cc-card-id-row">
            <h3 className="cc-card-id mono" title={partner}>
              {partner}
            </h3>
            <CopyButton value={partner} />
          </div>
          <div className="cc-card-head-trailing">
            <div className="cc-last-seen-inline" title={wl.last_seen ?? undefined}>
              <span className="cc-last-seen-label">Last seen</span>
              <span className="cc-last-seen-value mono">{formatWeakLinkLastSeen(wl.last_seen)}</span>
            </div>
            <div className="cc-card-chips">
              {scorePct != null ? (
                <span className="cc-chip cc-chip--score">{scorePct}</span>
              ) : (
                <span className="cc-chip cc-chip--score" title="ML score not available">Unscored</span>
              )}
              {hasTrend && (
                <span
                  className={`cc-chip cc-chip--trend ${trendUp ? 'cc-chip--trend-up' : trendDown ? 'cc-chip--trend-down' : 'cc-chip--trend-flat'}`}
                  title={`Previous: ${(prevScore! * 100).toFixed(0)}% | Delta: ${scoreDelta! > 0 ? '+' : ''}${(scoreDelta! * 100).toFixed(1)}%`}
                >
                  {trendUp ? '\u25B2' : trendDown ? '\u25BC' : '\u25C6'}{' '}
                  {scoreDelta! > 0 ? '+' : ''}{(scoreDelta! * 100).toFixed(1)}%
                  <span className="cc-trend-prev"> from {(prevScore! * 100).toFixed(0)}%</span>
                </span>
              )}
              <span className={`cc-chip cc-chip--tier cc-chip--tier-${tier.toLowerCase()}`}>
                {tierPretty}
              </span>
            </div>
          </div>
        </div>
      </header>

      {((wl.cluster_a_events?.length ?? 0) > 0 || (wl.cluster_b_events?.length ?? 0) > 0) && (
        <div className="cc-idr-cluster-events">
          <div className="cc-pair-evidence-heading">Cluster events</div>
          <div className="cc-idr-events-grid">
            <div>
              <div className="cc-pe-label">Cluster A</div>
              <div className="cc-cluster-events-id-row">
                <span className="mono cc-cluster-events-id">{wl.cluster_id_a}</span>
                <CopyButton value={wl.cluster_id_a} />
              </div>
              <p className="cc-idr-events-count">{(wl.cluster_a_events ?? []).length} source record(s)</p>
              {(wl.cluster_a_events ?? []).length > 0 && (
                <details className="cc-snapshot-details">
                  <summary>Show IDs</summary>
                  <ul className="cc-idr-events-ul mono">
                    {(wl.cluster_a_events ?? []).map(id => (
                      <li key={id}>{id}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            <div>
              <div className="cc-pe-label">Cluster B</div>
              <div className="cc-cluster-events-id-row">
                <span className="mono cc-cluster-events-id">{wl.cluster_id_b}</span>
                <CopyButton value={wl.cluster_id_b} />
              </div>
              <p className="cc-idr-events-count">{(wl.cluster_b_events ?? []).length} source record(s)</p>
              {(wl.cluster_b_events ?? []).length > 0 && (
                <details className="cc-snapshot-details">
                  <summary>Show IDs</summary>
                  <ul className="cc-idr-events-ul mono">
                    {(wl.cluster_b_events ?? []).map(id => (
                      <li key={id}>{id}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </div>
        </div>
      )}

      {(wl.fingerprint_match_evidence || wl.score_snapshot_evidence) && (
        <div className="cc-pair-evidence-section">
          {wl.fingerprint_match_evidence && (
            <div className="cc-pair-evidence-block">
              <div className="cc-pair-evidence-heading">Fingerprint match (participating events)</div>
              <ul className="cc-pair-evidence-list">
                <li>
                  <span className="cc-pe-label">Source record A</span>
                  <span className="mono cc-pe-val">{wl.fingerprint_match_evidence.source_record_id_a ?? '—'}</span>
                </li>
                <li>
                  <span className="cc-pe-label">Source record B</span>
                  <span className="mono cc-pe-val">{wl.fingerprint_match_evidence.source_record_id_b ?? '—'}</span>
                </li>
                {wl.fingerprint_match_evidence.device_fingerprint && (
                  <li>
                    <span className="cc-pe-label">Device fingerprint</span>
                    <span className="mono cc-pe-val">{wl.fingerprint_match_evidence.device_fingerprint}</span>
                  </li>
                )}
              </ul>
            </div>
          )}
          {wl.score_snapshot_evidence && (
            <div className="cc-pair-evidence-block">
              <div className="cc-pair-evidence-heading">Edge score snapshot (latest)</div>
              <p className="cc-pair-evidence-snapshot-meta">
                {wl.score_snapshot_evidence.ml_score != null
                  ? `${(wl.score_snapshot_evidence.ml_score * 100).toFixed(1)}% ML`
                  : 'ML score not stored on snapshot'}
                {wl.score_snapshot_evidence.observed_at ? ` · ${wl.score_snapshot_evidence.observed_at}` : ''}
              </p>
              <p className="cc-pair-evidence-snapshot-hint">
                Applies to the same candidate pair as the fingerprint match above (model inputs and deltas are in the
                payload).
              </p>
              {wl.score_snapshot_evidence.score_snapshot_details &&
                Object.keys(wl.score_snapshot_evidence.score_snapshot_details).length > 0 && (
                  <details className="cc-snapshot-details">
                    <summary>Score &amp; feature payload</summary>
                    <pre className="cc-snapshot-pre mono">
                      {JSON.stringify(wl.score_snapshot_evidence.score_snapshot_details, null, 2)}
                    </pre>
                  </details>
                )}
            </div>
          )}
        </div>
      )}

      <div className="cc-why-flagged">
        <div className="cc-why-flagged-label">Why this was flagged</div>
        {whyFlagged ? (
          <p className="cc-why-flagged-text">{whyFlagged}</p>
        ) : (
          <p className="cc-why-flagged-text">
            <CcLorem title="No english_summary or reasoning_lines" />
          </p>
        )}
      </div>

      <div className="cc-model-section">
        <WeakLinkExplainability
          signalRows={wl.signal_rows}
          lines={wl.reasoning_lines}
          details={wl.score_details}
        />
      </div>

      <p className="cc-card-foot">
        <a href={`/identity/${partner}`} className="mono connected-partner-link">
          Open partner cluster
        </a>
      </p>
    </article>
  );
}

function WeakLinkExplainability({
  englishSummary,
  signalRows,
  lines,
  details,
}: {
  /** When set (e.g. IDR table), shown at top; omit on cards that already surface summary elsewhere. */
  englishSummary?: string | null;
  signalRows?: { label: string; value: string }[] | null;
  lines?: string[] | null;
  details?: Record<string, unknown> | null;
}) {
  const safeLines = (lines || []).filter(Boolean);
  const rows = signalRows || [];
  const hasSignals = rows.length > 0;
  const hasExtras = safeLines.length > 0;
  const hasEnglish = !!(englishSummary && englishSummary.trim());
  const hasRawFallback =
    !hasSignals && safeLines.length === 0 && details && typeof details === 'object' && Object.keys(details).length > 0;
  const hasAnyContent = hasSignals || hasExtras || hasRawFallback || hasEnglish;

  if (!hasAnyContent) {
    return <span className="weak-link-no-explain">No model explanation stored yet.</span>;
  }

  return (
    <div className="weak-link-explainability">
      <details className="weak-link-explain-outer" open>
        <summary className="weak-link-explain-outer-summary">
          <span className="wl-summary-label">Explanation</span>
        </summary>
        <div className="weak-link-explain-outer-body">
          {hasEnglish && <p className="weak-link-english">{englishSummary!.trim()}</p>}

          {hasSignals && (
            <details className="weak-link-nested-details weak-link-model-inputs-details">
              <summary className="weak-link-nested-summary">
                Model inputs <span className="wl-nested-count">({rows.length})</span>
              </summary>
              <ul className="weak-link-signals-list">
                {rows.map((r, i) => (
                  <li key={`${r.label}-${i}`}>
                    <span className="wl-sig-label">{r.label}</span>
                    <span className="wl-sig-value">{r.value}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {hasExtras && (
            <details className="weak-link-nested-details">
              <summary className="weak-link-nested-summary">
                Additional detail <span className="wl-nested-count">({safeLines.length})</span>
              </summary>
              <ul className="weak-link-reasoning-list">
                {safeLines.map((ln, i) => (
                  <li key={i}>{ln}</li>
                ))}
              </ul>
            </details>
          )}

          {hasRawFallback && (
            <details className="weak-link-raw-details weak-link-nested-details">
              <summary className="weak-link-nested-summary">Technical metadata</summary>
              <pre className="weak-link-json">
                {(() => {
                  const raw = JSON.stringify(details, null, 2);
                  return raw.length > 1400 ? `${raw.slice(0, 1400)}…` : raw;
                })()}
              </pre>
            </details>
          )}
        </div>
      </details>
    </div>
  );
}

/* ── Lineage / Resolution History redesign ────────────────────────── */

function parseRecordIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function parseMergedFrom(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [raw];
  } catch { return raw.split(',').map(s => s.trim()).filter(Boolean); }
}

function ruleProportions(match_details: Record<string, unknown> | null): { rule: string; pct: number }[] {
  if (!match_details) return [];
  const rules = match_details.rules;
  if (!Array.isArray(rules) || rules.length === 0) return [];
  const counts = new Map<string, number>();
  for (const r of rules) counts.set(String(r.rule ?? ''), (counts.get(String(r.rule ?? '')) ?? 0) + 1);
  const total = rules.length;
  return [...counts.entries()]
    .map(([rule, count]) => ({ rule, pct: Math.round((count / total) * 100) }))
    .sort((a, b) => b.pct - a.pct);
}

function computeDelta(evt: LineageEvent): { added: number; total: number } {
  const curr = parseRecordIds(evt.source_record_ids);
  const prev = new Set(parseRecordIds(evt.previous_source_record_ids));
  const added = prev.size > 0 ? curr.filter(id => !prev.has(id)).length : curr.length;
  return { added, total: curr.length };
}

function eventNarrative(evt: LineageEvent): string {
  const { added, total } = computeDelta(evt);
  const merged = parseMergedFrom(evt.merged_from_clusters);

  switch (evt.event_type) {
    case 'CREATED': {
      const props = ruleProportions(evt.match_details);
      const topRule = props.length > 0 ? props[0].rule : null;
      return `Cluster created with ${total} record${total !== 1 ? 's' : ''}${topRule ? ` via ${topRule}` : ''}`;
    }
    case 'MERGED': {
      const props = ruleProportions(evt.match_details);
      const topRule = props.length > 0 ? props[0].rule : null;
      return `Absorbed ${merged.length} cluster${merged.length !== 1 ? 's' : ''} (+${added} record${added !== 1 ? 's' : ''})${topRule ? ` via ${topRule}` : ''} — now ${total} total`;
    }
    case 'MEMBERS_ADDED':
    case 'EXPANDED': {
      const props = ruleProportions(evt.match_details);
      const topRule = props.length > 0 ? props[0].rule : null;
      return `Added ${added} record${added !== 1 ? 's' : ''}${topRule ? ` via ${topRule}` : ''} — now ${total} total`;
    }
    default:
      return `${evt.event_type} — ${added} added, ${total} total`;
  }
}

function recordsBySource(ids: string[], srcMap: Record<string, { source: string }>): { source: string; count: number }[] {
  const map = new Map<string, number>();
  for (const id of ids) {
    const src = srcMap[id]?.source ?? 'unknown';
    map.set(src, (map.get(src) ?? 0) + 1);
  }
  return [...map.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count);
}

function ClusterSizeChart({ events }: { events: LineageEvent[] }) {
  const points = events.map((evt, i) => ({
    step: i,
    size: parseRecordIds(evt.source_record_ids).length,
    label: evt.event_type,
    date: evt.created_at,
  })).filter(p => p.size > 0);

  if (points.length < 2) return null;

  const maxSize = Math.max(...points.map(p => p.size));
  const W = 320;
  const H = 100;
  const padX = 36;
  const padY = 24;
  const plotW = W - padX - 8;
  const plotH = H - padY * 2;

  const x = (i: number) => padX + (i / (points.length - 1)) * plotW;
  const y = (s: number) => padY + plotH - (s / maxSize) * plotH;

  let pathD = '';
  for (let i = 0; i < points.length; i++) {
    const px = x(i);
    const py = y(points[i].size);
    if (i === 0) { pathD += `M ${px} ${py}`; }
    else {
      const prevX = x(i - 1);
      const midX = (prevX + px) / 2;
      pathD += ` C ${midX} ${y(points[i - 1].size)}, ${midX} ${py}, ${px} ${py}`;
    }
  }
  const areaD = pathD + ` L ${x(points.length - 1)} ${H - padY} L ${x(0)} ${H - padY} Z`;

  return (
    <div className="lnr-size-chart">
      <span className="lnr-size-chart-label">Cluster growth</span>
      <svg viewBox={`0 0 ${W} ${H}`} className="lnr-size-chart-svg">
        <path d={areaD} className="lnr-size-area" />
        <path d={pathD} className="lnr-size-line" fill="none" />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={x(i)} cy={y(p.size)} r={3.5} className="lnr-size-dot" />
            <text x={x(i)} y={y(p.size) - 8} className="lnr-size-val" textAnchor="middle">{p.size}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function LineageTimeline({ lineage }: { lineage: LineageResponse }) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setExpandedIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const srcMap = lineage.source_records ?? {};

  if (lineage.lineage.length === 0) {
    return <div className="empty-hint">No resolution history found for this cluster.</div>;
  }

  return (
    <>
      <ClusterSizeChart events={lineage.lineage} />
      <div className="timeline">
        {lineage.lineage.map((evt, i) => {
          const ids = parseRecordIds(evt.source_record_ids);
          const prevIds = new Set(parseRecordIds(evt.previous_source_record_ids));
          const addedIds = prevIds.size > 0 ? ids.filter(id => !prevIds.has(id)) : ids;
          const merged = parseMergedFrom(evt.merged_from_clusters);
          const ruleProps = ruleProportions(evt.match_details);
          const narrative = eventNarrative(evt);
          const bySource = recordsBySource(addedIds, srcMap);
          const isOpen = expandedIds.has(evt.log_id);

          return (
            <div key={evt.log_id || i} className={`timeline-event ${evt.event_type.toLowerCase()}`}>
              <div className="timeline-marker" />
              <div className="timeline-content">
                <div className="timeline-header">
                  <span className={`event-type-badge ${evt.event_type.toLowerCase()}`}>{evt.event_type}</span>
                  <span className="timeline-date">{evt.created_at ? new Date(evt.created_at).toLocaleString() : ''}</span>
                </div>

                <p className="lnr-narrative">{narrative}</p>

                {merged.length > 0 && (
                  <div className="lnr-merged-from">
                    <span className="lnr-detail-label">Absorbed from</span>
                    {merged.map(cid => (
                      <span key={cid} className="lnr-cluster-chip">{cid}<CopyButton value={cid} /></span>
                    ))}
                  </div>
                )}

                {ruleProps.length > 0 && (
                  <div className="lnr-rule-pills-section">
                    <span className="lnr-detail-label">Matching rules</span>
                    <div className="lnr-rule-pill-row">
                      {ruleProps.map((p, pi) => (
                        <span key={pi} className="lnr-rule-pill">{p.rule} <span className="lnr-rule-pct">{p.pct}%</span></span>
                      ))}
                    </div>
                  </div>
                )}

                {addedIds.length > 0 && (
                  <div className="lnr-records-section">
                    <button type="button" className="lnr-toggle" onClick={() => toggle(evt.log_id)}>
                      {isOpen ? '▾' : '▸'} {addedIds.length} record{addedIds.length !== 1 ? 's' : ''} added
                      {bySource.length > 0 && (
                        <span className="lnr-source-summary">
                          ({bySource.map(s => `${s.count} ${s.source.replace(/_RAW$/i, '').toLowerCase()}`).join(', ')})
                        </span>
                      )}
                    </button>
                    {isOpen && (
                      <ul className="lnr-record-list">
                        {addedIds.map(id => (
                          <li key={id} className="lnr-record-item">
                            <span className="mono">{id.slice(0, 12)}…</span>
                            {srcMap[id] && <span className="lnr-record-source">{srcMap[id].source}</span>}
                            <CopyButton value={id} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {lineage.merged_clusters.length > 0 && (
        <div className="panel" style={{ marginTop: 24 }}>
          <h3 className="lnr-section-title">Absorbed Clusters</h3>
          <div className="lnr-absorbed-list">
            {lineage.merged_clusters.map((evt, i) => (
              <div key={i} className="lnr-absorbed-chip">
                <span className={`event-type-badge ${evt.event_type.toLowerCase()}`}>{evt.event_type}</span>
                <span className="mono">{evt.cluster_id.slice(0, 12)}…<CopyButton value={evt.cluster_id} /></span>
                <span className="timeline-date">{evt.created_at ? new Date(evt.created_at).toLocaleString() : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export default function IdentityDetailPage({ identityId, onBack }: { identityId: string; onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('overview');
  const [selectedRecord, setSelectedRecord] = useState<SourceRecordDetail | null>(null);
  const [compareIds, setCompareIds] = useState<Set<string>>(new Set());
  const [showCompare, setShowCompare] = useState(false);
  const [showMatchingRulesModal, setShowMatchingRulesModal] = useState(false);
  /** BFS depth for GET connected-clusters-graph (1 = direct partners only; 2–3 expand frontier). */
  const [connectedGraphDepth, setConnectedGraphDepth] = useState(1);
  const { data: detail, isPending, isError, error, refetch } = useQuery({
    queryKey: ['identity', identityId],
    queryFn: () => fetchIdentity(identityId),
  });

  useEffect(() => {
    setConnectedGraphDepth(1);
  }, [identityId]);

  const { data: sourceRecords, isLoading: sourcesLoading } = useQuery({
    queryKey: ['source-records', identityId],
    queryFn: () => fetchSourceRecords(identityId),
    enabled: tab === 'sources',
  });

  const {
    data: explanation,
    isLoading: idrLoading,
    isError: idrExplainError,
    error: idrExplainErr,
    refetch: refetchIdrExplain,
  } = useQuery({
    queryKey: ['idr-explanation', identityId],
    queryFn: () => fetchIDRExplanation(identityId),
    /* Also used on Overview (header: hide confidence when cluster has a single source record). */
    enabled: !!identityId && (tab === 'idr' || tab === 'connected' || tab === 'overview'),
  });

  const { data: lineage, isLoading: lineageLoading } = useQuery({
    queryKey: ['lineage', identityId],
    queryFn: () => fetchLineage(identityId),
    enabled: tab === 'lineage',
  });

  const { data: matchingRules, isLoading: matchingRulesLoading } = useQuery({
    queryKey: ['matching-rules'],
    queryFn: fetchMatchingRules,
    enabled: showMatchingRulesModal,
    staleTime: 5 * 60 * 1000,
  });

  const { data: aiSummary, isLoading: aiLoading } = useQuery({
    queryKey: ['ai-summary', identityId],
    queryFn: () => fetchAISummary(identityId),
    enabled: tab === 'ai',
  });

  const { data: weakLinks, isLoading: weakLinksLoading } = useQuery({
    queryKey: ['weak-links', identityId],
    queryFn: () => fetchWeakLinks(identityId),
    enabled: !!identityId && (tab === 'overview' || tab === 'connected'),
  });

  const { data: graphBundle, isLoading: graphLoading, isFetching: graphFetching } = useQuery({
    queryKey: ['connected-clusters-graph', identityId, connectedGraphDepth],
    queryFn: () => fetchConnectedClustersGraph(identityId, connectedGraphDepth),
    enabled: !!identityId && tab === 'connected',
    placeholderData: keepPreviousData,
  });

  const linksForGraph = useMemo(() => {
    if (graphBundle?.pairs && graphBundle.pairs.length > 0) {
      const wlByPair = new Map((weakLinks ?? []).map(wl => [wl.pair_id, wl]));
      return graphBundle.pairs.map(p => {
        const converted = graphBundlePairToWeakLink(identityId, p);
        const orig = wlByPair.get(p.pair_id);
        if (orig) {
          converted.english_summary = orig.english_summary;
          converted.reasoning_lines = orig.reasoning_lines;
          converted.signal_rows = orig.signal_rows;
        }
        return converted;
      });
    }
    return weakLinks ?? [];
  }, [graphBundle, weakLinks, identityId]);

  /** Candidate cards / KPIs / jump list: only pairs incident on this identity (expanded graph adds non-ego edges). */
  const linksForConnectedCards = useMemo(
    () => linksForGraph.filter(wl => wl.cluster_id_a === identityId || wl.cluster_id_b === identityId),
    [linksForGraph, identityId],
  );

  const needsWeakFallback =
    graphBundle != null && (!graphBundle.pairs || graphBundle.pairs.length === 0);
  const connectedTabLoading =
    graphLoading || idrLoading || (tab === 'connected' && needsWeakFallback && weakLinksLoading);

  const connectedKpis = useMemo(() => computeConnectedKpis(linksForConnectedCards), [linksForConnectedCards]);

  const toggleCompare = (recordId: string) => {
    setCompareIds(prev => {
      const next = new Set(prev);
      if (next.has(recordId)) {
        next.delete(recordId);
      } else if (next.size < 3) {
        next.add(recordId);
      }
      return next;
    });
  };

  if (isPending) return <div className="loading">Loading...</div>;

  if (isError) {
    const msg = error instanceof Error ? error.message : 'Request failed.';
    return (
      <div className="identity-detail-page">
        <div className="detail-header">
          <button type="button" className="back-btn" onClick={onBack}>&larr; Back</button>
        </div>
        <div className="error-message">
          <p><strong>Could not load this identity.</strong></p>
          <p className="empty-detail">{msg}</p>
          <button type="button" className="btn-secondary" style={{ marginTop: 12 }} onClick={() => void refetch()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!detail) return <div className="loading">Loading...</div>;

  const { profile, identifiers } = detail;
  const aggregatedIdentifiers = aggregateLinkedIdentifiersByValue(identifiers);
  const hideHeaderConfidence =
    explanation != null &&
    Array.isArray(explanation.source_records) &&
    explanation.source_records.length === 1;

  return (
    <div className="identity-detail-page">
      <div className="detail-header">
        <button className="back-btn" onClick={onBack}>&larr; Back</button>
        <div className="detail-title">
          <h1>{profile.display_name || profile.identity_id.slice(0, 16)}</h1>
          <span className="identity-id-full mono">{profile.identity_id}<CopyButton value={profile.identity_id} /></span>
        </div>
        <div className="header-badges">
          {profile.confidence_score != null && !hideHeaderConfidence && (
            <span className={`confidence-badge ${getConfidenceClass(profile.confidence_score)}`}>
              {(profile.confidence_score * 100).toFixed(0)}% Confidence
            </span>
          )}
          <span className="source-badge-sm" title="Distinct source systems (e.g. SSP_BID_REQUEST_RAW). Row count is on the Sources tab.">
            {profile.source_count != null
              ? `${profile.source_count} source type${profile.source_count === 1 ? '' : 's'}`
              : '—'}
          </span>
          <span className="source-badge-sm">{profile.device_count} Devices</span>
          <span className="source-badge-sm">{profile.id_type_count} ID Types</span>
        </div>
      </div>

      <div className="tab-bar">
        {TAB_ORDER.map(t => (
          <button
            key={t}
            className={`tab-btn ${tab === t ? 'active' : ''}`}
            onClick={() => { setTab(t); setShowCompare(false); }}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      <div className="tab-content">
        {tab === 'overview' && (
          <div className="overview-tab">
            <div className="overview-grid">
              <div className="panel">
                <h2>Primary Identifiers</h2>
                <div className="kv-list">
                  {profile.primary_hem && <div className="kv-row"><span className="kv-key">HEM</span><span className="kv-val mono">{profile.primary_hem}</span></div>}
                  {profile.primary_uid2 && <div className="kv-row"><span className="kv-key">UID2</span><span className="kv-val mono">{profile.primary_uid2}</span></div>}
                  {profile.primary_rampid && <div className="kv-row"><span className="kv-key">RampID</span><span className="kv-val mono">{profile.primary_rampid}</span></div>}
                  {profile.primary_ppid && <div className="kv-row"><span className="kv-key">PPID</span><span className="kv-val mono">{profile.primary_ppid}</span></div>}
                  {profile.primary_device_id && <div className="kv-row"><span className="kv-key">Device ID</span><span className="kv-val mono">{profile.primary_device_id}</span></div>}
                  {profile.primary_cookie && <div className="kv-row"><span className="kv-key">Cookie</span><span className="kv-val mono">{profile.primary_cookie}</span></div>}
                </div>
              </div>

              <div className="panel">
                <h2>Geography & Timeline</h2>
                <div className="kv-list">
                  <div className="kv-row"><span className="kv-key">Country</span><span className="kv-val">{profile.geo_country || '-'}</span></div>
                  <div className="kv-row"><span className="kv-key">Metro</span><span className="kv-val">{profile.geo_metro || '-'}</span></div>
                  <div className="kv-row"><span className="kv-key">First Seen</span><span className="kv-val">{profile.first_seen ? new Date(profile.first_seen).toLocaleString() : '-'}</span></div>
                  <div className="kv-row"><span className="kv-key">Last Seen</span><span className="kv-val">{profile.last_seen ? new Date(profile.last_seen).toLocaleString() : '-'}</span></div>
                </div>
              </div>

              <div className="panel">
                <h2>Graph Enrichment</h2>
                <div className="kv-list">
                  {detail.tapad_person_ids && <div className="kv-row"><span className="kv-key">Tapad Person IDs</span><span className="kv-val mono">{detail.tapad_person_ids}</span></div>}
                  {detail.experian_person_ids && <div className="kv-row"><span className="kv-key">Experian Person IDs</span><span className="kv-val mono">{detail.experian_person_ids}</span></div>}
                  {detail.household_ids && <div className="kv-row"><span className="kv-key">Household IDs</span><span className="kv-val mono">{detail.household_ids}</span></div>}
                  {detail.audience_segments && <div className="kv-row"><span className="kv-key">Audience Segments</span><span className="kv-val mono">{detail.audience_segments}</span></div>}
                  {!detail.tapad_person_ids && !detail.experian_person_ids && !detail.household_ids && !detail.audience_segments && (
                    <div className="empty-hint">No graph enrichment data available</div>
                  )}
                </div>
              </div>

              <div className="panel">
                <div className="panel-title-row">
                  <h2>Connected Clusters</h2>
                  <div className="panel-hint-wrap">
                    <button
                      type="button"
                      className="panel-hint-btn"
                      aria-label="About connected clusters"
                      aria-describedby="connected-clusters-overview-tooltip"
                    >
                      <svg
                        className="panel-hint-icon-svg"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 16v-4M12 8h.01" />
                      </svg>
                    </button>
                    <div
                      id="connected-clusters-overview-tooltip"
                      className="panel-hint-tooltip panel-hint-tooltip--below"
                      role="tooltip"
                    >
                      <p>
                        Clusters that are not deterministically merged, but show a high likelihood of belonging to
                        the same user or household based on probabilistic signals (e.g., shared fingerprints,
                        behavioral patterns).
                      </p>
                      <p>
                        These links are confidence-scored and do not change the core identity unless promoted.
                      </p>
                    </div>
                  </div>
                </div>
                <div className="kv-list">
                  {weakLinksLoading && <div className="empty-hint">Loading…</div>}
                  {!weakLinksLoading && weakLinks && weakLinks.length > 0 ? (
                    <>
                      {weakLinks.slice(0, 3).map(wl => {
                        const partnerId = wl.cluster_id_a === identityId ? wl.cluster_id_b : wl.cluster_id_a;
                        const scoreLabel = wl.ml_score != null ? `${(wl.ml_score * 100).toFixed(1)}%` : '—';
                        const tileDelta = wl.score_details?.score_delta != null ? Number(wl.score_details.score_delta) : null;
                        const tileHasTrend = tileDelta != null && !isNaN(tileDelta) && tileDelta !== 0;
                        const tileUp = tileHasTrend && tileDelta! > 0;
                        return (
                          <div key={wl.pair_id} className="kv-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                            <span className="kv-key mono" style={{ fontSize: '0.78rem' }}>{partnerId}</span>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                              <span
                                className={`source-pill source-pill-sm ${tierOf(wl) === 'MERGE_PERSON' ? 'merge' : tierOf(wl) === 'HOUSEHOLD_LINK' ? 'household' : 'candidate'}`}
                                style={{ fontSize: '0.72rem', padding: '2px 6px', borderRadius: 4 }}
                              >
                                {tierOf(wl).replace(/_/g, ' ')}
                              </span>
                              <span className="caption-xs-muted">Score: {scoreLabel}</span>
                              {tileHasTrend && (
                                <span
                                  style={{ fontSize: '0.72rem', fontWeight: 600, color: tileUp ? '#16a34a' : '#dc2626' }}
                                  title={`Delta: ${tileDelta! > 0 ? '+' : ''}${(tileDelta! * 100).toFixed(1)}%`}
                                >
                                  {tileUp ? '\u25B2' : '\u25BC'} {tileDelta! > 0 ? '+' : ''}{(tileDelta! * 100).toFixed(1)}%
                                </span>
                              )}
                              <span className="caption-xs-muted">
                                {wl.fingerprint_overlap_count} overlap{wl.fingerprint_overlap_count !== 1 ? 's' : ''}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                      {weakLinks.length > 3 && (
                        <button
                          type="button"
                          className="cc-more-link"
                          onClick={() => setTab('connected')}
                        >
                          +{weakLinks.length - 3} more
                        </button>
                      )}
                    </>
                  ) : !weakLinksLoading ? (
                    <div className="empty-hint">No connected clusters detected</div>
                  ) : null}
                </div>
              </div>
            </div>

            {aggregatedIdentifiers.length > 0 && (
              <div className="panel full-width">
                <h2>All Linked Identifiers</h2>
                <p className="linked-id-hint">
                  One row per value. Types and sources combine when the same value appears from multiple systems.
                </p>
                <table className="identity-table full">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Value</th>
                      <th>Sources</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aggregatedIdentifiers.map((row) => (
                      <tr key={row.identifier_value}>
                        <td>
                          <div className="tag-cell">
                            {row.identifier_types.map((t) => (
                              <span key={t} className="id-type-tag">{t}</span>
                            ))}
                          </div>
                        </td>
                        <td className="mono">{row.identifier_value}</td>
                        <td>
                          <div className="tag-cell">
                            {row.source_systems.map((s) => (
                              <span key={s} className={`source-pill ${s.toLowerCase().replace(/_/g, '-')}`}>{s}</span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'sources' && (
          <div className="sources-tab">
            {sourcesLoading && <div className="loading">Loading source records...</div>}
            {sourceRecords && sourceRecords.length === 0 && (
              <div className="empty-state">No source records found for this cluster.</div>
            )}
            {sourceRecords && sourceRecords.length > 0 && (
              showCompare ? (
                <CompareView
                  records={sourceRecords.filter(r => compareIds.has(r.record_id))}
                  onBack={() => setShowCompare(false)}
                />
              ) : (
                <>
                  <p className="sources-intro">
                    Each row is one vendor contribution to this identity. Use <strong>Details</strong> for a plain-English summary, extracted IDs, and the original payload when stored.
                    Select up to three rows to <strong>compare</strong> how sources agree.
                  </p>
                  <div className="sources-toolbar">
                    <span className="sources-count">{sourceRecords.length} source record{sourceRecords.length !== 1 ? 's' : ''}</span>
                    <button
                      type="button"
                      className="compare-btn"
                      disabled={compareIds.size < 2}
                      onClick={() => setShowCompare(true)}
                    >
                      Compare selected ({compareIds.size})
                    </button>
                  </div>
                  <table className="sources-table">
                    <thead>
                      <tr>
                        <th className="th-checkbox" title="Include in side-by-side compare"></th>
                        <th>Source</th>
                        <th>Record</th>
                        <th>IDs</th>
                        <th>Created</th>
                        <th className="th-actions">Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sourceRecords.map(r => (
                        <tr
                          key={r.record_id}
                          className={`sources-data-row ${compareIds.has(r.record_id) ? 'row-selected' : ''}`}
                        >
                          <td className="td-checkbox">
                            <input
                              type="checkbox"
                              checked={compareIds.has(r.record_id)}
                              disabled={!compareIds.has(r.record_id) && compareIds.size >= 3}
                              onChange={() => toggleCompare(r.record_id)}
                              aria-label={`Include ${r.record_id} in compare`}
                            />
                          </td>
                          <td><span className={`source-pill ${r.source_type.toLowerCase().replace(/_/g, '-')}`}>{r.source_type.replace(/_/g, ' ')}</span></td>
                          <td className="mono sources-record-cell" title={r.record_id}>
                            {r.record_id.length > 24 ? r.record_id.slice(0, 12) + '…' + r.record_id.slice(-8) : r.record_id}
                            <CopyButton value={r.record_id} />
                          </td>
                          <td>{r.identifiers.length} extracted</td>
                          <td>{r.created_at ? new Date(r.created_at).toLocaleString() : '—'}</td>
                          <td className="td-actions">
                            <button
                              type="button"
                              className="btn-details"
                              onClick={() => setSelectedRecord(r)}
                            >
                              View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )
            )}
          </div>
        )}

        {tab === 'idr' && (
          <div className="idr-tab">
            {idrLoading && <div className="loading">Loading IDR explanation...</div>}
            {explanation && (
              explanation.matches.length === 0 ? (
                <div className="no-match-info">
                  <div className="no-match-icon">ℹ️</div>
                  <div className="no-match-content">
                    <h3>No Match Explanation Available</h3>
                    <p>This record has not been matched with any other records in the system. It exists as a standalone identity.</p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="idr-summary-bar">
                    <div className="idr-stat"><span className="idr-stat-val">{explanation.source_systems.length}</span><span className="idr-stat-label">Source Systems</span></div>
                    <div className="idr-stat"><span className="idr-stat-val">{explanation.total_identifiers}</span><span className="idr-stat-label">Identifiers</span></div>
                    <div className="idr-stat"><span className="idr-stat-val">{explanation.matches.length}</span><span className="idr-stat-label">Match pairs</span></div>
                    <div className="idr-stat">
                      <span className={`idr-stat-val ${getConfidenceClass(explanation.cluster_confidence)}`}>
                        {explanation.cluster_confidence != null
                          ? `${(explanation.cluster_confidence * 100).toFixed(0)}%`
                          : '—'}
                      </span>
                      <span className="idr-stat-label">Cluster Confidence</span>
                    </div>
                  </div>

                  <div className="idr-systems">
                    {explanation.source_systems.map(s => (
                      <span key={s} className={`source-pill ${s.toLowerCase().replace(/_/g, '-')}`}>{s}</span>
                    ))}
                    {explanation.rules_applied.map(r => (
                      <span key={r} className="rule-pill">{r}</span>
                    ))}
                    <button
                      type="button"
                      className="tab-inline-link matching-rules-link"
                      onClick={() => setShowMatchingRulesModal(true)}
                    >
                      <BookOpen size={13} strokeWidth={2} aria-hidden />
                      View Matching Rules
                    </button>
                  </div>

                  <IDRForceGraph
                    identityId={identityId}
                    matches={explanation.matches}
                    sourceRecords={explanation.source_records}
                  />
                </>
              )
            )}
          </div>
        )}

        {tab === 'connected' && (
          <div className="connected-clusters-tab">
            {idrExplainError && (
              <div className="error-message">
                <p>
                  <strong>Could not load connected clusters.</strong>{' '}
                  {idrExplainErr instanceof Error ? idrExplainErr.message : 'Request failed.'}
                </p>
                <button type="button" className="btn-secondary" onClick={() => void refetchIdrExplain()}>
                  Retry
                </button>
              </div>
            )}

            {!idrExplainError && connectedTabLoading && <div className="loading">Loading connected clusters…</div>}

            {!idrExplainError && !connectedTabLoading && linksForGraph.length === 0 && (
              <div className="empty-hint">No connected cluster candidates for this identity.</div>
            )}

            {!idrExplainError && !connectedTabLoading && linksForGraph.length > 0 && (
              <>
                <ConnectedClustersGraph
                  identityId={identityId}
                  links={linksForGraph}
                  graphDepth={connectedGraphDepth}
                  onGraphDepthChange={setConnectedGraphDepth}
                  clusterDepth={graphBundle?.cluster_depth}
                  clusterParent={graphBundle?.cluster_parent}
                  isRefreshing={graphFetching && !graphLoading}
                  lead={
                    <p className="connected-clusters-lead">
                      ML <strong>weak-link candidates</strong> (shared fingerprints) — not merged into this identity.
                      The graph shows one <strong>bridge path</strong> per candidate pair (via the diamond); each bridge
                      lists the pair&apos;s ML score and distinct shared fingerprint count. Per-record event dots are
                      off for now. Model context:{' '}
                      <button type="button" className="tab-inline-link" onClick={() => setTab('idr')}>
                        IDR Explanation
                      </button>
                      .
                    </p>
                  }
                  asideExtra={
                    <div className="cc-ego-card">
                      <div className="cc-ego-card-title">
                        <ListOrdered size={16} strokeWidth={2} aria-hidden />
                        Connected clusters
                      </div>
                      <p className="cc-ego-cluster-jump-hint">
                        Open the matching detail panel below the graph.
                      </p>
                      <ul className="cc-ego-cluster-jump-list" role="list">
                        {linksForConnectedCards.map(wl => {
                          const partner = weakLinkPartnerId(identityId, wl);
                          const score = wl.ml_score;
                          const short =
                            partner.length > 22 ? `${partner.slice(0, 20)}…` : partner;
                          return (
                            <li key={wl.pair_id}>
                              <button
                                type="button"
                                className="cc-ego-cluster-jump-link"
                                title={partner}
                                onClick={() => scrollToConnectedClusterCard(wl.pair_id)}
                              >
                                <span className="mono cc-ego-cluster-jump-id">{short}</span>
                                {score != null ? (
                                  <span className="cc-ego-cluster-jump-meta">
                                    {(score * 100).toFixed(0)}% ML
                                  </span>
                                ) : (
                                  <span className="cc-ego-cluster-jump-meta">Unscored</span>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  }
                >
                  <div className="cc-kpi-row" aria-label="Candidate summary">
                    <div className="cc-kpi-card">
                      <div className="cc-kpi-label">Strong candidates</div>
                      <div className="cc-kpi-value">{connectedKpis.strong}</div>
                      <div className="cc-kpi-desc">Score ≥ 80% or merge-approved</div>
                    </div>
                    <div className="cc-kpi-card">
                      <div className="cc-kpi-label">Needs review</div>
                      <div className="cc-kpi-value">{connectedKpis.needsReview}</div>
                      <div className="cc-kpi-desc">Pending or below threshold</div>
                    </div>
                    <div className="cc-kpi-card">
                      <div className="cc-kpi-label">Avg candidate score</div>
                      <div className="cc-kpi-value">{connectedKpis.avgScoreDisplay}</div>
                      <div className="cc-kpi-desc">Across scored pairs only</div>
                    </div>
                    <div className="cc-kpi-card">
                      <div className="cc-kpi-label">Common signal</div>
                      <div className="cc-kpi-value cc-kpi-value--sm">{connectedKpis.commonSignalDisplay}</div>
                      <div className="cc-kpi-desc">Most frequent model input label</div>
                    </div>
                  </div>
                </ConnectedClustersGraph>

                <div className="cc-candidate-stack">
                  {linksForConnectedCards.map(wl => (
                    <ConnectedClusterCandidateCard key={wl.pair_id} wl={wl} identityId={identityId} />
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'lineage' && (
          <div className="lineage-tab">
            {lineageLoading && <div className="loading">Loading resolution history...</div>}
            {lineage && (
              <LineageTimeline lineage={lineage} />
            )}
          </div>
        )}

        {tab === 'ai' && (
          <div className="ai-tab">
            {aiLoading && <div className="loading">Generating AI summary...</div>}
            {aiSummary && (
              <div className="ai-summary-card">
                <div className="ai-icon">AI</div>
                <div className="ai-content">
                  <h2>Identity Profile Summary</h2>
                  <p className="ai-text">{aiSummary.summary}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {selectedRecord && (
        <SourceRecordModal record={selectedRecord} onClose={() => setSelectedRecord(null)} />
      )}
      {showMatchingRulesModal && (
        <MatchingRulesModal
          rules={matchingRules ?? []}
          isLoading={matchingRulesLoading}
          onClose={() => setShowMatchingRulesModal(false)}
        />
      )}
    </div>
  );
}

function getConfidenceClass(score: number | null): string {
  if (score == null) return '';
  if (score >= 0.95) return 'high';
  if (score >= 0.85) return 'medium';
  return 'low';
}

function MatchingRulesModal({ rules, isLoading, onClose }: {
  rules: MatchingRule[];
  isLoading: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-matching-rules" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title matching-rules-modal-title">
            <BookOpen size={16} strokeWidth={2} aria-hidden />
            IDR Matching Rules
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          {isLoading ? (
            <div className="loading">Loading matching rules…</div>
          ) : rules.length === 0 ? (
            <div className="empty-hint">No matching rules found.</div>
          ) : (
            <table className="matching-rules-table">
              <thead>
                <tr>
                  <th>Rule ID</th>
                  <th>Rule Name</th>
                  <th>Description</th>
                  <th>Type</th>
                  <th>Base Score</th>
                </tr>
              </thead>
              <tbody>
                {rules.map(r => (
                  <tr key={r.rule_id} className={r.is_active === false ? 'rule-inactive' : ''}>
                    <td><span className="mono">{r.rule_id}</span></td>
                    <td>{r.rule_name}</td>
                    <td className="rule-desc">{r.rule_description ?? '—'}</td>
                    <td>
                      <span className={`rule-type-badge rule-type-${(r.match_type ?? 'unknown').toLowerCase()}`}>
                        {r.match_type ?? '—'}
                      </span>
                    </td>
                    <td>{r.base_score != null ? `${(r.base_score * 100).toFixed(0)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
