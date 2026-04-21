import { Cpu, GitBranch, Layers } from 'lucide-react';

export const DETERMINISTIC_RULES: { name: string; summary: string }[] = [
  { name: 'HEM Exact Match', summary: 'Same hashed email across records.' },
  { name: 'UID2 Exact Match', summary: 'Same UID2 token.' },
  { name: 'RAMPID Exact Match', summary: 'Same LiveRamp RampID.' },
  { name: 'PERSON_ID Exact Match', summary: 'Same graph vendor person ID.' },
  { name: 'DEVICE_ID Exact Match', summary: 'Same device ID (e.g. id5-sync).' },
  { name: 'HEM + DEVICE_ID / UID2 / RAMPID', summary: 'Cross-source reinforcement when anchor IDs align.' },
  { name: 'UID2 + DEVICE_ID', summary: 'UID2 and device ID agree across records.' },
  { name: 'PERSON_ID + HEM', summary: 'Graph person ID aligns with bidstream HEM.' },
  { name: 'COOKIE Exact Match', summary: 'Same publisher cookie (lower base score than universal IDs).' },
  { name: 'IP + User Agent', summary: 'Same IP and user agent — device-oriented signal.' },
  { name: 'HOUSEHOLD_ID Exact Match', summary: 'Household-level link.' },
  { name: 'PPID Exact Match', summary: 'Same publisher-provided ID across sources.' },
  { name: 'Device Fingerprint Vector', summary: 'Embedding similarity on fingerprint vectors (VECTOR match type).' },
];

/** Narrative sections from the classic “How it works” page (no page header). */
export function HowItWorksNarrativeSections() {
  return (
    <>
      <section className="hiw-section hiw-callout">
        <h2>
          <Layers size={20} strokeWidth={2} aria-hidden />
          Two-pass system
        </h2>
        <ol className="hiw-pass-list">
          <li>
            <strong>Pass 1 — Deterministic backbone.</strong> Rules in <code className="mono">CONFIG.IDR_MATCHING_RULES</code>{' '}
            evaluate identifier pairs and create match edges with fixed scores. Clusters are built and merged from these
            edges. This pass is explainable: every link names the rule that fired (e.g. “UID2 Exact Match”).
          </li>
          <li>
            <strong>Pass 2 — ML scoring.</strong> When two clusters co-occur on device fingerprints but lack a
            deterministic link, the pipeline materializes <strong>ML candidate pairs</strong>, engineers features, and runs
            a trained classifier. Output tiers (e.g. merge vs household vs candidate-only) and confidence lifecycle sit on
            top of those scores — without undoing pass-1 merges for true deterministic anchors.
          </li>
        </ol>
      </section>

      <section className="hiw-section">
        <h2>
          <GitBranch size={20} strokeWidth={2} aria-hidden />
          Pass 1: Deterministic rules
        </h2>
        <p>
          Rules are stored in Snowflake as rows in <code className="mono">IDR_MATCHING_RULES</code> (seeded in{' '}
          <code className="mono">sql/config/matching_rules_seed.sql</code>). Each rule has priority, anchor field(s), match
          type (<code className="mono">DETERMINISTIC</code> or <code className="mono">VECTOR</code>), and a base score. The
          matching job joins identifiers on those anchors (exact or composite cross-source patterns) and writes edges the
          cluster builder consumes.
        </p>
        <p className="hiw-muted">Active rule families in this demo (names mirror the config seed):</p>
        <ul className="hiw-rule-list">
          {DETERMINISTIC_RULES.map(r => (
            <li key={r.name}>
              <span className="hiw-rule-name">{r.name}</span>
              <span className="hiw-rule-desc">{r.summary}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="hiw-section">
        <h2>
          <Cpu size={20} strokeWidth={2} aria-hidden />
          Pass 2: ML-based resolution
        </h2>
        <p>
          The ML layer is documented as a <strong>strict second pass</strong> in the repository architecture doc: it does
          not replace UID2/HEM/RampID-style merges; it targets <strong>cluster pairs</strong> that overlap on device
          fingerprints and similar behavioral signals but are not already linked by pass 1.
        </p>
        <ul className="hiw-bullet-list">
          <li>
            <strong>Candidate generation</strong> (<code className="mono">SP_GENERATE_ML_CANDIDATES</code>): new
            fingerprint observations are tied to clusters; cross-cluster fingerprint matches create or update rows in{' '}
            <code className="mono">IDR_ML_CANDIDATE_PAIRS</code> and evidence in{' '}
            <code className="mono">IDR_ML_CANDIDATE_PAIR_EVIDENCE</code>. Very common fingerprints (low rarity) are filtered
            to limit noise.
          </li>
          <li>
            <strong>Features</strong> (<code className="mono">v_IDR_ML_PAIR_FEATURES</code>): dozens of signals — overlap
            counts, session/geo/IP overlap, publisher diversity, cluster size and ID-type structure, embedding similarity,
            deterministic near-miss flags, fingerprint rarity, and temporal velocity — are assembled per pair.
          </li>
          <li>
            <strong>Scoring</strong> (<code className="mono">SP_ML_SCORE_CANDIDATES</code>): a logistic model (trained
            pipeline; see training notes in the doc) produces a probability. Tiers such as <strong>MERGE_PERSON</strong>,{' '}
            <strong>HOUSEHOLD_LINK</strong>, and <strong>CANDIDATE_ONLY</strong> map to operational thresholds;{' '}
            <code className="mono">SCORE_DETAILS</code> stores feature values and importances for explainability in the UI
            (signal rows, reasoning lines, English summary).
          </li>
          <li>
            <strong>Lifecycle</strong>: confidence can progress (e.g. candidate → provisional → resolved) based on score,
            time, overlap depth, and whether a deterministic anchor later appears across the two clusters.
          </li>
        </ul>
      </section>
    </>
  );
}
