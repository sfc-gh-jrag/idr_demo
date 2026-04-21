import React, { useState, useRef, useEffect } from 'react';
import * as d3 from 'd3';

const GraphMockups: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'combined' | 'filtered' | 'table'>('combined');

  const tabs = [
    { id: 'combined', label: 'Recommended', icon: '⭐' },
    { id: 'filtered', label: 'Filter Controls', icon: '🔍' },
    { id: 'table', label: 'Table View', icon: '📋' },
  ] as const;

  return (
    <div style={{ padding: '24px', backgroundColor: '#f8fafc', minHeight: '100vh' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <h1 style={{ fontSize: '28px', fontWeight: 'bold', marginBottom: '8px', color: '#1e293b' }}>
          Identity Graph - Scalability Options
        </h1>
        <p style={{ color: '#64748b', marginBottom: '32px', fontSize: '15px' }}>
          Compare different approaches to visualize large identity clusters. Click each tab to explore.
        </p>

        <div style={{ display: 'flex', gap: '12px', marginBottom: '24px', flexWrap: 'wrap' }}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '12px 24px',
                borderRadius: '12px',
                border: activeTab === tab.id ? '2px solid #3b82f6' : '2px solid #e2e8f0',
                backgroundColor: activeTab === tab.id ? '#eff6ff' : 'white',
                color: activeTab === tab.id ? '#1d4ed8' : '#475569',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.2s',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '14px',
              }}
            >
              <span>{tab.icon}</span>
              {tab.label}
            </button>
          ))}
        </div>

        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '16px', 
          padding: '32px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
          minHeight: '600px'
        }}>
          {activeTab === 'combined' && <CombinedView />}
          {activeTab === 'filtered' && <FilteredView />}
          {activeTab === 'table' && <TableView />}
        </div>
      </div>
    </div>
  );
};

interface GraphNode {
  id: string;
  source: string;
  name: string;
  isFocused?: boolean;
  depth?: number;
}

interface GraphLink {
  source: string;
  target: string;
  rule: string;
  confidence: number;
}

interface MatchHistoryEntry {
  date: string;
  action: string;
  rule: string;
  confidence: number;
  nodes: [string, string];
}

interface HoveredEdge {
  source: string;
  target: string;
  rule: string;
  confidence: number;
}

