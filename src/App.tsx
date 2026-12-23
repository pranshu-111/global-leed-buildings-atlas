import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Layers, Map, Play, Square, Upload } from 'lucide-react';
import { LeedAtlasEngine } from './scene/LeedAtlasEngine';
import {
  DEFAULT_LEED_DATA,
  formatMetricValue,
  getRecordValue,
  getTierBreakdown,
  LEED_TIERS,
  TIER_ORDER,
} from './data/leedData';
import { LeaderboardDock } from './components/LeaderboardDock';
import { CsvUploadModal } from './components/CsvUploadModal';
import { DEMO_DURATION_S } from './utils/demoDirector';
import type {
  CountryLeedRecord,
  DemoSnapshot,
  HoverPayload,
  MetricMode,
  ProjectedCallout,
  TierFilter,
  ViewMode,
} from './types/leed';

const TIER_PILLS: Array<{ id: TierFilter; label: string; points?: string; color?: string }> = [
  { id: 'all', label: 'All Tiers' },
  { id: 'platinum', label: 'Platinum', points: '80+', color: LEED_TIERS.platinum.color },
  { id: 'gold', label: 'Gold', points: '60–79', color: LEED_TIERS.gold.color },
  { id: 'silver', label: 'Silver', points: '50–59', color: LEED_TIERS.silver.color },
  { id: 'certified', label: 'Certified', points: '40–49', color: LEED_TIERS.certified.color },
];

const INITIAL_DEMO: DemoSnapshot = {
  active: false,
  completed: false,
  elapsed: 0,
  progress: 0,
  phase: 'idle',
  caption: '',
  subCaption: '',
  showCallouts: false,
  activeCalloutOpacity: 0,
  suggestedTier: 'all',
  morph: 0,
  tilt: 0,
  barRise: 1,
  spotStrength: 0,
};

function computeRanks(
  records: CountryLeedRecord[],
  metric: MetricMode,
  tier: TierFilter
): Record<string, number> {
  const sorted = [...records].sort(
    (a, b) => getRecordValue(b, metric, tier) - getRecordValue(a, metric, tier)
  );
  const map: Record<string, number> = {};
  sorted.forEach((r, idx) => {
    map[r.id] = idx + 1;
  });
  return map;
}

