import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, XCircle, AlertTriangle, RefreshCw, Bot, ChevronDown, ChevronUp, MoveHorizontal, History, Clock, Copy, Check, Loader2 } from 'lucide-react';
import * as api from '../api';

function titleCase(str: string | null | undefined): string {
  if (!str) return '';
  return str.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '--';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function EvaluationLogPanel() {
  const [expanded, setExpanded] = useState(false);
  const [expandedSession, setExpandedSession] = useState<string | null>(null);

  const { data: logs, isLoading } = useQuery({
    queryKey: ['ai-evaluation-logs'],
    queryFn: () => api.fetchAIEvaluationLogs(5),
    enabled: expanded,
  });

  return (
    <div className="evaluation-log-panel">
      <div className="log-panel-header" onClick={() => setExpanded(!expanded)}>
        <div className="log-panel-title">
          <History size={16} />
          <span>Evaluation History</span>
        </div>
        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </div>

      {expanded && (
        <div className="log-panel-content">
          {isLoading ? (
            <div className="loading"><div className="spinner"></div>Loading logs...</div>
          ) : !logs || logs.length === 0 ? (
            <div className="empty-state-info">No evaluation runs yet</div>
          ) : (
            <div className="sessions-list">
              {logs.map(session => (
                <div key={session.session_id} className="session-item">
                  <div 
                    className="session-header"
                    onClick={() => setExpandedSession(
                      expandedSession === session.session_id ? null : session.session_id
                    )}
                  >
                    <div className="session-summary">
                      {session.start_time && (
                        <span className="session-time">
                          {new Date(session.start_time).toLocaleString()}
                        </span>
                      )}
                      <span className="session-id" title={session.session_id}>
                        {session.session_id.substring(0, 8)}...
                      </span>
                      <span className="session-stats">
                        {session.total_batches} batch{session.total_batches !== 1 ? 'es' : ''} · {session.total_records} records
                      </span>
                      <span className="session-duration">
                        <Clock size={12} /> {formatDuration(session.total_duration_ms)}
                      </span>
                    </div>
                    <div className="session-results">
                      <span className="result-badge match">{session.total_matches} match</span>
                      <span className="result-badge review">{session.total_reviews} review</span>
                      <span className="result-badge no-match">{session.total_no_matches} no match</span>
                      {session.total_errors > 0 && (
                        <span className="result-badge error">{session.total_errors} error</span>
                      )}
                    </div>
                    {expandedSession === session.session_id ? 
                      <ChevronUp size={14} /> : <ChevronDown size={14} />
                    }
                  </div>

                  {expandedSession === session.session_id && (
                    <div className="session-batches">
                      <table className="batches-table">
                        <thead>
                          <tr>
                            <th>Batch</th>
                            <th>Records</th>
                            <th>Match</th>
                            <th>Review</th>
                            <th>No Match</th>
                            <th>Duration</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {session.batches.map(batch => (
                            <tr key={batch.log_id}>
                              <td>#{batch.batch_number}</td>
                              <td>{batch.records_processed}</td>
                              <td className="match-cell">{batch.matches}</td>
                              <td className="review-cell">{batch.reviews}</td>
                              <td className="no-match-cell">{batch.no_matches}</td>
                              <td>{formatDuration(batch.duration_ms)}</td>
                              <td>
                                {batch.status === 'SUCCESS' ? (
                                  <CheckCircle size={14} className="status-success" />
                                ) : (
                                  <XCircle size={14} className="status-error" />
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ScoreBadge({ score }: { score: number | null }) {
  if (score === null) return <span className="score-badge pending">--</span>;
  
  let className = 'score-badge ';
  if (score >= 0.95) className += 'match';
  else if (score >= 0.6) className += 'review';
  else className += 'no-match';
  
  return <span className={className}>{(score * 100).toFixed(0)}%</span>;
}

function StatusBadge({ status }: { status: string }) {
  const icons: Record<string, React.ReactElement> = {
    'MATCH': <CheckCircle size={14} />,
    'NO_MATCH': <XCircle size={14} />,
    'REVIEW': <AlertTriangle size={14} />,
    'PENDING': <RefreshCw size={14} />,
  };
  
  return (
    <span className={`status-badge ${status.toLowerCase().replace('_', '-')}`}>
      {icons[status]} {status.replace('_', ' ')}
    </span>
  );
}

function ProfileCard({ profile, label, clusterId }: { 
  profile: api.AICandidatePair['profile_1']; 
  label: string;
  clusterId: string;
}) {
  const [copied, setCopied] = useState(false);
  
  const copyClusterId = () => {
    navigator.clipboard.writeText(clusterId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  
  if (!profile) return <div className="profile-card empty">No profile data</div>;
  
  return (
    <div className="profile-card">
      <div className="profile-label">{label}</div>
      <div className="cluster-id-row">
        <span className="cluster-id">{clusterId}</span>
        <button className="copy-btn" onClick={copyClusterId} title="Copy Cluster ID">
          {copied ? <Check size={12} /> : <Copy size={12} />}
        </button>
      </div>
      <div className="profile-name">
        {titleCase(profile.first_name)} {titleCase(profile.last_name)}
      </div>
      <div className="profile-details">
        {profile.email && <div><strong>Email:</strong> {profile.email}</div>}
        {profile.phone && <div><strong>Phone:</strong> {profile.phone}</div>}
        {profile.dob && <div><strong>DOB:</strong> {profile.dob}</div>}
        {profile.city && <div><strong>City:</strong> {profile.city}</div>}
      </div>
    </div>
  );
}

function CandidateRow({ 
  candidate, 
  onDecision,
  isProcessing,
  processingDecision
}: { 
  candidate: api.AICandidatePair;
  onDecision: (id: string, decision: string) => void;
  isProcessing: boolean;
  processingDecision: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  
  return (
    <div className="candidate-row">
      <div className="candidate-header" onClick={() => setExpanded(!expanded)}>
        <div className="candidate-summary">
          <ScoreBadge score={candidate.ai_score} />
          <div className="candidate-names">
            <span className="name">{titleCase(candidate.profile_1?.first_name)} {titleCase(candidate.profile_1?.last_name)}</span>
            <MoveHorizontal size={16} className="arrow-separator" />
            <span className="name">{titleCase(candidate.profile_2?.first_name)} {titleCase(candidate.profile_2?.last_name)}</span>
          </div>
          <StatusBadge status={candidate.status} />
        </div>
        <div className="candidate-meta">
          <span className="blocking-key">{candidate.blocking_name}</span>
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>
      
      {expanded && (
        <div className="candidate-details">
          <div className="profiles-comparison">
            <ProfileCard profile={candidate.profile_1} label="Profile 1" clusterId={candidate.cluster_id_1} />
            <div className="comparison-divider">
              <Bot size={24} />
            </div>
            <ProfileCard profile={candidate.profile_2} label="Profile 2" clusterId={candidate.cluster_id_2} />
          </div>
          
          {candidate.ai_reasoning && (
            <div className="ai-reasoning">
              <strong>AI Reasoning:</strong>
              <p>{candidate.ai_reasoning}</p>
            </div>
          )}
          
          <div className="blocking-info">
            <span>Blocking Key: <code>{candidate.blocking_key_value}</code></span>
            <span>Tier: {candidate.blocking_tier}</span>
            <span>Weight: {candidate.weight}</span>
          </div>
          
          {candidate.reviewed_at && (
            <div className="decision-audit">
              <span className={`decision-badge ${candidate.review_decision === 'MATCH' ? 'approved' : 'rejected'}`}>
                {candidate.review_decision === 'MATCH' ? 'Approved' : 'Rejected'}
              </span>
              <span className="audit-detail">by <strong>{candidate.reviewed_by}</strong></span>
              <span className="audit-detail">on {new Date(candidate.reviewed_at).toLocaleString()}</span>
            </div>
          )}
          
          {candidate.status === 'REVIEW' && (
            <div className="decision-buttons">
              <button 
                className="btn-approve"
                onClick={() => onDecision(candidate.candidate_id, 'MATCH')}
                disabled={isProcessing}
              >
                {isProcessing && processingDecision === 'MATCH' ? (
                  <><Loader2 size={16} className="spinner-icon" /> Processing...</>
                ) : (
                  <><CheckCircle size={16} /> Approve Match</>
                )}
              </button>
              <button 
                className="btn-reject"
                onClick={() => onDecision(candidate.candidate_id, 'NO_MATCH')}
                disabled={isProcessing}
              >
                {isProcessing && processingDecision === 'NO_MATCH' ? (
                  <><Loader2 size={16} className="spinner-icon" /> Processing...</>
                ) : (
                  <><XCircle size={16} /> Reject</>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AIReview({ initialFilter = 'REVIEW', onFilterChange }: { initialFilter?: string; onFilterChange?: (filter: string) => void }) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>(initialFilter || 'REVIEW');
  const [minScore, setMinScore] = useState<string>('');
  const [maxScore, setMaxScore] = useState<string>('');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [processingDecision, setProcessingDecision] = useState<string | null>(null);
  
  const handleFilterChange = (value: string) => {
    setStatusFilter(value);
    onFilterChange?.(value);
  };
  
  const { data: stats } = useQuery({
    queryKey: ['ai-review-stats'],
    queryFn: api.fetchAIReviewStats,
  });
  
  const { data: candidates, isLoading } = useQuery({
    queryKey: ['ai-candidates', statusFilter, minScore, maxScore],
    queryFn: () => api.fetchAICandidates({
      status: statusFilter || undefined,
      min_score: minScore ? parseFloat(minScore) : undefined,
      max_score: maxScore ? parseFloat(maxScore) : undefined,
      include_decided: ['DECIDED', 'MATCH', 'NO_MATCH'].includes(statusFilter),
      limit: 100,
    }),
  });
  
  const decisionMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: string }) => 
      api.submitAIReviewDecision(id, decision),
    onSuccess: () => {
      setProcessingId(null);
      setProcessingDecision(null);
      queryClient.invalidateQueries({ queryKey: ['ai-candidates'] });
      queryClient.invalidateQueries({ queryKey: ['ai-review-stats'] });
    },
    onError: () => {
      setProcessingId(null);
      setProcessingDecision(null);
    },
  });
  
  const evalMutation = useMutation({
    mutationFn: () => api.runAIEvaluation(1000),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-candidates'] });
      queryClient.invalidateQueries({ queryKey: ['ai-review-stats'] });
      queryClient.invalidateQueries({ queryKey: ['ai-evaluation-logs'] });
    },
  });
  
  const handleDecision = (id: string, decision: string) => {
    setProcessingId(id);
    setProcessingDecision(decision);
    decisionMutation.mutate({ id, decision });
  };

  return (
    <div className="ai-review-page">
      <div className="ai-review-header">
        <h2><Bot size={24} /> IDR AI Review</h2>
        <p>Review AI-identified potential matches that were missed by deterministic matching</p>
      </div>
      
      {stats && (
        <div className="ai-stats-grid">
          <div className="stat-card clickable" onClick={() => handleFilterChange('')}>
            <div className="stat-value">{stats.total_candidates}</div>
            <div className="stat-label">Total Candidates</div>
          </div>
          <div className={`stat-card pending clickable ${statusFilter === 'PENDING' ? 'selected' : ''}`} onClick={() => handleFilterChange('PENDING')}>
            <div className="stat-value">{stats.pending}</div>
            <div className="stat-label">Pending Evaluation</div>
          </div>
          <div className={`stat-card match clickable ${statusFilter === 'MATCH' ? 'selected' : ''}`} onClick={() => handleFilterChange('MATCH')}>
            <div className="stat-value">{stats.match}</div>
            <div className="stat-label">Matched</div>
          </div>
          <div className={`stat-card review clickable ${statusFilter === 'REVIEW' ? 'selected' : ''}`} onClick={() => handleFilterChange('REVIEW')}>
            <div className="stat-value">{stats.review}</div>
            <div className="stat-label">Needs Review</div>
          </div>
          <div className={`stat-card no-match clickable ${statusFilter === 'NO_MATCH' ? 'selected' : ''}`} onClick={() => handleFilterChange('NO_MATCH')}>
            <div className="stat-value">{stats.no_match}</div>
            <div className="stat-label">No Match</div>
          </div>
        </div>
      )}
      
      <div className="ai-filters">
        <div className="filter-group">
          <label>Status</label>
          <select 
            value={statusFilter} 
            onChange={(e) => handleFilterChange(e.target.value)}
          >
            <option value="REVIEW">Needs Review</option>
            <option value="PENDING">Pending Evaluation</option>
            <option value="MATCH">Matched</option>
            <option value="NO_MATCH">No Match</option>
            <option value="DECIDED">Decision History</option>
          </select>
        </div>
        
        <div className="filter-group">
          <label>Min Score</label>
          <input 
            type="number" 
            min="0" 
            max="1" 
            step="0.1"
            placeholder="0.0"
            value={minScore}
            onChange={(e) => setMinScore(e.target.value)}
          />
        </div>
        
        <div className="filter-group">
          <label>Max Score</label>
          <input 
            type="number" 
            min="0" 
            max="1" 
            step="0.1"
            placeholder="1.0"
            value={maxScore}
            onChange={(e) => setMaxScore(e.target.value)}
          />
        </div>
        
        <button 
          className="btn-evaluate"
          onClick={() => evalMutation.mutate()}
          disabled={evalMutation.isPending}
        >
          <RefreshCw size={16} className={evalMutation.isPending ? 'spinning' : ''} />
          {evalMutation.isPending ? 'Evaluating...' : 'Run AI Evaluation'}
        </button>
      </div>
      
      <EvaluationLogPanel />
      
      <div className="candidates-list">
        {isLoading ? (
          <div className="loading"><div className="spinner"></div>Loading candidates...</div>
        ) : candidates?.length === 0 ? (
          <div className="empty-state-info">No candidates found matching filters</div>
        ) : (
          candidates?.map(c => (
            <CandidateRow 
              key={c.candidate_id} 
              candidate={c} 
              onDecision={handleDecision}
              isProcessing={processingId === c.candidate_id}
              processingDecision={processingId === c.candidate_id ? processingDecision : null}
            />
          ))
        )}
      </div>
    </div>
  );
}
