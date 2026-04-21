import { useState, useMemo } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { config } from './industryConfig';
import { Search, Users, Plane, Film, AlertTriangle, CheckCircle, User, Mail, Award, GitMerge, Info, X, Clock, Globe, History, ChevronDown, ChevronRight, Plus, Minus, LayoutDashboard, PanelLeftClose, PanelLeft, Copy, Luggage, ShoppingBag, CreditCard, MapPin, Sparkles, Bot, Database, Loader2 } from 'lucide-react';
import DataTable, { type TableColumn } from 'react-data-table-component';
import { Bar } from 'react-chartjs-2';
import { ResponsiveSankey } from '@nivo/sankey';
import Select from 'react-select';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
  TimeScale,
} from 'chart.js';
import 'chartjs-adapter-date-fns';
import * as api from './api';
import { IDRForceGraph } from './IDRForceGraph';
import GraphMockups from './components/GraphMockups';
// import SegmentBuilder from './components/SegmentBuilder';
import AIReview from './components/AIReview';
import DemoStories from './components/DemoStories';
import './App.css';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, TimeScale);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 0,
      gcTime: 0,
      refetchOnWindowFocus: true,
      refetchOnMount: true,
    },
  },
});

interface IdentifierInfo {
  identifier_type: string;
  identifier_value: string;
  source_system: string;
  is_primary: boolean;
}

