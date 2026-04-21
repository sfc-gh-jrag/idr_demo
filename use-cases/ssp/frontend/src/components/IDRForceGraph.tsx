import { useMemo, useState, useEffect, useRef } from 'react';
import * as d3 from 'd3';
import type { MatchExplanation, SourceRecord } from '../api';
import { readCssVar } from '../theme/readCssVar';
import { useResolvedTheme } from '../theme';

/* ── Shared helpers ──────────────────────────────────────────────── */

function getSourceLabel(source: string): string {
  if (source.includes('BID_REQUEST')) return 'Bid Request';
  if (source.includes('TAPAD')) return 'Tapad Graph';
  if (source.includes('EXPERIAN')) return 'Experian Graph';
  return source.replace(/_/g, ' ');
}

function shortId(id: string, max = 16) {
  if (id.length <= max) return id;
  return `${id.slice(0, Math.max(4, max - 1))}\u2026`;
}

function confidenceTier(c: number): 'high' | 'medium' | 'low' {
  if (c >= 95) return 'high';
  if (c >= 85) return 'medium';
  return 'low';
}

const SOURCE_HUES: Record<string, string> = {
  SSP_BID_REQUEST: '#6366f1',
  SSP_BID_REQUEST_RAW: '#6366f1',
  TAPAD_GRAPH: '#f59e0b',
  TAPAD_GRAPH_RAW: '#f59e0b',
  EXPERIAN_GRAPH: '#10b981',
  EXPERIAN_GRAPH_RAW: '#10b981',
};
function sourceColor(src: string): string {
  return SOURCE_HUES[src] || '#94a3b8';
}

/* ── Main export ─────────────────────────────────────────────────── */

export function IDRForceGraph({
  matches,
  sourceRecords,
}: {
  identityId: string;
      matches: MatchExplanation[];
  sourceRecords: SourceRecord[];
}) {
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const { sources, recordsBySource, recSourceMap } = useMemo(() => {
    const srcSet = new Set<string>();
    const bySource = new Map<string, SourceRecord[]>();
    const rsm = new Map<string, string>();
    sourceRecords.forEach(r => {
      srcSet.add(r.source);
      rsm.set(r.record_id, r.source);
      if (!bySource.has(r.source)) bySource.set(r.source, []);
      bySource.get(r.source)!.push(r);
    });
    return { sources: Array.from(srcSet).sort(), recordsBySource: bySource, recSourceMap: rsm };
  }, [sourceRecords]);

  if (sourceRecords.length === 0) return <div className="empty-state">No source records to display</div>;

  return (
    <>
      <RadialView
        sources={sources}
        sourceRecords={sourceRecords}
        matches={matches}
        recSourceMap={recSourceMap}
        recordsBySource={recordsBySource}
        onRecordClick={(id) => setSelectedRecordId(prev => prev === id ? null : id)}
        selectedRecordId={selectedRecordId}
      />
      {selectedRecordId && (
        <MatchMatrix
          recordId={selectedRecordId}
          matches={matches}
          recSourceMap={recSourceMap}
          onClose={() => setSelectedRecordId(null)}
        />
      )}
    </>
  );
}

/* ── Radial Arc Diagram ──────────────────────────────────────────── */

