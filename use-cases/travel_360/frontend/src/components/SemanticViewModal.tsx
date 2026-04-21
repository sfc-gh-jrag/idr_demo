import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Database, Link2, Sparkles, Loader2, Plane, User, Award, MapPin, CreditCard } from 'lucide-react';
import type { SemanticViewRelationship } from '../api';
import * as api from '../api';
import type { SemanticViewTable } from '../api';
import { config } from '../industryConfig';

interface SemanticViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onQuestionSelect?: (question: string) => void;
}

type IconType = 'plane' | 'user' | 'award' | 'mapPin' | 'creditCard';

const TABLE_METADATA: Record<string, {
  friendlyName: string;
  description: string;
  icon: IconType;
  exampleQuestions: string[];
}> = {
  'BOOKING_ENRICHED': {
    friendlyName: config.tableMetadata['BOOKING_ENRICHED'].friendlyName,
    description: config.tableMetadata['BOOKING_ENRICHED'].description,
    icon: 'plane',
    exampleQuestions: config.tableMetadata['BOOKING_ENRICHED'].exampleQuestions
  },
  'TRAVELER_PROFILE': {
    friendlyName: config.tableMetadata['TRAVELER_PROFILE'].friendlyName,
    description: config.tableMetadata['TRAVELER_PROFILE'].description,
    icon: 'user',
    exampleQuestions: config.tableMetadata['TRAVELER_PROFILE'].exampleQuestions
  },
  'LOYALTY_MEMBER': {
    friendlyName: config.tableMetadata['LOYALTY_MEMBER'].friendlyName,
    description: config.tableMetadata['LOYALTY_MEMBER'].description,
    icon: 'award',
    exampleQuestions: config.tableMetadata['LOYALTY_MEMBER'].exampleQuestions
  },
  'FLIGHT': {
    friendlyName: config.tableMetadata['FLIGHT'].friendlyName,
    description: config.tableMetadata['FLIGHT'].description,
    icon: 'mapPin',
    exampleQuestions: config.tableMetadata['FLIGHT'].exampleQuestions
  },
  'TRAVELER_BOOKING_BRIDGE': {
    friendlyName: config.tableMetadata['TRAVELER_BOOKING_BRIDGE'].friendlyName,
    description: config.tableMetadata['TRAVELER_BOOKING_BRIDGE'].description,
    icon: 'creditCard',
    exampleQuestions: config.tableMetadata['TRAVELER_BOOKING_BRIDGE'].exampleQuestions
  }
};

const RELATIONSHIP_DESCRIPTIONS: Record<string, string> = {
  'BOOKING_ENRICHED->FLIGHT': config.relationshipDescriptions['BOOKING_ENRICHED->FLIGHT'],
  'TRAVELER_BOOKING_BRIDGE->BOOKING_ENRICHED': config.relationshipDescriptions['TRAVELER_BOOKING_BRIDGE->BOOKING_ENRICHED'],
  'TRAVELER_BOOKING_BRIDGE->TRAVELER_PROFILE': config.relationshipDescriptions['TRAVELER_BOOKING_BRIDGE->TRAVELER_PROFILE'],
  'TRAVELER_PROFILE->LOYALTY_MEMBER': config.relationshipDescriptions['TRAVELER_PROFILE->LOYALTY_MEMBER']
};

function getIconForType(iconType: IconType) {
  switch (iconType) {
    case 'plane': return Plane;
    case 'user': return User;
    case 'award': return Award;
    case 'mapPin': return MapPin;
    case 'creditCard': return CreditCard;
    default: return Database;
  }
}

