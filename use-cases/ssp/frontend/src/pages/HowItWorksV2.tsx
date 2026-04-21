import { useEffect, useState } from 'react';
import { Route } from 'lucide-react';
import { HowItWorksNarrativeSections } from '../components/HowItWorksNarrative';
import { IdrOverviewFlow } from '../components/IdrOverviewFlow';

export default function HowItWorksV2() {
  const [detailsOpen, setDetailsOpen] = useState(false);

  useEffect(() => {
    if (!detailsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailsOpen]);

  return (
    <div className="how-it-works-v2-page">
      <header className="hiw2-page-header">
        <div className="hiw2-page-header__top">
          <div className="hiw2-page-header__titles">
            <div className="hiw2-page-header__icon" aria-hidden>
              <Route size={26} strokeWidth={1.75} />
            </div>
            <div>
              <h1>How IDR works</h1>
              <p className="hiw2-page-lead">
                SSP 360 Identity Resolution links bidstream and graph records into clusters using a two-pass design:
                configurable deterministic rules first, then an ML layer for pairs that share weak signals (especially
                device fingerprints) but are not already tied by strong IDs.
              </p>
            </div>
          </div>
          <button type="button" className="btn-secondary hiw2-view-details-btn" onClick={() => setDetailsOpen(true)}>
            View Details
          </button>
        </div>
      </header>

      <section className="hiw2-flow-section" aria-label="IDR pipeline overview diagram">
        <IdrOverviewFlow />
      </section>

      {detailsOpen ? (
        <div className="modal-overlay" onClick={() => setDetailsOpen(false)} role="presentation">
          <div
            className="modal modal-hiw-details"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hiw-details-title"
            onClick={e => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="hiw-details-title">How IDR works — details</h2>
              <button type="button" className="modal-close" aria-label="Close" onClick={() => setDetailsOpen(false)}>
                &times;
              </button>
            </div>
            <div className="modal-body modal-body-hiw-details">
              <div className="how-it-works-page hiw-modal-embed">
                <p className="hiw-lead">
                  SSP 360 Identity Resolution links bidstream and graph records into clusters using a{' '}
                  <strong>two-pass</strong> design: configurable <strong>deterministic rules</strong> first, then an{' '}
                  <strong>ML layer</strong> for pairs that share weak signals (especially device fingerprints) but are not
                  already tied by strong IDs.
                </p>
                <HowItWorksNarrativeSections />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
