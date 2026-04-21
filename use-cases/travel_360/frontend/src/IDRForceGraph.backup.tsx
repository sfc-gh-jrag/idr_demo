import { useEffect, useRef, useMemo, useState } from 'react';
import * as d3 from 'd3';
import type { MatchExplanation, SourceRecord } from './api';

interface FieldMatch {
  field: string;
  label: string;
  value1: string | null;
  value2: string | null;
  matchType: 'exact' | 'canonical' | 'jaro' | 'none' | 'missing';
  score?: number;
}

function parseMatchDetails(matches: MatchExplanation[]): { 
  jaroFields: Map<string, number>;
  canonicalFields: Set<string>;
  exactFields: Set<string>;
  fuzzyNameFields: Map<string, number>;
} {
  const jaroFields = new Map<string, number>();
  const canonicalFields = new Set<string>();
  const exactFields = new Set<string>();
  const fuzzyNameFields = new Map<string, number>();

  matches.forEach(m => {
    const details = m.match_details as Record<string, unknown> | null;
    const rule = m.match_rule.toUpperCase();
    
    if (rule.includes('JARO')) {
      jaroFields.set('first_name', (details?.jaro_score as number) || 0.85);
    }
    if (rule.includes('FUZZY') && rule.includes('NAME')) {
      const score = (details?.name_similarity as number) || (details?.jaro_score as number) || m.match_score;
      fuzzyNameFields.set('full_name', score);
    }
    if (rule.includes('CANONICAL')) {
      canonicalFields.add('first_name');
    }
    
    if (rule.includes('EMAIL') && !rule.includes('JARO')) {
      exactFields.add('email');
    }
    if (rule.includes('PHONE') && !rule.includes('FUZZY')) {
      exactFields.add('phone');
    }
    if (rule.includes('DOB')) {
      exactFields.add('dob');
    }
    if (rule.includes('LOYALTY') || rule.includes('LID')) {
      exactFields.add('loyalty_id');
    }
    if (rule.includes('PNR')) {
      exactFields.add('pnr');
    }
    if (rule.includes('LAST_NAME') || (rule.includes('_NAME_') && !rule.includes('FUZZY'))) {
      exactFields.add('last_name');
    }
  });

  return { jaroFields, canonicalFields, exactFields, fuzzyNameFields };
}