export function App() {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<LeedAtlasEngine | null>(null);

  // Direct DOM refs for 60fps zero-re-render 3D projected callout positioning
  const chnCalloutRef = useRef<HTMLDivElement>(null);
  const indCalloutRef = useRef<HTMLDivElement>(null);
  const chnLineRef = useRef<SVGLineElement>(null);
  const indLineRef = useRef<SVGLineElement>(null);
  const chnDotRef = useRef<SVGCircleElement>(null);
  const indDotRef = useRef<SVGCircleElement>(null);

  const [records, setRecords] = useState<CountryLeedRecord[]>(DEFAULT_LEED_DATA);
  const [isCustomData, setIsCustomData] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [metric, setMetric] = useState<MetricMode>('gsm');
  const [tier, setTier] = useState<TierFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('globe');
  const [csvOpen, setCsvOpen] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverPayload | null>(null);
  const [demoState, setDemoState] = useState<DemoSnapshot>(INITIAL_DEMO);

  // Track previous ranks for animated ▲/▼ rank change badges
  const lastRanksRef = useRef<Record<string, number>>(computeRanks(DEFAULT_LEED_DATA, 'gsm', 'all'));
  const [prevRanks, setPrevRanks] = useState<Record<string, number>>({});

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3400);
  }, []);

  const applyTierChange = useCallback(
    (nextTier: TierFilter, currentRecords?: CountryLeedRecord[], currentMetric?: MetricMode) => {
      const recs = currentRecords ?? records;
      const met = currentMetric ?? metric;
      setPrevRanks(lastRanksRef.current);
      const nextRanks = computeRanks(recs, met, nextTier);
      lastRanksRef.current = nextRanks;
      setTier(nextTier);
      engineRef.current?.setTier(nextTier);
    },
    [records, metric]
  );

  // Keep refs for callbacks inside Three.js engine loop
  const recordsRef = useRef(records);
  const metricRef = useRef(metric);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);
  useEffect(() => {
    metricRef.current = metric;
  }, [metric]);

  const updateProjectedCalloutDom = useCallback((callouts: Record<string, ProjectedCallout>) => {
    const syncOne = (
      data: ProjectedCallout | undefined,
      box: HTMLDivElement | null,
      line: SVGLineElement | null,
      dot: SVGCircleElement | null
    ) => {
      if (!data || !box || !line || !dot) return;
      if (!data.visible) {
        box.style.visibility = 'hidden';
        line.style.visibility = 'hidden';
        dot.style.visibility = 'hidden';
        return;
      }
      box.style.visibility = 'visible';
      line.style.visibility = 'visible';
      dot.style.visibility = 'visible';
      box.style.transform = `translate3d(${data.x.toFixed(1)}px, ${data.y.toFixed(1)}px, 0)`;

      const boxWidth = box.offsetWidth || 220;
      const boxHeight = box.offsetHeight || 68;
      const targetX = data.x < data.anchorX ? data.x + boxWidth - 4 : data.x + 4;
      const targetY = data.y + boxHeight * 0.5;

      line.setAttribute('x1', data.anchorX.toFixed(1));
      line.setAttribute('y1', data.anchorY.toFixed(1));
      line.setAttribute('x2', targetX.toFixed(1));
      line.setAttribute('y2', targetY.toFixed(1));

      dot.setAttribute('cx', data.anchorX.toFixed(1));
      dot.setAttribute('cy', data.anchorY.toFixed(1));
    };

    syncOne(callouts.chn, chnCalloutRef.current, chnLineRef.current, chnDotRef.current);
    syncOne(callouts.ind, indCalloutRef.current, indLineRef.current, indDotRef.current);
  }, []);

  // Initialize Three.js cinema engine once
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const engine = new LeedAtlasEngine(mount, DEFAULT_LEED_DATA, {
      onHoverChange: (payload) => setHoverInfo(payload),
      onSelectCountry: () => {
        // Optional subtle selection hook
      },
      onDemoTick: (snap) => {
        setDemoState(snap);
        if (snap.morph > 0.55) {
          setViewMode('mercator');
        } else {
          setViewMode('globe');
        }
      },
      onDemoTierTrigger: (nextTier) => {
        setPrevRanks(lastRanksRef.current);
        const nextRanks = computeRanks(recordsRef.current, metricRef.current, nextTier);
        lastRanksRef.current = nextRanks;
        setTier(nextTier);
      },
      onDemoComplete: () => {
        // Keep clean outro frame locked for a polished ending; user can click Replay or interact
        setDemoState((prev) => ({ ...prev, active: false, completed: true }));
      },
      onCalloutsProject: updateProjectedCalloutDom,
    });

    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [updateProjectedCalloutDom]);

  const handleToggleMetric = (nextMetric: MetricMode) => {
    if (demoState.active || nextMetric === metric) return;
    // Clear rank delta badges when changing units so deltas always reflect tier shifts within one metric
    setPrevRanks({});
    lastRanksRef.current = computeRanks(records, nextMetric, tier);
    setMetric(nextMetric);
    engineRef.current?.setMetric(nextMetric);
  };

  const handleToggleView = (nextMode: ViewMode) => {
    if (demoState.active || nextMode === viewMode) return;
    setViewMode(nextMode);
    engineRef.current?.setViewMode(nextMode);
  };

  const handlePlayDemo = () => {
    setCsvOpen(false);
    setHoverInfo(null);
    setMetric('gsm');
    engineRef.current?.setMetric('gsm');
    setPrevRanks({});
    lastRanksRef.current = computeRanks(records, 'gsm', 'all');
    setTier('all');
    setViewMode('globe');
    engineRef.current?.startDemo();
  };

  const handleStopDemo = () => {
    engineRef.current?.stopDemo(true);
    setDemoState(INITIAL_DEMO);
  };

  const handleDataLoaded = (newRecords: CountryLeedRecord[], summary: string) => {
    setRecords(newRecords);
    setIsCustomData(true);
    setPrevRanks({});
    lastRanksRef.current = computeRanks(newRecords, metric, tier);
    engineRef.current?.rebuildBars(newRecords);
    showToast(summary);
  };

  const handleResetDefault = () => {
    setRecords(DEFAULT_LEED_DATA);
    setIsCustomData(false);
    setPrevRanks({});
    lastRanksRef.current = computeRanks(DEFAULT_LEED_DATA, metric, tier);
    engineRef.current?.rebuildBars(DEFAULT_LEED_DATA);
    showToast('Restored USGBC 2025 anchor dataset (31 markets).');
  };

  const handleSelectCountry = (id: string) => {
    engineRef.current?.flyToCountry(id);
  };

  const chinaRecord = useMemo(() => records.find((r) => r.id === 'chn'), [records]);
  const indiaRecord = useMemo(() => records.find((r) => r.id === 'ind'), [records]);

  const isRecordingMode = demoState.active;
  const showOutroLock = demoState.completed && demoState.phase === 'outro';
  const hideEditControls = isRecordingMode;

  const formattedClock = `${Math.floor(demoState.elapsed)
    .toString()
    .padStart(2, '0')} / ${DEMO_DURATION_S.toFixed(0)}s`;

  const calloutAlpha = isRecordingMode && demoState.showCallouts ? demoState.activeCalloutOpacity : 0;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#050811] text-slate-100 select-none">
      {/* 1. Full-Viewport WebGL 3D Canvas */}
      <div ref={mountRef} className="absolute inset-0 z-0" />

      {/* 2. Ultra-thin Top Edge Progress Hairline during 20s Demo */}
      {isRecordingMode && (
        <div className="pointer-events-none fixed top-0 left-0 right-0 z-40 h-[2px] bg-white/[0.06]">
          <div
            className="h-full bg-gradient-to-r from-[#2AD68B] via-[#7CE8FF] to-[#F5B942] shadow-[0_0_12px_rgba(124,232,255,0.8)]"
            style={{ width: `${(demoState.progress * 100).toFixed(2)}%` }}
          />
        </div>
      )}

      {/* 3. SVG Leader Lines for Asia Focus Callouts (3s-8s) */}
      <svg
        className="pointer-events-none fixed inset-0 z-10 h-full w-full transition-opacity duration-200"
        style={{ opacity: calloutAlpha }}
      >
        <line
          ref={chnLineRef}
          stroke="rgba(245, 185, 66, 0.90)"
          strokeWidth="1.6"
          strokeDasharray="4 3"
          style={{ visibility: 'hidden' }}
        />
        <circle
          ref={chnDotRef}
          r="5"
          fill="#F5B942"
          stroke="#050811"
          strokeWidth="1.5"
          style={{ visibility: 'hidden' }}
        />
        <line
          ref={indLineRef}
          stroke="rgba(124, 232, 255, 0.95)"
          strokeWidth="1.6"
          strokeDasharray="4 3"
          style={{ visibility: 'hidden' }}
        />
        <circle
          ref={indDotRef}
          r="5"
          fill="#7CE8FF"
          stroke="#050811"
          strokeWidth="1.5"
          style={{ visibility: 'hidden' }}
        />
      </svg>

      {/* 4. Floating 3D-Anchored Callout Tags (Asia Focus 3s-8s) */}
      <div
        className="pointer-events-none fixed inset-0 z-20 transition-opacity duration-200"
        style={{ opacity: calloutAlpha }}
      >
        {/* Mainland China */}
        <div
          ref={chnCalloutRef}
          style={{ visibility: 'hidden' }}
          className="fixed left-0 top-0 glass-callout rounded-xl border border-[#F5B942]/45 px-3.5 py-2.5 min-w-[235px]"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[10px] font-semibold tracking-[0.12em] uppercase text-[#F5B942]">
              #1 outside US
            </span>
            <span className="font-mono text-[10px] text-slate-400">CN</span>
          </div>
          <div className="text-[14px] font-semibold text-white tracking-[-0.015em] mt-0.5">
            Mainland China
          </div>
          {chinaRecord && (
            <div className="flex items-baseline gap-2 mt-1 font-mono tabular-nums">
              <span className="text-[13px] font-semibold text-[#F5B942]">
                {chinaRecord.totalGsmM.toFixed(2)}M GSM
              </span>
              <span className="text-[10.5px] text-slate-300/80">
                {chinaRecord.totalProjects.toLocaleString('en-US')} projects
              </span>
            </div>
          )}
        </div>

        {/* India */}
        <div
          ref={indCalloutRef}
          style={{ visibility: 'hidden' }}
          className="fixed left-0 top-0 glass-callout rounded-xl border border-[#7CE8FF]/55 px-3.5 py-2.5 min-w-[242px]"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-[0.12em] uppercase text-[#7CE8FF]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#7CE8FF] animate-soft-pulse" />
              #2 outside US
            </span>
            <span className="font-mono text-[10px] text-slate-400">IN</span>
          </div>
          <div className="text-[14px] font-semibold text-white tracking-[-0.015em] mt-0.5">
            India
          </div>
          {indiaRecord && (
            <div className="flex items-baseline gap-2 mt-1 font-mono tabular-nums">
              <span className="text-[13px] font-semibold text-[#7CE8FF]">
                {indiaRecord.totalGsmM.toFixed(2)}M GSM
              </span>
              <span className="text-[10.5px] text-slate-300/80">
                {indiaRecord.totalProjects.toLocaleString('en-US')} projects
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 5. Top HUD Bar (Minimalist Editorial Layout for 1920x1080) */}
      <header className="pointer-events-none fixed top-0 left-0 right-0 z-30 flex items-start justify-between px-6 pt-5 pb-3 gap-4">
        {/* Top-Left Title + Official LEED Tier Filter Pills */}
        <div className="flex flex-col gap-2.5 pointer-events-auto">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#7CE8FF] shadow-[0_0_8px_#7CE8FF]" />
              <span className="font-mono text-[10px] font-medium tracking-[0.18em] uppercase text-sky-200/75">
                {isCustomData ? 'Custom CSV Dataset' : 'USGBC 2025 Rankings'} · {records.length} Markets
              </span>
            </div>
            <h1 className="text-[22px] sm:text-[26px] font-semibold tracking-[-0.03em] leading-none text-white drop-shadow-[0_4px_20px_rgba(0,0,0,0.85)]">
              Global LEED Buildings Atlas
            </h1>
          </div>

          {/* Official LEED Tier Filter Pills (kept visible in demo so 13s-17s auto-click reads clearly!) */}
          <div className="glass-pill inline-flex items-center gap-1 rounded-full border border-white/[0.09] p-1 w-fit flex-nowrap whitespace-nowrap">
            {TIER_PILLS.map((pill) => {
              const active = tier === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => !isRecordingMode && applyTierChange(pill.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium tracking-[-0.005em] whitespace-nowrap shrink-0 transition-all duration-300 ${
                    isRecordingMode ? 'cursor-default' : 'cursor-pointer'
                  } ${
                    active
                      ? 'bg-white/[0.12] text-white shadow-[0_0_16px_rgba(124,232,255,0.18)] border border-white/25'
                      : 'text-slate-300/80 border border-transparent hover:text-white hover:bg-white/[0.05]'
                  }`}
                  style={
                    active && pill.color
                      ? {
                          borderColor: `${pill.color}88`,
                          backgroundColor: `${pill.color}1F`,
                          boxShadow: `0 0 18px ${pill.color}33`,
                        }
                      : undefined
                  }
                >
                  {pill.color && (
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: pill.color,
                        boxShadow: active ? `0 0 8px ${pill.color}` : undefined,
                      }}
                    />
                  )}
                  <span>{pill.label}</span>
                  {pill.points && (
                    <span className="font-mono text-[9.5px] text-slate-400/90 hidden lg:inline">
                      {pill.points}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Top-Right Controls */}
        <div className="flex items-center gap-2 pointer-events-auto shrink-0 whitespace-nowrap">
          {!hideEditControls ? (
            <>
              {/* 3D Globe <-> Flat Mercator Morph Toggle */}
              <div className="glass-pill hidden md:inline-flex items-center rounded-full border border-white/[0.09] p-1 shrink-0 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => handleToggleView('globe')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    viewMode === 'globe'
                      ? 'bg-sky-400/20 text-white border border-sky-300/40'
                      : 'text-slate-400 border border-transparent hover:text-slate-100'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5 shrink-0" />
                  <span>Globe</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleView('mercator')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    viewMode === 'mercator'
                      ? 'bg-sky-400/20 text-white border border-sky-300/40'
                      : 'text-slate-400 border border-transparent hover:text-slate-100'
                  }`}
                >
                  <Map className="h-3.5 w-3.5 shrink-0" />
                  <span>Mercator</span>
                </button>
              </div>

              {/* Metric Toggle: Certified Area · M GSM <-> Certified Projects */}
              <div className="glass-pill inline-flex items-center rounded-full border border-white/[0.09] p-1 shrink-0 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => handleToggleMetric('gsm')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    metric === 'gsm'
                      ? 'bg-white/[0.13] text-white border border-white/25'
                      : 'text-slate-400 border border-transparent hover:text-slate-100'
                  }`}
                  title="Certified Area · Millions of Gross Square Meters"
                >
                  <Layers className="h-3 w-3 text-[#7CE8FF] shrink-0" />
                  <span>M GSM</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleMetric('projects')}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    metric === 'projects'
                      ? 'bg-white/[0.13] text-white border border-white/25'
                      : 'text-slate-400 border border-transparent hover:text-slate-100'
                  }`}
                  title="Certified Projects"
                >
                  <span>Projects</span>
                </button>
              </div>

              {/* Subtle Upload USGBC CSV icon button */}
              <button
                type="button"
                onClick={() => setCsvOpen(true)}
                className="glass-pill inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full border border-white/[0.10] text-slate-300 hover:border-sky-300/45 hover:text-white transition-all cursor-pointer"
                title="Upload USGBC CSV"
                aria-label="Upload USGBC CSV"
              >
                <Upload className="h-3.5 w-3.5" />
              </button>

              {/* Play 20s Demo Button */}
              <button
                type="button"
                onClick={handlePlayDemo}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#7CE8FF]/55 bg-gradient-to-r from-[#0ea5e9]/35 to-[#2ad68b]/25 px-3.5 py-1.5 text-[11.5px] font-semibold text-white whitespace-nowrap shrink-0 shadow-[0_0_24px_rgba(124,232,255,0.28)] hover:from-[#0ea5e9]/50 hover:to-[#2ad68b]/35 hover:border-[#7CE8FF]/80 transition-all cursor-pointer"
              >
                <Play className="h-3 w-3 fill-[#7CE8FF] text-[#7CE8FF] shrink-0" />
                <span>{showOutroLock ? 'Replay 20s Demo' : 'Play 20s Demo'}</span>
              </button>
            </>
          ) : (
            /* Minimal recording-safe progress pill during 20s Demo */
            <button
              type="button"
              onClick={handleStopDemo}
              className="group glass-pill inline-flex items-center gap-2 rounded-full border border-white/[0.12] px-3 py-1.5 text-[11px] font-mono text-slate-200 hover:border-rose-400/50 transition-all cursor-pointer"
              title="Stop demo"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400 animate-soft-pulse" />
              <span className="tabular-nums tracking-tight">{formattedClock}</span>
              <Square className="h-2.5 w-2.5 text-slate-400 group-hover:text-rose-300 fill-current ml-0.5" />
            </button>
          )}
        </div>
      </header>

      {/* 6. Demo Story Caption Overlay (lower-left during story, centered on 17s-20s outro hold) */}
      {(isRecordingMode || showOutroLock) && demoState.caption && (
        <div
          className={`pointer-events-none fixed bottom-[122px] z-20 transition-all duration-500 ${
            demoState.phase === 'outro'
              ? 'left-1/2 -translate-x-1/2 text-center'
              : 'left-6 text-left'
          }`}
        >
          <div className="glass-callout inline-flex flex-col rounded-2xl border border-white/[0.11] px-4 py-2.5">
            <span className="text-[15px] sm:text-[17px] font-semibold tracking-[-0.02em] text-white leading-snug">
              {demoState.caption}
            </span>
            <span className="font-mono text-[10.5px] text-sky-200/75 tracking-[0.04em] mt-0.5">
              {demoState.subCaption}
            </span>
          </div>
        </div>
      )}

      {/* 7. Subtle Hover Tooltip (Interactive Mode Only) */}
      {!isRecordingMode && hoverInfo && (
        <div
          className="pointer-events-none fixed z-30 glass-callout rounded-xl border border-sky-300/35 px-3.5 py-2.5 min-w-[218px]"
          style={{
            left: Math.min(window.innerWidth - 245, hoverInfo.screenX + 18),
            top: Math.max(88, Math.min(window.innerHeight - 230, hoverInfo.screenY - 24)),
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="rounded bg-white/10 px-1 py-0.5 font-mono text-[9.5px] text-sky-200">
                {hoverInfo.record.isoCode}
              </span>
              <span className="text-[13px] font-semibold text-white">
                {hoverInfo.record.name}
              </span>
            </div>
            {hoverInfo.record.rankOutsideUS && (
              <span className="font-mono text-[9.5px] text-[#7CE8FF] shrink-0">
                #{hoverInfo.record.rankOutsideUS} ex-US
              </span>
            )}
          </div>

          <div className="flex items-baseline gap-2 mt-1.5 font-mono tabular-nums">
            <span className="text-[15px] font-semibold text-white">
              {formatMetricValue(getRecordValue(hoverInfo.record, metric, tier), metric)}
            </span>
            <span className="text-[10.5px] text-slate-400">
              {metric === 'gsm' ? 'M GSM' : 'Projects'} ·{' '}
              {tier === 'all' ? 'All Tiers' : LEED_TIERS[tier].label}
            </span>
          </div>

          {/* Official tier breakdown mini table */}
          <div className="mt-2 pt-2 border-t border-white/[0.08] grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10px] tabular-nums">
            {TIER_ORDER.map((tid) => {
              const b = getTierBreakdown(hoverInfo.record, metric);
              return (
                <div key={tid} className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-slate-300/85">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: LEED_TIERS[tid].color }}
                    />
                    {LEED_TIERS[tid].shortLabel}
                  </span>
                  <span className="text-slate-100">
                    {formatMetricValue(b[tid], metric)}
                  </span>
                </div>
              );
            })}
          </div>
          {hoverInfo.record.highlightNote && (
            <div className="mt-1.5 text-[10px] text-sky-200/70">
              {hoverInfo.record.highlightNote}
            </div>
          )}
        </div>
      )}

      {/* 8. Subtle Toast Feedback (CSV Upload / Reset) */}
      {toastMsg && (
        <div className="pointer-events-none fixed top-20 left-1/2 -translate-x-1/2 z-40 glass-pill rounded-full border border-[#2AD68B]/40 px-4 py-1.5 text-xs font-medium text-emerald-100">
          {toastMsg}
        </div>
      )}

      {/* 9. Bottom Floating Glassmorphic Dock: Top 5 Leaderboard Index + Tiny Footer Credit */}
      <footer className="pointer-events-none fixed bottom-0 left-0 right-0 z-20 flex flex-col items-center pb-2 gap-1.5">
        <LeaderboardDock
          records={records}
          metric={metric}
          tier={tier}
          prevRanks={prevRanks}
          onSelectCountry={handleSelectCountry}
          demoMode={isRecordingMode}
        />
        <p className="font-mono text-[10px] tracking-[0.03em] text-slate-300/65 text-center px-4 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
          Anchor data: USGBC 2025 rankings · Tier splits illustrative (CSV upload ready)
        </p>
      </footer>

      {/* 10. CSV Upload Modal */}
      <CsvUploadModal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        onDataLoaded={handleDataLoaded}
        onResetDefault={handleResetDefault}
        isCustomData={isCustomData}
      />
    </div>
  );
}

export default App;
