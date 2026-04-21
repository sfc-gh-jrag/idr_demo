import { useState } from 'react';
import { Play, Layers, Users, FileWarning, UserPlus, ChevronRight, X, Sparkles } from 'lucide-react';
import { config } from '../industryConfig';
import type { DemoPersonaConfig } from '../industryConfig';

const ICON_MAP: Record<string, React.ReactNode> = {
  Layers: <Layers size={20} />,
  Users: <Users size={20} />,
  FileWarning: <FileWarning size={20} />,
  UserPlus: <UserPlus size={20} />,
  Sparkles: <Sparkles size={20} />,
};

function buildPersonas(personas: Record<string, DemoPersonaConfig>) {
  return Object.values(personas).map((p) => ({
    ...p,
    icon: ICON_MAP[p.iconKey] || <Sparkles size={20} />,
  }));
}

interface DemoStoriesProps {
  onSelectTraveler: (travelerId: string) => void;
  onNavigateToSegments?: () => void;
}

export default function DemoStories({ onSelectTraveler, onNavigateToSegments: _onNavigateToSegments }: DemoStoriesProps) {
  const [expandedPersona, setExpandedPersona] = useState<string | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);

  const personas = buildPersonas(config.demoPersonas);

  if (isMinimized) {
    return (
      <button 
        className="demo-stories-minimized"
        onClick={() => setIsMinimized(false)}
      >
        <Play size={16} />
        <span>IDR Demo Stories</span>
      </button>
    );
  }

  return (
    <div className="demo-stories-panel">
      <div className="demo-stories-header">
        <div className="demo-stories-title">
          <Sparkles size={18} />
          <span>IDR Demo Stories</span>
        </div>
        <button className="demo-minimize-btn" onClick={() => setIsMinimized(true)}>
          <X size={16} />
        </button>
      </div>
      
      <p className="demo-stories-intro">
        Explore how Identity Resolution solves real-world data challenges:
      </p>

      <div className="demo-personas-list">
        {personas.map((persona) => (
          <div 
            key={persona.id}
            className={`demo-persona-card highlight-${persona.highlight} ${expandedPersona === persona.id ? 'expanded' : ''}`}
          >
            <div 
              className="demo-persona-header"
              onClick={() => setExpandedPersona(expandedPersona === persona.id ? null : persona.id)}
            >
              <div className={`demo-persona-icon icon-${persona.highlight}`}>
                {persona.icon}
              </div>
              <div className="demo-persona-info">
                <div className="demo-persona-title">{persona.title}</div>
                <div className="demo-persona-subtitle">{persona.subtitle}</div>
              </div>
              <ChevronRight 
                size={18} 
                className={`demo-expand-icon ${expandedPersona === persona.id ? 'rotated' : ''}`}
              />
            </div>

            {expandedPersona === persona.id && (
              <div className="demo-persona-details">
                <div className="demo-story-section">
                  <div className="demo-section-label">Scenario:</div>
                  <p className="demo-story-text">{persona.scenario}</p>
                </div>

                <div className="demo-story-section challenge">
                  <div className="demo-section-label">The Challenge:</div>
                  <p className="demo-story-text">{persona.challenge}</p>
                </div>

                <div className="demo-story-section solution">
                  <div className="demo-section-label">How IDR Solves It:</div>
                  <p className="demo-story-text">{persona.idrSolution}</p>
                </div>

                <div className="demo-use-cases">
                  <div className="demo-section-label">Business Value:</div>
                  <ul>
                    {persona.businessValue.map((value, i) => (
                      <li key={i}>{value}</li>
                    ))}
                  </ul>
                </div>

                <button 
                  className="demo-view-profile-btn"
                  onClick={() => onSelectTraveler(persona.travelerId)}
                >
                  <Play size={14} />
                  View {persona.name}'s Profile
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
