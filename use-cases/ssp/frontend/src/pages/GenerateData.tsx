import { useState } from 'react';
import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

/** Single batch per click; backend loads into bronze. */
const BATCH_COUNT = 1;

interface GenerateResponse {
  message: string;
  waves: number;
  generated: {
    bid_requests: number;
    impressions: number;
    tapad_links: number;
    experian_links: number;
    households: number;
    people: number;
    devices: number;
  };
  loaded: {
    bid_requests: number;
    tapad_graph: number;
    experian_graph: number;
  };
  wave_num?: number;
  active_persons?: number;
  returning_persons?: number;
  new_persons?: number;
}

export default function GenerateData({
  onOpenRunHistory,
  onOpenIdentities,
}: {
  onOpenRunHistory?: () => void;
  onOpenIdentities?: () => void;
}) {
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string; data?: GenerateResponse } | null>(null);

  const handleGenerate = async () => {
    setGenerating(true);
    setResult(null);
    try {
      const resp = await api.post<GenerateResponse>('/generate', {
        sources: [{ source: 'all', count: BATCH_COUNT }],
      });
      setResult({ success: true, message: resp.data.message, data: resp.data });
    } catch (err: unknown) {
      const msg = axios.isAxiosError(err) && err.response?.data?.detail
        ? err.response.data.detail
        : err instanceof Error ? err.message : 'Generation failed';
      setResult({ success: false, message: msg });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="generate-data">
      <h1>Generate Data</h1>
      <div className="page-subtitle generate-data-intro">
        <p>
          Simulate realistic SSP bid-stream, impression, and vendor-graph data
          to see how identities are resolved across devices and households.
        </p>
        <p>
          Each click generates one <strong>wave</strong> — returning persons produce
          new events that enrich existing clusters, while new persons and households
          expand the identity graph.
        </p>
      </div>

      <div className="pipeline-callout pipeline-callout--stacked generate-data-callout">
        <p className="pipeline-callout-p pipeline-callout-section-title">
          <strong>What happens each wave</strong>
        </p>
        <ul className="pipeline-callout-list">
          <li>Bid requests, impressions, and vendor graph data are generated for active persons</li>
          <li>Returning persons add events to existing identity clusters</li>
          <li>New persons and households introduce fresh identities</li>
          <li>Cross-device and cross-household connections strengthen over time</li>
        </ul>

        <p className="pipeline-callout-p pipeline-callout-section-title pipeline-callout-section-spaced">
          <strong>What to expect</strong>
        </p>
        <p className="pipeline-callout-p pipeline-callout-subhead">Within about a minute:</p>
        <ul className="pipeline-callout-list">
          <li>New identities appear as the pipeline processes the wave</li>
          <li>Existing identities gain new IDs and device signals</li>
          <li>ML candidate pairs between clusters gain evidence and score upgrades</li>
        </ul>
        <p className="pipeline-callout-p pipeline-callout-subhead">You can then:</p>
        <ul className="pipeline-callout-list pipeline-callout-list--last">
          <li>
            View results in{' '}
            {onOpenIdentities ? (
              <button type="button" className="inline-link" onClick={onOpenIdentities}>Identities</button>
            ) : (
              'Identities'
            )}
          </li>
          <li>
            Track progress in{' '}
            {onOpenRunHistory ? (
              <button type="button" className="inline-link" onClick={onOpenRunHistory}>Run History</button>
            ) : (
              'Run History'
            )}
          </li>
        </ul>
      </div>

      <p className="generate-data-hint">
        Click multiple times to simulate successive waves — each wave strengthens connections and enriches identity profiles.
      </p>

      <button
        type="button"
        className="generate-btn"
        onClick={handleGenerate}
        disabled={generating}
      >
        {generating ? 'Generating…' : 'Generate Wave'}
      </button>

      {result && (
        <div className={`generate-result-block ${result.success ? 'success' : 'error'}`}>
          <div className={`generate-result ${result.success ? 'success' : 'error'}`}>
            {result.success ? '✓ ' : '✗ '}{result.message}
          </div>

          {result.success && result.data && (
            <>
              {result.data.wave_num != null && (
                <div className="gen-wave-banner">
                  Wave {result.data.wave_num} complete
                  <span className="gen-wave-detail">
                    {result.data.active_persons?.toLocaleString()} active persons
                    ({result.data.returning_persons?.toLocaleString()} returning, {result.data.new_persons?.toLocaleString()} new)
                  </span>
                </div>
              )}
              <div className="gen-stats-grid">
                <div className="gen-stat-section">
                  <h4>Generated (this wave)</h4>
                  <div className="gen-stat-rows">
                    <div className="gen-stat-row"><span>Bid requests</span><span className="mono">{result.data.generated.bid_requests.toLocaleString()}</span></div>
                    <div className="gen-stat-row"><span>Impressions</span><span className="mono">{result.data.generated.impressions.toLocaleString()}</span></div>
                    <div className="gen-stat-row"><span>Tapad links</span><span className="mono">{result.data.generated.tapad_links.toLocaleString()}</span></div>
                    <div className="gen-stat-row"><span>Experian links</span><span className="mono">{result.data.generated.experian_links.toLocaleString()}</span></div>
                  </div>
                </div>
                <div className="gen-stat-section">
                  <h4>Identity universe</h4>
                  <div className="gen-stat-rows">
                    <div className="gen-stat-row"><span>Households</span><span className="mono">{result.data.generated.households.toLocaleString()}</span></div>
                    <div className="gen-stat-row"><span>People</span><span className="mono">{result.data.generated.people.toLocaleString()}</span></div>
                    <div className="gen-stat-row"><span>Devices</span><span className="mono">{result.data.generated.devices.toLocaleString()}</span></div>
                  </div>
                </div>
                <div className="gen-stat-section">
                  <h4>Loaded into Snowflake</h4>
                  <div className="gen-stat-rows">
                    <div className="gen-stat-row"><span>SSP_BID_REQUEST_RAW</span><span className="mono">{result.data.loaded.bid_requests.toLocaleString()} rows</span></div>
                    <div className="gen-stat-row"><span>TAPAD_GRAPH_RAW</span><span className="mono">{result.data.loaded.tapad_graph.toLocaleString()} rows</span></div>
                    <div className="gen-stat-row"><span>EXPERIAN_GRAPH_RAW</span><span className="mono">{result.data.loaded.experian_graph.toLocaleString()} rows</span></div>
                  </div>
                </div>
              </div>

              <p className="generate-post-success-note">
                Wave data loaded. The pipeline will process it automatically — check Run History or Identities within a minute to see results.
              </p>

              {(onOpenRunHistory || onOpenIdentities) && (
                <div className="generate-next-steps">
                  <span className="next-steps-label">Next steps</span>
                  {onOpenRunHistory && (
                    <button type="button" className="btn-secondary" onClick={onOpenRunHistory}>Open Run History</button>
                  )}
                  {onOpenIdentities && (
                    <button type="button" className="btn-secondary" onClick={onOpenIdentities}>Browse Identities</button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
