import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Search, Sparkles, Database, Users, Download, ChevronDown, ChevronUp, AlertCircle, Loader2, MessageSquare, Info } from 'lucide-react';
import DataTable, { type TableColumn } from 'react-data-table-component';
import * as api from '../api';
import { SemanticViewModal } from './SemanticViewModal';
import { config } from '../industryConfig';

const EXAMPLE_QUERIES = config.segmentExamples;

export function SegmentBuilder() {
  const [question, setQuestion] = useState('');
  const [showExamples, setShowExamples] = useState(true);
  const [showSql, setShowSql] = useState(false);
  const [showSchemaModal, setShowSchemaModal] = useState(false);

  const mutation = useMutation({
    mutationFn: api.querySegment,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (question.trim()) {
      mutation.mutate({ question: question.trim() });
    }
  };

  const handleExampleClick = (example: string) => {
    setQuestion(example);
    mutation.mutate({ question: example });
  };

  const handleSuggestionClick = (suggestion: string) => {
    setQuestion(suggestion);
    mutation.mutate({ question: suggestion });
  };

  const exportToCsv = () => {
    if (!mutation.data?.results?.length) return;
    
    const results = mutation.data.results;
    const headers = Object.keys(results[0]);
    const csvContent = [
      headers.join(','),
      ...results.map(row => 
        headers.map(h => {
          const val = row[h];
          if (val === null || val === undefined) return '';
          if (typeof val === 'string' && (val.includes(',') || val.includes('"'))) {
            return `"${val.replace(/"/g, '""')}"`;
          }
          return val;
        }).join(',')
      )
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `segment_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const columns: TableColumn<Record<string, unknown>>[] = mutation.data?.results?.length
    ? Object.keys(mutation.data.results[0]).map(key => ({
        name: key,
        selector: (row: Record<string, unknown>) => row[key] as string | number,
        sortable: true,
        wrap: true,
        format: (row: Record<string, unknown>) => {
          const val = row[key];
          if (val === null || val === undefined) return '-';
          if (typeof val === 'number') {
            return val.toLocaleString();
          }
          return String(val);
        },
      }))
    : [];

  return (
    <div className="segment-builder">
      <div className="segment-header">
        <div className="segment-title">
          <Sparkles size={24} />
          <div>
            <h2>Segment Builder</h2>
            <p>{config.segmentSubtitle}</p>
          </div>
        </div>
        <button 
          className="schema-info-btn"
          onClick={() => setShowSchemaModal(true)}
          title="View data schema"
        >
          <Info size={18} />
          <span>View Schema</span>
        </button>
      </div>

      <form className="segment-form" onSubmit={handleSubmit}>
        <div className="segment-input-wrapper">
          <Search size={20} className="search-icon" />
          <input
            type="text"
            placeholder={config.segmentPlaceholder}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="segment-input"
          />
          <button 
            type="submit" 
            className="segment-submit"
            disabled={mutation.isPending || !question.trim()}
          >
            {mutation.isPending ? (
              <Loader2 size={18} className="spinner-icon" />
            ) : (
              'Ask'
            )}
          </button>
        </div>
      </form>

      {!mutation.data && !mutation.isPending && (
        <div className="example-queries">
          <div className="example-header" onClick={() => setShowExamples(!showExamples)}>
            <span>Example questions</span>
            {showExamples ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
          {showExamples && (
            <div className="example-chips">
              {EXAMPLE_QUERIES.map((example, i) => (
                <button
                  key={i}
                  className="example-chip"
                  onClick={() => handleExampleClick(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {mutation.isPending && (
        <div className="segment-loading">
          <Loader2 size={32} className="spinner-icon" />
          <p>Analyzing your question...</p>
        </div>
      )}

      {mutation.isError && (
        <div className="segment-error">
          <AlertCircle size={20} />
          <span>Error: {(mutation.error as Error).message}</span>
        </div>
      )}

      {mutation.data && (
        <div className="segment-results">
          {mutation.data.error && !mutation.data.results && (
            <div className="segment-error">
              <AlertCircle size={20} />
              <span>{mutation.data.error}</span>
            </div>
          )}

          {mutation.data.interpretation && (
            <div className="interpretation-section">
              <MessageSquare size={16} />
              <span>{mutation.data.interpretation}</span>
            </div>
          )}

          {mutation.data.sql && (
            <div className="sql-section">
              <button 
                className="sql-toggle"
                onClick={() => setShowSql(!showSql)}
              >
                <Database size={16} />
                <span>Generated SQL</span>
                {showSql ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {showSql && (
                <pre className="sql-code">{mutation.data.sql}</pre>
              )}
            </div>
          )}

          {mutation.data.results && mutation.data.results.length > 0 && (
            <>
              <div className="results-header">
                <div className="results-count">
                  <Users size={18} />
                  <span>
                    <strong>{mutation.data.total_count.toLocaleString()}</strong> total profiles
                    {mutation.data.total_count > mutation.data.sample_size && (
                      <span className="sample-note"> (showing {mutation.data.sample_size})</span>
                    )}
                  </span>
                </div>
                <button className="export-btn" onClick={exportToCsv}>
                  <Download size={16} />
                  Export CSV
                </button>
              </div>

              <div className="results-table">
                <DataTable
                  columns={columns}
                  data={mutation.data.results}
                  pagination
                  paginationPerPage={10}
                  paginationRowsPerPageOptions={[10, 25, 50, 100]}
                  highlightOnHover
                  dense
                  customStyles={{
                    headCells: {
                      style: {
                        fontWeight: 600,
                        fontSize: '12px',
                        textTransform: 'uppercase',
                        color: '#64748b',
                        backgroundColor: '#f8fafc',
                        paddingTop: '12px',
                        paddingBottom: '12px',
                      },
                    },
                    cells: {
                      style: {
                        fontSize: '13px',
                        color: '#334155',
                        paddingTop: '10px',
                        paddingBottom: '10px',
                      },
                    },
                  }}
                />
              </div>
            </>
          )}

          {mutation.data.results && mutation.data.results.length === 0 && (
            <div className="no-results">
              <Users size={24} />
              <p>No results found for your query</p>
            </div>
          )}

          {mutation.data.suggestions && mutation.data.suggestions.length > 0 && (
            <div className="suggestions-section">
              <h4>Suggested follow-up questions:</h4>
              <div className="suggestion-chips">
                {mutation.data.suggestions.map((suggestion, i) => (
                  <button
                    key={i}
                    className="suggestion-chip"
                    onClick={() => handleSuggestionClick(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <SemanticViewModal 
        isOpen={showSchemaModal} 
        onClose={() => setShowSchemaModal(false)}
        onQuestionSelect={(q) => {
          setQuestion(q);
          mutation.mutate({ question: q });
        }}
      />
    </div>
  );
}

export default SegmentBuilder;
