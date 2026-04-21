import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import { Activity, Database, Info, KeyRound, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react';
import { fetchDashboard, type MergeSourceShare, type RuleDriver } from '../api';

const ICON_STROKE = 2;

function DashWidget({
  icon: Icon,
  title,
  subtitle,
  children,
  footer,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="dash-widget">
      <div className="dash-widget-head">
        <div className="dash-widget-icon-wrap" aria-hidden>
          <Icon size={20} strokeWidth={ICON_STROKE} />
        </div>
        <div className="dash-widget-titles">
          <h2 className="dash-widget-title">{title}</h2>
          <p className="dash-widget-sub">{subtitle}</p>
        </div>
      </div>
      <div className="dash-widget-body">{children}</div>
      {footer != null && <div className="dash-widget-footer">{footer}</div>}
    </div>
  );
}

function DashInsightPill({ children, variant }: { children: ReactNode; variant: 'purple' | 'green' }) {
  return <div className={`dash-insight-pill dash-insight-pill--${variant}`}>{children}</div>;
}

function mergeContributionInsight(shares: MergeSourceShare[]): string | null {
  if (shares.length === 0) return null;
  const top = [...shares].sort((a, b) => b.pct - a.pct)[0];
  const L = top.label.toLowerCase();
  if (L.includes('ssp')) return 'SSP bid requests drive the majority of identity formation';
  if (L.includes('tapad')) return 'Tapad graph links account for a large share of cross-source matching';
  if (L.includes('experian')) return 'Experian graph inputs contribute strongly to identity formation';
  return `${top.label} contributes the largest share of formation signals right now`;
}

function driverInsight(drivers: RuleDriver[]): string | null {
  if (drivers.length === 0) return null;
  const top = drivers[0].rule_label;
  const u = top.toUpperCase();
  if (u.includes('PPID')) return 'PPID is the strongest current driver of link creation';
  if (u.includes('UID2')) return 'UID2 rules are a major driver of confirmed links';
  if (u.includes('COOKIE')) return 'Cookie-based rules are driving many confirmed links';
  if (u.includes('EMAIL')) return 'Email-based rules are a key driver of confirmed links';
  return `${top} leads by active match volume`;
}

function sourceBreakdownBadge(raw: string): { text: string; variant: 'ssp' | 'tapad' | 'experian' } | null {
  const u = raw.toUpperCase();
  if (u.includes('SSP')) return { text: 'SSP', variant: 'ssp' };
  if (u.includes('TAPAD')) return { text: 'Tapad', variant: 'tapad' };
  if (u.includes('EXPERIAN')) return { text: 'Experian', variant: 'experian' };
  return null;
}

function sourceRecordsInsight(entries: [string, number][]): string | null {
  if (entries.length === 0) return null;
  const sorted = [...entries].sort((a, b) => b[1] - a[1]);
  const [k] = sorted[0];
  const u = k.toUpperCase();
  if (u.includes('SSP')) return 'SSP bid requests supply the largest volume of linked source records';
  if (u.includes('TAPAD')) return 'Tapad contributes the most distinct source records in the graph';
  if (u.includes('EXPERIAN')) return 'Experian contributes the most distinct source records in the graph';
  return `${k} supplies the largest volume of linked records`;
}

function idMixVariant(label: string): 'purple' | 'green' | 'dark' {
  const u = label.toUpperCase();
  if (u.includes('HEM')) return 'green';
  if (u.includes('PPID') || u.includes('TAPAD')) return 'purple';
  return 'dark';
}

/** True when ?dashboard_profile=1 (or same in the hash query segment). */
function dashboardProfileFromLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const fromSearch = new URLSearchParams(window.location.search).get('dashboard_profile');
  if (fromSearch === '1') return true;
  const { hash } = window.location;
  const q = hash.indexOf('?');
  if (q >= 0 && new URLSearchParams(hash.slice(q)).get('dashboard_profile') === '1') return true;
  return false;
}

