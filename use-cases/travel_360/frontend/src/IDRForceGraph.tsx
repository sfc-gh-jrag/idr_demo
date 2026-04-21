import { useEffect, useRef, useMemo, useState } from 'react';
import * as d3 from 'd3';
import type { MatchExplanation, SourceRecord } from './api';
import { config } from './industryConfig';

interface GraphNode {
  id: string;
  source: string;
  name: string;
  record?: SourceRecord;
}

interface GraphLink {
  source: string;
  target: string;
  rule: string;
  confidence: number;
  matches: MatchExplanation[];
}

interface D3Node extends d3.SimulationNodeDatum {
  id: string;
  source: string;
  name: string;
  record?: SourceRecord;
  isFocused: boolean;
  depth: number;
}

interface D3Link extends d3.SimulationLinkDatum<D3Node> {
  rule: string;
  confidence: number;
  matches: MatchExplanation[];
}

interface HoveredEdge {
  source: string;
  target: string;
  rule: string;
  confidence: number;
  matches: MatchExplanation[];
}

type ViewMode = 'aggregation' | 'focus';

type LegendFilter = 'all' | 'high' | 'medium' | 'low' | string;

function extractRecordId(identifier: string): { recordId: string } | null {
  if (!identifier) return null;
  return { recordId: identifier };
}

const SOURCE_COLORS: Record<string, { fill: string; stroke: string; text: string }> = {
  BOOKING: { fill: '#dbeafe', stroke: '#3b82f6', text: '#1e40af' },
  LOYALTY: { fill: '#fce7f3', stroke: '#ec4899', text: '#be185d' },
};

const DEFAULT_COLOR = { fill: '#f3e8ff', stroke: '#8b5cf6', text: '#5b21b6' };

function getSourceColor(source: string) {
  return SOURCE_COLORS[source] || DEFAULT_COLOR;
}

function getSourceIcon(source: string): string {
  if (source === 'BOOKING') return config.source1Icon;
  if (source === 'LOYALTY') return config.source2Icon;
  if (source.includes('BID_REQUEST')) return config.source1Icon;
  if (source.includes('TAPAD')) return config.source2Icon;
  if (source.includes('EXPERIAN')) return '🔬';
  return '📊';
}

function getSourceLabel(source: string): string {
  if (source === 'BOOKING') return config.source1Label;
  if (source === 'LOYALTY') return config.source2Label;
  if (source.includes('BID_REQUEST')) return config.source1Label;
  if (source.includes('TAPAD')) return config.source2Label;
  if (source.includes('EXPERIAN')) return 'Experian Graph';
  return source;
}