export function MatchComparisonArrows({ 
  record1, 
  record2, 
  matches,
  record1Label,
  record2Label
}: { 
  record1: SourceRecord | undefined;
  record2: SourceRecord | undefined;
  matches: MatchExplanation[];
  record1Label: string;
  record2Label: string;
}) {
  const { jaroFields, canonicalFields, exactFields, fuzzyNameFields } = useMemo(() => 
    parseMatchDetails(matches), [matches]);

  const fields = useMemo((): FieldMatch[] => {
    const allFields: { field: string; label: string }[] = [
      { field: 'name', label: 'Name' },
      { field: 'email', label: 'Email' },
      { field: 'phone', label: 'Phone' },
      { field: 'dob', label: 'Date of Birth' },
      { field: 'pnr', label: 'PNR' },
      { field: 'loyalty_id', label: 'Loyalty ID' },
      { field: 'loyalty_tier', label: 'Tier' },
    ];

    return allFields.map(({ field, label }) => {
      const val1 = record1?.[field as keyof SourceRecord] as string | null;
      const val2 = record2?.[field as keyof SourceRecord] as string | null;

      if (!val1 && !val2) {
        return null;
      }

      let matchType: FieldMatch['matchType'] = 'none';
      let score: number | undefined;

      if (!val1 || !val2) {
        matchType = 'missing';
      } else if (field === 'name') {
        if (fuzzyNameFields.has('full_name')) {
          matchType = 'jaro';
          score = fuzzyNameFields.get('full_name');
        } else if (jaroFields.has('first_name')) {
          matchType = 'jaro';
          score = jaroFields.get('first_name');
        } else if (canonicalFields.has('first_name')) {
          matchType = 'canonical';
        } else {
          const name1Parts = val1.toUpperCase().split(' ');
          const name2Parts = val2.toUpperCase().split(' ');
          const firstName1 = name1Parts[0];
          const firstName2 = name2Parts[0];
          const lastName1 = name1Parts.slice(1).join(' ');
          const lastName2 = name2Parts.slice(1).join(' ');
          if (firstName1 === firstName2 && lastName1 === lastName2) {
            matchType = 'exact';
          }
        }
      } else {
        const normalizedVal1 = val1.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const normalizedVal2 = val2.toUpperCase().replace(/[^A-Z0-9]/g, '');
        
        if (exactFields.has(field) || normalizedVal1 === normalizedVal2) {
          matchType = 'exact';
        }
      }

      return { field, label, value1: val1, value2: val2, matchType, score } as FieldMatch;
    }).filter((f): f is FieldMatch => f !== null);
  }, [record1, record2, jaroFields, canonicalFields, exactFields, fuzzyNameFields]);

  const getMatchTypeLabel = (matchType: FieldMatch['matchType'], score?: number) => {
    switch (matchType) {
      case 'exact':
        return 'EXACT';
      case 'canonical':
        return 'CANONICAL';
      case 'jaro':
        return `FUZZY ${score ? `(${(score * 100).toFixed(0)}%)` : ''}`;
      case 'missing':
        return '—';
      default:
        return '';
    }
  };

  const getMatchTypeClass = (matchType: FieldMatch['matchType']) => {
    switch (matchType) {
      case 'exact':
        return 'match-exact';
      case 'canonical':
        return 'match-canonical';
      case 'jaro':
        return 'match-jaro';
      case 'missing':
        return 'match-missing';
      default:
        return 'match-none';
    }
  };

  if (!record1 || !record2) {
    return <div className="comparison-arrows empty">No record data available</div>;
  }

  return (
    <div className="comparison-arrows">
      <div className="comparison-header">
        <div className="record-label left">{record1Label}</div>
        <div className="match-type-header">Match Type</div>
        <div className="record-label right">{record2Label}</div>
      </div>
      <div className="comparison-rows">
        {fields.map((field) => (
          <div key={field.field} className={`comparison-row ${getMatchTypeClass(field.matchType)}`}>
            <div className="field-value left">
              <span className="field-label">{field.label}</span>
              <span className="field-data">{field.value1 || '—'}</span>
            </div>
            <div className="match-arrow-container">
              {field.matchType !== 'none' && field.matchType !== 'missing' ? (
                <>
                  <div className="arrow-line">
                    <svg viewBox="0 0 100 20" preserveAspectRatio="none">
                      <defs>
                        <marker id={`arrowhead-${field.field}`} markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                          <polygon points="0 0, 10 3.5, 0 7" fill="currentColor" />
                        </marker>
                      </defs>
                      <line x1="0" y1="10" x2="90" y2="10" stroke="currentColor" strokeWidth="2" markerEnd={`url(#arrowhead-${field.field})`} />
                    </svg>
                  </div>
                  <div className="match-type-badge">{getMatchTypeLabel(field.matchType, field.score)}</div>
                </>
              ) : (
                <div className="no-match-indicator">{field.matchType === 'missing' ? '—' : '✗'}</div>
              )}
            </div>
            <div className="field-value right">
              <span className="field-label">{field.label}</span>
              <span className="field-data">{field.value2 || '—'}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface Node {
  id: string;
  source: 'BOOKING' | 'LOYALTY';
  matchedAttrs: Set<string>;
  record?: SourceRecord;
  x?: number;
  y?: number;
  fx?: number | null;
  fy?: number | null;
}

interface Link {
  source: string | Node;
  target: string | Node;
  matches: MatchExplanation[];
  maxScore: number;
  connKey: string;
}

interface RecordConnection {
  record1: string;
  record1Source: 'BOOKING' | 'LOYALTY';
  record2: string;
  record2Source: 'BOOKING' | 'LOYALTY';
  matches: MatchExplanation[];
  maxScore: number;
  isCrossSource: boolean;
  connKey: string;
}

function extractRecordId(identifier: string): { recordId: string; source: 'BOOKING' | 'LOYALTY'; attrType: string } {
  const source = identifier.startsWith('BK-') ? 'BOOKING' : 'LOYALTY';
  const attrTypes = ['EMAIL', 'PHONE', 'PNR', 'LID'];
  const lastDashIdx = identifier.lastIndexOf('-');
  const lastPart = identifier.substring(lastDashIdx + 1);
  
  if (attrTypes.includes(lastPart)) {
    const withoutAttr = identifier.substring(0, lastDashIdx);
    const prefixLen = source === 'BOOKING' ? 3 : 3; // 'BK-' or 'LM-'
    const recordId = withoutAttr.substring(prefixLen);
    return { recordId, source, attrType: lastPart };
  }
  
  const parts = identifier.split('-');
  const recordId = parts[1] || identifier;
  const attrType = parts.slice(2).join('-') || '';
  return { recordId, source, attrType };
}

export function IDRForceGraph({ matches, sourceRecords }: { matches: MatchExplanation[]; sourceRecords: SourceRecord[] }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [expandedConnection, setExpandedConnection] = useState<string | null>(null);

  const recordMap = useMemo(() => {
    const map = new Map<string, SourceRecord>();
    sourceRecords.forEach(r => map.set(r.record_id, r));
    return map;
  }, [sourceRecords]);

  const { nodes, links, connections } = useMemo(() => {
    const nodeMap = new Map<string, Node>();
    const connectionMap = new Map<string, RecordConnection>();

    matches.forEach(m => {
      const id1 = extractRecordId(m.identifier_1);
      const id2 = extractRecordId(m.identifier_2);

      if (!nodeMap.has(id1.recordId)) {
        nodeMap.set(id1.recordId, {
          id: id1.recordId,
          source: id1.source,
          matchedAttrs: new Set(),
          record: recordMap.get(id1.recordId)
        });
      }
      const node1 = nodeMap.get(id1.recordId)!;
      node1.matchedAttrs.add(id1.attrType);

      if (!nodeMap.has(id2.recordId)) {
        nodeMap.set(id2.recordId, {
          id: id2.recordId,
          source: id2.source,
          matchedAttrs: new Set(),
          record: recordMap.get(id2.recordId)
        });
      }
      const node2 = nodeMap.get(id2.recordId)!;
      node2.matchedAttrs.add(id2.attrType);

      const connKey = [id1.recordId, id2.recordId].sort().join('::');

      if (!connectionMap.has(connKey)) {
        connectionMap.set(connKey, {
          record1: id1.recordId,
          record1Source: id1.source,
          record2: id2.recordId,
          record2Source: id2.source,
          matches: [],
          maxScore: 0,
          isCrossSource: id1.source !== id2.source,
          connKey
        });
      }
      const conn = connectionMap.get(connKey)!;
      conn.matches.push(m);
      conn.maxScore = Math.max(conn.maxScore, m.match_score);
    });

    const connList = Array.from(connectionMap.values());
    
    const linkList: Link[] = connList.map(conn => ({
      source: conn.record1,
      target: conn.record2,
      matches: conn.matches,
      maxScore: conn.maxScore,
      connKey: conn.connKey
    }));

    return {
      nodes: Array.from(nodeMap.values()),
      links: linkList,
      connections: connList
    };
  }, [matches]);

  useEffect(() => {
    if (connections.length > 0 && expandedConnection === null) {
      setExpandedConnection(connections[0].connKey);
    }
  }, [connections]);

  const handleLinkClick = (connKey: string) => {
    setExpandedConnection(connKey);
    const element = document.getElementById(`accordion-${connKey}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  useEffect(() => {
    if (!svgRef.current || nodes.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 700;
    const height = 500;

    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg.append('g');

    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3])
      .on('zoom', (event) => {
        g.attr('transform', event.transform);
      });

    svg.call(zoom);

    const simulation = d3.forceSimulation<Node>(nodes)
      .force('link', d3.forceLink<Node, Link>(links)
        .id(d => d.id)
        .distance(250))
      .force('charge', d3.forceManyBody().strength(-500))
      .force('x', d3.forceX<Node>()
        .x(d => d.source === 'BOOKING' ? width * 0.25 : width * 0.75)
        .strength(0.5))
      .force('y', d3.forceY(height / 2 + 30).strength(0.15))
      .force('collision', d3.forceCollide().radius(100));

    simulation.on('tick', () => {
      nodes.forEach(d => {
        d.y = Math.max(100, Math.min(height - 60, d.y!));
      });
    });

    const link = g.append('g')
      .selectAll('g')
      .data(links)
      .join('g');

    link.append('line')
      .attr('stroke', d => {
        if (d.maxScore >= 0.95) return '#22c55e';
        if (d.maxScore >= 0.85) return '#eab308';
        return '#ef4444';
      })
      .attr('stroke-width', 3)
      .attr('stroke-opacity', 0.8);

    link.append('rect')
      .attr('fill', 'white')
      .attr('rx', 4)
      .attr('opacity', 0.9)
      .attr('class', 'link-label-bg');

    link.append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', 4)
      .attr('font-size', '11px')
      .attr('font-weight', '600')
      .attr('fill', d => {
        if (d.maxScore >= 0.95) return '#16a34a';
        if (d.maxScore >= 0.9) return '#65a30d';
        return '#ca8a04';
      })
      .attr('class', 'link-label')
      .attr('cursor', 'pointer')
      .text(d => `${(d.maxScore * 100).toFixed(0)}% (${d.matches.length} rules)`)
      .on('click', (event, d) => {
        event.stopPropagation();
        handleLinkClick(d.connKey);
      });

    link.each(function() {
      const textEl = d3.select(this).select('text.link-label');
      const bbox = (textEl.node() as SVGTextElement)?.getBBox();
      if (bbox) {
        d3.select(this).select('rect.link-label-bg')
          .attr('width', bbox.width + 8)
          .attr('height', bbox.height + 4)
          .attr('cursor', 'pointer')
          .on('click', (event) => {
            const linkData = d3.select(this).datum() as Link;
            event.stopPropagation();
            handleLinkClick(linkData.connKey);
          });
      }
    });

    const node = g.append('g')
      .selectAll<SVGGElement, Node>('g')
      .data(nodes)
      .join('g')
      .call(d3.drag<SVGGElement, Node>()
        .on('start', (event, d) => {
          if (!event.active) simulation.alphaTarget(0.3).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on('end', (event, d) => {
          if (!event.active) simulation.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        }));

    const getNodeAttrs = (d: Node): [string, string][] => {
      if (!d.record) return [];
      const attrs: [string, string][] = [];
      if (d.record.name) attrs.push(['NAME', d.record.name]);
      if (d.record.email) attrs.push(['EMAIL', d.record.email]);
      if (d.record.phone) attrs.push(['PHONE', d.record.phone]);
      if (d.record.dob) attrs.push(['DOB', d.record.dob]);
      if (d.record.pnr) attrs.push(['PNR', d.record.pnr]);
      if (d.record.loyalty_id) attrs.push(['LID', d.record.loyalty_id]);
      if (d.record.loyalty_tier) attrs.push(['TIER', d.record.loyalty_tier]);
      return attrs;
    };

    const getNodeHeight = (d: Node) => {
      const attrCount = getNodeAttrs(d).length;
      return 50 + Math.max(0, attrCount) * 14;
    };

    node.append('rect')
      .attr('width', 160)
      .attr('height', d => getNodeHeight(d))
      .attr('x', -80)
      .attr('y', d => -getNodeHeight(d) / 2)
      .attr('rx', 10)
      .attr('fill', d => d.source === 'BOOKING' ? '#dbeafe' : '#fce7f3')
      .attr('stroke', d => d.source === 'BOOKING' ? '#3b82f6' : '#ec4899')
      .attr('stroke-width', 3);

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('y', d => -getNodeHeight(d) / 2 + 18)
      .attr('font-size', '13px')
      .attr('font-weight', '700')
      .attr('fill', d => d.source === 'BOOKING' ? '#1e40af' : '#be185d')
      .text(d => `${d.id} (${d.source.substring(0, 3)})`);

    node.each(function(d) {
      const nodeG = d3.select(this);
      const attrs = getNodeAttrs(d);
      const baseY = -getNodeHeight(d) / 2 + 34;
      attrs.forEach(([key, value], i) => {
        nodeG.append('text')
          .attr('text-anchor', 'middle')
          .attr('y', baseY + i * 13)
          .attr('font-size', '9px')
          .attr('fill', '#4b5563')
          .text(`${key}: ${value.length > 18 ? value.substring(0, 16) + '...' : value}`);
      });
    });



    simulation.on('tick', () => {
      link.select('line')
        .attr('x1', d => (d.source as Node).x!)
        .attr('y1', d => (d.source as Node).y!)
        .attr('x2', d => (d.target as Node).x!)
        .attr('y2', d => (d.target as Node).y!);

      link.select('text')
        .attr('x', d => ((d.source as Node).x! + (d.target as Node).x!) / 2)
        .attr('y', d => ((d.source as Node).y! + (d.target as Node).y!) / 2);

      link.select('rect.link-label-bg')
        .attr('x', d => ((d.source as Node).x! + (d.target as Node).x!) / 2 - 50)
        .attr('y', d => ((d.source as Node).y! + (d.target as Node).y!) / 2 - 10);

      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });

    return () => {
      simulation.stop();
    };
  }, [nodes, links]);

  return (
    <div className="idr-force-graph-container">
      <div className="graph-panel">
        <div className="graph-legend">
          <div className="legend-item"><span className="legend-dot booking"></span> Booking Record</div>
          <div className="legend-item"><span className="legend-dot loyalty"></span> Loyalty Record</div>
          <div className="legend-item"><span className="legend-line high"></span> ≥95%</div>
          <div className="legend-item"><span className="legend-line medium"></span> 85-94%</div>
          <div className="legend-item"><span className="legend-line review"></span> &lt;85% (Review)</div>
        </div>
        <svg ref={svgRef} className="force-graph-svg" />
        <div className="graph-controls-hint">Drag nodes to rearrange • Scroll to zoom • Click link labels to see details</div>
      </div>

      <div className="matches-panel">
        <h4>Record Connections ({connections.length})</h4>
        <div className="connections-list">
          {connections.map((conn) => {
            const isExpanded = expandedConnection === conn.connKey;
            return (
            <div 
              key={conn.connKey} 
              id={`accordion-${conn.connKey}`}
              className={`connection-card accordion ${conn.isCrossSource ? 'cross-source' : 'same-source'} ${isExpanded ? 'expanded' : 'collapsed'}`}
            >
              <div 
                className="connection-header accordion-header"
                onClick={() => setExpandedConnection(isExpanded ? null : conn.connKey)}
              >
                <div className="accordion-toggle">{isExpanded ? '▼' : '▶'}</div>
                <div className="connection-nodes">
                  <span className={`node-badge ${conn.record1Source === 'BOOKING' ? 'booking' : 'loyalty'}`}>{conn.record1}</span>
                  <span className="connection-arrow">↔</span>
                  <span className={`node-badge ${conn.record2Source === 'BOOKING' ? 'booking' : 'loyalty'}`}>{conn.record2}</span>
                </div>
                <span className={`score-pill ${conn.maxScore >= 0.95 ? 'high' : conn.maxScore >= 0.9 ? 'medium' : 'low'}`}>
                  {(conn.maxScore * 100).toFixed(0)}%
                </span>
              </div>

              {isExpanded && (
                <div className="accordion-content">
                  <div className="match-count">
                    {conn.isCrossSource ? '🔗 Cross-source match' : '📎 Same-source link'} • {conn.matches.length} rule{conn.matches.length !== 1 ? 's' : ''}
                  </div>

                  <div className="rules-section">
                    <div className="rules-header">Matching Rules Applied</div>
                    {conn.matches
                      .sort((a, b) => b.match_score - a.match_score)
                      .map((match, midx) => {
                      const isPrimary = midx === 0;
                      return (
                      <div key={midx} className={`match-entry ${isPrimary ? 'primary-rule' : ''}`}>
                        <div className="match-rule-row">
                          <span className="rule-name">
                            {isPrimary && <span className="primary-badge">PRIMARY</span>}
                            {match.match_rule}
                          </span>
                          <span className="rule-score">{(match.match_score * 100).toFixed(0)}%</span>
                        </div>
                        <div className="rule-description">{match.rule_description}</div>
                      </div>
                    )})}
                  </div>

                  {(() => {
                    const record1 = recordMap.get(conn.record1);
                    const record2 = recordMap.get(conn.record2);
                    
                    return (
                      <MatchComparisonArrows
                        record1={record1}
                        record2={record2}
                        matches={conn.matches}
                        record1Label={`${conn.record1} (${conn.record1Source.substring(0, 3)})`}
                        record2Label={`${conn.record2} (${conn.record2Source.substring(0, 3)})`}
                      />
                    );
                  })()}
                </div>
              )}
            </div>
          )})}
        </div>
      </div>
    </div>
  );
}
