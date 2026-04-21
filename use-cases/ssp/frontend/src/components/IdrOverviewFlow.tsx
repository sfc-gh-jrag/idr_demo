import { memo, useCallback, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  getNodesBounds,
  Handle,
  MiniMap,
  type Node,
  type Edge,
  MarkerType,
  type NodeProps,
  type OnMoveEnd,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type ReactFlowInstance,
} from '@xyflow/react';
import { toPng } from 'html-to-image';
import '@xyflow/react/dist/style.css';

type KvRow = { k: string; v: string };

type SourceNodeData = {
  title: string;
  rows: KvRow[];
  /** Defaults to INPUT; bronze sources use BRONZE */
  badge?: string;
};

type IdrEngineData = {
  pass1Rules: string[];
  pass2Steps: string[];
  featurePills: string[];
};

type IdentityGraphData = Record<string, never>;

type ResolvedEntityData = {
  title: string;
  anchors: string;
  reason: string;
  targetHandleId: string;
};

type CleanRoomData = {
  title: string;
  subtitle: string;
  details: string[];
};

type PartnerData = {
  title: string;
  subtitle: string;
  details: string[];
};

type OutcomeCardData = {
  icon: string;
  title: string;
  badge: string;
  items: string[];
  colorKey: string;
};

const SourceNode = memo(function SourceNode({ data }: NodeProps<Node<SourceNodeData>>) {
  return (
    <div className="hiw2-card hiw2-card--source">
      <Handle type="source" position={Position.Right} className="hiw2-handle" />
      <div className="hiw2-card__head">
        <span className="hiw2-card__title">{data.title}</span>
        <span className="hiw2-pill hiw2-pill--input">{data.badge ?? 'INPUT'}</span>
      </div>
      <dl className="hiw2-kv">
        {data.rows.map(row => (
          <div key={row.k} className="hiw2-kv__row">
            <dt>{row.k}</dt>
            <dd className="mono">{row.v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
});

const IdrEngineNode = memo(function IdrEngineNode({ data }: NodeProps<Node<IdrEngineData>>) {
  return (
    <div className="hiw2-engine">
      <Handle type="target" position={Position.Left} id="in-top" className="hiw2-handle hiw2-handle--t" />
      <Handle type="target" position={Position.Left} id="in-mid" className="hiw2-handle hiw2-handle--m" />
      <Handle type="target" position={Position.Left} id="in-bot" className="hiw2-handle hiw2-handle--b" />
      <Handle type="source" position={Position.Right} id="out" className="hiw2-handle" />
      <div className="hiw2-engine__boundary-label">IDR Engine</div>
      <div className="hiw2-engine__inner">
        <div className="hiw2-pass">
          <div className="hiw2-pass__head">
            <span className="hiw2-pass__orb hiw2-pass__orb--1">1</span>
            <div>
              <div className="hiw2-pass__name">IDR Pass 1</div>
              <div className="hiw2-pass__subtitle">Deterministic resolution</div>
            </div>
          </div>
          <ul className="hiw2-pass__list">
            {data.pass1Rules.map(rule => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </div>
        <div className="hiw2-engine__dash" aria-hidden />
        <div className="hiw2-pass">
          <div className="hiw2-pass__head">
            <span className="hiw2-pass__orb hiw2-pass__orb--2">2</span>
            <div>
              <div className="hiw2-pass__name">IDR Pass 2</div>
              <div className="hiw2-pass__subtitle">ML-based resolution</div>
            </div>
          </div>
          <ul className="hiw2-pass__list">
            {data.pass2Steps.map(step => (
              <li key={step}>{step}</li>
            ))}
          </ul>
          <div className="hiw2-pill-row">
            {data.featurePills.map(p => (
              <span key={p} className="hiw2-pill hiw2-pill--feature">
                {p}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});

const IdentityGraphNode = memo(function IdentityGraphNode(_props: NodeProps<Node<IdentityGraphData>>) {
  return (
    <div className="hiw2-card hiw2-card--graph">
      <Handle type="target" position={Position.Left} className="hiw2-handle" />
      <Handle type="source" position={Position.Top} id="out-top" className="hiw2-handle hiw2-handle--ig-out-top" />
      <Handle type="source" position={Position.Bottom} id="out-bot" className="hiw2-handle hiw2-handle--ig-out-bot" />
      <div className="hiw2-card__head hiw2-card__head--simple">
        <span className="hiw2-card__title">Identity graph</span>
      </div>
      <p className="hiw2-card__lede">Unified cluster view — person, IDs &amp; household links</p>
      <div className="hiw2-graph-viz" aria-hidden>
        <svg viewBox="0 0 220 140" className="hiw2-graph-viz__svg">
          <line x1="110" y1="70" x2="52" y2="28" stroke="#0284c7" strokeOpacity="0.5" strokeWidth="1.75" />
          <line x1="110" y1="70" x2="48" y2="112" stroke="#0284c7" strokeOpacity="0.5" strokeWidth="1.75" />
          <line x1="110" y1="70" x2="178" y2="36" stroke="#0284c7" strokeOpacity="0.5" strokeWidth="1.75" />
          <line x1="110" y1="70" x2="182" y2="104" stroke="#0284c7" strokeOpacity="0.5" strokeWidth="1.75" />
          <circle cx="110" cy="70" r="22" fill="#e0f2fe" stroke="#0284c7" strokeWidth="2" />
          <text x="110" y="76" textAnchor="middle" fill="#0f172a" fontSize="15" fontWeight="800">
            P
          </text>
          <circle cx="52" cy="28" r="14" fill="#ffffff" stroke="#5ba3d9" strokeWidth="1.5" />
          <text x="52" y="33" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="800">
            EM
          </text>
          <circle cx="48" cy="112" r="14" fill="#ffffff" stroke="#5ba3d9" strokeWidth="1.5" />
          <text x="48" y="117" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="800">
            GR
          </text>
          <circle cx="178" cy="36" r="14" fill="#ffffff" stroke="#5ba3d9" strokeWidth="1.5" />
          <text x="178" y="41" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="800">
            HH
          </text>
          <circle cx="182" cy="104" r="14" fill="#ffffff" stroke="#5ba3d9" strokeWidth="1.5" />
          <text x="182" y="109" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="800">
            PP
          </text>
        </svg>
      </div>
    </div>
  );
});

const ResolvedEntityNode = memo(function ResolvedEntityNode({ data }: NodeProps<Node<ResolvedEntityData>>) {
  return (
    <div className="hiw2-card hiw2-card--resolved">
      <Handle
        type="target"
        position={Position.Left}
        id={data.targetHandleId}
        className={`hiw2-handle hiw2-handle--res-${data.targetHandleId}`}
      />
      <Handle type="source" position={Position.Right} id="res-out" className="hiw2-handle" />
      <div className="hiw2-card__head">
        <span className="hiw2-card__title">{data.title}</span>
        <span className="hiw2-pill hiw2-pill--resolved">RESOLVED ENTITY</span>
      </div>
      <dl className="hiw2-kv hiw2-kv--tight">
        <div className="hiw2-kv__row">
          <dt>ANCHORS</dt>
          <dd>{data.anchors}</dd>
        </div>
        <div className="hiw2-kv__row">
          <dt>REASON</dt>
          <dd>{data.reason}</dd>
        </div>
      </dl>
    </div>
  );
});

const CleanRoomNode = memo(function CleanRoomNode({ data }: NodeProps<Node<CleanRoomData>>) {
  return (
    <div className="hiw2-engine hiw2-engine--cleanroom">
      <Handle type="target" position={Position.Left} id="cr-in-top" className="hiw2-handle hiw2-handle--cr-in-top" />
      <Handle type="target" position={Position.Left} id="cr-in-bot" className="hiw2-handle hiw2-handle--cr-in-bot" />
      <Handle type="target" position={Position.Top} id="cr-from-partner" className="hiw2-handle" />
      <Handle type="source" position={Position.Right} id="cr-to-outcomes" className="hiw2-handle" />
      <div className="hiw2-engine__boundary-label">{data.title}</div>
      <div className="hiw2-engine__inner">
        <div className="hiw2-pass">
          <p className="hiw2-card__lede" style={{ marginBottom: 8 }}>{data.subtitle}</p>
          <ul className="hiw2-cr-list">
            {data.details.map(d => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
});

const PartnerNode = memo(function PartnerNode({ data }: NodeProps<Node<PartnerData>>) {
  return (
    <div className="hiw2-card hiw2-card--partner">
      <Handle type="source" position={Position.Bottom} id="partner-out" className="hiw2-handle" />
      <div className="hiw2-card__head">
        <span className="hiw2-card__title">{data.title}</span>
        <span className="hiw2-pill hiw2-pill--partner">PARTNER</span>
      </div>
      <p className="hiw2-card__lede">{data.subtitle}</p>
      <ul className="hiw2-cr-list">
        {data.details.map(d => (
          <li key={d}>{d}</li>
        ))}
      </ul>
    </div>
  );
});

const OutcomeCardNode = memo(function OutcomeCardNode({ data }: NodeProps<Node<OutcomeCardData>>) {
  return (
    <div className={`hiw2-card hiw2-outcome-card hiw2-outcome-card--${data.colorKey}`}>
      <Handle type="target" position={Position.Left} id="outcome-in" className="hiw2-handle" />
      <div className="hiw2-outcome-card__head">
        <span className="hiw2-outcome-card__title">{data.title}</span>
      </div>
      <ul className="hiw2-outcome-card__list">
        {data.items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
});

const nodeTypes = {
  hiw2Source: SourceNode,
  hiw2Engine: IdrEngineNode,
  hiw2Identity: IdentityGraphNode,
  hiw2Resolved: ResolvedEntityNode,
  hiw2CleanRoom: CleanRoomNode,
  hiw2Partner: PartnerNode,
  hiw2OutcomeCard: OutcomeCardNode,
};

/** Approximate rendered heights + stride (keep in sync with `.hiw2-card` / `.hiw2-card--resolved` CSS). */
const SRC_GAP = 72;
const SRC_CARD_H = 212;
const RESOLVED_CARD_H = 196;
/** Nudge the whole source column to use more vertical canvas (less empty top/bottom). */
const SRC_BLOCK_Y = -40;

const SRC_ROW_STRIDE = SRC_CARD_H + SRC_GAP;
const EXPERIAN_BRONZE_Y = SRC_BLOCK_Y + SRC_ROW_STRIDE * 2;
/** Nudge Experian bronze card up (px) */
const EXPERIAN_BRONZE_Y_NUDGE = -35;
/** Vertical band of the main column (SSP bronze top → Experian bronze bottom); identity graph centers on this. */
const DIAGRAM_TOP = SRC_BLOCK_Y;
const DIAGRAM_BOTTOM = EXPERIAN_BRONZE_Y + SRC_CARD_H;
const DIAGRAM_MID_Y = DIAGRAM_TOP + (DIAGRAM_BOTTOM - DIAGRAM_TOP) / 2;
/** Shared horizontal axis (px): engine `in-mid`, CRM right handle, identity left handle, engine `out` — all vertically centered on nodes. */
const ENGINE_AXIS_Y = DIAGRAM_MID_Y;
/** Approximate node heights (keep in sync with rendered cards / engine). */
const ENGINE_H_EST = 556;
const IDENTITY_GRAPH_H_LAYOUT = 296;
const IDENTITY_GRAPH_Y_NUDGE = 13;

const RESOLVED_PERSON_Y = SRC_BLOCK_Y;
const RESOLVED_HOUSEHOLD_Y = EXPERIAN_BRONZE_Y + SRC_CARD_H - RESOLVED_CARD_H;
const IDR_ENGINE_Y = Math.round(ENGINE_AXIS_Y - ENGINE_H_EST / 2);
const TAPAD_BRONZE_Y = Math.round(ENGINE_AXIS_Y - SRC_CARD_H / 2);
const TAPAD_BRONZE_Y_NUDGE = -20;
const IDENTITY_GRAPH_Y = Math.round(ENGINE_AXIS_Y - IDENTITY_GRAPH_H_LAYOUT / 2 + IDENTITY_GRAPH_Y_NUDGE);
const CLEAN_ROOM_H_EST = 310;
const PARTNER_H_EST = 158;
const PARTNER_GAP = 70;
const CLEAN_ROOM_Y = Math.round(ENGINE_AXIS_Y - CLEAN_ROOM_H_EST / 2);
const CLEAN_ROOM_X = 1920;
const CLEAN_ROOM_W = 274;
const PARTNER_X = Math.round(CLEAN_ROOM_X + CLEAN_ROOM_W / 2 - 260 / 2);
const PARTNER_Y = CLEAN_ROOM_Y - PARTNER_H_EST - PARTNER_GAP;
const OUTCOME_CARD_H = 110;
const OUTCOME_CARD_GAP = 14;
const OUTCOMES_STACK_H = OUTCOME_CARD_H * 4 + OUTCOME_CARD_GAP * 3;
const OUTCOMES_X = CLEAN_ROOM_X + CLEAN_ROOM_W + 90;
const OUTCOMES_START_Y = Math.round(ENGINE_AXIS_Y - OUTCOMES_STACK_H / 2);

const initialNodes: Node[] = [
  {
    id: 'src-publisher',
    type: 'hiw2Source',
    position: { x: 0, y: SRC_BLOCK_Y },
    data: {
      badge: 'SOURCE',
      title: 'SSP_BID_REQUEST_RAW',
      rows: [
        { k: 'AUCTION_ID', v: 'PK · OpenRTB event grain' },
        { k: 'RAW_PAYLOAD', v: 'eids[] → HEM, UID2, RAMPID, DEVICE_ID, COOKIE' },
        { k: 'DEVICE_FINGERPRINT', v: 'SHA-256(device context) + embedding' },
      ],
    },
  },
  {
    id: 'src-crm',
    type: 'hiw2Source',
    position: { x: 0, y: TAPAD_BRONZE_Y + TAPAD_BRONZE_Y_NUDGE },
    data: {
      badge: 'SOURCE',
      title: 'TAPAD_GRAPH_RAW',
      rows: [
        { k: 'RECORD_ID', v: 'PK · graph link row' },
        { k: 'PERSON_ID / HOUSEHOLD_ID', v: 'Tapad person & household graph keys' },
        { k: 'ID_TYPE · ID_VALUE', v: 'DEVICE_ID, COOKIE, IP, … (polymorphic)' },
      ],
    },
  },
  {
    id: 'src-graph',
    type: 'hiw2Source',
    position: { x: 0, y: EXPERIAN_BRONZE_Y + EXPERIAN_BRONZE_Y_NUDGE },
    data: {
      badge: 'SOURCE',
      title: 'EXPERIAN_GRAPH_RAW',
      rows: [
        { k: 'RECORD_ID', v: 'PK · graph link row' },
        { k: 'PERSON_ID / HOUSEHOLD_ID', v: 'Experian person & household keys' },
        { k: 'ID_TYPE · ID_VALUE', v: 'UID2, HEM, PPID, IP, … (polymorphic)\n+ SEGMENTS' },
      ],
    },
  },
  {
    id: 'idr-engine',
    type: 'hiw2Engine',
    position: { x: 620, y: IDR_ENGINE_Y },
    data: {
      pass1Rules: [
        'HEM exact match → edge',
        'UID2 / RampID exact → edge',
        'PPID + publisher scope → edge',
        'Device fingerprint vector similarity (above threshold)',
        'Cluster merge from deterministic edges',
      ],
      pass2Steps: [
        'Generate ML candidate pairs (fingerprint overlap)',
        'Engineer pair features (recency, behavior, graph context)',
        'Score with trained classifier + SHAP-style signals',
        'Apply tiers: merge / household / candidate-only',
      ],
      featurePills: ['RECENCY', 'BEHAVIOR', 'HISTORY', 'RARITY', 'CROSS-SOURCE'],
    },
  },
  {
    id: 'identity-graph',
    type: 'hiw2Identity',
    position: { x: 1160, y: IDENTITY_GRAPH_Y },
    data: {},
  },
  {
    id: 'resolved-person',
    type: 'hiw2Resolved',
    position: { x: 1450, y: RESOLVED_PERSON_Y },
    data: {
      title: 'Resolved Person A',
      anchors: 'HEM + UID2 + PPID',
      reason: 'Pass 1 deterministic + graph reinforcement',
      targetHandleId: 'person',
    },
  },
  {
    id: 'resolved-household',
    type: 'hiw2Resolved',
    position: { x: 1450, y: RESOLVED_HOUSEHOLD_Y },
    data: {
      title: 'Resolved Household 11',
      anchors: 'Shared HH id + co-located devices',
      reason: 'Pass 2 household tier + weak-link evidence',
      targetHandleId: 'household',
    },
  },
  {
    id: 'clean-room',
    type: 'hiw2CleanRoom',
    position: { x: CLEAN_ROOM_X, y: CLEAN_ROOM_Y },
    data: {
      title: 'Snowflake Data Clean Room',
      subtitle: 'Privacy-safe overlap & enrichment',
      details: [
        'PII never leaves account boundary',
        'Differential privacy on aggregations',
        'Approved query templates only',
        'Audit log for every computation',
        'Support for SQL, custom functions, ML models',
      ],
    },
  },
  {
    id: 'partner',
    type: 'hiw2Partner',
    position: { x: PARTNER_X, y: PARTNER_Y },
    data: {
      title: 'External Partner',
      subtitle: 'Audience activation & measurement',
      details: [
        'Receive match rates (no raw data)',
        'Activate segments via clean room',
        'Campaign attribution & lift studies',
      ],
    },
  },
  {
    id: 'outcome-enrich',
    type: 'hiw2OutcomeCard',
    position: { x: OUTCOMES_X, y: OUTCOMES_START_Y },
    data: { icon: '\uD83D\uDD17', title: 'Enrich', badge: 'ENRICH', items: ['Audience overlap', 'Partner enrichment'], colorKey: 'enrich' },
  },
  {
    id: 'outcome-plan',
    type: 'hiw2OutcomeCard',
    position: { x: OUTCOMES_X, y: OUTCOMES_START_Y + OUTCOME_CARD_H + OUTCOME_CARD_GAP },
    data: { icon: '\uD83D\uDCCB', title: 'Plan', badge: 'PLAN', items: ['Planning with deduped reach insights'], colorKey: 'plan' },
  },
  {
    id: 'outcome-activate',
    type: 'hiw2OutcomeCard',
    position: { x: OUTCOMES_X, y: OUTCOMES_START_Y + (OUTCOME_CARD_H + OUTCOME_CARD_GAP) * 2 },
    data: { icon: '\uD83C\uDFAF', title: 'Activate', badge: 'ACTIVATE', items: ['Cross-device targeting', 'Frequency capping'], colorKey: 'activate' },
  },
  {
    id: 'outcome-measure',
    type: 'hiw2OutcomeCard',
    position: { x: OUTCOMES_X, y: OUTCOMES_START_Y + (OUTCOME_CARD_H + OUTCOME_CARD_GAP) * 3 },
    data: { icon: '\uD83D\uDCCA', title: 'Measure', badge: 'MEASURE', items: ['Attribution', 'Lift', 'Conversion analysis'], colorKey: 'measure' },
  },
];

const arrowEnd = {
  type: MarkerType.ArrowClosed,
  width: 14,
  height: 14,
  color: '#0284c7',
};

const smoothPath = { borderRadius: 10 };

const initialEdges = [
  {
    id: 'e-pub',
    source: 'src-publisher',
    target: 'idr-engine',
    targetHandle: 'in-top',
    pathOptions: smoothPath,
    markerEnd: arrowEnd,
  },
  {
    id: 'e-tapad',
    type: 'straight',
    source: 'src-crm',
    target: 'idr-engine',
    targetHandle: 'in-mid',
    markerEnd: arrowEnd,
  },
  {
    id: 'e-gr',
    source: 'src-graph',
    target: 'idr-engine',
    targetHandle: 'in-bot',
    pathOptions: smoothPath,
    markerEnd: arrowEnd,
  },
  {
    id: 'e-eng-ig',
    type: 'straight',
    source: 'idr-engine',
    sourceHandle: 'out',
    target: 'identity-graph',
    markerEnd: arrowEnd,
  },
  {
    id: 'e-ig-p',
    source: 'identity-graph',
    sourceHandle: 'out-top',
    target: 'resolved-person',
    targetHandle: 'person',
    pathOptions: smoothPath,
    markerEnd: arrowEnd,
  },
  {
    id: 'e-ig-hh',
    source: 'identity-graph',
    sourceHandle: 'out-bot',
    target: 'resolved-household',
    targetHandle: 'household',
    pathOptions: smoothPath,
    markerEnd: arrowEnd,
  },
  {
    id: 'e-res-p-cr',
    source: 'resolved-person',
    target: 'clean-room',
    targetHandle: 'cr-in-top',
    pathOptions: smoothPath,
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
  {
    id: 'e-res-hh-cr',
    source: 'resolved-household',
    target: 'clean-room',
    targetHandle: 'cr-in-bot',
    pathOptions: smoothPath,
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
  {
    id: 'e-partner-cr',
    type: 'straight',
    source: 'partner',
    sourceHandle: 'partner-out',
    target: 'clean-room',
    targetHandle: 'cr-from-partner',
    label: 'Privacy-safe data join',
    labelStyle: { fontSize: 11, fill: '#888', fontWeight: 500 },
    labelBgStyle: { fill: '#ffffff', fillOpacity: 1 },
    labelBgPadding: [6, 4] as [number, number],
    labelBgBorderRadius: 4,
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
  {
    id: 'e-cr-enrich',
    type: 'smoothstep',
    source: 'clean-room',
    sourceHandle: 'cr-to-outcomes',
    target: 'outcome-enrich',
    targetHandle: 'outcome-in',
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
  {
    id: 'e-cr-plan',
    type: 'smoothstep',
    source: 'clean-room',
    sourceHandle: 'cr-to-outcomes',
    target: 'outcome-plan',
    targetHandle: 'outcome-in',
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
  {
    id: 'e-cr-activate',
    type: 'smoothstep',
    source: 'clean-room',
    sourceHandle: 'cr-to-outcomes',
    target: 'outcome-activate',
    targetHandle: 'outcome-in',
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
  {
    id: 'e-cr-measure',
    type: 'smoothstep',
    source: 'clean-room',
    sourceHandle: 'cr-to-outcomes',
    target: 'outcome-measure',
    targetHandle: 'outcome-in',
    markerEnd: arrowEnd,
    style: { stroke: '#0284c7', strokeWidth: 2 },
  },
] as unknown as Edge[];

function IdrOverviewFlowInner() {
  const [nodes, , onNodesChange] = useNodesState(initialNodes);
  const [edges, , onEdgesChange] = useEdgesState(initialEdges);
  const [zoom, setZoom] = useState(0.75);

  const onInit = useCallback((instance: ReactFlowInstance) => {
    window.requestAnimationFrame(() => {
      instance.fitView({ padding: 0.01, maxZoom: 0.75, minZoom: 0.75, duration: 0 });
    });
    setTimeout(() => {
      const vp = instance.getViewport();
      instance.setViewport({ x: 20, y: vp.y, zoom: 0.75 }, { duration: 0 });
    }, 150);
  }, []);

  const onMoveEnd: OnMoveEnd = useCallback((_event, viewport) => {
    setZoom(viewport.zoom);
  }, []);

  const { getNodes } = useReactFlow();

  const exportImage = useCallback(() => {
    const viewport = document.querySelector('.hiw2-react-flow .react-flow__viewport') as HTMLElement | null;
    if (!viewport) return;

    const nodes = getNodes();
    const bounds = getNodesBounds(nodes);
    const scale = 2;
    const padding = 50;
    const imageWidth = Math.ceil((bounds.width + padding * 2) * scale);
    const imageHeight = Math.ceil((bounds.height + padding * 2) * scale);
    const tx = (-bounds.x + padding) * scale;
    const ty = (-bounds.y + padding) * scale;

    // Fix edge SVGs: set explicit dimensions so they survive cloning
    const edgeSvgs = viewport.querySelectorAll<SVGSVGElement>('svg.react-flow__edges');
    const savedSvgStyles: string[] = [];
    edgeSvgs.forEach((svg) => {
      savedSvgStyles.push(svg.style.cssText);
      svg.style.width = `${bounds.width + padding * 2}px`;
      svg.style.height = `${bounds.height + padding * 2}px`;
      svg.style.position = 'absolute';
    });

    // Fix marker refs for html-to-image
    const base = window.location.href.replace(/#.*$/, '');
    const markerEls = viewport.querySelectorAll('[marker-end], [marker-start]');
    const savedMarkers: { el: Element; attr: string; val: string }[] = [];
    markerEls.forEach((el) => {
      for (const attr of ['marker-end', 'marker-start']) {
        const val = el.getAttribute(attr);
        if (val?.startsWith('url(#')) {
          savedMarkers.push({ el, attr, val });
          el.setAttribute(attr, val.replace('url(#', `url(${base}#`));
        }
      }
    });

    toPng(viewport, {
      width: imageWidth,
      height: imageHeight,
      backgroundColor: '#ffffff',
      pixelRatio: 1,
      filter: (node: Element) => {
        const cls = (node as HTMLElement).classList;
        if (!cls) return true;
        return !cls.contains('react-flow__minimap') &&
               !cls.contains('react-flow__controls') &&
               !cls.contains('react-flow__background');
      },
      style: {
        width: `${imageWidth}px`,
        height: `${imageHeight}px`,
        transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
      },
    }).then((dataUrl) => {
      restore();
      const link = document.createElement('a');
      link.download = 'idr-how-it-works.png';
      link.href = dataUrl;
      link.click();
    }).catch(() => restore());

    function restore() {
      edgeSvgs.forEach((svg, i) => { svg.style.cssText = savedSvgStyles[i]; });
      savedMarkers.forEach(({ el, attr, val }) => el.setAttribute(attr, val));
    }
  }, [getNodes]);

  return (
    <>
    <div className="hiw2-toolbar">
      <span className="hiw2-zoom-label">{Math.round(zoom * 100)}%</span>
      <button type="button" className="hiw2-export-btn" onClick={exportImage}>Export PNG</button>
    </div>
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      defaultEdgeOptions={{
        type: 'smoothstep',
        style: { stroke: '#0284c7', strokeWidth: 2 },
      }}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      panOnDrag
      zoomOnScroll
      panOnScroll={false}
      zoomOnPinch
      zoomOnDoubleClick
      selectionOnDrag={false}
      preventScrolling
      minZoom={0.28}
      maxZoom={1.68}
      onInit={onInit}
      onMoveEnd={onMoveEnd}
      className="hiw2-react-flow"
    >
      <Controls showInteractive={false} />
      <MiniMap
        nodeStrokeWidth={3}
        pannable
        zoomable
        nodeColor={() => '#0284c7'}
        maskColor="rgba(2,132,199,0.08)"
        className="hiw2-minimap"
      />
      <Background gap={18} size={1} variant={BackgroundVariant.Dots} color="var(--border)" />
    </ReactFlow>
    </>
  );
}

export function IdrOverviewFlow() {
  return (
    <div className="hiw2-flow-wrap">
      <ReactFlowProvider>
        <IdrOverviewFlowInner />
      </ReactFlowProvider>
    </div>
  );
}