export function IDRForceGraph({ matches, sourceRecords }: { matches: MatchExplanation[]; sourceRecords: SourceRecord[] }) {
  const [viewMode, setViewMode] = useState<ViewMode>('aggregation');
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [depth, setDepth] = useState<number>(1);
  const [hoveredEdge, setHoveredEdge] = useState<HoveredEdge | null>(null);
  const [pinnedEdge, setPinnedEdge] = useState<HoveredEdge | null>(null);
  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>({});
  const [legendFilter, setLegendFilter] = useState<LegendFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocusedNode, setSearchFocusedNode] = useState<string | null>(null);

  const togglePanel = (panelId: string) => {
    setCollapsedPanels(prev => ({ ...prev, [panelId]: !prev[panelId] }));
  };

  const handleEdgeHover = (edge: HoveredEdge | null) => {
    if (!pinnedEdge) {
      setHoveredEdge(edge);
    }
  };

  const handleEdgeClick = (edge: HoveredEdge | null) => {
    if (pinnedEdge && edge && pinnedEdge.source === edge.source && pinnedEdge.target === edge.target) {
      setPinnedEdge(null);
      setHoveredEdge(null);
    } else {
      setPinnedEdge(edge);
      setHoveredEdge(edge);
    }
  };

  const displayedEdge = pinnedEdge || hoveredEdge;

  const recordMap = useMemo(() => {
    const map = new Map<string, SourceRecord>();
    sourceRecords.forEach(r => map.set(r.record_id, r));
    return map;
  }, [sourceRecords]);

  const { allNodes, allEdges } = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const connectionMap = new Map<string, { 
      source: string; 
      target: string; 
      matches: MatchExplanation[]; 
      maxScore: number;
      primaryRule: string;
    }>();

    sourceRecords.forEach(r => {
      nodeMap.set(r.record_id, {
        id: r.record_id,
        source: r.source,
        name: r.name || r.record_id,
        record: r
      });
    });

    matches.forEach(m => {
      const id1 = m.identifier_1 ? extractRecordId(m.identifier_1) : null;
      const id2 = m.identifier_2 ? extractRecordId(m.identifier_2) : null;

      if (!id1 || !id2) return;

      // Only create edges between nodes that exist in sourceRecords
      if (!nodeMap.has(id1.recordId) || !nodeMap.has(id2.recordId)) return;

      const connKey = [id1.recordId, id2.recordId].sort().join('::');

      if (!connectionMap.has(connKey)) {
        connectionMap.set(connKey, {
          source: id1.recordId,
          target: id2.recordId,
          matches: [],
          maxScore: 0,
          primaryRule: ''
        });
      }
      const conn = connectionMap.get(connKey)!;
      conn.matches.push(m);
      if (m.match_score > conn.maxScore) {
        conn.maxScore = m.match_score;
        conn.primaryRule = m.match_rule;
      }
    });

    const nodes = Array.from(nodeMap.values());
    const edges: GraphLink[] = Array.from(connectionMap.values()).map(conn => ({
      source: conn.source,
      target: conn.target,
      rule: conn.primaryRule,
      confidence: Math.round(conn.maxScore * 100),
      matches: conn.matches
    }));

    return { allNodes: nodes, allEdges: edges };
  }, [matches, recordMap]);

  const discoveredSources = useMemo(() => {
    const sources = new Set<string>();
    allNodes.forEach(n => sources.add(n.source));
    return Array.from(sources).sort();
  }, [allNodes]);

  const { filteredNodes, filteredEdges } = useMemo(() => {
    if (legendFilter === 'all' && !searchFocusedNode) {
      return { filteredNodes: allNodes, filteredEdges: allEdges };
    }

    let nodeIds = new Set<string>();
    let edges: GraphLink[] = [];

    if (searchFocusedNode) {
      nodeIds.add(searchFocusedNode);
      allEdges.forEach(e => {
        if (e.source === searchFocusedNode || e.target === searchFocusedNode) {
          nodeIds.add(e.source);
          nodeIds.add(e.target);
          edges.push(e);
        }
      });
    } else if (legendFilter === 'high' || legendFilter === 'medium' || legendFilter === 'low') {
      allEdges.forEach(e => {
        const matchesFilter = 
          (legendFilter === 'high' && e.confidence >= 95) ||
          (legendFilter === 'medium' && e.confidence >= 85 && e.confidence < 95) ||
          (legendFilter === 'low' && e.confidence < 85);
        if (matchesFilter) {
          nodeIds.add(e.source);
          nodeIds.add(e.target);
          edges.push(e);
        }
      });
    } else {
      allNodes.forEach(n => {
        if (n.source === legendFilter) nodeIds.add(n.id);
      });
      allEdges.forEach(e => {
        const sourceNode = allNodes.find(n => n.id === e.source);
        const targetNode = allNodes.find(n => n.id === e.target);
        if (sourceNode?.source === legendFilter || targetNode?.source === legendFilter) {
          nodeIds.add(e.source);
          nodeIds.add(e.target);
          edges.push(e);
        }
      });
    }

    const nodes = allNodes.filter(n => nodeIds.has(n.id));
    return { filteredNodes: nodes, filteredEdges: edges };
  }, [allNodes, allEdges, legendFilter, searchFocusedNode]);

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const query = searchQuery.toLowerCase();
    return allNodes.filter(n => 
      n.id.toLowerCase().includes(query) ||
      n.name.toLowerCase().includes(query) ||
      n.record?.email?.toLowerCase().includes(query) ||
      n.record?.phone?.toLowerCase().includes(query) ||
      n.record?.pnr?.toLowerCase().includes(query) ||
      n.record?.loyalty_id?.toLowerCase().includes(query)
    ).slice(0, 8);
  }, [allNodes, searchQuery]);

  const handleLegendClick = (filter: LegendFilter) => {
    setSearchFocusedNode(null);
    setSearchQuery('');
    setLegendFilter(prev => prev === filter ? 'all' : filter);
  };

  const handleSearchSelect = (nodeId: string) => {
    setLegendFilter('all');
    setSearchFocusedNode(nodeId);
    setSearchQuery('');
    setSelectedNode(nodeId);
    setViewMode('focus');
  };

  const clearFilters = () => {
    setLegendFilter('all');
    setSearchFocusedNode(null);
    setSearchQuery('');
  };

  const handleNodeClick = (nodeId: string) => {
    if (viewMode === 'aggregation') {
      setSelectedNode(nodeId);
      setViewMode('focus');
    } else {
      if (nodeId === selectedNode) {
        setViewMode('aggregation');
        setSelectedNode(null);
      } else {
        setSelectedNode(nodeId);
      }
    }
  };

  const handleBackToAggregation = () => {
    setViewMode('aggregation');
    setSelectedNode(null);
    clearFilters();
  };

  const selectedRecord = selectedNode ? recordMap.get(selectedNode) : null;
  const selectedGraphNode = selectedNode ? allNodes.find(n => n.id === selectedNode) : null;

  if (allNodes.length === 0) {
    return <div className="empty-state">No graph data available</div>;
  }

  return (
    <div className="idr-graph-container">
      <div className="idr-graph-controls">
        <div className="view-toggle">
          <button
            onClick={() => { setViewMode('aggregation'); setSelectedNode(null); clearFilters(); }}
            className={`view-btn ${viewMode === 'aggregation' ? 'active' : ''}`}
          >
            🔍 Aggregation View
          </button>
          <button
            onClick={() => viewMode === 'aggregation' && filteredNodes.length > 0 && handleNodeClick(filteredNodes[0].id)}
            className={`view-btn ${viewMode === 'focus' ? 'active' : ''}`}
            disabled={viewMode === 'focus'}
          >
            🎯 Focus View
          </button>
        </div>
        {viewMode === 'focus' && selectedNode && (
          <>
            <div className="focus-info">
              <span className="focus-label">Focused:</span>
              <span className="focus-node-badge" style={{ backgroundColor: getSourceColor(selectedGraphNode?.source || '').fill, borderColor: getSourceColor(selectedGraphNode?.source || '').stroke }}>
                {selectedNode}
              </span>
              <button className="reset-btn" onClick={handleBackToAggregation} title="Reset to Aggregation View">
                ✕
              </button>
            </div>
            <div className="depth-control">
              <span className="depth-label">Depth:</span>
              {[1, 2, 3].map(d => (
                <button
                  key={d}
                  onClick={() => setDepth(d)}
                  className={`depth-btn ${depth === d ? 'active' : ''}`}
                >
                  {d}°
                </button>
              ))}
            </div>
          </>
        )}
        {viewMode === 'aggregation' && (
          <div className="aggregation-hint">
            Click any node to enter Focus View
          </div>
        )}
      </div>

      <div className="graph-filter-bar">
        <div className="graph-search">
          <input
            type="text"
            placeholder="Search nodes by ID, name, email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="graph-search-input"
          />
          {searchResults.length > 0 && (
            <div className="graph-search-results">
              {searchResults.map(node => (
                <div 
                  key={node.id} 
                  className={`graph-search-result ${node.source.toLowerCase()}`}
                  onClick={() => handleSearchSelect(node.id)}
                >
                  <span className="search-result-icon">{getSourceIcon(node.source)}</span>
                  <span className="search-result-id">{node.id}</span>
                  <span className="search-result-name">{node.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        {(legendFilter !== 'all' || searchFocusedNode) && (
          <button className="clear-filter-btn" onClick={clearFilters}>
            ✕ Clear Filter
          </button>
        )}
      </div>

      <div className="graph-legend clickable">
        {discoveredSources.map(src => (
          <div
            key={src}
            className={`legend-item ${legendFilter === src ? 'active' : ''}`}
            onClick={() => handleLegendClick(src)}
          >
            <span className="legend-dot" style={{ backgroundColor: getSourceColor(src).stroke }}></span> {getSourceLabel(src)}
          </div>
        ))}
        <div 
          className={`legend-item ${legendFilter === 'high' ? 'active' : ''}`}
          onClick={() => handleLegendClick('high')}
        >
          <span className="legend-line high"></span> ≥95%
        </div>
        <div 
          className={`legend-item ${legendFilter === 'medium' ? 'active' : ''}`}
          onClick={() => handleLegendClick('medium')}
        >
          <span className="legend-line medium"></span> 85-94%
        </div>
        <div 
          className={`legend-item ${legendFilter === 'low' ? 'active' : ''}`}
          onClick={() => handleLegendClick('low')}
        >
          <span className="legend-line low"></span> &lt;85%
        </div>
      </div>

      <div className="idr-graph-main">
        <div className="idr-graph-area">
          {filteredNodes.length === 0 ? (
            <div className="graph-empty-state">
              <p>No matching nodes found</p>
              <button onClick={clearFilters}>Clear Filters</button>
            </div>
          ) : viewMode === 'aggregation' ? (
            <D3AggregationGraph
              allNodes={filteredNodes}
              allEdges={filteredEdges}
              onNodeClick={handleNodeClick}
              onEdgeHover={handleEdgeHover}
              onEdgeClick={handleEdgeClick}
              pinnedEdge={pinnedEdge}
            />
          ) : (
            <D3FocusGraph
              focusedNodeId={selectedNode || filteredNodes[0].id}
              allNodes={filteredNodes}
              allEdges={filteredEdges}
              depth={depth}
              onNodeClick={handleNodeClick}
              onEdgeHover={handleEdgeHover}
              onEdgeClick={handleEdgeClick}
              pinnedEdge={pinnedEdge}
            />
          )}
          <div className="graph-hint">
            {viewMode === 'aggregation' 
              ? 'Click a source to drill down • Click edge to pin details • Drag to rearrange • Scroll to zoom'
              : 'Click nodes to refocus • Click edge to pin details • Click focused node to go back'
            }
          </div>
        </div>

        <div className="idr-graph-panel">
          {viewMode === 'focus' && selectedGraphNode ? (
            <div className={`panel-section node-details ${collapsedPanels['node'] ? 'collapsed' : ''}`} style={{ borderLeftColor: getSourceColor(selectedGraphNode.source).stroke }}>
              <div className="panel-header" onClick={() => togglePanel('node')}>
                <span className="panel-icon">{getSourceIcon(selectedGraphNode.source)}</span>
                Node Details
                <span className="panel-toggle">{collapsedPanels['node'] ? '▶' : '▼'}</span>
              </div>
              {!collapsedPanels['node'] && (
                <div className="panel-content">
                  <div className="detail-row">
                    <span className="detail-label">Record ID</span>
                    <span className="detail-value mono">{selectedNode}</span>
                  </div>
                  <div className="detail-row">
                    <span className="detail-label">Source</span>
                    <span className="detail-value">{selectedGraphNode.source}</span>
                  </div>
                  {selectedRecord?.name && (
                    <div className="detail-row">
                      <span className="detail-label">Name</span>
                      <span className="detail-value">{selectedRecord.name}</span>
                    </div>
                  )}
                  {selectedRecord?.email && (
                    <div className="detail-row">
                      <span className="detail-label">Email</span>
                      <span className="detail-value">{selectedRecord.email}</span>
                    </div>
                  )}
                  {selectedRecord?.phone && (
                    <div className="detail-row">
                      <span className="detail-label">Phone</span>
                      <span className="detail-value">{selectedRecord.phone}</span>
                    </div>
                  )}
                  {selectedRecord?.dob && (
                    <div className="detail-row">
                      <span className="detail-label">DOB</span>
                      <span className="detail-value">{selectedRecord.dob}</span>
                    </div>
                  )}
                  {selectedRecord?.pnr && (
                    <div className="detail-row">
                      <span className="detail-label">{config.fields.pnr}</span>
                      <span className="detail-value mono">{selectedRecord.pnr}</span>
                    </div>
                  )}
                  {selectedRecord?.loyalty_id && (
                    <div className="detail-row">
                      <span className="detail-label">{config.fields.loyaltyId}</span>
                      <span className="detail-value mono">{selectedRecord.loyalty_id}</span>
                    </div>
                  )}
                  {selectedRecord?.loyalty_tier && (
                    <div className="detail-row">
                      <span className="detail-label">{config.fields.tier}</span>
                      <span className={`tier-badge tier-${selectedRecord.loyalty_tier.toLowerCase()}`}>
                        {selectedRecord.loyalty_tier}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className={`panel-section aggregation-summary ${collapsedPanels['summary'] ? 'collapsed' : ''}`}>
              <div className="panel-header" onClick={() => togglePanel('summary')}>
                <span className="panel-icon">📊</span>
                Cluster Summary
                <span className="panel-toggle">{collapsedPanels['summary'] ? '▶' : '▼'}</span>
              </div>
              {!collapsedPanels['summary'] && (
                <div className="panel-content">
                  <div className="detail-row">
                    <span className="detail-label">Total Nodes</span>
                    <span className="detail-value">{allNodes.length}</span>
                  </div>
                  {discoveredSources.map(src => (
                    <div key={src} className="detail-row">
                      <span className="detail-label">{getSourceLabel(src)} Records</span>
                      <span className="detail-value">{allNodes.filter(n => n.source === src).length}</span>
                    </div>
                  ))}
                  <div className="detail-row">
                    <span className="detail-label">Total Connections</span>
                    <span className="detail-value">{allEdges.length}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className={`panel-section edge-details ${displayedEdge ? 'active' : ''} ${pinnedEdge ? 'pinned' : ''} ${collapsedPanels['edge'] ? 'collapsed' : ''}`}>
            <div className="panel-header" onClick={() => togglePanel('edge')}>
              <span className="panel-icon">🔗</span>
              Edge Details
              {pinnedEdge && <span className="pinned-badge">📌 Pinned</span>}
              <span className="panel-toggle">{collapsedPanels['edge'] ? '▶' : '▼'}</span>
            </div>
            {!collapsedPanels['edge'] && (
              <div className="panel-content">
                {displayedEdge ? (
                  <>
                    {pinnedEdge && (
                      <button className="unpin-btn" onClick={(e) => { e.stopPropagation(); setPinnedEdge(null); setHoveredEdge(null); }}>
                        Unpin
                      </button>
                    )}
                    <div className="detail-row">
                      <span className="detail-label">Connection</span>
                      <span className="detail-value connection-value">
                        <span className="mono">{displayedEdge.source}</span>
                        <span className="arrow">↔</span>
                        <span className="mono">{displayedEdge.target}</span>
                      </span>
                    </div>
                    <div className="detail-row">
                      <span className="detail-label">Primary Rule</span>
                      <span className="detail-value rule-value">{displayedEdge.rule}</span>
                    </div>
                    <div className="detail-row">
                      <span className="detail-label">Confidence</span>
                      <span className={`confidence-badge ${
                        displayedEdge.confidence >= 95 ? 'high' : 
                        displayedEdge.confidence >= 85 ? 'medium' : 'low'
                      }`}>
                        {displayedEdge.confidence}%
                      </span>
                    </div>
                    <div className="detail-row">
                      <span className="detail-label">Rules Applied</span>
                      <span className="detail-value">{displayedEdge.matches.length}</span>
                    </div>
                    <div className="rules-list">
                      {displayedEdge.matches.map((m, i) => (
                        <div key={i} className="rule-item">
                          <span className="rule-name">{m.match_rule}</span>
                          <span className="rule-score">{Math.round(m.match_score * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="empty-hint">Click an edge to pin details</div>
                )}
              </div>
            )}
          </div>




        </div>
      </div>
    </div>
  );
}

interface AggregatedNode extends d3.SimulationNodeDatum {
  id: string;
  count: number;
  nodeIds: string[];
}

interface AggregatedLink extends d3.SimulationLinkDatum<AggregatedNode> {
  connectionCount: number;
  avgConfidence: number;
  matches: MatchExplanation[];
}

const D3AggregationGraph: React.FC<{
  allNodes: GraphNode[];
  allEdges: GraphLink[];
  onNodeClick: (nodeId: string) => void;
  onEdgeHover: (edge: HoveredEdge | null) => void;
  onEdgeClick: (edge: HoveredEdge | null) => void;
  pinnedEdge: HoveredEdge | null;
}> = ({ allNodes, allEdges, onNodeClick, onEdgeHover, onEdgeClick, pinnedEdge: _pinnedEdge }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const onNodeClickRef = useRef(onNodeClick);
  const onEdgeHoverRef = useRef(onEdgeHover);
  const onEdgeClickRef = useRef(onEdgeClick);
  onNodeClickRef.current = onNodeClick;
  onEdgeHoverRef.current = onEdgeHover;
  onEdgeClickRef.current = onEdgeClick;

  const { aggregatedNodes, aggregatedLinks } = useMemo(() => {
    const sourceGroups = new Map<string, GraphNode[]>();
    allNodes.forEach(n => {
      if (!sourceGroups.has(n.source)) sourceGroups.set(n.source, []);
      sourceGroups.get(n.source)!.push(n);
    });

    const nodes: AggregatedNode[] = [];
    sourceGroups.forEach((groupNodes, sourceType) => {
      nodes.push({
        id: sourceType,
        count: groupNodes.length,
        nodeIds: groupNodes.map(n => n.id)
      });
    });

    const nodeIdToSource = new Map<string, string>();
    allNodes.forEach(n => nodeIdToSource.set(n.id, n.source));

    const linkMap = new Map<string, { matches: MatchExplanation[]; totalConf: number; count: number }>();
    allEdges.forEach(e => {
      const srcSource = nodeIdToSource.get(e.source);
      const tgtSource = nodeIdToSource.get(e.target);
      if (!srcSource || !tgtSource) return;
      const key = [srcSource, tgtSource].sort().join('::');
      if (!linkMap.has(key)) linkMap.set(key, { matches: [], totalConf: 0, count: 0 });
      const entry = linkMap.get(key)!;
      entry.matches.push(...e.matches);
      entry.totalConf += e.confidence;
      entry.count++;
    });

    const links: AggregatedLink[] = [];
    linkMap.forEach((val, key) => {
      const [src, tgt] = key.split('::');
      const srcNode = nodes.find(n => n.id === src);
      const tgtNode = nodes.find(n => n.id === tgt);
      if (srcNode && tgtNode) {
        links.push({
          source: srcNode,
          target: tgtNode,
          connectionCount: val.count,
          avgConfidence: Math.round(val.totalConf / val.count),
          matches: val.matches
        });
      }
    });

    return { aggregatedNodes: nodes, aggregatedLinks: links };
  }, [allNodes, allEdges]);

  useEffect(() => {
    if (!svgRef.current || aggregatedNodes.length === 0) return;

    const svgElement = svgRef.current;
    const width = svgElement.clientWidth || 750;
    const height = 500;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const container = svg.append('g');

    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3])
      .on('zoom', (event) => {
        container.attr('transform', event.transform);
      });
    svg.call(zoom);

    const nodes: AggregatedNode[] = aggregatedNodes.map(n => ({ ...n }));
    const links: AggregatedLink[] = aggregatedLinks.map(l => ({ 
      ...l,
      source: nodes.find(n => n.id === (l.source as AggregatedNode).id)!,
      target: nodes.find(n => n.id === (l.target as AggregatedNode).id)!
    }));

    const simulation = d3.forceSimulation<AggregatedNode>(nodes)
      .force('link', d3.forceLink<AggregatedNode, AggregatedLink>(links).distance(320))
      .force('charge', d3.forceManyBody().strength(-1000))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide().radius(120));

    const linkGroup = container.append('g').attr('class', 'links');
    
    const link = linkGroup.selectAll('g')
      .data(links)
      .enter()
      .append('g')
      .style('cursor', 'pointer');

    link.append('line')
      .attr('stroke', d => {
        if (d.avgConfidence >= 95) return '#22c55e';
        if (d.avgConfidence >= 85) return '#eab308';
        return '#ef4444';
      })
      .attr('stroke-opacity', 0.8)
      .attr('stroke-width', d => Math.min(12, 3 + d.connectionCount));

    link.on('mouseenter', function(_event, d) {
      d3.select(this).select('line')
        .attr('stroke-opacity', 1)
        .attr('stroke-width', Math.min(16, 5 + d.connectionCount));
      onEdgeHoverRef.current({ 
        source: (d.source as AggregatedNode).id, 
        target: (d.target as AggregatedNode).id, 
        rule: `${d.connectionCount} connections`, 
        confidence: d.avgConfidence,
        matches: d.matches 
      });
    })
    .on('mouseleave', function(_event, d) {
      d3.select(this).select('line')
        .attr('stroke-opacity', 0.8)
        .attr('stroke-width', Math.min(12, 3 + d.connectionCount));
      onEdgeHoverRef.current(null);
    })
    .on('click', function(_event, d) {
      onEdgeClickRef.current({ 
        source: (d.source as AggregatedNode).id, 
        target: (d.target as AggregatedNode).id, 
        rule: `${d.connectionCount} connections`, 
        confidence: d.avgConfidence,
        matches: d.matches 
      });
    });

    const linkLabel = link.append('g').attr('class', 'link-label');

    linkLabel.append('rect')
      .attr('fill', 'white')
      .attr('rx', 6)
      .attr('ry', 6)
      .attr('stroke', '#e2e8f0')
      .attr('stroke-width', 1)
      .attr('filter', 'drop-shadow(0 1px 2px rgba(0,0,0,0.1))');

    const linkText = linkLabel.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('font-size', '12px')
      .attr('fill', '#475569')
      .attr('font-weight', '600')
      .text(d => `${d.connectionCount} connections • ${d.avgConfidence}% avg`);

    linkText.each(function() {
      const bbox = (this as SVGTextElement).getBBox();
      d3.select((this as SVGTextElement).previousSibling as Element)
        .attr('x', bbox.x - 8)
        .attr('y', bbox.y - 4)
        .attr('width', bbox.width + 16)
        .attr('height', bbox.height + 8);
    });

    const nodeGroup = container.append('g').attr('class', 'nodes');

    const node = nodeGroup.selectAll('g')
      .data(nodes)
      .enter()
      .append('g')
      .attr('cursor', 'pointer')
      .on('click', (_event, d) => {
        const firstNodeId = d.nodeIds[0];
        if (firstNodeId) onNodeClickRef.current(firstNodeId);
      })
      .call(d3.drag<SVGGElement, AggregatedNode>()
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
        })
      );

    const getRadius = (count: number) => Math.max(60, Math.min(100, 40 + count * 5));

    node.append('circle')
      .attr('r', d => getRadius(d.count))
      .attr('fill', d => getSourceColor(d.id).fill)
      .attr('stroke', d => getSourceColor(d.id).stroke)
      .attr('stroke-width', 4);

    node.on('mouseenter', function() {
      d3.select(this).select('circle')
        .attr('stroke-width', 6)
        .attr('filter', 'drop-shadow(0 4px 8px rgba(0,0,0,0.2))');
    })
    .on('mouseleave', function() {
      d3.select(this).select('circle')
        .attr('stroke-width', 4)
        .attr('filter', null);
    });

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', -12)
      .attr('font-size', '14px')
      .attr('font-weight', 'bold')
      .attr('fill', '#1f2937')
      .text(d => getSourceIcon(d.id));

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', 8)
      .attr('font-size', '16px')
      .attr('font-weight', 'bold')
      .attr('fill', d => getSourceColor(d.id).text)
      .text(d => getSourceLabel(d.id).toUpperCase());

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', 30)
      .attr('font-size', '13px')
      .attr('fill', '#6b7280')
      .text(d => `${d.count} record${d.count > 1 ? 's' : ''}`);

    simulation.on('tick', () => {
      link.select('line')
        .attr('x1', d => (d.source as AggregatedNode).x!)
        .attr('y1', d => (d.source as AggregatedNode).y!)
        .attr('x2', d => (d.target as AggregatedNode).x!)
        .attr('y2', d => (d.target as AggregatedNode).y!);

      linkLabel
        .attr('transform', d => {
          const sx = (d.source as AggregatedNode).x!;
          const sy = (d.source as AggregatedNode).y!;
          const tx = (d.target as AggregatedNode).x!;
          const ty = (d.target as AggregatedNode).y!;
          return `translate(${(sx + tx) / 2}, ${(sy + ty) / 2})`;
        });

      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });

    return () => {
      simulation.stop();
    };
  }, [aggregatedNodes, aggregatedLinks]);

  return (
    <svg
      ref={svgRef}
      width="100%"
      height={450}
      style={{ display: 'block', backgroundColor: '#fafafa', borderRadius: '12px', border: '1px solid #e2e8f0' }}
    />
  );
};

const D3FocusGraph: React.FC<{
  focusedNodeId: string;
  allNodes: GraphNode[];
  allEdges: GraphLink[];
  depth: number;
  onNodeClick: (nodeId: string) => void;
  onEdgeHover: (edge: HoveredEdge | null) => void;
  onEdgeClick: (edge: HoveredEdge | null) => void;
  pinnedEdge: HoveredEdge | null;
}> = ({ focusedNodeId, allNodes, allEdges, depth, onNodeClick, onEdgeHover, onEdgeClick, pinnedEdge: _pinnedEdge2 }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const onNodeClickRef = useRef(onNodeClick);
  const onEdgeHoverRef = useRef(onEdgeHover);
  const onEdgeClickRef = useRef(onEdgeClick);
  onNodeClickRef.current = onNodeClick;
  onEdgeHoverRef.current = onEdgeHover;
  onEdgeClickRef.current = onEdgeClick;

  useEffect(() => {
    if (!svgRef.current) return;

    const svgElement = svgRef.current;
    const width = svgElement.clientWidth || 700;
    const height = 450;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const container = svg.append('g');

    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3])
      .on('zoom', (event) => {
        container.attr('transform', event.transform);
      });
    svg.call(zoom);

    const getNodesAtDepth = (startId: string, maxDepth: number): Set<string> => {
      const visited = new Set<string>([startId]);
      let frontier = [startId];
      
      for (let d = 0; d < maxDepth; d++) {
        const nextFrontier: string[] = [];
        for (const nodeId of frontier) {
          for (const edge of allEdges) {
            if (edge.source === nodeId && !visited.has(edge.target)) {
              visited.add(edge.target);
              nextFrontier.push(edge.target);
            }
            if (edge.target === nodeId && !visited.has(edge.source)) {
              visited.add(edge.source);
              nextFrontier.push(edge.source);
            }
          }
        }
        frontier = nextFrontier;
      }
      return visited;
    };

    const visibleNodeIds = getNodesAtDepth(focusedNodeId, depth);
    
    const getNodeDepth = (nodeId: string): number => {
      if (nodeId === focusedNodeId) return 0;
      const visited = new Set<string>([focusedNodeId]);
      let frontier = [focusedNodeId];
      let currentDepth = 0;
      
      while (frontier.length > 0 && currentDepth < depth) {
        currentDepth++;
        const nextFrontier: string[] = [];
        for (const nid of frontier) {
          for (const edge of allEdges) {
            const neighbor = edge.source === nid ? edge.target : (edge.target === nid ? edge.source : null);
            if (neighbor && !visited.has(neighbor)) {
              visited.add(neighbor);
              nextFrontier.push(neighbor);
              if (neighbor === nodeId) return currentDepth;
            }
          }
        }
        frontier = nextFrontier;
      }
      return depth;
    };

    const nodes: D3Node[] = allNodes
      .filter(n => visibleNodeIds.has(n.id))
      .map(n => ({
        ...n,
        isFocused: n.id === focusedNodeId,
        depth: getNodeDepth(n.id),
      }));

    const links: D3Link[] = allEdges
      .filter(e => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target))
      .map(e => ({ ...e }));

    nodes.forEach((d, i) => {
      if (d.isFocused) {
        d.x = width / 2;
        d.y = height / 2;
      } else {
        const angle = (i / nodes.length) * Math.PI * 2;
        const radius = (d.depth || 1) * 150;
        d.x = width / 2 + Math.cos(angle) * radius * 1.5;
        d.y = height / 2 + Math.sin(angle) * radius * 0.4;
      }
    });

    const simulation = d3.forceSimulation<D3Node>(nodes)
      .force('link', d3.forceLink<D3Node, D3Link>(links).id(d => d.id).distance(180))
      .force('charge', d3.forceManyBody().strength(-400))
      .force('x', d3.forceX<D3Node>(d => d.isFocused ? width / 2 : d.x!).strength(0.15))
      .force('y', d3.forceY(height / 2).strength(0.4))
      .force('collision', d3.forceCollide().radius(70));

    const linkGroup = container.append('g').attr('class', 'links');
    
    const link = linkGroup.selectAll('g')
      .data(links)
      .enter()
      .append('g')
      .style('cursor', 'pointer');

    link.append('line')
      .attr('stroke', d => {
        if (d.confidence >= 95) return '#22c55e';
        if (d.confidence >= 85) return '#eab308';
        return '#ef4444';
      })
      .attr('stroke-opacity', 0.7)
      .attr('stroke-width', d => Math.max(2, d.confidence / 25));

    link.on('mouseenter', function(_event, d) {
      d3.select(this).select('line')
        .attr('stroke-opacity', 1)
        .attr('stroke-width', Math.max(4, d.confidence / 20));
      const sourceId = typeof d.source === 'object' ? (d.source as D3Node).id : d.source;
      const targetId = typeof d.target === 'object' ? (d.target as D3Node).id : d.target;
      onEdgeHoverRef.current({ 
        source: sourceId as string, 
        target: targetId as string, 
        rule: d.rule, 
        confidence: d.confidence,
        matches: d.matches 
      });
    })
    .on('mouseleave', function(_event, d) {
      d3.select(this).select('line')
        .attr('stroke-opacity', 0.7)
        .attr('stroke-width', Math.max(2, d.confidence / 25));
      onEdgeHoverRef.current(null);
    })
    .on('click', function(_event, d) {
      const sourceId = typeof d.source === 'object' ? (d.source as D3Node).id : d.source;
      const targetId = typeof d.target === 'object' ? (d.target as D3Node).id : d.target;
      onEdgeClickRef.current({ 
        source: sourceId as string, 
        target: targetId as string, 
        rule: d.rule, 
        confidence: d.confidence,
        matches: d.matches 
      });
    });

    const linkLabel = link.append('g').attr('class', 'link-label');

    linkLabel.append('rect')
      .attr('fill', 'white')
      .attr('rx', 4)
      .attr('ry', 4)
      .attr('stroke', '#e2e8f0')
      .attr('stroke-width', 1);

    const linkText = linkLabel.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('font-size', '10px')
      .attr('fill', '#475569')
      .attr('font-weight', '500')
      .text(d => {
        const ruleShort = d.rule.length > 15 ? d.rule.substring(0, 12) + '...' : d.rule;
        return `${ruleShort} (${d.confidence}%)`;
      });

    linkText.each(function() {
      const bbox = (this as SVGTextElement).getBBox();
      d3.select((this as SVGTextElement).previousSibling as Element)
        .attr('x', bbox.x - 4)
        .attr('y', bbox.y - 2)
        .attr('width', bbox.width + 8)
        .attr('height', bbox.height + 4);
    });

    const nodeGroup = container.append('g').attr('class', 'nodes');

    const node = nodeGroup.selectAll('g')
      .data(nodes)
      .enter()
      .append('g')
      .attr('cursor', 'pointer')
      .on('click', (_event, d) => {
        onNodeClickRef.current(d.id);
      })
      .call(d3.drag<SVGGElement, D3Node>()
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
        })
      );

    node.append('rect')
      .attr('width', d => d.isFocused ? 130 : 100)
      .attr('height', d => d.isFocused ? 60 : 45)
      .attr('x', d => d.isFocused ? -65 : -50)
      .attr('y', d => d.isFocused ? -30 : -22.5)
      .attr('rx', 10)
      .attr('ry', 10)
      .attr('fill', d => getSourceColor(d.source).fill)
      .attr('stroke', d => d.isFocused 
        ? getSourceColor(d.source).stroke
        : getSourceColor(d.source).stroke + '80')
      .attr('stroke-width', d => d.isFocused ? 3 : 2)
      .attr('opacity', d => 1 - (d.depth * 0.15));

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', d => d.isFocused ? -8 : -4)
      .attr('font-size', d => d.isFocused ? '12px' : '10px')
      .attr('font-weight', 'bold')
      .attr('font-family', 'monospace')
      .attr('fill', '#1f2937')
      .text(d => d.id.length > 12 ? d.id.slice(0, 10) + '..' : d.id);

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', d => d.isFocused ? 8 : 8)
      .attr('font-size', '9px')
      .attr('fill', '#6b7280')
      .text(d => {
        const name = d.name || '';
        return name.length > 14 ? name.slice(0, 12) + '..' : name;
      });

    node.filter(d => d.isFocused)
      .append('rect')
      .attr('x', -28)
      .attr('y', 18)
      .attr('width', 56)
      .attr('height', 16)
      .attr('rx', 8)
      .attr('fill', d => getSourceColor(d.source).stroke);

    node.filter(d => d.isFocused)
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', 26)
      .attr('font-size', '8px')
      .attr('font-weight', '600')
      .attr('fill', 'white')
      .text('FOCUSED');

    simulation.on('tick', () => {
      const padding = 60;
      nodes.forEach(d => {
        d.x = Math.max(padding, Math.min(width - padding, d.x!));
        d.y = Math.max(padding, Math.min(height - padding, d.y!));
      });

      link.select('line')
        .attr('x1', d => (d.source as D3Node).x!)
        .attr('y1', d => (d.source as D3Node).y!)
        .attr('x2', d => (d.target as D3Node).x!)
        .attr('y2', d => (d.target as D3Node).y!);

      linkLabel
        .attr('transform', d => {
          const sx = (d.source as D3Node).x!;
          const sy = (d.source as D3Node).y!;
          const tx = (d.target as D3Node).x!;
          const ty = (d.target as D3Node).y!;
          return `translate(${(sx + tx) / 2}, ${(sy + ty) / 2})`;
        });

      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });

    return () => {
      simulation.stop();
    };
  }, [focusedNodeId, allNodes, allEdges, depth]);

  return (
    <svg
      ref={svgRef}
      width="100%"
      height={450}
      style={{ display: 'block', backgroundColor: '#fafafa', borderRadius: '12px', border: '1px solid #e2e8f0' }}
    />
  );
};