const CombinedView: React.FC = () => {
  const [viewMode, setViewMode] = useState<'aggregated' | 'focused'>('aggregated');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [depth, setDepth] = useState<number>(1);
  const [hoveredEdge, setHoveredEdge] = useState<HoveredEdge | null>(null);

  const allRecords: GraphNode[] = [
    { id: 'BK-0969c933', source: 'booking', name: 'Elizabeth Johnson' },
    { id: 'BK-AUTO001', source: 'booking', name: 'Elizabeth J.' },
    { id: 'BK0033', source: 'booking', name: 'Liz Johnson' },
    { id: 'BK0098', source: 'booking', name: 'E. Johnson' },
    { id: 'BK-E7F1C16', source: 'booking', name: 'Beth Johnson' },
    { id: 'LYL002', source: 'loyalty', name: 'Liz Johnson' },
    { id: 'LYL-GOLD-001', source: 'loyalty', name: 'Elizabeth Johnson' },
    { id: 'LYL-003', source: 'loyalty', name: 'E. Johnson' },
  ];

  const allEdges: GraphLink[] = [
    { source: 'BK-0969c933', target: 'LYL002', rule: 'Phone + Fuzzy Name', confidence: 98 },
    { source: 'BK-0969c933', target: 'BK0033', rule: 'Email Match', confidence: 95 },
    { source: 'BK-0969c933', target: 'BK-AUTO001', rule: 'Loyalty ID', confidence: 92 },
    { source: 'LYL002', target: 'LYL-GOLD-001', rule: 'Email Canonical', confidence: 89 },
    { source: 'BK0033', target: 'BK0098', rule: 'Phone Match', confidence: 91 },
    { source: 'BK-AUTO001', target: 'LYL-003', rule: 'Fuzzy Name', confidence: 78 },
    { source: 'BK0098', target: 'BK-E7F1C16', rule: 'Address Match', confidence: 72 },
    { source: 'LYL-GOLD-001', target: 'LYL-003', rule: 'Email Match', confidence: 85 },
  ];

  const nodeDetails: Record<string, { email?: string; phone?: string; address?: string; loyaltyId?: string }> = {
    'BK-0969c933': { email: 'elizabeth.johnson@email.com', phone: '+1-555-0123', address: '123 Main St, NYC' },
    'BK-AUTO001': { email: 'ej@email.com', phone: '+1-555-0123', loyaltyId: 'LYL002' },
    'BK0033': { email: 'liz.j@email.com', phone: '+1-555-0124' },
    'BK0098': { phone: '+1-555-0124', address: '123 Main Street' },
    'BK-E7F1C16': { email: 'beth.johnson@gmail.com', address: '123 Main Street, New York' },
    'LYL002': { email: 'elizabeth.johnson@email.com', phone: '+1-555-0123', loyaltyId: 'LYL002' },
    'LYL-GOLD-001': { email: 'elizabeth.johnson@email.com', loyaltyId: 'LYL-GOLD-001' },
    'LYL-003': { email: 'ej@email.com', loyaltyId: 'LYL-003' },
  };

  const matchHistory: MatchHistoryEntry[] = [
    { date: '2024-01-15 14:32', action: 'Match Created', rule: 'Phone + Fuzzy Name', confidence: 98, nodes: ['BK-0969c933', 'LYL002'] },
    { date: '2024-01-14 09:15', action: 'Match Created', rule: 'Email Match', confidence: 95, nodes: ['BK-0969c933', 'BK0033'] },
    { date: '2024-01-12 16:45', action: 'Match Created', rule: 'Loyalty ID', confidence: 92, nodes: ['BK-0969c933', 'BK-AUTO001'] },
    { date: '2024-01-10 11:20', action: 'Confidence Updated', rule: 'Email Canonical', confidence: 89, nodes: ['LYL002', 'LYL-GOLD-001'] },
    { date: '2024-01-08 08:55', action: 'Match Created', rule: 'Phone Match', confidence: 91, nodes: ['BK0033', 'BK0098'] },
  ];

  const searchResults = searchQuery.length >= 2 
    ? allRecords.filter(r => 
        r.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.name.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : [];

  const handleSelectNode = (nodeId: string) => {
    setSelectedNode(nodeId);
    setViewMode('focused');
    setSearchQuery('');
  };

  const handleBackToOverview = () => {
    setViewMode('aggregated');
    setSelectedNode(null);
  };

  return (
    <div>
      <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: '#f0fdf4', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <span style={{ fontSize: '24px' }}>⭐</span>
          <div>
            <strong style={{ color: '#166534' }}>Recommended: Source Aggregation + Focus Mode + Search</strong>
            <p style={{ margin: '4px 0 0 0', color: '#15803d', fontSize: '14px' }}>
              Start with a high-level view grouped by source. Click any record to focus on its connections. 
              Use the search bar to quickly find and inspect any specific node.
            </p>
          </div>
        </div>
      </div>

      {/* Search Bar - Always visible */}
      <div style={{ 
        display: 'flex', 
        gap: '16px', 
        marginBottom: '24px', 
        padding: '16px', 
        backgroundColor: '#f8fafc', 
        borderRadius: '12px',
        alignItems: 'center',
        position: 'relative'
      }}>
        <div style={{ flex: 1, position: 'relative' }}>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', fontSize: '18px' }}>🔍</span>
            <input
              type="text"
              placeholder="Search by Record ID or Name (e.g., BK-0969c933, Elizabeth)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '12px 16px 12px 44px',
                borderRadius: '10px',
                border: '2px solid #e2e8f0',
                fontSize: '14px',
                outline: 'none',
                transition: 'border-color 0.2s',
              }}
              onFocus={(e) => e.target.style.borderColor = '#3b82f6'}
              onBlur={(e) => e.target.style.borderColor = '#e2e8f0'}
            />
          </div>
          {/* Search Results Dropdown */}
          {searchResults.length > 0 && (
            <div style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              backgroundColor: 'white',
              border: '2px solid #e2e8f0',
              borderRadius: '10px',
              marginTop: '4px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
              zIndex: 100,
              maxHeight: '300px',
              overflow: 'auto'
            }}>
              {searchResults.map(record => (
                <div
                  key={record.id}
                  onClick={() => handleSelectNode(record.id)}
                  style={{
                    padding: '12px 16px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    borderBottom: '1px solid #f1f5f9',
                    transition: 'background-color 0.15s',
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f8fafc'}
                  onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}
                >
                  <span style={{
                    padding: '4px 10px',
                    backgroundColor: record.source === 'booking' ? '#fef3c7' : '#dbeafe',
                    borderRadius: '6px',
                    fontFamily: 'monospace',
                    fontSize: '13px',
                    fontWeight: 600
                  }}>
                    {record.id}
                  </span>
                  <span style={{ color: '#64748b', fontSize: '14px' }}>{record.name}</span>
                  <span style={{ 
                    marginLeft: 'auto', 
                    fontSize: '12px', 
                    color: '#94a3b8',
                    textTransform: 'uppercase'
                  }}>
                    {record.source}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        {viewMode === 'focused' && (
          <button
            onClick={handleBackToOverview}
            style={{
              padding: '12px 20px',
              borderRadius: '10px',
              border: '2px solid #e2e8f0',
              backgroundColor: 'white',
              cursor: 'pointer',
              fontWeight: 600,
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              color: '#475569'
            }}
          >
            ← Back to Overview
          </button>
        )}
      </div>

      {/* Aggregated View */}
      {viewMode === 'aggregated' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '80px', marginTop: '20px', flexWrap: 'wrap' }}>
            <SourceNode 
              source="booking"
              icon="🏨"
              label="Booking"
              count={847}
              color="#f59e0b"
              bgColor="#fef3c7"
              expanded={expanded === 'booking'}
              onToggle={() => setExpanded(expanded === 'booking' ? null : 'booking')}
              records={['BK-0969c933', 'BK-AUTO001', 'BK0033', 'BK0098', 'BK-E7F1C16']}
              onSelectRecord={handleSelectNode}
            />

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              <div style={{ 
                width: '120px', 
                height: '6px', 
                background: 'linear-gradient(90deg, #22c55e 0%, #22c55e 60%, #eab308 60%, #eab308 80%, #ef4444 80%, #ef4444 100%)',
                borderRadius: '3px'
              }} />
              <div style={{ fontSize: '16px', fontWeight: '600', color: '#374151' }}>1,247 matches</div>
              <div style={{ fontSize: '13px', color: '#6b7280' }}>Min: 67% • Avg: 94% • Max: 100%</div>
            </div>

            <SourceNode 
              source="loyalty"
              icon="⭐"
              label="Loyalty"
              count={523}
              color="#3b82f6"
              bgColor="#dbeafe"
              expanded={expanded === 'loyalty'}
              onToggle={() => setExpanded(expanded === 'loyalty' ? null : 'loyalty')}
              records={['LYL002', 'LYL-GOLD-001', 'LYL-003']}
              onSelectRecord={handleSelectNode}
            />
          </div>

          <div style={{ marginTop: '40px', textAlign: 'center', color: '#64748b', fontSize: '14px' }}>
            <em>💡 Tip: Click a source to expand, then click a record to focus on its connections</em>
          </div>
        </>
      )}

      {/* Focused View with D3 Graph */}
      {viewMode === 'focused' && selectedNode && (
        <>
          <div style={{ 
            display: 'flex', 
            gap: '16px', 
            marginBottom: '24px', 
            padding: '16px', 
            backgroundColor: '#faf5ff', 
            borderRadius: '12px',
            alignItems: 'center',
            border: '1px solid #e9d5ff'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '18px' }}>🎯</span>
              <span style={{ fontWeight: 600, color: '#7c3aed' }}>Focused on:</span>
              <span style={{
                padding: '6px 12px',
                backgroundColor: selectedNode.startsWith('BK') ? '#fef3c7' : '#dbeafe',
                borderRadius: '8px',
                fontFamily: 'monospace',
                fontWeight: 600
              }}>
                {selectedNode}
              </span>
            </div>
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '13px', color: '#64748b' }}>Connection Depth:</span>
              {[1, 2, 3].map(d => (
                <button
                  key={d}
                  onClick={() => setDepth(d)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: depth === d ? '2px solid #8b5cf6' : '2px solid #e2e8f0',
                    backgroundColor: depth === d ? '#f3e8ff' : 'white',
                    color: depth === d ? '#7c3aed' : '#475569',
                    fontWeight: depth === d ? 700 : 500,
                    cursor: 'pointer',
                    fontSize: '14px',
                  }}
                >
                  {d}°
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '20px' }}>
            {/* Graph Area */}
            <div style={{ flex: 1 }}>
              <D3FocusGraph
                focusedNodeId={selectedNode}
                allNodes={allRecords}
                allEdges={allEdges}
                depth={depth}
                onNodeClick={handleSelectNode}
                onEdgeHover={setHoveredEdge}
              />
              <div style={{ marginTop: '12px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
                <em>Hover over edges to see match details</em>
              </div>
            </div>

            {/* Right Panel */}
            <div style={{ width: '320px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Node Details */}
              <div style={{ 
                backgroundColor: '#f8fafc', 
                borderRadius: '12px', 
                border: '1px solid #e2e8f0',
                overflow: 'hidden'
              }}>
                <div style={{ 
                  padding: '12px 16px', 
                  backgroundColor: selectedNode.startsWith('BK') ? '#fef3c7' : '#dbeafe',
                  borderBottom: '1px solid #e2e8f0',
                  fontWeight: 600,
                  fontSize: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <span>{selectedNode.startsWith('BK') ? '🏨' : '⭐'}</span>
                  Node Details
                </div>
                <div style={{ padding: '16px' }}>
                  <div style={{ marginBottom: '12px' }}>
                    <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Record ID</div>
                    <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>{selectedNode}</div>
                  </div>
                  <div style={{ marginBottom: '12px' }}>
                    <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Name</div>
                    <div>{allRecords.find(r => r.id === selectedNode)?.name}</div>
                  </div>
                  {nodeDetails[selectedNode]?.email && (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Email</div>
                      <div style={{ fontSize: '13px' }}>{nodeDetails[selectedNode].email}</div>
                    </div>
                  )}
                  {nodeDetails[selectedNode]?.phone && (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Phone</div>
                      <div style={{ fontSize: '13px' }}>{nodeDetails[selectedNode].phone}</div>
                    </div>
                  )}
                  {nodeDetails[selectedNode]?.address && (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Address</div>
                      <div style={{ fontSize: '13px' }}>{nodeDetails[selectedNode].address}</div>
                    </div>
                  )}
                  {nodeDetails[selectedNode]?.loyaltyId && (
                    <div>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Loyalty ID</div>
                      <div style={{ fontSize: '13px' }}>{nodeDetails[selectedNode].loyaltyId}</div>
                    </div>
                  )}
                </div>
              </div>

              {/* Edge Details on Hover */}
              <div style={{ 
                backgroundColor: hoveredEdge ? '#fffbeb' : '#f8fafc', 
                borderRadius: '12px', 
                border: hoveredEdge ? '2px solid #fbbf24' : '1px solid #e2e8f0',
                overflow: 'hidden',
                transition: 'all 0.2s'
              }}>
                <div style={{ 
                  padding: '12px 16px', 
                  backgroundColor: hoveredEdge ? '#fef3c7' : '#f1f5f9',
                  borderBottom: '1px solid #e2e8f0',
                  fontWeight: 600,
                  fontSize: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <span>🔗</span>
                  Edge Details
                </div>
                <div style={{ padding: '16px' }}>
                  {hoveredEdge ? (
                    <>
                      <div style={{ marginBottom: '12px' }}>
                        <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Connection</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                          <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{hoveredEdge.source}</span>
                          <span style={{ color: '#94a3b8' }}>↔</span>
                          <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{hoveredEdge.target}</span>
                        </div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Match Rule</div>
                        <div style={{ fontWeight: 600 }}>{hoveredEdge.rule}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>Confidence</div>
                        <span style={{ 
                          padding: '4px 12px', 
                          borderRadius: '20px',
                          fontWeight: 600,
                          fontSize: '14px',
                          backgroundColor: hoveredEdge.confidence >= 95 ? '#dcfce7' : hoveredEdge.confidence >= 85 ? '#fef9c3' : '#fee2e2',
                          color: hoveredEdge.confidence >= 95 ? '#166534' : hoveredEdge.confidence >= 85 ? '#854d0e' : '#dc2626',
                        }}>
                          {hoveredEdge.confidence}%
                        </span>
                      </div>
                    </>
                  ) : (
                    <div style={{ color: '#94a3b8', fontSize: '13px', textAlign: 'center', padding: '20px 0' }}>
                      Hover over an edge to see details
                    </div>
                  )}
                </div>
              </div>

              {/* Match History */}
              <div style={{ 
                backgroundColor: '#f8fafc', 
                borderRadius: '12px', 
                border: '1px solid #e2e8f0',
                overflow: 'hidden',
                flex: 1
              }}>
                <div style={{ 
                  padding: '12px 16px', 
                  backgroundColor: '#f1f5f9',
                  borderBottom: '1px solid #e2e8f0',
                  fontWeight: 600,
                  fontSize: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <span>📜</span>
                  Match History
                </div>
                <div style={{ padding: '12px', maxHeight: '200px', overflowY: 'auto' }}>
                  {matchHistory
                    .filter(h => h.nodes.includes(selectedNode))
                    .map((entry, i) => (
                      <div key={i} style={{ 
                        padding: '10px 12px', 
                        backgroundColor: 'white', 
                        borderRadius: '8px', 
                        marginBottom: '8px',
                        border: '1px solid #e2e8f0'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                          <span style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>{entry.action}</span>
                          <span style={{ fontSize: '11px', color: '#94a3b8' }}>{entry.date}</span>
                        </div>
                        <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px' }}>
                          {entry.rule} • {entry.confidence}%
                        </div>
                        <div style={{ fontSize: '11px', color: '#94a3b8', fontFamily: 'monospace' }}>
                          {entry.nodes[0]} ↔ {entry.nodes[1]}
                        </div>
                      </div>
                    ))}
                  {matchHistory.filter(h => h.nodes.includes(selectedNode)).length === 0 && (
                    <div style={{ color: '#94a3b8', fontSize: '13px', textAlign: 'center', padding: '20px 0' }}>
                      No history for this node
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <div style={{ marginTop: '40px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '12px' }}>
        <h4 style={{ margin: '0 0 12px 0', color: '#374151' }}>✅ Benefits</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
          <BenefitItem text="Scales to 10,000+ records" />
          <BenefitItem text="Quick search by ID or name" />
          <BenefitItem text="Focus on specific nodes" />
          <BenefitItem text="Progressive depth exploration" />
        </div>
      </div>
    </div>
  );
};

interface D3Node extends d3.SimulationNodeDatum {
  id: string;
  source: string;
  name: string;
  isFocused: boolean;
  depth: number;
}

interface D3Link extends d3.SimulationLinkDatum<D3Node> {
  rule: string;
  confidence: number;
}

const D3FocusGraph: React.FC<{
  focusedNodeId: string;
  allNodes: GraphNode[];
  allEdges: GraphLink[];
  depth: number;
  onNodeClick: (nodeId: string) => void;
  onEdgeHover?: (edge: HoveredEdge | null) => void;
}> = ({ focusedNodeId, allNodes, allEdges, depth, onNodeClick, onEdgeHover }) => {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!svgRef.current) return;

    const width = 900;
    const height = 400;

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

    const simulation = d3.forceSimulation<D3Node>(nodes)
      .force('link', d3.forceLink<D3Node, D3Link>(links).id(d => d.id).distance(150))
      .force('charge', d3.forceManyBody().strength(-400))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide().radius(60));

    const defs = svg.append('defs');
    defs.append('marker')
      .attr('id', 'arrowhead')
      .attr('viewBox', '-0 -5 10 10')
      .attr('refX', 35)
      .attr('refY', 0)
      .attr('orient', 'auto')
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .append('path')
      .attr('d', 'M 0,-5 L 10,0 L 0,5')
      .attr('fill', '#94a3b8');

    const linkGroup = container.append('g').attr('class', 'links');
    
    const link = linkGroup.selectAll('g')
      .data(links)
      .enter()
      .append('g');

    const linkLine = link.append('line')
      .attr('stroke', d => {
        if (d.confidence >= 95) return '#22c55e';
        if (d.confidence >= 85) return '#eab308';
        return '#ef4444';
      })
      .attr('stroke-opacity', 0.7)
      .attr('stroke-width', d => Math.max(2, d.confidence / 25))
      .attr('marker-end', 'url(#arrowhead)')
      .style('cursor', 'pointer');

    link.on('mouseenter', function(_event, d) {
      d3.select(this).select('line').attr('stroke-opacity', 1).attr('stroke-width', Math.max(4, d.confidence / 20));
      if (onEdgeHover) {
        const sourceId = typeof d.source === 'object' ? (d.source as D3Node).id : String(d.source);
        const targetId = typeof d.target === 'object' ? (d.target as D3Node).id : String(d.target);
        onEdgeHover({ source: sourceId, target: targetId, rule: d.rule, confidence: d.confidence });
      }
    })
    .on('mouseleave', function(_event, _d) {
      d3.select(this).select('line').attr('stroke-opacity', 0.7).attr('stroke-width', 2);
      if (onEdgeHover) {
        onEdgeHover(null);
      }
    });

    const linkLabel = link.append('g')
      .attr('class', 'link-label');

    linkLabel.append('rect')
      .attr('fill', 'white')
      .attr('rx', 4)
      .attr('ry', 4)
      .attr('stroke', '#e2e8f0')
      .attr('stroke-width', 1);

    const linkText = linkLabel.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('font-size', '11px')
      .attr('fill', '#475569')
      .attr('font-weight', '500')
      .text(d => `${d.rule} (${d.confidence}%)`);

    linkText.each(function() {
      const bbox = (this as SVGTextElement).getBBox();
      d3.select((this as SVGTextElement).previousSibling as Element)
        .attr('x', bbox.x - 6)
        .attr('y', bbox.y - 3)
        .attr('width', bbox.width + 12)
        .attr('height', bbox.height + 6);
    });

    const nodeGroup = container.append('g').attr('class', 'nodes');

    const node = nodeGroup.selectAll('g')
      .data(nodes)
      .enter()
      .append('g')
      .attr('cursor', d => d.isFocused ? 'default' : 'pointer')
      .on('click', (_event, d) => {
        if (!d.isFocused) {
          onNodeClick(d.id);
        }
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
      .attr('width', d => d.isFocused ? 140 : 110)
      .attr('height', d => d.isFocused ? 70 : 50)
      .attr('x', d => d.isFocused ? -70 : -55)
      .attr('y', d => d.isFocused ? -35 : -25)
      .attr('rx', 12)
      .attr('ry', 12)
      .attr('fill', d => d.source === 'booking' ? '#fef3c7' : '#dbeafe')
      .attr('stroke', d => d.isFocused 
        ? (d.source === 'booking' ? '#f59e0b' : '#3b82f6')
        : (d.source === 'booking' ? '#fcd34d' : '#93c5fd'))
      .attr('stroke-width', d => d.isFocused ? 4 : 2)
      .attr('opacity', d => 1 - (d.depth * 0.15));

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', d => d.isFocused ? -8 : -5)
      .attr('font-size', d => d.isFocused ? '14px' : '12px')
      .attr('font-weight', 'bold')
      .attr('font-family', 'monospace')
      .attr('fill', '#1f2937')
      .text(d => d.id.length > 12 ? d.id.slice(0, 12) + '...' : d.id);

    node.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', d => d.isFocused ? 12 : 10)
      .attr('font-size', '10px')
      .attr('fill', '#6b7280')
      .text(d => d.name);

    node.filter(d => d.isFocused)
      .append('rect')
      .attr('x', -30)
      .attr('y', 22)
      .attr('width', 60)
      .attr('height', 18)
      .attr('rx', 9)
      .attr('fill', d => d.source === 'booking' ? '#f59e0b' : '#3b82f6');

    node.filter(d => d.isFocused)
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('y', 31)
      .attr('font-size', '9px')
      .attr('font-weight', '600')
      .attr('fill', 'white')
      .text('FOCUSED');

    simulation.on('tick', () => {
      linkLine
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
  }, [focusedNodeId, allNodes, allEdges, depth, onNodeClick, onEdgeHover]);

  return (
    <div style={{ 
      border: '1px solid #e2e8f0', 
      borderRadius: '12px', 
      backgroundColor: '#fafafa',
      overflow: 'hidden'
    }}>
      <svg
        ref={svgRef}
        width="100%"
        height={400}
        style={{ display: 'block' }}
      />
    </div>
  );
};

const SourceNode: React.FC<{
  source: string;
  icon: string;
  label: string;
  count: number;
  color: string;
  bgColor: string;
  expanded: boolean;
  onToggle: () => void;
  records: string[];
  onSelectRecord?: (id: string) => void;
}> = ({ icon, label, count, color, bgColor, expanded, onToggle, records, onSelectRecord }) => (
  <div 
    onClick={onToggle}
    style={{
      width: expanded ? '300px' : '180px',
      padding: '24px',
      backgroundColor: bgColor,
      border: `3px solid ${color}`,
      borderRadius: '20px',
      cursor: 'pointer',
      transition: 'all 0.3s ease',
      textAlign: 'center',
      boxShadow: expanded ? '0 8px 25px rgba(0,0,0,0.15)' : '0 2px 8px rgba(0,0,0,0.08)',
    }}
  >
    <div style={{ fontSize: '40px', marginBottom: '8px' }}>{icon}</div>
    <div style={{ fontWeight: 'bold', fontSize: '20px', color: '#1f2937' }}>{label}</div>
    <div style={{ fontSize: '28px', fontWeight: 'bold', color }}>{count.toLocaleString()} records</div>
    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '8px' }}>
      {expanded ? '▲ Click to collapse' : '▼ Click to expand'}
    </div>
    {expanded && (
      <div style={{ marginTop: '16px', borderTop: `2px solid ${color}40`, paddingTop: '16px', textAlign: 'left' }}>
        {records.slice(0, 4).map(id => (
          <div 
            key={id} 
            onClick={(e) => {
              e.stopPropagation();
              onSelectRecord?.(id);
            }}
            style={{ 
              fontSize: '13px', 
              padding: '10px 12px', 
              backgroundColor: 'rgba(255,255,255,0.7)', 
              borderRadius: '8px', 
              marginBottom: '6px',
              fontFamily: 'monospace',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              transition: 'background-color 0.15s',
            }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.95)'}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.7)'}
          >
            <span>{id}</span>
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>→ Focus</span>
          </div>
        ))}
        <div style={{ fontSize: '13px', color: '#6b7280', textAlign: 'center', marginTop: '8px' }}>
          ... +{count - 4} more records
        </div>
      </div>
    )}
  </div>
);

const BenefitItem: React.FC<{ text: string }> = ({ text }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', color: '#475569' }}>
    <span style={{ color: '#22c55e' }}>✓</span>
    {text}
  </div>
);

const FilteredView: React.FC = () => {
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [confidenceFilter, setConfidenceFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<string>('all');

  const allNodes = [
    { id: 'BK-0969c933', source: 'booking', confidence: 98, name: 'Elizabeth Johnson' },
    { id: 'BK-AUTO001', source: 'booking', confidence: 95, name: 'Elizabeth J.' },
    { id: 'BK0033', source: 'booking', confidence: 92, name: 'Liz Johnson' },
    { id: 'BK0098', source: 'booking', confidence: 89, name: 'E. Johnson' },
    { id: 'BK-E7F1C16', source: 'booking', confidence: 78, name: 'Beth Johnson' },
    { id: 'BK-d7b3ea1d', source: 'booking', confidence: 67, name: 'Elizabeth J' },
    { id: 'LYL002', source: 'loyalty', confidence: 98, name: 'Liz Johnson' },
    { id: 'LYL-GOLD-001', source: 'loyalty', confidence: 91, name: 'Elizabeth Johnson' },
    { id: 'LYL-003', source: 'loyalty', confidence: 82, name: 'E. Johnson' },
  ];

  const filteredNodes = allNodes.filter(node => {
    if (sourceFilter !== 'all' && node.source !== sourceFilter) return false;
    if (confidenceFilter === 'high' && node.confidence < 95) return false;
    if (confidenceFilter === 'medium' && (node.confidence < 85 || node.confidence >= 95)) return false;
    if (confidenceFilter === 'low' && node.confidence >= 85) return false;
    return true;
  });

  return (
    <div>
      <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: '#eff6ff', borderRadius: '12px', border: '1px solid #bfdbfe' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <span style={{ fontSize: '24px' }}>🔍</span>
          <div>
            <strong style={{ color: '#1e40af' }}>Filter Controls</strong>
            <p style={{ margin: '4px 0 0 0', color: '#1d4ed8', fontSize: '14px' }}>
              Add interactive filters to show/hide records by source system, confidence level, or date range.
              Users can quickly isolate low-confidence matches for review.
            </p>
          </div>
        </div>
      </div>

      <div style={{ 
        display: 'flex', 
        gap: '20px', 
        marginBottom: '32px', 
        padding: '20px', 
        backgroundColor: '#f8fafc', 
        borderRadius: '12px',
        flexWrap: 'wrap',
        alignItems: 'flex-end'
      }}>
        <FilterDropdown 
          label="Source System"
          value={sourceFilter}
          onChange={setSourceFilter}
          options={[
            { value: 'all', label: 'All Sources' },
            { value: 'booking', label: '🏨 Booking Only' },
            { value: 'loyalty', label: '⭐ Loyalty Only' },
          ]}
        />
        <FilterDropdown 
          label="Confidence Level"
          value={confidenceFilter}
          onChange={setConfidenceFilter}
          options={[
            { value: 'all', label: 'All Levels' },
            { value: 'high', label: '🟢 High (≥95%)' },
            { value: 'medium', label: '🟡 Medium (85-94%)' },
            { value: 'low', label: '🔴 Review (<85%)' },
          ]}
        />
        <FilterDropdown 
          label="Match Date"
          value={dateRange}
          onChange={setDateRange}
          options={[
            { value: 'all', label: 'All Time' },
            { value: '7d', label: 'Last 7 Days' },
            { value: '30d', label: 'Last 30 Days' },
            { value: '90d', label: 'Last 90 Days' },
          ]}
        />
        <div style={{ marginLeft: 'auto', padding: '8px 16px', backgroundColor: '#e2e8f0', borderRadius: '8px' }}>
          <span style={{ fontSize: '14px', color: '#475569' }}>
            Showing <strong>{filteredNodes.length}</strong> of {allNodes.length} records
          </span>
        </div>
      </div>

      <div style={{ 
        display: 'grid', 
        gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', 
        gap: '16px', 
        padding: '20px',
        minHeight: '250px'
      }}>
        {filteredNodes.map((node) => (
          <RecordCard key={node.id} {...node} />
        ))}
        {filteredNodes.length === 0 && (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', color: '#94a3b8', padding: '60px' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
            <div style={{ fontSize: '16px' }}>No records match current filters</div>
          </div>
        )}
      </div>

      <div style={{ marginTop: '40px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '12px' }}>
        <h4 style={{ margin: '0 0 12px 0', color: '#374151' }}>✅ Benefits</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
          <BenefitItem text="Focus on what matters" />
          <BenefitItem text="Quick analysis by source" />
          <BenefitItem text="Identify low-confidence matches" />
          <BenefitItem text="Familiar filter UI pattern" />
        </div>
      </div>
    </div>
  );
};

const FilterDropdown: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}> = ({ label, value, onChange, options }) => (
  <div>
    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: '6px' }}>
      {label}
    </label>
    <select 
      value={value} 
      onChange={(e) => onChange(e.target.value)}
      style={{ 
        padding: '10px 14px', 
        borderRadius: '8px', 
        border: '2px solid #e2e8f0', 
        minWidth: '160px',
        fontSize: '14px',
        backgroundColor: 'white',
        cursor: 'pointer'
      }}
    >
      {options.map(opt => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </select>
  </div>
);

const RecordCard: React.FC<{ id: string; source: string; confidence: number; name: string }> = ({ 
  id, source, confidence, name 
}) => (
  <div style={{
    padding: '16px',
    backgroundColor: source === 'booking' ? '#fef3c7' : '#dbeafe',
    border: `2px solid ${source === 'booking' ? '#f59e0b' : '#3b82f6'}`,
    borderRadius: '12px',
    transition: 'transform 0.2s',
  }}>
    <div style={{ fontWeight: 'bold', fontSize: '14px', fontFamily: 'monospace', marginBottom: '4px' }}>{id}</div>
    <div style={{ fontSize: '13px', color: '#6b7280', marginBottom: '8px' }}>{name}</div>
    <div style={{ 
      display: 'inline-block',
      fontSize: '13px', 
      padding: '4px 12px', 
      borderRadius: '20px',
      fontWeight: 600,
      backgroundColor: confidence >= 95 ? '#dcfce7' : confidence >= 85 ? '#fef9c3' : '#fee2e2',
      color: confidence >= 95 ? '#166534' : confidence >= 85 ? '#854d0e' : '#dc2626',
    }}>
      {confidence}%
    </div>
  </div>
);

const TableView: React.FC = () => {
  const [sortBy, setSortBy] = useState<'confidence' | 'date'>('confidence');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const connections = [
    { from: 'BK-0969c933', to: 'LYL002', fromName: 'Elizabeth Johnson', toName: 'Liz Johnson', rule: 'Phone + Fuzzy Name', confidence: 98, date: '2024-01-15' },
    { from: 'BK-0969c933', to: 'BK0033', fromName: 'Elizabeth Johnson', toName: 'Elizabeth J.', rule: 'Email Match', confidence: 95, date: '2024-01-14' },
    { from: 'LYL002', to: 'BK-AUTO001', fromName: 'Liz Johnson', toName: 'L. Johnson', rule: 'Loyalty ID', confidence: 92, date: '2024-01-12' },
    { from: 'BK0033', to: 'BK0098', fromName: 'Elizabeth J.', toName: 'E. Johnson', rule: 'Phone Match', confidence: 89, date: '2024-01-10' },
    { from: 'BK-E7F1C16', to: 'LYL002', fromName: 'Beth Johnson', toName: 'Liz Johnson', rule: 'Email Canonical', confidence: 78, date: '2024-01-08' },
    { from: 'BK-d7b3ea1d', to: 'BK0033', fromName: 'Elizabeth J', toName: 'Elizabeth J.', rule: 'Fuzzy Name Only', confidence: 67, date: '2024-01-05' },
  ];

  const sorted = [...connections].sort((a, b) => {
    const mult = sortDir === 'asc' ? 1 : -1;
    if (sortBy === 'confidence') return (a.confidence - b.confidence) * mult;
    if (sortBy === 'date') return (new Date(a.date).getTime() - new Date(b.date).getTime()) * mult;
    return 0;
  });

  const handleSort = (col: 'confidence' | 'date') => {
    if (sortBy === col) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  return (
    <div>
      <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: '#ecfdf5', borderRadius: '12px', border: '1px solid #a7f3d0' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <span style={{ fontSize: '24px' }}>📋</span>
          <div>
            <strong style={{ color: '#166534' }}>Table View</strong>
            <p style={{ margin: '4px 0 0 0', color: '#15803d', fontSize: '14px' }}>
              A sortable, searchable list of all connections. Easy to scan large datasets, export to CSV, 
              and integrates well with existing data workflows. Pagination handles unlimited scale.
            </p>
          </div>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
          <thead>
            <tr style={{ backgroundColor: '#f1f5f9' }}>
              <th style={thStyle}>Record 1</th>
              <th style={{ ...thStyle, width: '40px', textAlign: 'center' }}>↔</th>
              <th style={thStyle}>Record 2</th>
              <th style={thStyle}>Match Rule</th>
              <th onClick={() => handleSort('confidence')} style={{ ...thStyle, cursor: 'pointer', userSelect: 'none' }}>
                Confidence {sortBy === 'confidence' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
              </th>
              <th onClick={() => handleSort('date')} style={{ ...thStyle, cursor: 'pointer', userSelect: 'none' }}>
                Match Date {sortBy === 'date' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((conn, i) => (
              <tr key={i} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#f8fafc' }}>
                <td style={tdStyle}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ 
                      padding: '4px 10px', 
                      backgroundColor: conn.from.startsWith('BK') ? '#fef3c7' : '#dbeafe',
                      borderRadius: '6px',
                      fontFamily: 'monospace',
                      fontSize: '13px',
                      fontWeight: 500,
                      display: 'inline-block',
                      width: 'fit-content'
                    }}>
                      {conn.from}
                    </span>
                    <span style={{ fontSize: '12px', color: '#6b7280' }}>{conn.fromName}</span>
                  </div>
                </td>
                <td style={{ ...tdStyle, textAlign: 'center', color: '#94a3b8', fontSize: '18px' }}>↔</td>
                <td style={tdStyle}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ 
                      padding: '4px 10px', 
                      backgroundColor: conn.to.startsWith('BK') ? '#fef3c7' : '#dbeafe',
                      borderRadius: '6px',
                      fontFamily: 'monospace',
                      fontSize: '13px',
                      fontWeight: 500,
                      display: 'inline-block',
                      width: 'fit-content'
                    }}>
                      {conn.to}
                    </span>
                    <span style={{ fontSize: '12px', color: '#6b7280' }}>{conn.toName}</span>
                  </div>
                </td>
                <td style={{ ...tdStyle, color: '#475569' }}>{conn.rule}</td>
                <td style={{ ...tdStyle, textAlign: 'center' }}>
                  <span style={{ 
                    padding: '6px 14px', 
                    borderRadius: '20px',
                    fontWeight: 600,
                    backgroundColor: conn.confidence >= 95 ? '#dcfce7' : conn.confidence >= 85 ? '#fef9c3' : '#fee2e2',
                    color: conn.confidence >= 95 ? '#166534' : conn.confidence >= 85 ? '#854d0e' : '#dc2626',
                  }}>
                    {conn.confidence}%
                  </span>
                </td>
                <td style={{ ...tdStyle, color: '#64748b' }}>{conn.date}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ 
        marginTop: '16px', 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center', 
        padding: '16px 20px', 
        backgroundColor: '#f8fafc', 
        borderRadius: '12px' 
      }}>
        <span style={{ fontSize: '14px', color: '#64748b' }}>Showing 6 of 1,247 connections</span>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button style={paginationBtnStyle}>← Previous</button>
          <button style={{ ...paginationBtnStyle, backgroundColor: '#3b82f6', color: 'white', borderColor: '#3b82f6' }}>1</button>
          <button style={paginationBtnStyle}>2</button>
          <button style={paginationBtnStyle}>3</button>
          <button style={paginationBtnStyle}>...</button>
          <button style={paginationBtnStyle}>208</button>
          <button style={paginationBtnStyle}>Next →</button>
        </div>
      </div>

      <div style={{ marginTop: '24px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '12px' }}>
        <h4 style={{ margin: '0 0 12px 0', color: '#374151' }}>✅ Benefits</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
          <BenefitItem text="Scan large datasets quickly" />
          <BenefitItem text="Sort by any column" />
          <BenefitItem text="Export to CSV/Excel" />
          <BenefitItem text="Pagination handles scale" />
        </div>
      </div>
    </div>
  );
};

const thStyle: React.CSSProperties = {
  padding: '14px 16px',
  textAlign: 'left',
  fontWeight: 600,
  color: '#475569',
  borderBottom: '2px solid #e2e8f0'
};

const tdStyle: React.CSSProperties = {
  padding: '14px 16px',
  borderBottom: '1px solid #e2e8f0'
};

const paginationBtnStyle: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: '6px',
  border: '1px solid #d1d5db',
  backgroundColor: 'white',
  cursor: 'pointer',
  fontSize: '13px',
  fontWeight: 500
};

export default GraphMockups;