function RadialView({
  sources,
  sourceRecords,
  matches,
  recSourceMap,
  recordsBySource,
  onRecordClick,
  selectedRecordId,
}: {
  sources: string[];
  sourceRecords: SourceRecord[];
  matches: MatchExplanation[];
  recSourceMap: Map<string, string>;
  recordsBySource: Map<string, SourceRecord[]>;
  onRecordClick?: (recordId: string) => void;
  selectedRecordId?: string | null;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const theme = useResolvedTheme();
  const [hoveredRecord, setHoveredRecord] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; html: string } | null>(null);

  const orderedRecords = useMemo(() => {
    const result: SourceRecord[] = [];
    sources.forEach(src => {
      const recs = recordsBySource.get(src) || [];
      recs.sort((a, b) => a.record_id.localeCompare(b.record_id));
      result.push(...recs);
    });
    return result;
  }, [sources, recordsBySource]);

  const recordIndex = useMemo(() => {
    const map = new Map<string, number>();
    orderedRecords.forEach((r, i) => map.set(r.record_id, i));
    return map;
  }, [orderedRecords]);

  useEffect(() => {
    if (!svgRef.current || orderedRecords.length === 0) return;

    const el = svgRef.current;
    const size = Math.min(el.clientWidth || 700, 700);
    const margin = 40;
    const cx = size / 2;
    const cy = size / 2;
    const outerR = size / 2 - margin;
    const bandW = 20;
    const innerR = outerR - bandW;
    const dotR = innerR + bandW / 2;
    const arcR = innerR - 8;

    const svg = d3.select(el);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${size} ${size}`);

    const g = svg.append('g').attr('transform', `translate(${cx},${cy})`);

    const confHigh = readCssVar('--graph-confidence-high') || '#16a34a';
    const confMed = readCssVar('--graph-confidence-med') || '#d97706';
    const confLow = readCssVar('--graph-confidence-low') || '#dc2626';
    const textColor = readCssVar('--text') || '#1e293b';
    const mutedColor = readCssVar('--text-muted') || '#64748b';
    const borderColor = readCssVar('--border') || '#e2e8f0';

    const n = orderedRecords.length;
    const gapAngle = 0.08;
    const totalGap = gapAngle * sources.length;
    const usableAngle = 2 * Math.PI - totalGap;

    interface SectorInfo { source: string; startAngle: number; endAngle: number; records: SourceRecord[]; }
    const sectors: SectorInfo[] = [];
    let angle = -Math.PI / 2;
    sources.forEach(src => {
      const recs = recordsBySource.get(src) || [];
      const sectorAngle = (recs.length / n) * usableAngle;
      sectors.push({ source: src, startAngle: angle, endAngle: angle + sectorAngle, records: recs });
      angle += sectorAngle + gapAngle;
    });

    const recordAngles = new Map<string, number>();
    sectors.forEach(sector => {
      const count = sector.records.length;
      const pad = count > 1 ? 0.04 : 0;
      const padStart = sector.startAngle + pad;
      const padEnd = sector.endAngle - pad;
      sector.records.forEach((r, i) => {
        const t = count > 1 ? i / (count - 1) : 0.5;
        const a = padStart + t * (padEnd - padStart);
        recordAngles.set(r.record_id, a);
      });
    });

    // d3.arc uses D3 convention (0 = 12 o'clock, CW) while our angles
    // use standard math (0 = 3 o'clock). Offset by +π/2 to align.
    const halfPi = Math.PI / 2;
    const sectorArc = d3.arc<SectorInfo>()
      .innerRadius(innerR)
      .outerRadius(outerR)
      .startAngle(d => d.startAngle + halfPi)
      .endAngle(d => d.endAngle + halfPi)
      .cornerRadius(4);

    g.append('g')
      .selectAll('path')
      .data(sectors)
      .enter()
      .append('path')
      .attr('d', sectorArc as any)
      .attr('fill', d => sourceColor(d.source))
      .attr('fill-opacity', 0.08)
      .attr('stroke', d => sourceColor(d.source))
      .attr('stroke-opacity', 0.2)
      .attr('stroke-width', 1);

    const defaultArcColor = borderColor;

    const arcGroup = g.append('g');
    matches.forEach((m, mi) => {
      const a1 = recordAngles.get(m.identifier_1);
      const a2 = recordAngles.get(m.identifier_2);
      if (a1 == null || a2 == null) return;

      const pct = Math.round(m.match_score * 100);
      const tier = confidenceTier(pct);
      const hoverColor = tier === 'high' ? confHigh : tier === 'medium' ? confMed : confLow;

      const x1 = Math.cos(a1) * arcR;
      const y1 = Math.sin(a1) * arcR;
      const x2 = Math.cos(a2) * arcR;
      const y2 = Math.sin(a2) * arcR;

      arcGroup.append('path')
        .attr('d', `M ${x1} ${y1} Q 0 0, ${x2} ${y2}`)
        .attr('fill', 'none')
        .attr('stroke', defaultArcColor)
        .attr('stroke-opacity', 0.35)
        .attr('stroke-width', 1)
        .attr('data-src', m.identifier_1)
        .attr('data-tgt', m.identifier_2)
        .attr('data-color', hoverColor)
        .attr('class', `radial-arc rarc-${mi}`);
    });

    function highlightRecord(rid: string) {
      arcGroup.selectAll<SVGPathElement, unknown>('.radial-arc').each(function () {
        const arc = d3.select(this);
        const src = arc.attr('data-src');
        const tgt = arc.attr('data-tgt');
        if (src === rid || tgt === rid) {
          arc.attr('stroke', arc.attr('data-color')).attr('stroke-opacity', 0.85).attr('stroke-width', 2.5);
    } else {
          arc.attr('stroke-opacity', 0.06).attr('stroke-width', 0.5);
        }
      });
      dots.attr('r', d => d.record_id === rid ? 7 : 4.5)
        .attr('stroke-width', d => d.record_id === rid ? 2 : 1.5);
    }

    function resetHighlight() {
      arcGroup.selectAll('.radial-arc')
        .attr('stroke', defaultArcColor).attr('stroke-opacity', 0.35).attr('stroke-width', 1);
      dots.attr('r', 4.5).attr('stroke-width', 1.5);
    }

    const dots = g.append('g')
      .selectAll('circle')
      .data(orderedRecords)
      .enter()
      .append('circle')
      .attr('cx', d => Math.cos(recordAngles.get(d.record_id)!) * dotR)
      .attr('cy', d => Math.sin(recordAngles.get(d.record_id)!) * dotR)
      .attr('r', 4.5)
      .attr('fill', d => sourceColor(d.source))
      .attr('stroke', '#fff')
      .attr('stroke-width', 1.5)
      .style('cursor', 'pointer');

    if (selectedRecordId) {
      highlightRecord(selectedRecordId);
    }

    dots.on('mouseenter', function (event, d) {
      d3.select(this).attr('r', 7).attr('stroke-width', 2);
      highlightRecord(d.record_id);

      const connCount = matches.filter(m => m.identifier_1 === d.record_id || m.identifier_2 === d.record_id).length;
      setTooltip({
        x: event.offsetX, y: event.offsetY,
        html: `<strong>${shortId(d.record_id, 20)}</strong><br/>${getSourceLabel(d.source)}<br/>${connCount} match${connCount !== 1 ? 'es' : ''}`,
      });
    })
    .on('click', function (_event, d) {
      onRecordClick?.(d.record_id);
    })
    .on('mouseleave', function (_event, d) {
      d3.select(this).attr('r', 4.5).attr('stroke-width', 1.5);
      if (selectedRecordId && selectedRecordId !== d.record_id) {
        highlightRecord(selectedRecordId);
      } else if (!selectedRecordId) {
        resetHighlight();
      }
      setTooltip(null);
    });

    g.append('text')
      .attr('text-anchor', 'middle')
      .attr('y', -6)
      .attr('font-size', '24px')
      .attr('font-weight', '700')
      .attr('fill', textColor)
      .text(orderedRecords.length);
    g.append('text')
      .attr('text-anchor', 'middle')
      .attr('y', 14)
      .attr('font-size', '11px')
      .attr('fill', mutedColor)
      .text('records');
    g.append('text')
      .attr('text-anchor', 'middle')
      .attr('y', 30)
      .attr('font-size', '11px')
      .attr('fill', mutedColor)
      .text(`${matches.length} match pairs`);

  }, [sources, orderedRecords, matches, recordsBySource, theme, onRecordClick, selectedRecordId]);

  return (
    <div className="idr-radial-wrap">
      <div className="mtx-legend">
        <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--high" /> {'\u2265'}95%</span>
        <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--medium" /> 85{'\u2013'}94%</span>
        <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--low" /> &lt;85%</span>
        {sources.map(src => (
          <span key={src} className="mtx-legend-item">
            <span className="mtx-legend-swatch" style={{ background: sourceColor(src) }} /> {getSourceLabel(src)} ({recordsBySource.get(src)?.length ?? 0})
          </span>
        ))}
      </div>
      <div className="idr-radial-svg-wrap" style={{ position: 'relative' }}>
        <svg ref={svgRef} width="100%" style={{ maxWidth: 700, display: 'block', margin: '0 auto' }} />
        {tooltip && (
          <div className="idr-viz-tooltip" style={{ left: tooltip.x + 12, top: tooltip.y - 8 }} dangerouslySetInnerHTML={{ __html: tooltip.html }} />
        )}
      </div>
      <p className="idr-viz-hint">Hover a dot to highlight its connections. Click a dot to see its match details below.</p>
          </div>
  );
}

/* ── Match Matrix (inline drill-down for a selected record) ────── */

function MatchMatrix({
  recordId,
  matches,
  recSourceMap,
  onClose,
}: {
  recordId: string;
  matches: MatchExplanation[];
  recSourceMap: Map<string, string>;
  onClose: () => void;
}) {
  const connected = matches.filter(
    m => m.identifier_1 === recordId || m.identifier_2 === recordId,
  );

  connected.sort((a, b) => b.match_score - a.match_score);

  const srcLabel = recSourceMap.get(recordId);

  return (
    <div className="match-matrix">
      <div className="match-matrix-header">
        <div className="match-matrix-title">
          <span
            className="match-matrix-dot"
            style={{ background: srcLabel ? sourceColor(srcLabel) : '#94a3b8' }}
          />
          <strong>{shortId(recordId, 28)}</strong>
          <span className="match-matrix-source">
            {srcLabel ? getSourceLabel(srcLabel) : ''}
          </span>
          <span className="match-matrix-count">
            {connected.length} match{connected.length !== 1 ? 'es' : ''}
          </span>
        </div>
        <button type="button" className="match-matrix-close" onClick={onClose} aria-label="Close">
          &times;
        </button>
      </div>
      <div className="match-matrix-table-wrap">
        <table className="match-matrix-table">
          <thead>
            <tr>
              <th>Matched Record</th>
              <th>Source</th>
              <th>Linkage</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            {connected.map((m, i) => {
              const otherId = m.identifier_1 === recordId ? m.identifier_2 : m.identifier_1;
              const otherSrc = recSourceMap.get(otherId);
              const pct = Math.round(m.match_score * 100);
              const tier = confidenceTier(pct);
              const linkage = m.rule_description || m.match_rule || '—';
              return (
                <tr key={i}>
                  <td className="mono match-matrix-rid">{shortId(otherId, 24)}</td>
                  <td>
                    {otherSrc && (
                      <span className="match-matrix-src-pill" style={{ color: sourceColor(otherSrc) }}>
                        {getSourceLabel(otherSrc)}
                      </span>
                    )}
                  </td>
                  <td className="match-matrix-linkage">{linkage}</td>
                  <td>
                    <span className={`match-matrix-score match-matrix-score--${tier}`}>
                      {pct}%
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Hierarchical Edge Bundling (commented out — uncomment to re-enable) ──
 *
 * interface HebNode {
 *   name: string;
 *   source?: string;
 *   record?: SourceRecord;
 *   children?: HebNode[];
 * }
 *
 * function BundleView({
 *   sources,
 *   sourceRecords,
 *   matches,
 *   recordsBySource,
 * }: {
 *   sources: string[];
 *   sourceRecords: SourceRecord[];
 *   matches: MatchExplanation[];
 *   recSourceMap?: Map<string, string>;
 *   recordsBySource: Map<string, SourceRecord[]>;
 * }) {
 *   const svgRef = useRef<SVGSVGElement>(null);
 *   const theme = useResolvedTheme();
 *   const [tooltip, setTooltip] = useState<{ x: number; y: number; html: string } | null>(null);
 *
 *   useEffect(() => {
 *     if (!svgRef.current || sourceRecords.length === 0) return;
 *
 *     const el = svgRef.current;
 *     const size = Math.min(el.clientWidth || 680, 680);
 *     const margin = 150;
 *     const innerRadius = size / 2 - margin;
 *
 *     const svg = d3.select(el);
 *     svg.selectAll('*').remove();
 *     svg.attr('viewBox', `0 0 ${size} ${size}`);
 *
 *     const g = svg.append('g').attr('transform', `translate(${size / 2},${size / 2})`);
 *
 *     const confHigh = readCssVar('--graph-confidence-high') || '#16a34a';
 *     const confMed = readCssVar('--graph-confidence-med') || '#d97706';
 *     const confLow = readCssVar('--graph-confidence-low') || '#dc2626';
 *     const textColor = readCssVar('--text') || '#1e293b';
 *     const mutedColor = readCssVar('--text-muted') || '#64748b';
 *
 *     const treeData: HebNode = {
 *       name: 'root',
 *       children: sources.map(src => ({
 *         name: src,
 *         source: src,
 *         children: (recordsBySource.get(src) || [])
 *           .sort((a, b) => a.record_id.localeCompare(b.record_id))
 *           .map(r => ({ name: r.record_id, source: src, record: r })),
 *       })),
 *     };
 *
 *     const root = d3.hierarchy(treeData);
 *     d3.cluster<HebNode>().size([2 * Math.PI, innerRadius])(root as d3.HierarchyNode<HebNode>);
 *
 *     const typedRoot = root as unknown as d3.HierarchyPointNode<HebNode>;
 *     const leaves = typedRoot.leaves();
 *     const leafMap = new Map<string, d3.HierarchyPointNode<HebNode>>();
 *     leaves.forEach(l => leafMap.set(l.data.name, l));
 *
 *     const line = d3.lineRadial<d3.HierarchyPointNode<HebNode>>()
 *       .curve(d3.curveBundle.beta(0.85))
 *       .radius(d => d.y)
 *       .angle(d => d.x);
 *
 *     const linkGroup = g.append('g').attr('fill', 'none');
 *
 *     matches.forEach(m => {
 *       const src = leafMap.get(m.identifier_1);
 *       const tgt = leafMap.get(m.identifier_2);
 *       if (!src || !tgt) return;
 *
 *       const pct = Math.round(m.match_score * 100);
 *       const tier = confidenceTier(pct);
 *       const color = tier === 'high' ? confHigh : tier === 'medium' ? confMed : confLow;
 *
 *       const pathNodes = src.path(tgt) as d3.HierarchyPointNode<HebNode>[];
 *
 *       linkGroup.append('path')
 *         .attr('d', line(pathNodes)!)
 *         .attr('stroke', color)
 *         .attr('stroke-opacity', 0.3)
 *         .attr('stroke-width', 1)
 *         .attr('data-src', m.identifier_1)
 *         .attr('data-tgt', m.identifier_2)
 *         .attr('class', 'bundle-link');
 *     });
 *
 *     const sourceGroups = typedRoot.children || [];
 *     sourceGroups.forEach(srcNode => {
 *       const srcLeaves = srcNode.leaves();
 *       if (srcLeaves.length === 0) return;
 *
 *       const minA = d3.min(srcLeaves, d => d.x)!;
 *       const maxA = d3.max(srcLeaves, d => d.x)!;
 *       const pad = 0.015;
 *
 *       const sArc = d3.arc()
 *         .innerRadius(innerRadius + 2)
 *         .outerRadius(innerRadius + 16)
 *         .startAngle(minA - pad)
 *         .endAngle(maxA + pad)
 *         .cornerRadius(3);
 *
 *       g.append('path')
 *         .attr('d', sArc({} as any)!)
 *         .attr('fill', sourceColor(srcNode.data.name))
 *         .attr('fill-opacity', 0.12)
 *         .attr('stroke', sourceColor(srcNode.data.name))
 *         .attr('stroke-opacity', 0.3)
 *         .attr('stroke-width', 1);
 *
 *       const midA = (minA + maxA) / 2;
 *       const flip = midA > Math.PI;
 *
 *       g.append('text')
 *         .attr('dy', '.31em')
 *         .attr('transform', `rotate(${midA * 180 / Math.PI - 90}) translate(${innerRadius + 24})${flip ? ' rotate(180)' : ''}`)
 *         .attr('text-anchor', flip ? 'end' : 'start')
 *         .attr('font-size', '11px')
 *         .attr('font-weight', '600')
 *         .attr('fill', textColor)
 *         .text(`${getSourceLabel(srcNode.data.name)} (${srcLeaves.length})`);
 *     });
 *
 *     const dotGroup = g.append('g');
 *     leaves.forEach(leaf => {
 *       const deg = leaf.x * 180 / Math.PI;
 *
 *       dotGroup.append('circle')
 *         .attr('transform', `rotate(${deg - 90}) translate(${leaf.y})`)
 *         .attr('r', 3.5)
 *         .attr('fill', sourceColor(leaf.data.source!))
 *         .attr('stroke', '#fff')
 *         .attr('stroke-width', 1)
 *         .style('cursor', 'pointer')
 *         .on('mouseenter', function (event) {
 *           d3.select(this).attr('r', 6).attr('stroke-width', 2);
 *
 *           const rid = leaf.data.name;
 *           linkGroup.selectAll<SVGPathElement, unknown>('.bundle-link').each(function () {
 *             const lnk = d3.select(this);
 *             if (lnk.attr('data-src') === rid || lnk.attr('data-tgt') === rid) {
 *               lnk.attr('stroke-opacity', 0.85).attr('stroke-width', 2.5);
 *             } else {
 *               lnk.attr('stroke-opacity', 0.04).attr('stroke-width', 0.5);
 *             }
 *           });
 *
 *           const connCount = matches.filter(mx => mx.identifier_1 === rid || mx.identifier_2 === rid).length;
 *           setTooltip({
 *             x: event.offsetX, y: event.offsetY,
 *             html: `<strong>${shortId(rid, 20)}</strong><br/>${getSourceLabel(leaf.data.source!)}<br/>${connCount} match${connCount !== 1 ? 'es' : ''}`,
 *           });
 *         })
 *         .on('mouseleave', function () {
 *           d3.select(this).attr('r', 3.5).attr('stroke-width', 1);
 *           linkGroup.selectAll('.bundle-link')
 *             .attr('stroke-opacity', 0.3)
 *             .attr('stroke-width', 1);
 *           setTooltip(null);
 *         });
 *     });
 *
 *     if (leaves.length <= 40) {
 *       g.append('g').selectAll('text')
 *         .data(leaves)
 *         .enter()
 *         .append('text')
 *         .attr('dy', '.31em')
 *         .attr('transform', d => {
 *           const deg = d.x * 180 / Math.PI;
 *           return `rotate(${deg - 90}) translate(${d.y + 10})${d.x > Math.PI ? ' rotate(180)' : ''}`;
 *         })
 *         .attr('text-anchor', d => d.x > Math.PI ? 'end' : 'start')
 *         .attr('font-size', '8px')
 *         .attr('fill', mutedColor)
 *         .text(d => shortId(d.data.name, 10));
 *     }
 *
 *     g.append('text').attr('text-anchor', 'middle').attr('y', -6).attr('font-size', '24px').attr('font-weight', '700').attr('fill', textColor).text(sourceRecords.length);
 *     g.append('text').attr('text-anchor', 'middle').attr('y', 14).attr('font-size', '11px').attr('fill', mutedColor).text('records');
 *     g.append('text').attr('text-anchor', 'middle').attr('y', 30).attr('font-size', '11px').attr('fill', mutedColor).text(`${matches.length} match pairs`);
 *
 *   }, [sources, sourceRecords, matches, recordsBySource, theme]);
 *
 *   return (
 *     <div className="idr-bundle-wrap">
 *       <div className="idr-bundle-svg-wrap" style={{ position: 'relative' }}>
 *         <svg ref={svgRef} width="100%" style={{ maxWidth: 680, display: 'block', margin: '0 auto' }} />
 *         {tooltip && (
 *           <div className="idr-viz-tooltip" style={{ left: tooltip.x + 12, top: tooltip.y - 8 }} dangerouslySetInnerHTML={{ __html: tooltip.html }} />
 *         )}
 *       </div>
 *       <p className="idr-viz-hint">Hover a node to highlight its connections. Edges bundle by source group.</p>
 *       <div className="mtx-legend">
 *         <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--high" /> ≥95%</span>
 *         <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--medium" /> 85–94%</span>
 *         <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--low" /> &lt;85%</span>
 *         {sources.map(src => (
 *           <span key={src} className="mtx-legend-item">
 *             <span className="mtx-legend-swatch" style={{ background: sourceColor(src) }} /> {getSourceLabel(src)}
 *           </span>
 *         ))}
 *       </div>
 *     </div>
 *   );
 * }
 *
 * ── end BundleView ─────────────────────────────────────────────── */

/* ── Force-Directed Tree (commented out — uncomment to re-enable) ──
 *
 * interface ForceNode extends d3.SimulationNodeDatum {
 *   id: string;
 *   type: 'root' | 'source' | 'record';
 *   srcKey?: string;
 *   record?: SourceRecord;
 * }
 *
 * function ForceTreeView({
 *   sources,
 *   sourceRecords,
 *   matches,
 *   recordsBySource,
 * }: {
 *   sources: string[];
 *   sourceRecords: SourceRecord[];
 *   matches: MatchExplanation[];
 *   recordsBySource: Map<string, SourceRecord[]>;
 * }) {
 *   const svgRef = useRef<SVGSVGElement>(null);
 *   const theme = useResolvedTheme();
 *   const [tooltip, setTooltip] = useState<{ x: number; y: number; html: string } | null>(null);
 *
 *   useEffect(() => {
 *     if (!svgRef.current || sourceRecords.length === 0) return;
 *
 *     const el = svgRef.current;
 *     const width = el.clientWidth || 680;
 *     const height = Math.max(420, Math.min(600, sourceRecords.length * 6));
 *
 *     const svg = d3.select(el);
 *     svg.selectAll('*').remove();
 *     svg.attr('viewBox', `0 0 ${width} ${height}`);
 *
 *     const confHigh = readCssVar('--graph-confidence-high') || '#16a34a';
 *     const confMed = readCssVar('--graph-confidence-med') || '#d97706';
 *     const confLow = readCssVar('--graph-confidence-low') || '#dc2626';
 *     const textColor = readCssVar('--text') || '#1e293b';
 *     const mutedColor = readCssVar('--text-muted') || '#64748b';
 *     const borderColor = readCssVar('--border') || '#e2e8f0';
 *
 *     interface TreeDatum { name: string; type: 'root' | 'source' | 'record'; srcKey?: string; record?: SourceRecord; children?: TreeDatum[]; }
 *
 *     const treeData: TreeDatum = {
 *       name: '__root__',
 *       type: 'root',
 *       children: sources.map(src => ({
 *         name: src,
 *         type: 'source' as const,
 *         srcKey: src,
 *         children: (recordsBySource.get(src) || [])
 *           .sort((a, b) => a.record_id.localeCompare(b.record_id))
 *           .map(r => ({ name: r.record_id, type: 'record' as const, srcKey: src, record: r })),
 *       })),
 *     };
 *
 *     const root = d3.hierarchy(treeData);
 *     const allNodes = root.descendants();
 *     const treeLinks = root.links();
 *
 *     const simNodes: ForceNode[] = allNodes.map(n => ({
 *       id: n.data.name,
 *       type: n.data.type,
 *       srcKey: n.data.srcKey,
 *       record: n.data.record,
 *     }));
 *
 *     const simLinks: d3.SimulationLinkDatum<ForceNode>[] = treeLinks.map(l => ({
 *       source: (l.source as any).data.name as string,
 *       target: (l.target as any).data.name as string,
 *     }));
 *
 *     const nodeMap = new Map<string, ForceNode>();
 *
 *     const simulation = d3.forceSimulation(simNodes)
 *       .force('link', d3.forceLink<ForceNode, d3.SimulationLinkDatum<ForceNode>>(simLinks)
 *         .id(d => d.id)
 *         .distance(d => {
 *           const src = d.source as ForceNode;
 *           return src.type === 'root' ? 100 : 40;
 *         })
 *         .strength(0.9))
 *       .force('charge', d3.forceManyBody<ForceNode>().strength(d =>
 *         d.type === 'root' ? -400 : d.type === 'source' ? -120 : -18))
 *       .force('x', d3.forceX(width / 2).strength(0.06))
 *       .force('y', d3.forceY(height / 2).strength(0.06))
 *       .force('collide', d3.forceCollide<ForceNode>().radius(d =>
 *         d.type === 'root' ? 8 : d.type === 'source' ? 16 : 5));
 *
 *     simNodes.forEach(n => nodeMap.set(n.id, n));
 *
 *     const matchLinkG = svg.append('g').attr('class', 'force-match-links');
 *
 *     const linkSel = svg.append('g')
 *       .selectAll('line')
 *       .data(simLinks)
 *       .enter()
 *       .append('line')
 *       .attr('stroke', borderColor)
 *       .attr('stroke-opacity', 0.35)
 *       .attr('stroke-width', 1);
 *
 *     const nodeSel = svg.append('g')
 *       .selectAll<SVGCircleElement, ForceNode>('circle')
 *       .data(simNodes.filter(n => n.type !== 'root'))
 *       .enter()
 *       .append('circle')
 *       .attr('r', d => d.type === 'source' ? 12 : 4.5)
 *       .attr('fill', d => d.srcKey ? sourceColor(d.srcKey) : '#94a3b8')
 *       .attr('stroke', '#fff')
 *       .attr('stroke-width', d => d.type === 'source' ? 2 : 1)
 *       .style('cursor', 'pointer');
 *
 *     const labelSel = svg.append('g')
 *       .selectAll('text')
 *       .data(simNodes.filter(n => n.type === 'source'))
 *       .enter()
 *       .append('text')
 *       .attr('font-size', '11px')
 *       .attr('font-weight', '600')
 *       .attr('fill', textColor)
 *       .attr('text-anchor', 'middle')
 *       .attr('dy', -18)
 *       .text(d => `${getSourceLabel(d.srcKey!)} (${recordsBySource.get(d.srcKey!)?.length ?? 0})`);
 *
 *     simulation.on('tick', () => {
 *       linkSel
 *         .attr('x1', d => (d.source as ForceNode).x!)
 *         .attr('y1', d => (d.source as ForceNode).y!)
 *         .attr('x2', d => (d.target as ForceNode).x!)
 *         .attr('y2', d => (d.target as ForceNode).y!);
 *       nodeSel.attr('cx', d => d.x!).attr('cy', d => d.y!);
 *       labelSel.attr('x', d => d.x!).attr('y', d => d.y!);
 *     });
 *
 *     nodeSel.call(
 *       d3.drag<SVGCircleElement, ForceNode>()
 *         .on('start', (event, d) => {
 *           if (!event.active) simulation.alphaTarget(0.3).restart();
 *           d.fx = d.x; d.fy = d.y;
 *         })
 *         .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y; })
 *         .on('end', (event, d) => {
 *           if (!event.active) simulation.alphaTarget(0);
 *           d.fx = null; d.fy = null;
 *         }),
 *     );
 *
 *     nodeSel
 *       .on('mouseenter', function (event, d) {
 *         if (d.type === 'record') {
 *           d3.select(this).attr('r', 7).attr('stroke-width', 2);
 *           matchLinkG.selectAll('*').remove();
 *           const rid = d.id;
 *           matches.forEach(m => {
 *             if (m.identifier_1 !== rid && m.identifier_2 !== rid) return;
 *             const otherId = m.identifier_1 === rid ? m.identifier_2 : m.identifier_1;
 *             const other = nodeMap.get(otherId);
 *             if (!other) return;
 *             const pct = Math.round(m.match_score * 100);
 *             const tier = confidenceTier(pct);
 *             const color = tier === 'high' ? confHigh : tier === 'medium' ? confMed : confLow;
 *             matchLinkG.append('line')
 *               .attr('x1', d.x!).attr('y1', d.y!)
 *               .attr('x2', other.x!).attr('y2', other.y!)
 *               .attr('stroke', color)
 *               .attr('stroke-opacity', 0.55)
 *               .attr('stroke-width', 1.5);
 *           });
 *           const connCount = matches.filter(mx => mx.identifier_1 === rid || mx.identifier_2 === rid).length;
 *           setTooltip({
 *             x: event.offsetX, y: event.offsetY,
 *             html: `<strong>${shortId(rid, 20)}</strong><br/>${getSourceLabel(d.srcKey!)}<br/>${connCount} match${connCount !== 1 ? 'es' : ''}`,
 *           });
 *         } else if (d.type === 'source') {
 *           d3.select(this).attr('opacity', 0.8);
 *           const cnt = recordsBySource.get(d.srcKey!)?.length ?? 0;
 *           setTooltip({
 *             x: event.offsetX, y: event.offsetY,
 *             html: `<strong>${getSourceLabel(d.srcKey!)}</strong><br/>${cnt} record${cnt !== 1 ? 's' : ''}`,
 *           });
 *         }
 *       })
 *       .on('mouseleave', function (_event, d) {
 *         if (d.type === 'record') {
 *           d3.select(this).attr('r', 4.5).attr('stroke-width', 1);
 *           matchLinkG.selectAll('*').remove();
 *         } else {
 *           d3.select(this).attr('opacity', 1);
 *         }
 *         setTooltip(null);
 *       });
 *
 *     return () => { simulation.stop(); };
 *   }, [sources, sourceRecords, matches, recordsBySource, theme]);
 *
 *   return (
 *     <div className="idr-force-wrap">
 *       <div className="idr-force-svg-wrap" style={{ position: 'relative' }}>
 *         <svg ref={svgRef} width="100%" style={{ maxWidth: 680, display: 'block', margin: '0 auto' }} />
 *         {tooltip && (
 *           <div className="idr-viz-tooltip" style={{ left: tooltip.x + 12, top: tooltip.y - 8 }} dangerouslySetInnerHTML={{ __html: tooltip.html }} />
 *         )}
 *       </div>
 *       <p className="idr-viz-hint">Drag nodes to rearrange. Hover a record to see its match connections.</p>
 *       <div className="mtx-legend">
 *         <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--high" /> ≥95%</span>
 *         <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--medium" /> 85–94%</span>
 *         <span className="mtx-legend-item"><span className="mtx-legend-swatch mtx-legend-swatch--low" /> &lt;85%</span>
 *         {sources.map(src => (
 *           <span key={src} className="mtx-legend-item">
 *             <span className="mtx-legend-swatch" style={{ background: sourceColor(src) }} /> {getSourceLabel(src)}
 *           </span>
 *         ))}
 *       </div>
 *     </div>
 *   );
 * }
 *
 * ── end ForceTreeView ──────────────────────────────────────────── */