function ContactField({ label, identifiers }: { 
  label: string; 
  identifiers: IdentifierInfo[];
}) {
  const [showMore, setShowMore] = useState(false);
  
  if (identifiers.length === 0) {
    return <div><label>{label}</label><span>-</span></div>;
  }

  const uniqueMap = new Map<string, IdentifierInfo>();
  identifiers.forEach(id => {
    if (!uniqueMap.has(id.identifier_value) || id.source_system === 'LOYALTY_MEMBER') {
      uniqueMap.set(id.identifier_value, id);
    }
  });
  const uniqueValues = [...uniqueMap.values()];
  
  const valueCounts = identifiers.reduce((acc, id) => {
    acc[id.identifier_value] = (acc[id.identifier_value] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);
  
  const maxCount = Math.max(...Object.values(valueCounts));
  const mostFrequent = Object.entries(valueCounts).find(([, count]) => count === maxCount)?.[0];
  
  const loyaltyValue = uniqueValues.find(id => id.source_system === 'LOYALTY_MEMBER');
  const primary = loyaltyValue || uniqueValues.find(id => id.identifier_value === mostFrequent) || uniqueValues[0];
  const others = uniqueValues.filter(id => id.identifier_value !== primary.identifier_value);
  
  const showMostUsedOnOther = loyaltyValue && mostFrequent !== loyaltyValue.identifier_value;

  return (
    <div className="contact-field">
      <label>{label}</label>
      <div className="contact-values">
        <span className="primary-value">
          {primary.identifier_value}
        </span>
        {others.length > 0 && (
          <span 
            className="more-link"
            onMouseEnter={() => setShowMore(true)}
            onMouseLeave={() => setShowMore(false)}
          >
            +{others.length} more
            {showMore && (
              <div className="more-dropdown">
                {others.map((id, i) => (
                  <div key={i} className="more-item">
                    <span>{id.identifier_value}</span>
                    <span className="source-tag">{id.source_system}</span>
                    {showMostUsedOnOther && id.identifier_value === mostFrequent && (
                      <span className="freq-tag">Most Used</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

function LineageView({ lineageData }: { lineageData: api.ClusterLineage }) {
  const [expandedRecords, setExpandedRecords] = useState<Record<string, boolean>>({});
  
  const toggleRecords = (eventId: string) => {
    setExpandedRecords(prev => ({ ...prev, [eventId]: !prev[eventId] }));
  };

  const getRecordIds = (recordStr: string | null): string[] => {
    if (!recordStr) return [];
    try {
      const parsed = JSON.parse(recordStr);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Not JSON, try comma-split
    }
    return recordStr.split(',').map(r => r.trim().replace(/["\[\]]/g, ''));
  };
  
  const cleanRecordId = (id: string): string => {
    return id.replace(/["\[\]\s]/g, '');
  };

  const getNewRecords = (currentIds: string[], previousIds: string[]): string[] => {
    const prevSet = new Set(previousIds);
    return currentIds.filter(id => !prevSet.has(id));
  };

  const getRemovedRecords = (currentIds: string[], previousIds: string[]): string[] => {
    const currentSet = new Set(currentIds);
    return previousIds.filter(id => !currentSet.has(id));
  };

  const getSourceIcon = (recordId: string) => {
    if (recordId.startsWith('LYL')) return config.source2Icon;
    if (recordId.startsWith('BK')) return config.source1Icon;
    return '📄';
  };

  const getSourceLabel = (recordId: string) => {
    if (recordId.startsWith('LYL')) return config.source2Label.toUpperCase();
    if (recordId.startsWith('BK')) return config.source1Label.toUpperCase();
    return 'UNKNOWN';
  };

  const formatRecordContext = (recordId: string) => {
    const record = lineageData.source_records[recordId];
    if (!record) return null;
    
    if (record.source === 'LOYALTY') {
      const parts = [record.name, record.tier, record.lifetime_miles ? `${record.lifetime_miles.toLocaleString()} ${config.fields.lifetimeMiles.toLowerCase()}` : null].filter(Boolean);
      return parts.join(' • ');
    } else {
      const parts = [record.name, record.pnr ? `${config.fields.pnr}: ${record.pnr}` : null].filter(Boolean);
      return parts.join(' • ');
    }
  };

  const getMergeReason = (event: api.ClusterLineageEvent) => {
    const currentIds = getRecordIds(event.source_record_ids);
    const previousIds = getRecordIds(event.previous_source_record_ids);
    const newIds = getNewRecords(currentIds, previousIds);
    
    const matchDetails = event.match_details;
    if (matchDetails?.rules && matchDetails.rules.length > 0) {
      for (const rule of matchDetails.rules) {
        if (rule.type === 'AI_REVIEW') {
          return {
            bridgeRecord: rule.source_1,
            newRecord: rule.source_2,
            matchedFields: [`AI Review (${(rule.score * 100).toFixed(0)}% confidence)`],
            isAIReview: true,
            aiReasoning: rule.ai_reasoning,
            reviewer: rule.reviewer
          };
        }
        
        const src1InPrev = previousIds.includes(rule.source_1);
        const src2InPrev = previousIds.includes(rule.source_2);
        const src1InNew = newIds.includes(rule.source_1);
        const src2InNew = newIds.includes(rule.source_2);
        
        if ((src1InPrev && src2InNew) || (src2InPrev && src1InNew)) {
          const bridgeRecord = src1InPrev ? rule.source_1 : rule.source_2;
          const newRecord = src1InNew ? rule.source_1 : rule.source_2;
          return {
            bridgeRecord,
            newRecord,
            matchedFields: [`${rule.rule} (score: ${(rule.score * 100).toFixed(0)}%)`]
          };
        }
      }
      
      const firstRule = matchDetails.rules[0];
      return {
        bridgeRecord: firstRule.source_1,
        newRecord: firstRule.source_2,
        matchedFields: [`${firstRule.rule} (score: ${(firstRule.score * 100).toFixed(0)}%)`]
      };
    }
    
    if (newIds.length === 0 || previousIds.length === 0) return null;
    
    return {
      bridgeRecord: previousIds[0],
      newRecord: newIds[0],
      matchedFields: ['Match details unavailable']
    };
  };

  return (
    <>
      <div className="lineage-header">
        <h3><History size={18} /> Resolution History</h3>
        <span className="cluster-id">
          Cluster: {lineageData.cluster_id}
          <button 
            className="copy-btn" 
            onClick={() => navigator.clipboard.writeText(lineageData.cluster_id || '')}
            title="Copy Cluster ID"
          >
            <Copy size={14} />
          </button>
        </span>
      </div>

      <div className="lineage-timeline-v2">
        {lineageData.lineage.map((event, idx) => {
          const currentIds = getRecordIds(event.source_record_ids);
          const previousIds = getRecordIds(event.previous_source_record_ids);
          const newIds = getNewRecords(currentIds, previousIds);
          const removedIds = getRemovedRecords(currentIds, previousIds);
          const mergeReason = event.event_type === 'MERGED' ? getMergeReason(event) : null;
          const isExpanded = expandedRecords[event.log_id];
          const isLastEvent = idx === lineageData.lineage.length - 1;
          
          return (
            <div key={event.log_id} className={`lineage-event-v2 event-${event.event_type.toLowerCase()}`}>
              <div className="event-icon-v2">
                {event.event_type === 'CREATED' && <CheckCircle size={20} />}
                {event.event_type === 'UPDATED' && <GitMerge size={20} />}
                {event.event_type === 'MERGED' && <Users size={20} />}
                {event.event_type === 'MEMBERS_ADDED' && (removedIds.length > 0 && newIds.length === 0 ? <Minus size={20} /> : <Plus size={20} />)}
              </div>
              {!isLastEvent && <div className="event-line-v2"></div>}
              
              <div className="event-card-v2">
                <div className="event-header-v2">
                  <div className="event-badge-group">
                    <span className={`event-badge-v2 badge-${event.event_type === 'MEMBERS_ADDED' && removedIds.length > 0 && newIds.length === 0 ? 'members_removed' : event.event_type.toLowerCase()}`}>
                      {event.event_type === 'MEMBERS_ADDED' && removedIds.length > 0 && newIds.length === 0 ? 'MEMBERS_REMOVED' : event.event_type}
                    </span>
                    {isLastEvent && <span className="label-current">Current</span>}
                  </div>
                  <span className="event-time-v2">{event.created_at ? new Date(event.created_at).toLocaleString() : '-'}</span>
                </div>

                {event.event_type === 'CREATED' && (
                  <div className="event-body-v2">
                    <p className="event-summary-v2">
                      Cluster created with <strong>{(() => {
                        const bookingCount = currentIds.filter(id => id.startsWith('BK')).length;
                        const loyaltyCount = currentIds.filter(id => id.startsWith('LYL')).length;
                        const parts = [];
                        if (bookingCount > 0) parts.push(`${bookingCount} ${config.source1Label.toLowerCase()}`);
                        if (loyaltyCount > 0) parts.push(`${loyaltyCount} ${config.source2Label.toLowerCase()}`);
                        return parts.length > 0 ? parts.join(' + ') + ' record' + (currentIds.length !== 1 ? 's' : '') : `${currentIds.length} records`;
                      })()}</strong>
                      {lineageData.source_records[currentIds[0]]?.name && ` for ${lineageData.source_records[currentIds[0]]?.name}`}
                    </p>
                    <button className="records-toggle-v2" onClick={() => toggleRecords(event.log_id)}>
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      {isExpanded ? 'Hide' : 'Show'} {currentIds.length} records
                    </button>
                    {isExpanded && (
                      <div className="records-list-v2">
                        {currentIds.map(id => (
                          <span key={id} className="record-chip-v2">
                            <span className="chip-icon">{getSourceIcon(id)}</span>
                            {id}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {event.event_type === 'MERGED' && (
                  <div className="event-body-v2">
                    <p className="event-summary-v2">
                      Absorbed cluster <code className="cluster-code">{cleanRecordId(event.merged_from_clusters || '')}</code> (+{newIds.length} record{newIds.length !== 1 ? 's' : ''})
                    </p>

                    {mergeReason && (
                      <div className={`merge-reason-box ${mergeReason.isAIReview ? 'ai-review-merge' : ''}`}>
                        <div className="merge-reason-title">
                          {mergeReason.isAIReview ? '🤖 AI-Recommended Merge' : '🔗 Why this merged'}
                        </div>
                        <div className="merge-reason-text">
                          {mergeReason.isAIReview ? (
                            <>
                              <div className="ai-merge-summary">
                                <span className="bridge-record-badge">{mergeReason.bridgeRecord}</span> 
                                <span className="merge-arrow">↔</span> 
                                <span className="bridge-record-badge">{mergeReason.newRecord}</span>
                                <span className="ai-confidence-badge">{mergeReason.matchedFields[0]}</span>
                              </div>
                              {mergeReason.aiReasoning && (
                                <div className="ai-reasoning-text">
                                  <strong>AI Analysis:</strong> {mergeReason.aiReasoning}
                                </div>
                              )}
                              {mergeReason.reviewer && (
                                <div className="ai-reviewer">Approved by: {mergeReason.reviewer}</div>
                              )}
                            </>
                          ) : (
                            <>Bridge record <span className="bridge-record-badge">{mergeReason.bridgeRecord}</span> matched <span className="bridge-record-badge">{mergeReason.newRecord}</span> on <strong>{mergeReason.matchedFields.join(' + ')}</strong></>
                          )}
                        </div>
                      </div>
                    )}

                    {newIds.length > 0 && (() => {
                      const MAX_VISIBLE = 3;
                      const hasMore = newIds.length > MAX_VISIBLE;
                      const visibleIds = expandedRecords[`whatchanged-${event.log_id}`] ? newIds : newIds.slice(0, MAX_VISIBLE);
                      const isWhatChangedExpanded = expandedRecords[`whatchanged-${event.log_id}`];
                      
                      return (
                        <div className="diff-section-v2">
                          <div className="diff-title-v2">
                            What changed
                            <span className="diff-count-badge">+{newIds.length} records</span>
                          </div>
                          {visibleIds.map(id => {
                            const record = lineageData.source_records[id];
                            return (
                              <div key={id} className="diff-added-v2">
                                <span className="diff-icon-v2"><Plus size={16} /></span>
                                <div className="diff-content-v2">
                                  <div className="diff-label-v2">Added from cluster {cleanRecordId(event.merged_from_clusters || '')}</div>
                                  <div className="diff-record-v2">
                                    <span>{getSourceIcon(id)}</span>
                                    <span className="diff-record-id">{id}</span>
                                    <span className="source-badge-v2">{getSourceLabel(id)}</span>
                                    {record && (
                                      <span className="diff-record-context">{formatRecordContext(id)}</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                          {hasMore && (
                            <button 
                              className="show-more-btn"
                              onClick={() => setExpandedRecords(prev => ({
                                ...prev,
                                [`whatchanged-${event.log_id}`]: !prev[`whatchanged-${event.log_id}`]
                              }))}
                            >
                              {isWhatChangedExpanded ? (
                                <>Show less</>
                              ) : (
                                <>...and {newIds.length - MAX_VISIBLE} more records</>
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    <div className="comparison-summary">
                      <div className="comparison-box-v2 before">
                        <div className="comparison-label-v2">Before</div>
                        <div className="comparison-count-v2">{previousIds.length} records</div>
                      </div>
                      <div className="comparison-arrow-v2">→</div>
                      <div className="comparison-box-v2 after">
                        <div className="comparison-label-v2">After</div>
                        <div className="comparison-count-v2">{currentIds.length} records</div>
                      </div>
                    </div>

                    <button className="records-toggle-v2" onClick={() => toggleRecords(event.log_id)}>
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      {isExpanded ? 'Hide' : 'Show'} all {currentIds.length} records
                    </button>
                    {isExpanded && (
                      <div className="records-list-v2">
                        {currentIds.map(id => (
                          <span key={id} className={`record-chip-v2 ${newIds.includes(id) ? 'new' : ''}`}>
                            <span className="chip-icon">{getSourceIcon(id)}</span>
                            {id}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {event.event_type === 'MEMBERS_ADDED' && (
                  <div className="event-body-v2">
                    <p className="event-summary-v2">
                      {removedIds.length > 0 && newIds.length === 0 ? (
                        <><strong>{removedIds.length} record{removedIds.length !== 1 ? 's' : ''}</strong> removed from cluster</>
                      ) : removedIds.length > 0 && newIds.length > 0 ? (
                        <><strong>{newIds.length} record{newIds.length !== 1 ? 's' : ''}</strong> added, <strong>{removedIds.length}</strong> removed</>
                      ) : (
                        <><strong>{newIds.length} new {config.source1Label.toLowerCase()} record{newIds.length !== 1 ? 's' : ''}</strong> added to cluster</>
                      )}
                    </p>
                    {removedIds.length > 0 && (
                      <div className="diff-section-v2">
                        <div className="diff-title-v2">Records removed</div>
                        {removedIds.map(id => (
                          <div key={id} className="diff-removed-v2">
                            <span className="diff-icon-v2"><Minus size={16} /></span>
                            <div className="diff-content-v2">
                              <div className="diff-record-v2">
                                <span>{getSourceIcon(id)}</span>
                                <span className="diff-record-id">{id}</span>
                                <span className="source-badge-v2">{getSourceLabel(id)}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {newIds.length > 0 && (
                      <div className="diff-section-v2">
                        <div className="diff-title-v2">Records added</div>
                        {newIds.map(id => (
                          <div key={id} className="diff-added-v2">
                            <span className="diff-icon-v2"><Plus size={16} /></span>
                            <div className="diff-content-v2">
                              <div className="diff-record-v2">
                                <span>{getSourceIcon(id)}</span>
                                <span className="diff-record-id">{id}</span>
                                <span className="source-badge-v2">{getSourceLabel(id)}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <button className="records-toggle-v2" onClick={() => toggleRecords(event.log_id)}>
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      {isExpanded ? 'Hide' : 'Show'} {currentIds.length} total records
                    </button>
                    {isExpanded && (
                      <div className="records-list-v2">
                        {currentIds.map(id => (
                          <span key={id} className={`record-chip-v2 ${newIds.includes(id) ? 'new' : ''}`}>
                            <span className="chip-icon">{getSourceIcon(id)}</span>
                            {id}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {event.event_type === 'UPDATED' && (
                  <div className="event-body-v2">
                    <p className="event-summary-v2">Cluster updated</p>
                    {newIds.length > 0 && (
                      <div className="diff-section-v2">
                        <div className="diff-title-v2">Records added</div>
                        {newIds.map(id => (
                          <div key={id} className="diff-added-v2">
                            <span className="diff-icon-v2"><Plus size={16} /></span>
                            <div className="diff-content-v2">
                              <div className="diff-record-v2">
                                <span>{getSourceIcon(id)}</span>
                                <span className="diff-record-id">{id}</span>
                                <span className="source-badge-v2">{getSourceLabel(id)}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <button className="records-toggle-v2" onClick={() => toggleRecords(event.log_id)}>
                      {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      {isExpanded ? 'Hide' : 'Show'} {currentIds.length} records
                    </button>
                    {isExpanded && (
                      <div className="records-list-v2">
                        {currentIds.map(id => (
                          <span key={id} className={`record-chip-v2 ${newIds.includes(id) ? 'new' : ''}`}>
                            <span className="chip-icon">{getSourceIcon(id)}</span>
                            {id}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {lineageData.merged_clusters.length > 0 && (
        <div className="merged-clusters-section">
          <h4>Absorbed Clusters History</h4>
          <p className="section-note">These clusters were merged into the current cluster:</p>
          {lineageData.merged_clusters.map((event) => {
            const recordIds = getRecordIds(event.source_record_ids);
            return (
              <div key={event.log_id} className="absorbed-cluster">
                <div className="absorbed-header">
                  <code>{event.cluster_id}</code>
                  <span className={`event-type type-${event.event_type.toLowerCase()}`}>{event.event_type}</span>
                  <span className="event-time">{event.created_at ? new Date(event.created_at).toLocaleString() : '-'}</span>
                </div>
                <div className="records-list-v2" style={{ marginTop: 8 }}>
                  {recordIds.map(id => (
                    <span key={id} className="record-chip-v2">
                      <span className="chip-icon">{getSourceIcon(id)}</span>
                      {id}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function GlossaryModal({ show, onClose }: { show: boolean; onClose: () => void }) {
  const { data: rules, isLoading } = useQuery({
    queryKey: ['matching-rules'],
    queryFn: api.fetchMatchingRules,
    enabled: show,
  });

  if (!show) return null;

  const getMatchTypeClass = (matchType: string) => {
    const type = matchType.toLowerCase();
    if (type === 'deterministic') return 'deterministic';
    if (type === 'household') return 'household';
    return 'fuzzy';
  };

  const formatMatchType = (matchType: string) => {
    return matchType.split('_').map(w => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
  };

  const formatScore = (score: number | null, matchType: string) => {
    if (score === null || score === undefined) {
      return matchType.includes('SPELLING') ? '85-99%' : '-';
    }
    return `${Math.round(score * 100)}%`;
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal glossary-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Matching Rules Glossary</h2>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {isLoading ? (
            <div className="loading"><div className="spinner"></div>Loading rules...</div>
          ) : (
            <table className="glossary-table">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Type</th>
                  <th>Score</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {rules?.map(rule => (
                  <tr key={rule.rule_id}>
                    <td className="rule-code">{rule.rule_id}</td>
                    <td><span className={`type-badge ${getMatchTypeClass(rule.match_type)}`}>{formatMatchType(rule.match_type)}</span></td>
                    <td>{formatScore(rule.base_score, rule.match_type)}</td>
                    <td>{rule.rule_description || rule.rule_name}</td>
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

function Dashboard({ onNavigateToReview, onSelectTraveler, onNavigateToSegments }: { onNavigateToReview: () => void; onSelectTraveler: (id: string) => void; onNavigateToSegments: () => void }) {
  const { data: stats } = useQuery({ 
    queryKey: ['stats'], 
    queryFn: api.fetchStats,
    refetchInterval: 30000,
  });
  
  const { data: aiStats } = useQuery({
    queryKey: ['ai-review-stats'],
    queryFn: api.fetchAIReviewStats,
    refetchInterval: 30000,
  });
  
  return (
    <>
      <DemoStories 
        onSelectTraveler={onSelectTraveler}
        onNavigateToSegments={onNavigateToSegments}
      />
      <div className="dashboard-stats">
      <div className="stat-card">
        <Users size={24} />
        <div className="stat-value">{stats?.total_travelers ?? '-'}</div>
        <div className="stat-label">{config.entityNamePlural}</div>
      </div>
      <div className="stat-card">
        {(import.meta.env.VITE_INDUSTRY || 'TRAVEL') === 'ME' ? <Film size={24} /> : <Plane size={24} />}
        <div className="stat-value">{stats?.total_bookings ?? '-'}</div>
        <div className="stat-label">{config.source1Label}s</div>
      </div>
      <div className="stat-card">
        <Award size={24} />
        <div className="stat-value">{stats?.total_loyalty_members ?? '-'}</div>
        <div className="stat-label">{config.source2Label} Members</div>
      </div>
      <div className="stat-card warning clickable" onClick={onNavigateToReview}>
        <AlertTriangle size={24} />
        <div className="stat-value">{aiStats?.review ?? '-'}</div>
        <div className="stat-label">Pending Reviews</div>
      </div>
    </div>
    </>
  );
}

function TravelerList({ onSelect, sort, limit }: { onSelect: (id: string) => void; sort?: string; limit?: number }) {
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['travelers', search, sort, limit],
    queryFn: () => api.fetchTravelers(search || undefined, sort, limit),
    refetchInterval: 30000,
  });

  const { data: dtRefresh } = useQuery({
    queryKey: ['dt-refresh'],
    queryFn: api.fetchDTRefresh,
    refetchInterval: 30000,
  });

  const formatRefreshTime = (isoString: string | null | undefined) => {
    if (!isoString) return null;
    const date = new Date(isoString);
    return date.toLocaleString();
  };

  return (
    <div className="traveler-list">
      <div className="search-header">
        <div className="search-box">
          <Search size={18} />
          <input
            type="text"
            placeholder={config.searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="search-meta">
          {data && (
            <div className="profile-count">
              Showing {data.showing} of {data.total} profiles
            </div>
          )}
          {dtRefresh?.data_timestamp && (
            <div className="dt-refresh-time">
              <Clock size={14} /> Last refresh: {formatRefreshTime(dtRefresh.data_timestamp)}
            </div>
          )}
        </div>
      </div>
      {isLoading ? (
        <div className="loading"><div className="spinner"></div>Loading...</div>
      ) : (
        <div className="traveler-grid">
          {data?.travelers.map((t) => (
            <div key={t.traveler_id} className="traveler-card" onClick={() => onSelect(t.traveler_id)}>
              <div className="traveler-avatar">{t.full_name?.charAt(0) || '?'}</div>
              <div className="traveler-info">
                <div className="traveler-name">
                  {t.full_name || 'Unknown'}
                  <button 
                    className="copy-btn-inline" 
                    onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(t.traveler_id); }}
                    title="Copy Traveler ID"
                  >
                    <Copy size={12} />
                  </button>
                </div>
                <div className="traveler-email">{t.primary_email || '-'}</div>
                <div className="traveler-meta">
                  {t.loyalty_tier ? (
                    <span className={`tier tier-${t.loyalty_tier.toLowerCase()}`}>{t.loyalty_tier}</span>
                  ) : (
                    <span className="tier tier-none">Non-member</span>
                  )}
                  {t.primary_phone && <span className="phone">{t.primary_phone}</span>}
                </div>
              </div>

            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TravelerDetail({ travelerId, onBack }: { travelerId: string; onBack: () => void }) {
  const isME = (import.meta.env.VITE_INDUSTRY || 'TRAVEL') === 'ME';
  const [activeDetailTab, setActiveDetailTab] = useState<'profile' | 'loyalty' | 'booking' | 'baggage' | 'timeline' | 'web' | 'idr' | 'lineage'>('profile');
  const [showGlossary, setShowGlossary] = useState(false);
  const [showPromptDetails, setShowPromptDetails] = useState(false);
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [bookingFilter, setBookingFilter] = useState<'all' | 'past' | 'upcoming'>('upcoming');
  const { data, isLoading } = useQuery<api.TravelerDetail | api.SubscriberDetail>({
    queryKey: [isME ? 'subscriber' : 'traveler', travelerId],
    queryFn: () => isME ? api.fetchSubscriber(travelerId) : api.fetchTraveler(travelerId),
  });
  
  const { data: idrExplanation, isLoading: idrLoading } = useQuery({
    queryKey: ['idr-explanation', travelerId],
    queryFn: () => api.fetchIDRExplanation(travelerId),
    enabled: activeDetailTab === 'idr',
  });

  const { data: lineageData, isLoading: lineageLoading } = useQuery({
    queryKey: ['lineage', travelerId],
    queryFn: () => api.fetchTravelerLineage(travelerId),
    enabled: activeDetailTab === 'lineage',
  });

  const { data: aiSummary, isLoading: summaryLoading } = useQuery({
    queryKey: ['ai-summary', travelerId],
    queryFn: () => api.fetchTravelerAISummary(travelerId, import.meta.env.VITE_INDUSTRY || 'TRAVEL'),
  });

  const { data: bookingDetail, isLoading: bookingDetailLoading } = useQuery<api.EngagementDetail | api.BookingDetail>({
    queryKey: [isME ? 'engagement-detail' : 'booking-detail', selectedBookingId],
    queryFn: () => isME ? api.fetchEngagementDetail(selectedBookingId!) : api.fetchBookingDetail(selectedBookingId!),
    enabled: !!selectedBookingId,
  });

  if (isLoading) return <div className="loading"><div className="spinner"></div>Loading...</div>;
  if (!data) return <div className="error">Traveler not found</div>;

  const { profile, identifiers, household_members } = data as api.TravelerDetail & api.SubscriberDetail;
  const bookings: api.BookingRecord[] = 'bookings' in data ? (data as api.TravelerDetail).bookings : [];
  const engagements: api.EngagementRecord[] = 'engagements' in data ? (data as api.SubscriberDetail).engagements : [];

  return (
    <div className="traveler-detail">
      <button className="back-btn" onClick={onBack}>← Back to List</button>
      
      <div className="profile-header">
        <div className="profile-avatar">{profile.full_name?.charAt(0) || '?'}</div>
        <div className="profile-title">
          <h2>{profile.full_name}</h2>
          <div className="profile-subtitle">
            {profile.loyalty_tier ? (
              <span className={`tier tier-${profile.loyalty_tier.toLowerCase()}`}>{profile.loyalty_tier}</span>
            ) : (
              <span className="tier tier-none">Non-member</span>
            )}
            <span className="traveler-id">
              ID: {profile.traveler_id}
              <button 
                className="copy-btn" 
                onClick={() => navigator.clipboard.writeText(profile.traveler_id)}
                title="Copy Traveler ID"
              >
                <Copy size={14} />
              </button>
            </span>
          </div>
        </div>
      </div>

      <div className="ai-summary-section">
        <h3><Info size={18} /> AI Generated Summary</h3>
        {summaryLoading ? (
          <p className="ai-summary-text loading-text">
            <span className="spinner-inline"></span> Generating summary...
          </p>
        ) : (
          <>
            <p className="ai-summary-text">{aiSummary?.summary || 'Summary unavailable'}</p>
            {aiSummary?.prompt && (
              <>
                <button className="view-details-link" onClick={() => setShowPromptDetails(!showPromptDetails)}>
                  {showPromptDetails ? '▼ Hide details' : '▶ View details'}
                </button>
                {showPromptDetails && (
                  <div className="prompt-details">
                    <div className="prompt-section">
                      <label>Prompt sent to Claude:</label>
                      <pre>{aiSummary.prompt}</pre>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      <div className="detail-tabs">
        <button className={activeDetailTab === 'profile' ? 'active' : ''} onClick={() => setActiveDetailTab('profile')}>
          <User size={16} /> Profile
        </button>
        <button className={activeDetailTab === 'loyalty' ? 'active' : ''} onClick={() => setActiveDetailTab('loyalty')}>
          <Award size={16} /> {config.source2Label}
        </button>
        <button className={activeDetailTab === 'booking' ? 'active' : ''} onClick={() => setActiveDetailTab('booking')}>
          {isME ? <Film size={16} /> : <Plane size={16} />} {config.source1Label}
        </button>
        <button className={activeDetailTab === 'timeline' ? 'active' : ''} onClick={() => setActiveDetailTab('timeline')}>
          <Clock size={16} /> Timeline View
        </button>
        <button className={activeDetailTab === 'web' ? 'active' : ''} onClick={() => setActiveDetailTab('web')}>
          <Globe size={16} /> Web Activity
        </button>
        <button className={activeDetailTab === 'idr' ? 'active' : ''} onClick={() => setActiveDetailTab('idr')}>
          <GitMerge size={16} /> IDR Explanation
        </button>
        <button className={activeDetailTab === 'lineage' ? 'active' : ''} onClick={() => setActiveDetailTab('lineage')}>
          <History size={16} /> Resolution History
        </button>
      </div>

      {activeDetailTab === 'profile' && (
        <div className="profile-sections">
          <div className="section">
            <h3><User size={18} /> Personal Information</h3>
            <div className="info-grid">
              <div><label>Date of Birth</label><span>{profile.date_of_birth || '-'}</span></div>
              <div><label>Gender</label><span>{profile.gender || '-'}</span></div>
              <div><label>Nationality</label><span>{profile.nationality || '-'}</span></div>
            </div>
          </div>

          <div className="section">
            <h3><Mail size={18} /> Contact Information</h3>
            <div className="info-grid">
              <ContactField 
                label="Email" 
                identifiers={identifiers.filter((id: api.IdentifierMapping) => id.identifier_type === 'EMAIL')}
              />
              <ContactField 
                label="Phone" 
                identifiers={identifiers.filter((id: api.IdentifierMapping) => id.identifier_type === 'PHONE')}
              />
              <div><label>Location</label><span>{[profile.address_city, profile.address_state, profile.address_country].filter(Boolean).join(', ') || '-'}</span></div>
            </div>
          </div>

          {(profile.preferred_airport || profile.communication_pref) && (
            <div className="section">
              <h3>{isME ? <Film size={18} /> : <Plane size={18} />} {config.preferencesLabel}</h3>
              <div className="info-grid">
                {profile.preferred_airport && <div><label>{config.fields.preferredAirport}</label><span>{profile.preferred_airport}</span></div>}
                {profile.communication_pref && <div><label>Communication</label><span>{profile.communication_pref}</span></div>}
              </div>
            </div>
          )}

          {household_members.length > 0 && (
            <div className="section">
              <h3><Users size={18} /> Household Members</h3>
              <div className="household-list">
                {household_members.map((m: api.HouseholdMember) => (
                  <div key={m.traveler_id} className="household-member">
                    <span>{m.full_name}</span>
                    <span className="relationship">{m.relationship_type}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeDetailTab === 'loyalty' && (
        <div className="profile-sections">
          {profile.primary_loyalty_id ? (
            <div className="section">
              <h3><Award size={18} /> {config.source2Label} Program</h3>
              <div className="info-grid">
                <div><label>{config.fields.loyaltyId}</label><span className="mono">{profile.primary_loyalty_id}</span></div>
                <div><label>Tier</label><span className={profile.loyalty_tier ? `tier tier-${profile.loyalty_tier.toLowerCase()}` : ''}>{profile.loyalty_tier || '-'}</span></div>
                <div><label>{config.fields.lifetimeMiles}</label><span>{profile.lifetime_miles?.toLocaleString() || '-'}</span></div>
                <div><label>Member Since</label><span>-</span></div>
              </div>
            </div>
          ) : (
            <div className="empty-state-info">
              <Info size={16} />
              <span>This {config.entityName.toLowerCase()} is not enrolled in the {config.source2Label.toLowerCase()} program.</span>
            </div>
          )}
        </div>
      )}

      {activeDetailTab === 'booking' && (
        <div className="profile-sections booking-section-with-panel">
          <div className={`section booking-list-section ${selectedBookingId ? 'panel-open' : ''}`}>
            <div className="section-header-with-filter">
              <h3>{isME ? <Film size={18} /> : <Plane size={18} />} {config.source1Label}s</h3>
              {!isME && (
              <div className="booking-filter-buttons">
                <button 
                  className={`filter-btn ${bookingFilter === 'upcoming' ? 'active' : ''}`}
                  onClick={() => setBookingFilter('upcoming')}
                >
                  Upcoming
                </button>
                <button 
                  className={`filter-btn ${bookingFilter === 'past' ? 'active' : ''}`}
                  onClick={() => setBookingFilter('past')}
                >
                  Past
                </button>
                <button 
                  className={`filter-btn ${bookingFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setBookingFilter('all')}
                >
                  All
                </button>
              </div>
              )}
            </div>
            <p className="section-hint">Click a row to view details</p>
            {isME ? (
              engagements.length > 0 ? (
              <DataTable
                columns={[
                  { name: config.fields.pnr, selector: row => row.content_id || '-', sortable: true, width: '110px', grow: 0 },
                  { name: 'Title', selector: row => row.title || '-', sortable: true, minWidth: '180px', grow: 1 },
                  { name: config.fields.route, selector: row => row.genre || '-', sortable: true, width: '120px', grow: 0 },
                  { name: config.fields.cabinClass, selector: row => row.content_tier || '-', sortable: true, width: '110px', grow: 0 },
                  { 
                    name: config.fields.bookingStatus, 
                    selector: row => row.engagement_status || '-',
                    sortable: true,
                    cell: row => <span className={`status-badge status-${row.engagement_status?.toLowerCase()}`}>{row.engagement_status || '-'}</span>,
                    width: '115px',
                    grow: 0
                  },
                  { name: config.fields.channel, selector: row => row.platform || '-', sortable: true, width: '100px', grow: 0 },
                  { name: 'Revenue', selector: row => row.revenue || 0, sortable: true, cell: row => row.revenue ? `$${row.revenue.toFixed(2)}` : '-', width: '90px', grow: 0 },
                ] as TableColumn<api.EngagementRecord>[]}
                data={engagements}
                pagination
                paginationPerPage={10}
                paginationRowsPerPageOptions={[5, 10, 20, 50]}
                defaultSortFieldId={1}
                striped
                highlightOnHover
                pointerOnHover
                dense
                onRowClicked={(row) => setSelectedBookingId(row.engagement_id)}
                conditionalRowStyles={[
                  {
                    when: row => row.engagement_id === selectedBookingId,
                    style: { backgroundColor: 'var(--primary-50)', borderLeft: '3px solid var(--primary-500)' },
                  },
                ]}
                customStyles={{
                  table: { style: { width: '100%' } },
                  tableWrapper: { style: { padding: '0', minHeight: '400px' } },
                  headCells: { style: { fontWeight: '600', fontSize: '12px', color: 'var(--gray-600)', backgroundColor: 'var(--gray-50)', paddingLeft: '8px', paddingRight: '8px' } },
                  cells: { style: { fontSize: '13px', paddingLeft: '8px', paddingRight: '8px' } },
                  pagination: { style: { fontSize: '13px' } },
                }}
                noDataComponent={
                  <div className="empty-state-info">
                    <Info size={16} />
                    <span>No {config.source1Label.toLowerCase()} information available.</span>
                  </div>
                }
              />
              ) : <p className="empty-state">No {config.source1Label.toLowerCase()}s found</p>
            ) : (
              bookings.length > 0 ? (
              <DataTable
                columns={[
                  { name: config.fields.pnr, selector: row => row.pnr, sortable: true, width: '100px', grow: 0 },
                  { name: config.fields.route, selector: row => row.origin && row.destination ? `${row.origin} → ${row.destination}` : '-', sortable: true, width: '140px', grow: 0 },
                  { 
                    name: config.fields.departure, 
                    selector: row => row.sched_departure || '',
                    sortable: true,
                    cell: row => (
                      <div className="time-cell-content">
                        <div className="time-row"><span className="time-label">Sched</span><span className="time-value">{row.sched_departure ? new Date(row.sched_departure).toLocaleString() : '-'}</span></div>
                        <div className="time-row"><span className="time-label actual">Actual</span><span className={`time-value ${row.actual_departure && row.sched_departure && new Date(row.actual_departure) > new Date(row.sched_departure) ? 'delayed' : ''}`}>{row.actual_departure ? new Date(row.actual_departure).toLocaleString() : '-'}</span></div>
                      </div>
                    ),
                    minWidth: '220px',
                    grow: 1
                  },
                  { 
                    name: config.fields.arrival, 
                    selector: row => row.sched_arrival || '',
                    sortable: true,
                    cell: row => (
                      <div className="time-cell-content">
                        <div className="time-row"><span className="time-label">Sched</span><span className="time-value">{row.sched_arrival ? new Date(row.sched_arrival).toLocaleString() : '-'}</span></div>
                        <div className="time-row"><span className="time-label actual">Actual</span><span className={`time-value ${row.actual_arrival && row.sched_arrival && new Date(row.actual_arrival) > new Date(row.sched_arrival) ? 'delayed' : ''}`}>{row.actual_arrival ? new Date(row.actual_arrival).toLocaleString() : '-'}</span></div>
                      </div>
                    ),
                    minWidth: '210px',
                    grow: 1
                  },
                  { 
                    name: config.fields.bookingStatus, 
                    selector: row => row.booking_status || '-',
                    sortable: true,
                    cell: row => <span className={`status-badge status-${row.booking_status?.toLowerCase()}`}>{row.booking_status || '-'}</span>,
                    width: '115px',
                    grow: 0
                  },
                  { name: config.fields.cabinClass, selector: row => row.cabin_class || '-', sortable: true, width: '90px', grow: 0 },
                  { name: 'Amount', selector: row => row.total_amount || 0, sortable: true, cell: row => row.total_amount ? `$${row.total_amount.toFixed(2)}` : '-', width: '90px', grow: 0 },
                ] as TableColumn<api.BookingRecord>[]}
                data={bookings.filter((booking: api.BookingRecord) => {
                  if (bookingFilter === 'all') return true;
                  const departureDate = booking.sched_departure ? new Date(booking.sched_departure) : null;
                  if (!departureDate) return bookingFilter === 'past';
                  const now = new Date();
                  return bookingFilter === 'upcoming' ? departureDate >= now : departureDate < now;
                })}
                pagination
                paginationPerPage={10}
                paginationRowsPerPageOptions={[5, 10, 20, 50]}
                defaultSortFieldId={1}
                striped
                highlightOnHover
                pointerOnHover
                dense
                onRowClicked={(row) => setSelectedBookingId(row.booking_id)}
                conditionalRowStyles={[
                  {
                    when: row => row.booking_id === selectedBookingId,
                    style: { backgroundColor: 'var(--primary-50)', borderLeft: '3px solid var(--primary-500)' },
                  },
                ]}
                customStyles={{
                  table: { style: { width: '100%' } },
                  tableWrapper: { style: { padding: '0', minHeight: '400px' } },
                  headCells: { style: { fontWeight: '600', fontSize: '12px', color: 'var(--gray-600)', backgroundColor: 'var(--gray-50)', paddingLeft: '8px', paddingRight: '8px' } },
                  cells: { style: { fontSize: '13px', paddingLeft: '8px', paddingRight: '8px' } },
                  pagination: { style: { fontSize: '13px' } },
                }}
                noDataComponent={
                  <div className="empty-state-info">
                    <Info size={16} />
                    <span>No {config.source1Label.toLowerCase()} information available for the selected filter.</span>
                  </div>
                }
              />
            ) : <p className="empty-state">No {config.source1Label.toLowerCase()}s found</p>
            )}
          </div>
          
          {selectedBookingId && (
            <>
              <div className="panel-backdrop" onClick={() => setSelectedBookingId(null)} />
              <div className="booking-detail-panel">
                <div className="panel-header">
                  <h3>{config.source1Label} Details</h3>
                  <button className="close-panel-btn" onClick={() => setSelectedBookingId(null)}><X size={18} /></button>
                </div>
                {bookingDetailLoading ? (
                  <div className="panel-loading"><div className="spinner"></div>Loading...</div>
                ) : bookingDetail ? (
                  <div className="panel-content">
                    {isME && bookingDetail && 'viewer_name' in (bookingDetail as object) ? (
                      <>
                        <div className="detail-section">
                          <h4><User size={16} /> Viewer Info</h4>
                          <div className="detail-grid">
                            <div><label>Engagement ID</label><span className="mono">{(bookingDetail as api.EngagementDetail).engagement_id}</span></div>
                            <div><label>Name</label><span>{(bookingDetail as api.EngagementDetail).viewer_first_name && (bookingDetail as api.EngagementDetail).viewer_last_name ? `${(bookingDetail as api.EngagementDetail).viewer_first_name} ${(bookingDetail as api.EngagementDetail).viewer_last_name}` : (bookingDetail as api.EngagementDetail).viewer_name || '-'}</span></div>
                            <div><label>Date of Birth</label><span>{(bookingDetail as api.EngagementDetail).viewer_dob || '-'}</span></div>
                            <div><label>Email</label><span>{(bookingDetail as api.EngagementDetail).viewer_email || '-'}</span></div>
                            <div><label>Phone</label><span>{(bookingDetail as api.EngagementDetail).viewer_phone || '-'}</span></div>
                            <div><label>{config.fields.loyaltyId}</label><span className="mono">{(bookingDetail as api.EngagementDetail).account_id || <span className="empty-value">Not captured</span>}</span></div>
                          </div>
                        </div>

                        <div className="detail-section">
                          <h4><Film size={16} /> Content Info</h4>
                          <div className="detail-grid">
                            <div><label>{config.fields.pnr}</label><span className="pnr-value">{(bookingDetail as api.EngagementDetail).content_id}</span></div>
                            <div><label>Title</label><span>{(bookingDetail as api.EngagementDetail).title || '-'}</span></div>
                            <div><label>{config.fields.route}</label><span>{(bookingDetail as api.EngagementDetail).genre || '-'}</span></div>
                            <div><label>Content Type</label><span>{(bookingDetail as api.EngagementDetail).content_type || '-'}</span></div>
                            <div><label>Rating</label><span>{(bookingDetail as api.EngagementDetail).rating || '-'}</span></div>
                            <div><label>{config.fields.cabinClass}</label><span>{(bookingDetail as api.EngagementDetail).content_tier || '-'}</span></div>
                            <div><label>Status</label><span className={`status-badge status-${(bookingDetail as api.EngagementDetail).engagement_status?.toLowerCase()}`}>{(bookingDetail as api.EngagementDetail).engagement_status || '-'}</span></div>
                            <div><label>{config.fields.channel}</label><span>{(bookingDetail as api.EngagementDetail).platform || '-'}</span></div>
                            <div><label>Duration</label><span>{(bookingDetail as api.EngagementDetail).duration_minutes ? `${(bookingDetail as api.EngagementDetail).duration_minutes} min` : '-'}</span></div>
                            <div><label>Device ID</label><span className="mono">{(bookingDetail as api.EngagementDetail).device_id || '-'}</span></div>
                          </div>
                        </div>

                        <div className="detail-section">
                          <h4><CreditCard size={16} /> Payment</h4>
                          <div className="detail-grid">
                            <div><label>Revenue</label><span className="amount">{(bookingDetail as api.EngagementDetail).revenue ? `$${(bookingDetail as api.EngagementDetail).revenue!.toFixed(2)}` : '-'}</span></div>
                            <div><label>Currency</label><span>{(bookingDetail as api.EngagementDetail).currency || '-'}</span></div>
                            <div><label>Method</label><span>{(bookingDetail as api.EngagementDetail).payment_method || '-'}</span></div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                    <div className="detail-section">
                      <h4><User size={16} /> {config.fields.passengerInfo}</h4>
                      <div className="detail-grid">
                        <div><label>Booking ID</label><span className="mono">{(bookingDetail as api.BookingDetail).booking_id}</span></div>
                        <div><label>Name</label><span>{(bookingDetail as api.BookingDetail).passenger_first_name && (bookingDetail as api.BookingDetail).passenger_last_name ? `${(bookingDetail as api.BookingDetail).passenger_first_name} ${(bookingDetail as api.BookingDetail).passenger_last_name}` : (bookingDetail as api.BookingDetail).passenger_name || '-'}</span></div>
                        <div><label>Date of Birth</label><span>{(bookingDetail as api.BookingDetail).passenger_dob || '-'}</span></div>
                        <div><label>Email</label><span>{(bookingDetail as api.BookingDetail).booking_email || '-'}</span></div>
                        <div><label>Phone</label><span>{(bookingDetail as api.BookingDetail).booking_phone || '-'}</span></div>
                        <div><label>{config.fields.loyaltyId}</label><span className="mono">{(bookingDetail as api.BookingDetail).loyalty_id || <span className="empty-value">Not captured</span>}</span></div>
                      </div>
                    </div>
                    
                    <div className="detail-section">
                      <h4><Plane size={16} /> {config.fields.flightInfo}</h4>
                      <div className="detail-grid">
                        <div><label>{config.fields.pnr}</label><span className="pnr-value">{(bookingDetail as api.BookingDetail).pnr}</span></div>
                        <div><label>{config.fields.flight}</label><span>{(bookingDetail as api.BookingDetail).flight_id || '-'}</span></div>
                        <div><label>{config.fields.route}</label><span>{(bookingDetail as api.BookingDetail).origin && (bookingDetail as api.BookingDetail).destination ? `${(bookingDetail as api.BookingDetail).origin} → ${(bookingDetail as api.BookingDetail).destination}` : '-'}</span></div>
                        <div><label>{config.fields.cabinClass}</label><span>{(bookingDetail as api.BookingDetail).cabin_class || '-'} {(bookingDetail as api.BookingDetail).fare_class ? `(${(bookingDetail as api.BookingDetail).fare_class})` : ''}</span></div>
                        <div><label>{config.fields.seat}</label><span>{(bookingDetail as api.BookingDetail).seat_number || '-'}</span></div>
                        <div><label>Status</label><span className={`status-badge status-${(bookingDetail as api.BookingDetail).booking_status?.toLowerCase()}`}>{(bookingDetail as api.BookingDetail).booking_status || '-'}</span></div>
                        <div><label>{config.fields.checkin}</label><span className={`status-badge status-${(bookingDetail as api.BookingDetail).checkin_status?.toLowerCase()}`}>{(bookingDetail as api.BookingDetail).checkin_status || '-'}</span></div>
                        <div><label>{config.fields.channel}</label><span>{(bookingDetail as api.BookingDetail).booking_channel || '-'}</span></div>
                      </div>
                    </div>
                    
                    <div className="detail-section">
                      <h4><CreditCard size={16} /> Payment</h4>
                      <div className="detail-grid">
                        <div><label>Total</label><span className="amount">{(bookingDetail as api.BookingDetail).total_amount ? `$${(bookingDetail as api.BookingDetail).total_amount!.toFixed(2)}` : '-'}</span></div>
                        <div><label>Base Fare</label><span>{(bookingDetail as api.BookingDetail).base_fare ? `$${(bookingDetail as api.BookingDetail).base_fare!.toFixed(2)}` : '-'}</span></div>
                        <div><label>Taxes & Fees</label><span>{(bookingDetail as api.BookingDetail).taxes_fees ? `$${(bookingDetail as api.BookingDetail).taxes_fees!.toFixed(2)}` : '-'}</span></div>
                        <div><label>Method</label><span>{(bookingDetail as api.BookingDetail).payment_method || '-'}</span></div>
                      </div>
                    </div>
                    
                    <div className="detail-section">
                      <h4><Luggage size={16} /> {config.fields.baggage} ({(bookingDetail as api.BookingDetail).baggage.length})</h4>
                      {(bookingDetail as api.BookingDetail).baggage.length > 0 ? (
                        <div className="sub-items">
                          {(bookingDetail as api.BookingDetail).baggage.map(bag => (
                            <div key={bag.baggage_id} className="sub-item">
                              <div className="sub-item-header">
                                <span className="tag-number">{bag.tag_number}</span>
                                <span className={`status-badge status-${bag.status?.toLowerCase().replace(' ', '-')}`}>{bag.status}</span>
                              </div>
                              <div className="sub-item-details">
                                <span>{bag.bag_type}</span>
                                <span>{bag.weight_kg ? `${bag.weight_kg} kg` : '-'}</span>
                                <span><MapPin size={12} /> {bag.last_scan_location}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : <p className="empty-hint">No {config.fields.baggage.toLowerCase()} records</p>}
                    </div>
                    
                    <div className="detail-section">
                      <h4><ShoppingBag size={16} /> {config.fields.ancillaryPurchases} ({(bookingDetail as api.BookingDetail).ancillary_purchases.length})</h4>
                      {(bookingDetail as api.BookingDetail).ancillary_purchases.length > 0 ? (
                        <div className="sub-items">
                          {(bookingDetail as api.BookingDetail).ancillary_purchases.map(purchase => (
                            <div key={purchase.purchase_id} className="sub-item">
                              <div className="sub-item-header">
                                <span className="purchase-type">{purchase.ancillary_type}</span>
                                <span className="purchase-amount">${purchase.amount?.toFixed(2)}</span>
                              </div>
                              <div className="sub-item-details">
                                <span>{purchase.ancillary_desc}</span>
                                <span>{purchase.purchased_at ? new Date(purchase.purchased_at).toLocaleDateString() : '-'}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : <p className="empty-hint">No {config.fields.ancillaryPurchases.toLowerCase()}</p>}
                    </div>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      )}

      {activeDetailTab === 'timeline' && (
        <div className="profile-sections">
          <div className="section">
            <h3><Clock size={18} /> Timeline View</h3>
            <p className="empty-state">Timeline view coming soon</p>
          </div>
        </div>
      )}

      {activeDetailTab === 'web' && (
        <div className="profile-sections">
          <div className="section">
            <h3><Globe size={18} /> Web Activity</h3>
            <p className="empty-state">Web activity data coming soon</p>
          </div>
        </div>
      )}

      {activeDetailTab === 'idr' && (
        <div className="idr-explanation">
          {idrLoading ? (
            <div className="loading"><div className="spinner"></div>Loading IDR explanation...</div>
          ) : idrExplanation ? (
            idrExplanation.matches.length === 0 ? (
              <div className="no-match-info">
                <Info size={24} />
                <div className="no-match-content">
                  <h3>No Match Explanation Available</h3>
                  <p>This record has not been matched with any other records in the system. It exists as a standalone profile.</p>
                </div>
              </div>
            ) : (
              <>
                <div className="idr-summary">
                  <div className="summary-card">
                    <div className="summary-value">{(idrExplanation.cluster_confidence * 100).toFixed(0)}%</div>
                    <div className="summary-label">Cluster Confidence</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{idrExplanation.total_identifiers}</div>
                    <div className="summary-label">Total Identifiers</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{idrExplanation.matches.length}</div>
                    <div className="summary-label">Match Events</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value source-systems-value">{idrExplanation.source_systems.map(s => s === 'BOOKING' ? config.source1Label : s === 'LOYALTY' ? config.source2Label : s).join(', ')}</div>
                    <div className="summary-label">Source Systems</div>
                  </div>
                </div>

                <div className="section">
                  <div className="section-header">
                    <h3><GitMerge size={18} /> Rules Applied</h3>
                    <button className="glossary-link" onClick={() => setShowGlossary(true)}>View Glossary</button>
                  </div>
                  <div className="rules-applied">
                    {idrExplanation.rules_applied.map((rule, i) => (
                      <span key={i} className="rule-badge">{rule}</span>
                    ))}
                  </div>
                </div>

                <div className="section">
                  <h3><GitMerge size={18} /> Identity Graph</h3>
                  <IDRForceGraph matches={idrExplanation.matches} sourceRecords={idrExplanation.source_records} />
                </div>

                <GlossaryModal show={showGlossary} onClose={() => setShowGlossary(false)} />
              </>
            )
          ) : (
            <p className="empty-state">No IDR explanation available</p>
          )}
        </div>
      )}

      {activeDetailTab === 'lineage' && (
        <div className="lineage-section">
          {lineageLoading ? (
            <div className="loading"><div className="spinner"></div>Loading lineage...</div>
          ) : lineageData?.cluster_id ? (
            <LineageView lineageData={lineageData} />
          ) : (
            <div className="no-match-info">
              <Info size={24} />
              <div className="no-match-content">
                <h3>No Resolution History Available</h3>
                <p>No cluster history found for this traveler.</p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DataGenerationButton() {
  const [showModal, setShowModal] = useState(false);
  const [result, setResult] = useState<api.GenerateDataResult | null>(null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: api.generateData,
    onSuccess: (data) => {
      setResult(data);
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const handleGenerate = () => {
    setResult(null);
    mutation.mutate();
  };

  return (
    <>
      <button
        className="generate-data-btn"
        onClick={() => { setResult(null); mutation.reset(); setShowModal(true); }}
        title="Generate sample data"
      >
        <Database size={14} /> Generate Data
      </button>

      {showModal && (
        <div className="modal-overlay" onClick={() => !mutation.isPending && setShowModal(false)}>
          <div className="modal-content generate-modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => !mutation.isPending && setShowModal(false)}><X size={20} /></button>
            <h2><Database size={20} /> Data Generation</h2>

            {!result && !mutation.isPending && !mutation.isError && (
              <div className="generate-confirm">
                <p>Generate sample data for the {config.entityName} use-case. New records will be inserted into BRONZE tables.</p>
                <p className="generate-note">New records will be inserted into BRONZE tables. The IDR pipeline will auto-trigger within ~1 minute via the incremental task.</p>
                <div className="generate-actions">
                  <button className="gen-cancel" onClick={() => setShowModal(false)}>Cancel</button>
                  <button className="gen-confirm" onClick={handleGenerate}>Generate</button>
                </div>
              </div>
            )}

            {mutation.isPending && (
              <div className="generate-loading">
                <Loader2 size={32} className="spinner" />
                <p>Generating data, staging CSVs, and loading into Snowflake...</p>
              </div>
            )}

            {mutation.isError && (
              <div className="generate-error">
                <AlertTriangle size={24} />
                <p>Error: {(mutation.error as Error)?.message || 'Unknown error'}</p>
                <div className="generate-actions">
                  <button className="gen-cancel" onClick={() => setShowModal(false)}>Close</button>
                  <button className="gen-confirm" onClick={handleGenerate}>Retry</button>
                </div>
              </div>
            )}

            {result && (
              <div className="generate-success">
                <CheckCircle size={32} className="text-green" />
                <h3>Data Generated Successfully</h3>
                <div className="generate-stats">
                  {Object.entries(result).filter(([k, v]) => k !== 'status' && k !== 'response' && typeof v === 'number').map(([k, v]) => (
                    <div key={k} className="gen-stat">
                      <span className="gen-label">{k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</span>
                      <span className="gen-value">{v as number}</span>
                    </div>
                  ))}
                </div>
                {result.response && Object.entries(result.response).map(([key, value]) => {
                  const label = key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
                  if (Array.isArray(value) && value.length === 0) return null;
                  if (Array.isArray(value) && typeof value[0] === 'string') {
                    return (
                      <div key={key} className="gen-ids-section">
                        <h4>{label}</h4>
                        <div className="gen-id-chips">
                          {(value as string[]).map((id) => (
                            <span key={id} className="gen-id-chip">{id}</span>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  if (Array.isArray(value) && typeof value[0] === 'object') {
                    const items = value as Record<string, unknown>[];
                    const fields = Object.keys(items[0]);
                    return (
                      <div key={key} className="gen-ids-section">
                        <h4>{label}</h4>
                        <div className="gen-doppel-list">
                          {items.map((item, idx) => (
                            <div key={idx} className="gen-doppel-row">
                              <div className="gen-doppel-detail">
                                {fields.map((f) => (
                                  <span key={f} className="gen-doppel-field">
                                    <span className="gen-field-label">{f.replace(/_/g, ' ')}: </span>
                                    <span className="gen-field-value">{String(item[f])}</span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  return null;
                })}
                <div className="generate-actions">
                  <button className="gen-confirm" onClick={() => setShowModal(false)}>Done</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function SankeyDrilldown({ drilldownType, lastRun, onClose }: { 
  drilldownType: string | null; 
  lastRun: api.IDRRunDetails | null | undefined; 
  onClose: () => void;
}) {
  const typeMap: Record<string, string> = { created: 'CREATED', updated: 'UPDATED', merged: 'MERGED' };
  const labelMap: Record<string, string> = { created: 'New Profiles', updated: 'Updated', merged: 'Merged' };
  const colorMap: Record<string, string> = { created: '#22c55e', updated: '#3b82f6', merged: '#f59e0b' };

  const { data: clusters, isLoading } = useQuery({
    queryKey: ['run-clusters', drilldownType, lastRun?.timestamp],
    queryFn: () => api.fetchRunClusters(
      typeMap[drilldownType!], 
      lastRun!.timestamp!, 
      lastRun!.processing_time_ms ?? 60000
    ),
    enabled: !!drilldownType && !!lastRun?.timestamp,
  });

  if (!drilldownType) return null;

  return (
    <div className="cluster-drilldown">
      <div className="cluster-drilldown-header">
        <span className="cluster-drilldown-badge" style={{ backgroundColor: colorMap[drilldownType] }}>
          {labelMap[drilldownType]}
        </span>
        <span className="cluster-drilldown-count">
          {isLoading ? 'Loading...' : `${clusters?.length ?? 0} cluster${clusters?.length !== 1 ? 's' : ''}`}
        </span>
        <button className="cluster-drilldown-close" onClick={onClose}><X size={14} /></button>
      </div>
      {isLoading ? (
        <div className="chart-loader" style={{ padding: '12px' }}><div className="spinner"></div></div>
      ) : clusters && clusters.length > 0 ? (
        <div className="cluster-chip-grid">
          {clusters.map((c) => (
            <div key={c.cluster_id} className="cluster-chip" style={{ borderColor: colorMap[drilldownType] }}>
              <span className="cluster-chip-id">
                {c.cluster_id}
                <Copy size={12} className="copy-icon" onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(c.cluster_id); }} />
              </span>
              {c.name && <span className="cluster-chip-name">{c.name}</span>}
              {c.traveler_id && <span className="cluster-chip-tid">{c.traveler_id}</span>}
              <span className="cluster-chip-meta">{c.source_record_count} record{c.source_record_count !== 1 ? 's' : ''}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state-info" style={{ padding: '12px' }}>No clusters found for this run</div>
      )}
    </div>
  );
}

function LastIDRRun() {
  const [showModal, setShowModal] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const [timeWindow, setTimeWindow] = useState(15);
  const [drilldownType, setDrilldownType] = useState<string | null>(null);
  
  const timeWindowOptions = [
    { value: 5, label: 'Last 5 min' },
    { value: 15, label: 'Last 15 min' },
    { value: 30, label: 'Last 30 min' },
    { value: 60, label: 'Last 1 hour' },
    { value: 180, label: 'Last 3 hours' },
    { value: 1440, label: 'Last 24 hours' },
    { value: 10080, label: 'Last 7 days' },
    { value: 20160, label: 'Last 14 days' },
    { value: 43200, label: 'Last 30 days' },
  ];
  
  const { data: stats } = useQuery({ 
    queryKey: ['stats'], 
    queryFn: api.fetchStats,
    refetchInterval: 30000,
  });

  const { data: lastRun } = useQuery({
    queryKey: ['last-idr-run'],
    queryFn: api.fetchLastIDRRun,
    refetchInterval: 10000,
  });


  const { data: history, isLoading: historyLoading } = useQuery({
    queryKey: ['idr-history', timeWindow],
    queryFn: () => api.fetchIDRHistory(50, timeWindow),
    enabled: showModal,
    refetchInterval: showModal ? 30000 : false,
  });

  const sankeyData = useMemo(() => {
    if (!history || history.length === 0) return null;
    
    const totals = history.reduce((acc, d) => ({
      inserts: acc.inserts + (d.src_inserts ?? d.created ?? 0),
      deletes: acc.deletes + (d.src_deletes ?? 0),
      profCreated: acc.profCreated + (d.prof_created ?? 0),
      profUpdated: acc.profUpdated + (d.prof_updated ?? d.updated ?? 0),
      profMerged: acc.profMerged + (d.prof_merged ?? d.merged ?? 0),
    }), { inserts: 0, deletes: 0, profCreated: 0, profUpdated: 0, profMerged: 0 });

    const totalOutcome = totals.profCreated + totals.profUpdated + totals.profMerged;
    if (totals.inserts === 0 && totals.deletes === 0) return null;

    const nodes = [
      { id: 'inserts', label: `Inserts (${totals.inserts})` },
      { id: 'deletes', label: `Deletes (${totals.deletes})` },
      { id: 'processing', label: 'Identity Resolution' },
      { id: 'created', label: `New Profiles (${totals.profCreated})` },
      { id: 'updated', label: `Updated (${totals.profUpdated})` },
      { id: 'merged', label: `Merged (${totals.profMerged})` },
    ];

    const links = [];
    if (totals.inserts > 0) {
      links.push({ source: 'inserts', target: 'processing', value: totals.inserts });
    }
    if (totals.deletes > 0) {
      links.push({ source: 'deletes', target: 'processing', value: totals.deletes });
    }
    if (totalOutcome > 0) {
      if (totals.profCreated > 0) links.push({ source: 'processing', target: 'created', value: totals.profCreated });
      if (totals.profUpdated > 0) links.push({ source: 'processing', target: 'updated', value: totals.profUpdated });
      if (totals.profMerged > 0) links.push({ source: 'processing', target: 'merged', value: totals.profMerged });
    }

    if (links.length < 2) return null;

    return { nodes, links, runCount: history.length, totals };
  }, [history]);

  const chartData = useMemo(() => {
    if (!history || history.length === 0) return null;
    
    return {
      datasets: [
        {
          label: 'Inserts',
          data: history.map(d => ({ x: new Date(d.timestamp!), y: d.src_inserts ?? d.created ?? 0 })),
          backgroundColor: 'rgba(34, 197, 94, 0.8)',
          borderColor: 'rgb(34, 197, 94)',
          borderWidth: 1,
        },
        {
          label: 'Deletes',
          data: history.map(d => ({ x: new Date(d.timestamp!), y: d.src_deletes ?? 0 })),
          backgroundColor: 'rgba(239, 68, 68, 0.8)',
          borderColor: 'rgb(239, 68, 68)',
          borderWidth: 1,
        },
        {
          label: 'Profiles Updated',
          data: history.map(d => ({ x: new Date(d.timestamp!), y: d.prof_updated ?? d.updated ?? 0 })),
          backgroundColor: 'rgba(59, 130, 246, 0.8)',
          borderColor: 'rgb(59, 130, 246)',
          borderWidth: 1,
        },
        {
          label: 'Profiles Merged',
          data: history.map(d => ({ x: new Date(d.timestamp!), y: d.prof_merged ?? d.merged ?? 0 })),
          backgroundColor: 'rgba(245, 158, 11, 0.8)',
          borderColor: 'rgb(245, 158, 11)',
          borderWidth: 1,
        },
      ],
    };
  }, [history]);

  const chartOptions = useMemo(() => {
    const now = new Date();
    const windowStart = new Date(now.getTime() - timeWindow * 60 * 1000);
    
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top' as const,
          labels: {
            usePointStyle: true,
            padding: 15,
          },
        },
        tooltip: {
          mode: 'index' as const,
          intersect: false,
          backgroundColor: 'rgba(0, 0, 0, 0.85)',
          titleFont: { size: 13 },
          bodyFont: { size: 12 },
          padding: 10,
          cornerRadius: 6,
        },
      },
      scales: {
        x: {
          type: 'time' as const,
          stacked: true,
          min: windowStart.getTime(),
          max: now.getTime(),
          time: {
            unit: timeWindow <= 30 ? 'minute' as const : timeWindow <= 180 ? 'hour' as const : timeWindow <= 1440 ? 'hour' as const : 'day' as const,
            displayFormats: {
              minute: 'h:mm a',
              hour: 'h:mm a',
              day: 'MMM d',
            },
          },
          grid: { display: false },
          ticks: {
            maxTicksLimit: timeWindow > 1440 ? 10 : 6,
          },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { stepSize: 1 },
        },
      },
    };
  }, [timeWindow]);

  const formatLastRun = (isoString: string | null | undefined) => {
    if (!isoString) return null;
    const date = new Date(isoString);
    return date.toLocaleString();
  };

  const formatDuration = (ms: number | null | undefined) => {
    if (!ms) return '-';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  if (!stats?.last_idr_run && !lastRun?.is_running) return null;

  return (
    <>
      <span 
        className="last-run-time clickable"
        onClick={() => { setTimeWindow(43200); setShowModal(true); }}
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
      >
        <Clock size={14} /> Last IDR: {lastRun?.is_running ? <span className="running-indicator">Running...</span> : formatLastRun(stats?.last_idr_run)}
        
        {showTooltip && lastRun?.is_running && (
          <div className="idr-tooltip">
            <div className="tooltip-row"><span>Status:</span><strong className="text-blue">Task Executing</strong></div>
            {lastRun.running_since && (
              <div className="tooltip-row"><span>Started:</span><strong>{formatLastRun(lastRun.running_since)}</strong></div>
            )}
            <div className="tooltip-hint">Click for history</div>
          </div>
        )}
        
        {showTooltip && !lastRun?.is_running && lastRun?.details && (
          <div className="idr-tooltip">
            <div className="tooltip-row"><span>Duration:</span><strong>{formatDuration(lastRun.processing_time_ms)}</strong></div>
            <div className="tooltip-row">
              <span>Records:</span>
              <strong>
                <span className="text-green">{lastRun.details.totals.source_records?.total_inserts ?? 0}</span>
                {' / '}
                <span className="text-red">{lastRun.details.totals.source_records?.total_deletes ?? 0}</span>
              </strong>
            </div>
            <div className="tooltip-row">
              <span>Clusters:</span>
              <strong>{lastRun.clusters?.created ?? 0} new, {lastRun.clusters?.merged ?? 0} merged</strong>
            </div>
            <div className="tooltip-hint">Click for history</div>
          </div>
        )}
      </span>

      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal-content idr-history-modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setShowModal(false)}><X size={20} /></button>
            <h2><Clock size={20} /> IDR Run History</h2>
            
            {lastRun?.details && (
              <div className="last-run-details">
                <h3>Latest Run Details <span className="last-run-timestamp">{formatLastRun(lastRun.timestamp)}</span></h3>
                <div className="idr-summary">
                  <div className="summary-card">
                    <div className="summary-value">{formatDuration(lastRun.processing_time_ms)}</div>
                    <div className="summary-label">Total Duration</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{lastRun.details.totals.source_records?.total_inserts ?? 0}</div>
                    <div className="summary-label">Records Added</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{lastRun.details.totals.source_records?.total_deletes ?? 0}</div>
                    <div className="summary-label">Records Deleted</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{lastRun.clusters?.created ?? 0}</div>
                    <div className="summary-label">Clusters Created</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{lastRun.clusters?.merged ?? 0}</div>
                    <div className="summary-label">Clusters Merged</div>
                  </div>
                  <div className="summary-card">
                    <div className="summary-value">{lastRun.clusters?.updated ?? 0}</div>
                    <div className="summary-label">Clusters Updated</div>
                  </div>
                </div>
                
                <div className="stage-breakdown">
                  <h4>Stage Breakdown</h4>
                  <div className="stage-bars">
                    <div className="stage-bar">
                      <span className="stage-name">Extract</span>
                      <div className="bar-container">
                        <div className="bar extract" style={{width: `${(lastRun.details.stages.extract.duration_ms / lastRun.processing_time_ms!) * 100}%`}}></div>
                      </div>
                      <span className="stage-time">{formatDuration(lastRun.details.stages.extract.duration_ms)}</span>
                    </div>
                    <div className="stage-bar">
                      <span className="stage-name">Match</span>
                      <div className="bar-container">
                        <div className="bar match" style={{width: `${(lastRun.details.stages.match.duration_ms / lastRun.processing_time_ms!) * 100}%`}}></div>
                      </div>
                      <span className="stage-time">{formatDuration(lastRun.details.stages.match.duration_ms)}</span>
                    </div>
                    <div className="stage-bar">
                      <span className="stage-name">Cluster</span>
                      <div className="bar-container">
                        <div className="bar cluster" style={{width: `${(lastRun.details.stages.cluster.duration_ms / lastRun.processing_time_ms!) * 100}%`}}></div>
                      </div>
                      <span className="stage-time">{formatDuration(lastRun.details.stages.cluster.duration_ms)}</span>
                    </div>
                  </div>
                </div>


              </div>
            )}

            <div className="history-section">
              <div className="history-header">
                <h3>Pipeline Flow {sankeyData && `(${sankeyData.runCount} run${sankeyData.runCount !== 1 ? 's' : ''})`}</h3>
                <div className="time-window-selector">
                  <label>Time Window:</label>
                  <Select
                    value={{ value: timeWindow, label: timeWindowOptions.find(o => o.value === timeWindow)?.label }}
                    onChange={(opt) => opt && setTimeWindow(opt.value)}
                    options={timeWindowOptions}
                    isSearchable={false}
                    classNamePrefix="time-select"
                    styles={{
                      control: (base) => ({
                        ...base,
                        minWidth: 140,
                        minHeight: 32,
                        fontSize: 13,
                        borderColor: '#e5e7eb',
                        boxShadow: 'none',
                        '&:hover': { borderColor: '#3b82f6' },
                      }),
                      option: (base, state) => ({
                        ...base,
                        fontSize: 13,
                        padding: '6px 12px',
                        backgroundColor: state.isSelected ? '#3b82f6' : state.isFocused ? '#eff6ff' : 'white',
                        color: state.isSelected ? 'white' : '#374151',
                        cursor: 'pointer',
                      }),
                      singleValue: (base) => ({
                        ...base,
                        fontSize: 13,
                        color: '#374151',
                      }),
                      dropdownIndicator: (base) => ({
                        ...base,
                        padding: 4,
                      }),
                    }}
                  />
                </div>
              </div>
              <div className="pipeline-flow-chart">
                {historyLoading && <div className="chart-loader"><div className="spinner"></div>Loading...</div>}
                {!historyLoading && !sankeyData ? (
                <div className="empty-state-info">No activity in the selected time window</div>
              ) : sankeyData && (
                <>
                  <div className="flow-summary">
                    <div className="flow-summary-group">
                      <span className="flow-summary-label">Source Records</span>
                      <div className="flow-summary-stats">
                        <span className="stat-item stat-inserts">{sankeyData.totals.inserts} inserts</span>
                        <span className="stat-item stat-deletes">{sankeyData.totals.deletes} deletes</span>
                      </div>
                    </div>
                    <span className="flow-arrow">→</span>
                    <div className="flow-summary-group">
                      <span className="flow-summary-label">Profile Changes</span>
                      <div className="flow-summary-stats">
                        <span className="stat-item stat-created">{sankeyData.totals.profCreated} new</span>
                        <span className="stat-item stat-updated">{sankeyData.totals.profUpdated} updated</span>
                        <span className="stat-item stat-merged">{sankeyData.totals.profMerged} merged</span>
                      </div>
                    </div>
                  </div>
                  <div className="sankey-chart" style={{ height: '180px', opacity: historyLoading ? 0.3 : 1 }}>
                  <ResponsiveSankey
                    data={sankeyData}
                    margin={{ top: 10, right: 140, bottom: 10, left: 10 }}
                    align="justify"
                    colors={(node) => {
                      const colorMap: Record<string, string> = {
                        inserts: '#22c55e',
                        deletes: '#ef4444',
                        processing: '#6b7280',
                        created: '#22c55e',
                        updated: '#3b82f6',
                        merged: '#f59e0b',
                      };
                      return colorMap[node.id] || '#6b7280';
                    }}
                    nodeOpacity={1}
                    nodeThickness={18}
                    nodeInnerPadding={3}
                    nodeSpacing={24}
                    nodeBorderWidth={0}
                    nodeBorderRadius={3}
                    linkOpacity={0.5}
                    linkHoverOpacity={0.8}
                    linkContract={3}
                    enableLinkGradient={true}
                    labelPosition="outside"
                    labelOrientation="horizontal"
                    labelPadding={12}
                    labelTextColor={{ from: 'color', modifiers: [['darker', 1]] }}
                    onClick={(data) => {
                      let nodeId: string | null = null;
                      if ('id' in data) {
                        nodeId = String(data.id);
                      } else if ('source' in data && 'target' in data) {
                        const target = (data as any).target;
                        if (target?.id) nodeId = String(target.id);
                      }
                      if (nodeId && ['created', 'updated', 'merged'].includes(nodeId)) {
                        setDrilldownType(prev => prev === nodeId ? null : nodeId);
                      }
                    }}
                  />
                </div>
                <SankeyDrilldown
                  drilldownType={drilldownType}
                  lastRun={lastRun}
                  onClose={() => setDrilldownType(null)}
                />
                </>
              )}
              </div>
            </div>

            <div className="history-section">
              <h3>Activity Over Time</h3>
              <div className="activity-chart">
                {historyLoading && <div className="chart-loader"><div className="spinner"></div>Loading...</div>}
                {!historyLoading && (!chartData) ? (
                  <div className="empty-state-info">No activity in the selected time window</div>
                ) : chartData && (
                  <div style={{ width: '100%', height: '200px', opacity: historyLoading ? 0.3 : 1 }}>
                    <Bar data={chartData} options={chartOptions} />
                  </div>
                )}
              </div>
            </div>

            <div className="history-section">
              <div className="history-header">
                <h3>Recent Runs</h3>
                <div className="history-legends">
                  <div className="legend-group">
                    <span className="legend-label">Records:</span>
                    <span className="stat-inserted legend-item">inserted</span>
                    <span className="stat-deleted legend-item">deleted</span>
                  </div>
                  <div className="legend-group">
                    <span className="legend-label">Clusters:</span>
                    <span className="stat-created legend-item">created</span>
                    <span className="stat-merged legend-item">merged</span>
                    <span className="stat-updated legend-item">updated</span>
                  </div>
                </div>
              </div>
              {!historyLoading && (!history || history.length === 0) ? (
                <div className="empty-state-info">No activity in the selected time window</div>
              ) : (
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Duration</th>
                      <th>Records</th>
                      <th>Clusters</th>
                      <th>Extract</th>
                      <th>Match</th>
                      <th>Cluster</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history?.map((run) => (
                      <tr key={run.event_id}>
                        <td>{formatLastRun(run.timestamp)}</td>
                        <td>{formatDuration(run.processing_time_ms)}</td>
                        <td className="records-cell">
                          {run.src_inserts ? <span className="stat-inserted">{run.src_inserts}</span> : null}
                          {run.src_inserts && run.src_deletes ? ' / ' : null}
                          {run.src_deletes ? <span className="stat-deleted">{run.src_deletes}</span> : null}
                          {!run.src_inserts && !run.src_deletes ? '-' : null}
                        </td>
                        <td className="clusters-cell">
                          {run.prof_created ? <span className="stat-created">{run.prof_created}</span> : null}
                          {run.prof_created && (run.prof_merged || run.prof_updated) ? ' / ' : null}
                          {run.prof_merged ? <span className="stat-merged">{run.prof_merged}</span> : null}
                          {run.prof_merged && run.prof_updated ? ' / ' : null}
                          {run.prof_updated ? <span className="stat-updated">{run.prof_updated}</span> : null}
                          {!run.prof_created && !run.prof_merged && !run.prof_updated ? '-' : null}
                        </td>
                        <td>{run.extract_ms ? formatDuration(run.extract_ms) : '-'}</td>
                        <td>{run.match_ms ? formatDuration(run.match_ms) : '-'}</td>
                        <td>{run.cluster_ms ? formatDuration(run.cluster_ms) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function App() {
  const [selectedTraveler, setSelectedTraveler] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activePage, setActivePage] = useState<'dashboard' | 'profiles' | 'segments' | 'ai-review' | 'mockups'>('dashboard');
  const [aiReviewFilter, setAiReviewFilter] = useState<string>('REVIEW');

  return (
    <QueryClientProvider client={queryClient}>
      <div className={`app-layout ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
        <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
          <div className="sidebar-logo">
            {sidebarCollapsed ? config.appEmoji : `${config.appEmoji} ${config.appTitle}`}
          </div>
          <nav className="sidebar-nav">
            <button 
              className={activePage === 'dashboard' ? 'active' : ''} 
              onClick={() => { setActivePage('dashboard'); setSelectedTraveler(null); }}
              title="Dashboard"
            >
              <LayoutDashboard size={18} />
              {!sidebarCollapsed && <span>Dashboard</span>}
            </button>
            <button 
              className={activePage === 'profiles' ? 'active' : ''} 
              onClick={() => { setActivePage('profiles'); setSelectedTraveler(null); }}
              title="Profiles"
            >
              <Users size={18} />
              {!sidebarCollapsed && <span>Profiles</span>}
            </button>
            <button 
              className={activePage === 'segments' ? 'active' : ''} 
              onClick={() => { setActivePage('segments'); setSelectedTraveler(null); }}
              title="Segment Builder"
            >
              <Sparkles size={18} />
              {!sidebarCollapsed && <span>Segments</span>}
            </button>
            <button 
              className={activePage === 'ai-review' ? 'active' : ''} 
              onClick={() => { setActivePage('ai-review'); setSelectedTraveler(null); }}
              title="AI Review"
            >
              <Bot size={18} />
              {!sidebarCollapsed && <span>AI Review</span>}
            </button>

          </nav>
          <button 
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </aside>

        <div className="main-area">
          <header className="app-header">
            <h1>{activePage === 'dashboard' ? 'Dashboard' : activePage === 'profiles' ? 'Profiles' : activePage === 'segments' ? 'Segment Builder' : activePage === 'ai-review' ? 'AI Second Pass' : 'Graph Options'}</h1>
            <div className="header-actions">
              <DataGenerationButton />
              <LastIDRRun />
            </div>
          </header>

          {activePage === 'dashboard' && (
            <Dashboard 
              onNavigateToReview={() => { setAiReviewFilter('REVIEW'); setActivePage('ai-review'); }} 
              onSelectTraveler={(id) => { setSelectedTraveler(id); setActivePage('profiles'); }}
              onNavigateToSegments={() => setActivePage('segments')}
            />
          )}

          {activePage === 'profiles' && (
            <main className="main-content">
              {selectedTraveler ? (
                <TravelerDetail travelerId={selectedTraveler} onBack={() => setSelectedTraveler(null)} />
              ) : (
                <TravelerList 
                  onSelect={setSelectedTraveler} 
                  sort="recent"
                  limit={15}
                />
              )}
            </main>
          )}

          {activePage === 'segments' && (
            <main className="main-content">
              {/* <SegmentBuilder /> */}
            </main>
          )}

          {activePage === 'ai-review' && (
            <main className="main-content">
              <AIReview initialFilter={aiReviewFilter} onFilterChange={setAiReviewFilter} />
            </main>
          )}

          {activePage === 'mockups' && (
            <GraphMockups />
          )}
        </div>
      </div>
    </QueryClientProvider>
  );
}

export default App;