interface ERNode {
  id: string;
  friendlyName: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function ERDiagram({ 
  tables, 
  relationships 
}: { 
  tables: string[];
  relationships: SemanticViewRelationship[];
}) {
  const layout = useMemo(() => {
    const nodeWidth = 140;
    const nodeHeight = 60;
    const horizontalGap = 60;
    const verticalGap = 50;
    
    const positions: Record<string, { row: number; col: number }> = {
      'TRAVELER_PROFILE': { row: 0, col: 1 },
      'LOYALTY_MEMBER': { row: 0, col: 2 },
      'TRAVELER_BOOKING_BRIDGE': { row: 1, col: 1 },
      'BOOKING_ENRICHED': { row: 2, col: 0 },
      'FLIGHT': { row: 2, col: 2 },
    };

    const nodes: ERNode[] = tables.map((tableName) => {
      const pos = positions[tableName] || { row: 0, col: 0 };
      const meta = TABLE_METADATA[tableName];
      return {
        id: tableName,
        friendlyName: meta?.friendlyName || tableName,
        x: 50 + pos.col * (nodeWidth + horizontalGap),
        y: 20 + pos.row * (nodeHeight + verticalGap),
        width: nodeWidth,
        height: nodeHeight,
      };
    });

    return { nodes, svgWidth: 660, svgHeight: 360 };
  }, [tables]);

  const getConnectionPoints = (fromNode: ERNode, toNode: ERNode) => {
    const fromCenterX = fromNode.x + fromNode.width / 2;
    const fromCenterY = fromNode.y + fromNode.height / 2;
    const toCenterX = toNode.x + toNode.width / 2;
    const toCenterY = toNode.y + toNode.height / 2;
    
    const dx = toCenterX - fromCenterX;
    const dy = toCenterY - fromCenterY;
    
    let start, end;
    
    if (Math.abs(dx) > Math.abs(dy)) {
      start = { x: dx > 0 ? fromNode.x + fromNode.width : fromNode.x, y: fromCenterY };
      end = { x: dx > 0 ? toNode.x : toNode.x + toNode.width, y: toCenterY };
    } else {
      start = { x: fromCenterX, y: dy > 0 ? fromNode.y + fromNode.height : fromNode.y };
      end = { x: toCenterX, y: dy > 0 ? toNode.y : toNode.y + toNode.height };
    }
    
    return { start, end };
  };

  const getConnectionPath = (fromNode: ERNode, toNode: ERNode) => {
    const { start, end } = getConnectionPoints(fromNode, toNode);
    
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    
    if (Math.abs(dx) > Math.abs(dy) * 1.5) {
      const midX = start.x + dx / 2;
      return `M ${start.x} ${start.y} C ${midX} ${start.y}, ${midX} ${end.y}, ${end.x} ${end.y}`;
    } else {
      const midY = start.y + dy / 2;
      return `M ${start.x} ${start.y} C ${start.x} ${midY}, ${end.x} ${midY}, ${end.x} ${end.y}`;
    }
  };

  const nodeMap = useMemo(() => {
    const map: Record<string, ERNode> = {};
    layout.nodes.forEach(n => { map[n.id] = n; });
    return map;
  }, [layout.nodes]);

  return (
    <div className="er-diagram-container">
      <svg 
        width={layout.svgWidth} 
        height={layout.svgHeight} 
        className="er-diagram-svg"
      >
        <defs>
          <marker
            id="arrowhead"
            markerWidth="10"
            markerHeight="7"
            refX="9"
            refY="3.5"
            orient="auto"
          >
            <polygon points="0 0, 10 3.5, 0 7" fill="#6366f1" />
          </marker>
        </defs>

        {relationships.map((rel, i) => {
          const fromNode = nodeMap[rel.from_table];
          const toNode = nodeMap[rel.to_table];
          if (!fromNode || !toNode) return null;
          
          return (
            <path
              key={i}
              d={getConnectionPath(fromNode, toNode)}
              fill="none"
              stroke="#6366f1"
              strokeWidth="2"
              markerEnd="url(#arrowhead)"
              className="er-connection-line"
            />
          );
        })}

        {layout.nodes.map((node) => {
          const meta = TABLE_METADATA[node.id];
          const IconComponent = meta ? getIconForType(meta.icon) : Database;
          
          return (
            <g key={node.id} className="er-node">
              <rect
                x={node.x}
                y={node.y}
                width={node.width}
                height={node.height}
                rx="8"
                className="er-node-rect"
              />
              <foreignObject
                x={node.x}
                y={node.y}
                width={node.width}
                height={node.height}
              >
                <div className="er-node-content">
                  <div className="er-node-icon">
                    <IconComponent size={16} />
                  </div>
                  <div className="er-node-label">{node.friendlyName}</div>
                </div>
              </foreignObject>
            </g>
          );
        })}
      </svg>
      
      <div className="er-legend">
        <h4>Relationship Key</h4>
        {relationships.map((rel, i) => {
          const key = `${rel.from_table}->${rel.to_table}`;
          const fromMeta = TABLE_METADATA[rel.from_table];
          const toMeta = TABLE_METADATA[rel.to_table];
          return (
            <div key={i} className="er-legend-item">
              <span className="er-legend-from">{fromMeta?.friendlyName || rel.from_table}</span>
              <span className="er-legend-arrow">→</span>
              <span className="er-legend-to">{toMeta?.friendlyName || rel.to_table}</span>
              <span className="er-legend-desc">
                {RELATIONSHIP_DESCRIPTIONS[key] || `via ${rel.foreign_key.join(', ')}`}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DataCatalogCard({ 
  table, 
  onQuestionClick 
}: { 
  table: SemanticViewTable;
  onQuestionClick: (question: string) => void;
}) {
  const metadata = TABLE_METADATA[table.name] || {
    friendlyName: table.name.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()),
    description: table.comment || 'Data available for analysis.',
    icon: 'plane' as IconType,
    exampleQuestions: []
  };

  const IconComponent = getIconForType(metadata.icon);
  const fieldCount = table.dimensions.length + table.facts.length + table.metrics.length;

  return (
    <div className="data-catalog-card">
      <div className="catalog-card-icon">
        <IconComponent size={24} />
      </div>
      <div className="catalog-card-content">
        <h3 className="catalog-card-title">{metadata.friendlyName}</h3>
        <span className="catalog-card-technical">{table.name}</span>
        <p className="catalog-card-description">{metadata.description}</p>
        <div className="catalog-card-stats">
          {fieldCount} data fields available
        </div>
        {metadata.exampleQuestions.length > 0 && (
          <div className="catalog-card-examples">
            <span className="examples-label">Ask about:</span>
            <div className="example-pills">
              {metadata.exampleQuestions.map((q, i) => (
                <button 
                  key={i} 
                  className="example-pill"
                  onClick={() => onQuestionClick(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SemanticViewModal({ isOpen, onClose, onQuestionSelect }: SemanticViewModalProps) {
  const [activeTab, setActiveTab] = useState<'tables' | 'relationships' | 'instructions'>('tables');

  const { data: schema, isLoading, error } = useQuery({
    queryKey: ['semantic-view-schema'],
    queryFn: api.fetchSemanticViewSchema,
    enabled: isOpen,
  });

  const handleExampleClick = (question: string) => {
    if (onQuestionSelect) {
      onQuestionSelect(question);
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="schema-modal" onClick={(e) => e.stopPropagation()}>
        <div className="schema-modal-header">
          <div className="schema-modal-title">
            <Database size={20} />
            <div>
              <h2>Data Catalog</h2>
              {schema && <p className="schema-name">{schema.name}</p>}
            </div>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="schema-tabs">
          <button
            className={`schema-tab ${activeTab === 'tables' ? 'active' : ''}`}
            onClick={() => setActiveTab('tables')}
          >
            <Database size={16} />
            Data Sources
          </button>
          <button
            className={`schema-tab ${activeTab === 'relationships' ? 'active' : ''}`}
            onClick={() => setActiveTab('relationships')}
          >
            <Link2 size={16} />
            Connections
          </button>
          <button
            className={`schema-tab ${activeTab === 'instructions' ? 'active' : ''}`}
            onClick={() => setActiveTab('instructions')}
          >
            <Sparkles size={16} />
            AI Instructions
          </button>
        </div>

        <div className="schema-modal-content">
          {isLoading && (
            <div className="schema-loading">
              <Loader2 size={32} className="spinner-icon" />
              <p>Loading data catalog...</p>
            </div>
          )}

          {error && (
            <div className="schema-error">
              <p>Failed to load catalog: {(error as Error).message}</p>
            </div>
          )}

          {schema && activeTab === 'tables' && (
            <div className="catalog-tab">
              <div className="catalog-intro">
                <h3>What data can you explore?</h3>
                <p>Click on example questions to try them, or ask your own questions about any of this data.</p>
              </div>
              <div className="catalog-grid">
                {schema.tables.map((table) => (
                  <DataCatalogCard 
                    key={table.name} 
                    table={table}
                    onQuestionClick={handleExampleClick}
                  />
                ))}
              </div>
            </div>
          )}

          {schema && activeTab === 'relationships' && (
            <div className="relationships-tab">
              <div className="relationships-intro">
                <h3>How is the data connected?</h3>
                <p>These connections allow you to ask questions that span multiple data sources.</p>
              </div>
              <ERDiagram 
                tables={schema.tables.map(t => t.name)} 
                relationships={schema.relationships} 
              />
            </div>
          )}

          {schema && activeTab === 'instructions' && (
            <div className="instructions-tab">
              <p className="tab-description">
                These instructions guide the AI when generating SQL from natural language questions.
              </p>
              {schema.ai_instructions ? (
                <pre className="ai-instructions-content">{schema.ai_instructions}</pre>
              ) : (
                <p className="no-instructions">No custom AI instructions configured.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default SemanticViewModal;
