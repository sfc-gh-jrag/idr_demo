import { lazy, Suspense, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  DatabaseZap,
  Fingerprint,
  History,
  LayoutDashboard,
  Waypoints,
  Workflow,
} from 'lucide-react';
import Dashboard from './pages/Dashboard';
import DataToIdentity from './pages/DataToIdentity';
import IdentityList from './pages/IdentityList';
import IdentityDetailPage from './pages/IdentityDetail';
import GenerateData from './pages/GenerateData';
import RunHistory from './pages/RunHistory';
import { ThemeToggle } from './components/ThemeToggle';

const HowItWorksV2 = lazy(() => import('./pages/HowItWorksV2'));

type Page =
  | 'dashboard'
  | 'identities'
  | 'identity-detail'
  | 'generate-data'
  | 'run-history'
  | 'data-to-identity'
  | 'how-it-works';

type NavItem = { key: Page; label: string; icon: LucideIcon; match?: Page[] };

const SIDEBAR_ICON_SIZE = 20;
const SIDEBAR_ICON_STROKE = 2;

const NAV_SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Explore',
    items: [
      { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { key: 'identities', label: 'Identities', icon: Fingerprint, match: ['identities', 'identity-detail'] },
      { key: 'data-to-identity', label: 'Data to Identity', icon: Waypoints },
      { key: 'how-it-works', label: 'How it works', icon: Workflow },
    ],
  },
  {
    title: 'Pipeline',
    items: [
      { key: 'generate-data', label: 'Generate Data', icon: DatabaseZap },
      { key: 'run-history', label: 'Run History', icon: History },
    ],
  },
];

export default function App() {
  const [page, setPage] = useState<Page>('dashboard');
  const [selectedIdentityId, setSelectedIdentityId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const navigateToDetail = (id: string) => {
    setSelectedIdentityId(id);
    setPage('identity-detail');
  };

  const navigateBack = () => {
    setPage('identities');
    setSelectedIdentityId(null);
  };

  const isActive = (item: NavItem) =>
    item.key === page || (item.match && item.match.includes(page));

  return (
    <div className="app">
      <aside className={`sidebar ${sidebarOpen ? 'expanded' : 'collapsed'}`}>
        <div className="sidebar-header">
          {sidebarOpen && <span className="sidebar-logo">SSP 360</span>}
          <button
            className={`sidebar-toggle ${sidebarOpen ? '' : 'collapsed'}`}
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M10 12L6 8L10 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_SECTIONS.map((section) => (
            <div key={section.title} className="sidebar-section">
              {sidebarOpen && (
                <div className="sidebar-section-title">{section.title}</div>
              )}
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`sidebar-btn ${isActive(item) ? 'active' : ''}`}
                    onClick={() => {
                      setPage(item.key);
                      if (item.key !== 'identity-detail') setSelectedIdentityId(null);
                    }}
                    title={sidebarOpen ? undefined : `${section.title}: ${item.label}`}
                  >
                    <span className="sidebar-btn-icon" aria-hidden>
                      <Icon size={SIDEBAR_ICON_SIZE} strokeWidth={SIDEBAR_ICON_STROKE} />
                    </span>
                    {sidebarOpen && <span className="sidebar-btn-label">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={`sidebar-footer${sidebarOpen ? ' sidebar-footer--expanded' : ''}`}>
          <ThemeToggle collapsed={!sidebarOpen} />
          {sidebarOpen ? <span className="sidebar-footer-tagline">SSP Identity Resolution</span> : null}
        </div>
      </aside>

      <div className="app-body">
        <main className="app-main">
          {page === 'dashboard' && (
            <Dashboard
              onViewIdentities={() => {
                setPage('identities');
                setSelectedIdentityId(null);
              }}
            />
          )}
          {page === 'data-to-identity' && (
            <DataToIdentity onViewDetails={() => { setPage('run-history'); setSelectedIdentityId(null); }} />
          )}
          {page === 'how-it-works' && (
            <Suspense
              fallback={
                <div className="hiw2-route-fallback">
                  <div className="loading">Loading flow diagram…</div>
                </div>
              }
            >
              <HowItWorksV2 />
            </Suspense>
          )}
          {page === 'generate-data' && (
            <GenerateData
              onOpenRunHistory={() => { setPage('run-history'); setSelectedIdentityId(null); }}
              onOpenIdentities={() => { setPage('identities'); setSelectedIdentityId(null); }}
            />
          )}
          {page === 'identities' && <IdentityList onSelectIdentity={navigateToDetail} />}
          {page === 'identity-detail' && selectedIdentityId && (
            <IdentityDetailPage identityId={selectedIdentityId} onBack={navigateBack} />
          )}
          {page === 'run-history' && (
            <RunHistory
              onOpenGenerate={() => { setPage('generate-data'); setSelectedIdentityId(null); }}
              onOpenIdentities={() => { setPage('identities'); setSelectedIdentityId(null); }}
              onSelectIdentity={navigateToDetail}
            />
          )}
        </main>
      </div>
    </div>
  );
}