export default function Dashboard({
  onViewIdentities,
}: {
  onViewIdentities: () => void;
}) {
  const dashProfile = dashboardProfileFromLocation();

  const { data: stats, isPending, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', dashProfile],
    queryFn: () => fetchDashboard(undefined, { profile: dashboardProfileFromLocation() }),
  });

  useEffect(() => {
    if (!dashProfile) return;
    if (!stats) return;
    const timings = stats.timings_ms;
    if (!timings || Object.keys(timings).length === 0) {
      console.warn(
        '[dashboard] ?dashboard_profile=1 but response has no timings_ms. ' +
          'Open Network → /api/dashboard and confirm the request URL includes profile=1; ' +
          'restart the API from use-cases/ssp/backend (older servers omit this field).',
      );
      return;
    }
    console.log('[dashboard] dashboard_wall_ms', stats.dashboard_wall_ms);
    console.table(Object.entries(timings).map(([query, ms]) => ({ query, ms })));
  }, [dashProfile, stats]);

  if (isPending) return <div className="loading">Loading dashboard...</div>;

  if (isError) {
    const msg =
      error instanceof Error ? error.message : 'Check that the API is running and the dev proxy points to it.';
    return (
      <div className="dashboard">
        <h1>Dashboard</h1>
        <div className="error-message">
          <p><strong>Could not load dashboard.</strong></p>
          <p className="empty-detail">{msg}</p>
          <button type="button" className="btn-secondary" style={{ marginTop: 12 }} onClick={() => void refetch()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!stats) return <div className="loading">Loading dashboard...</div>;

  const cb = stats.confidence_buckets;
  const confTotal = Math.max(1, cb.high + cb.medium + cb.low);
  const maxDriver = Math.max(1, ...stats.rule_drivers.map(d => d.count));
  const maxMergePct = Math.max(...stats.merge_source_shares.map(s => s.pct), 1);
  const sourceVals = Object.values(stats.source_breakdown);
  const maxSource = Math.max(1, ...sourceVals);

  const rd = stats.run_delta;
  const nNew = rd.new_clusters ?? 0;
  const nUpd = rd.updated_clusters ?? 0;
  const hasRunDelta = Boolean(rd.run_id);

  const sourceEntries = Object.entries(stats.source_breakdown) as [string, number][];
  const idTypeEntries = Object.entries(stats.id_type_breakdown).sort((a, b) => b[1] - a[1]);
  const mergeFoot = mergeContributionInsight(stats.merge_source_shares);
  const driverFoot = driverInsight(stats.rule_drivers);
  const sbFoot = sourceRecordsInsight(sourceEntries);
  return (
    <div className="dashboard dashboard-operational">
      <header className="dashboard-hero">
        <div className="dashboard-hero-text">
          <h1>Dashboard</h1>
          <p className="dashboard-subtitle">Identity quality, growth, and consolidation across your graph.</p>
        </div>
        <div className="dashboard-hero-actions">
          <button type="button" className="generate-btn dashboard-cta-identities" onClick={onViewIdentities}>
            View Identities
          </button>
        </div>
      </header>

      <div className="stats-grid dashboard-stats-row">
        <div className="pfi-summary-card dash-pfi-metric-tile">
          <div className="pfi-summary-label">Events ingested</div>
          <div className="pfi-summary-value">{stats.pipeline_events_ingested.toLocaleString()}</div>
          <p className="pfi-summary-desc">
            All time — bid request, Tapad, and Experian (summed from every pipeline completion)
          </p>
        </div>
        <div className="pfi-summary-card dash-pfi-metric-tile">
          <div className="pfi-summary-label">Clusters created</div>
          <div className="pfi-summary-value">{stats.pipeline_clusters_created.toLocaleString()}</div>
          <p className="pfi-summary-desc">All time — new deterministic identities reported across all runs</p>
        </div>
        <div className="stat-card dash-stat-card">
          <div className="stat-card-title-row">
            <span className="stat-card-title">Identity Consolidation</span>
            <div className="panel-hint-wrap">
              <button
                type="button"
                className="panel-hint-btn"
                aria-label="How identity consolidation is calculated"
                aria-describedby="dashboard-consolidation-tooltip"
              >
                <Info size={15} strokeWidth={2} aria-hidden />
              </button>
              <div
                id="dashboard-consolidation-tooltip"
                className="panel-hint-tooltip panel-hint-tooltip--below"
                role="tooltip"
              >
                <p>
                  <strong>Formula</strong> (shown as a percentage):
                </p>
                <p className="stat-formula-line">
                  <code className="inline-code">(1 − K ÷ N) × 100</code>
                </p>
                <p>
                  <strong>N</strong> = distinct <code className="inline-code">source_record_id</code> values on{' '}
                  <strong>active</strong> clusters.<br />
                  <strong>K</strong> = number of <strong>active</strong> clusters.
                </p>
                <p>
                  <strong>Higher</strong> when many records share fewer clusters; <strong>lower</strong> when cluster count is close to record count.
                </p>
              </div>
            </div>
          </div>
          <div className="stat-value stat-value--dash-purple">
            {stats.global_dedupe_ratio != null ? `${(stats.global_dedupe_ratio * 100).toFixed(1)}%` : 'N/A'}
          </div>
          <p className="stat-desc">
            Current graph — all active clusters vs all linked source records (reflects full history to date)
          </p>
        </div>
        <div className="stat-card dash-stat-card">
          <div className="stat-card-title">Avg Confidence</div>
          <div className="stat-value stat-value--dash-amber">
            {stats.avg_confidence != null ? `${(stats.avg_confidence * 100).toFixed(1)}%` : 'N/A'}
          </div>
          <p className="stat-desc">All identities — mean confidence over the full identity profile table</p>
        </div>
        <div className="stat-card dash-stat-card dash-stat-card--alerts">
          <div className="stat-card-title-row">
            <span className="stat-card-title">Operational alerts</span>
            <div className="panel-hint-wrap">
              <button
                type="button"
                className="panel-hint-btn"
                aria-label="Operational alert details"
                aria-describedby="dash-op-alerts-tooltip"
              >
                <Info size={15} strokeWidth={2} aria-hidden />
              </button>
              <div
                id="dash-op-alerts-tooltip"
                className="panel-hint-tooltip panel-hint-tooltip--below dash-alerts-tooltip"
                role="tooltip"
              >
                {stats.alerts.length === 0 ? (
                  <p>No active alerts — graph looks steady.</p>
                ) : (
                  stats.alerts.map(a => (
                    <div key={a.key} className={`dash-alerts-tooltip-block dash-alerts-tooltip-block--${a.severity}`}>
                      <div className="dash-alerts-tooltip-title">{a.title}</div>
                      <p className="dash-alerts-tooltip-detail">{a.detail}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
          <div className="stat-value dash-alerts-stat-value">{stats.alerts.length}</div>
          <p className="stat-desc dash-alerts-tile-desc">
            Full graph signals; ML upgrade counts are all-time
          </p>
        </div>
      </div>

      <div className="dashboard-mid-grid dashboard-mid-mock">
        <DashWidget icon={Activity} title="What changed this run" subtitle="Latest movement in the identity graph.">
          <div className="run-delta-mock-grid">
            <div className="run-delta-mock-cell">
              <span className="run-delta-mock-label">New identities</span>
              <span className="run-delta-mock-value">{fmtDelta(rd.new_clusters)}</span>
            </div>
            <div className="run-delta-mock-cell">
              <span className="run-delta-mock-label">Updated identities</span>
              <span className="run-delta-mock-value">{fmtDelta(rd.updated_clusters)}</span>
            </div>
            <div className="run-delta-mock-cell">
              <span className="run-delta-mock-label">Merged identities</span>
              <span className="run-delta-mock-value">{fmtDelta(rd.merged_clusters)}</span>
            </div>
            <div className="run-delta-mock-cell">
              <span className="run-delta-mock-label">Candidate matches</span>
              <span className="run-delta-mock-value">{fmtDelta(rd.candidate_matches)}</span>
            </div>
          </div>
          {hasRunDelta && (nNew > 0 || nUpd > 0) && (
            <div className="run-delta-pills">
              {(nNew >= nUpd && nNew > 0) && (
                <span className="run-delta-pill run-delta-pill--purple">Most activity is new identity creation</span>
              )}
              {nNew > 0 && nUpd <= Math.max(2, Math.floor(nNew * 0.35)) && (
                <span className="run-delta-pill run-delta-pill--amber">Few existing identities were enriched</span>
              )}
            </div>
          )}
          {!rd.run_id &&
            rd.new_clusters == null &&
            rd.updated_clusters == null &&
            rd.merged_clusters == null && (
              <p className="panel-hint dash-widget-hint">
                Deltas appear when <code className="inline-code">IDR_COMPLETE</code> events exist in the log.
              </p>
            )}
        </DashWidget>

        <DashWidget icon={ShieldCheck} title="Confidence distribution" subtitle="How much of the graph is high confidence.">
          <div className="conf-bar-rows">
            <ConfBar label="High (≥90%)" count={cb.high} total={confTotal} tone="high" />
            <ConfBar label="Medium (60–90%)" count={cb.medium} total={confTotal} tone="medium" />
            <ConfBar label="Low (&lt;60%)" count={cb.low} total={confTotal} tone="low" />
          </div>
        </DashWidget>

        <DashWidget icon={Sparkles} title="Identity health" subtitle="Overall graph quality.">
          <div className="health-score-block">
            <div className="health-score">
              {stats.health.score}
              <span className="health-denom">/100</span>
            </div>
            <div className="health-score-bar-track" aria-hidden>
              <div className="health-score-bar-fill" style={{ width: `${Math.min(100, Math.max(0, stats.health.score))}%` }} />
            </div>
          </div>
          <p className="health-summary dash-health-copy">{stats.health.summary}</p>
          {stats.total_identities > 0 && cb.high / stats.total_identities < 0.2 && (
            <div className="health-warn-pill">Confidence is concentrated in a small portion of identities.</div>
          )}
        </DashWidget>
      </div>

      <div className="dashboard-panels dashboard-panels-merge-rules dashboard-panels-dash-widgets">
        <DashWidget
          icon={Database}
          title="Source contribution"
          subtitle="Which inputs contribute most to identity formation"
          footer={mergeFoot ? <DashInsightPill variant="purple">{mergeFoot}</DashInsightPill> : undefined}
        >
          {stats.merge_source_shares.length === 0 ? (
            <p className="panel-hint">No match or ingest breakdown yet.</p>
          ) : (
            <div className="merge-share-list">
              {stats.merge_source_shares.map(s => (
                <div key={s.label} className="merge-share-row">
                  <span className={`merge-share-label merge-share-${mergeClass(s.label)}`}>{s.label}</span>
                  <span className="merge-share-pct">{s.pct}%</span>
                  <div className="breakdown-bar dash-bar-track">
                    <div
                      className={`breakdown-fill merge-fill-${mergeClass(s.label)}`}
                      style={{ width: `${(s.pct / maxMergePct) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </DashWidget>

        <DashWidget
          icon={TrendingUp}
          title="Top drivers of identity"
          subtitle="Rules creating the most confirmed links"
          footer={driverFoot ? <DashInsightPill variant="green">{driverFoot}</DashInsightPill> : undefined}
        >
          {stats.rule_drivers.length === 0 ? (
            <p className="panel-hint">No match results yet.</p>
          ) : (
            <div className="driver-list">
              {stats.rule_drivers.map(d => (
                <div key={d.rule_label} className="driver-row">
                  <span className="driver-name" title={d.rule_label}>{d.rule_label}</span>
                  <span className="driver-count">{d.count.toLocaleString()}</span>
                  <div className="breakdown-bar dash-bar-track">
                    <div className="breakdown-fill driver-fill" style={{ width: `${(d.count / maxDriver) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </DashWidget>
      </div>

      <div className="dashboard-panels dashboard-panels-technical dashboard-panels-dash-widgets">
        <DashWidget
          icon={Database}
          title="Source breakdown"
          subtitle="Distinct source records currently linked in the graph"
          footer={sbFoot ? <DashInsightPill variant="purple">{sbFoot}</DashInsightPill> : undefined}
        >
          <div className="breakdown-list dash-breakdown-list">
            {sourceEntries.map(([source, count]) => {
              const mini = sourceBreakdownBadge(source);
              return (
                <div key={source} className="breakdown-row dash-breakdown-row">
                  <div className="sb-label-cell">
                    <span className="sb-technical mono" title={source}>
                      {source}
                    </span>
                    {mini && (
                      <span className={`source-mini-badge source-mini-badge--${mini.variant}`}>{mini.text}</span>
                    )}
                  </div>
                  <span className="breakdown-count">{count.toLocaleString()}</span>
                  <div className="breakdown-bar dash-bar-track">
                    <div
                      className={`breakdown-fill sb-fill-${mini?.variant ?? 'other'}`}
                      style={{ width: `${(count / maxSource) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </DashWidget>

        <DashWidget icon={KeyRound} title="Identifier mix" subtitle="Most common identifiers active in the graph">
          {idTypeEntries.length === 0 ? (
            <p className="panel-hint">No identifier types yet.</p>
          ) : (
            <div className="id-mix-grid">
              {idTypeEntries.map(([type, count]) => (
                <div key={type} className={`id-mix-pill id-mix-pill--${idMixVariant(type)}`} title={type}>
                  <span className="id-mix-pill-label">{type}</span>
                  <span className="id-mix-pill-value">{count.toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </DashWidget>
      </div>
    </div>
  );
}

function fmtDelta(n: number | null | undefined): string {
  if (n == null) return '—';
  return n.toLocaleString();
}

function mergeClass(label: string): string {
  if (label.includes('Tapad')) return 'tapad';
  if (label.includes('Experian')) return 'experian';
  if (label.includes('SSP')) return 'ssp';
  return 'other';
}

function ConfBar({
  label,
  count,
  total,
  tone,
}: {
  label: string;
  count: number;
  total: number;
  tone: 'high' | 'medium' | 'low';
}) {
  const pct = total > 0 ? (count / total) * 100 : 0;
  return (
    <div className="conf-bar-row">
      <span className="conf-bar-label">{label}</span>
      <div className="conf-bar-track-wrap" aria-hidden>
        <div className="conf-bar-track">
          <div className={`conf-bar-fill conf-fill-${tone}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
      <span className="conf-bar-count" title={`${pct.toFixed(1)}% of identities in this bucket`}>
        {count.toLocaleString()}
        <span className="conf-bar-pct"> ({pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%)</span>
      </span>
    </div>
  );
}
