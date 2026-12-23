import React from 'react';
import { formatMetricValue, getRecordValue, getTierBreakdown, LEED_TIERS, TIER_ORDER } from '../data/leedData';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import type { CountryLeedRecord, MetricMode, TierFilter } from '../types/leed';

interface LeaderboardCardProps {
  rank: number;
  prevRank?: number;
  record: CountryLeedRecord;
  metric: MetricMode;
  tier: TierFilter;
  onSelect: (id: string) => void;
  demoMode: boolean;
}

const LeaderboardCard: React.FC<LeaderboardCardProps> = ({
  rank,
  prevRank,
  record,
  metric,
  tier,
  onSelect,
  demoMode,
}) => {
  const targetVal = getRecordValue(record, metric, tier);
  const animatedVal = useAnimatedNumber(targetVal, 540, metric);
  const breakdown = getTierBreakdown(record, metric);
  const total = Math.max(
    0.0001,
    breakdown.platinum + breakdown.gold + breakdown.silver + breakdown.certified
  );

  const delta = prevRank !== undefined ? prevRank - rank : 0;
  const activeColor = tier === 'all' ? '#7CE8FF' : LEED_TIERS[tier].color;

  return (
    <button
      type="button"
      onClick={() => !demoMode && onSelect(record.id)}
      disabled={demoMode}
      className={`group relative flex flex-col justify-between rounded-xl px-3 py-2 text-left transition-all duration-300 border border-white/[0.06] bg-white/[0.025] ${
        demoMode ? 'cursor-default' : 'hover:bg-white/[0.065] hover:border-sky-300/30 cursor-pointer'
      }`}
    >
      {/* Top row: Rank, ISO code badge, Country, Value */}
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="font-mono text-[11px] font-semibold leading-none tracking-tight tabular-nums"
            style={{ color: rank === 1 ? '#7CE8FF' : rank === 2 ? '#E2E8F0' : '#94A3B8' }}
          >
            #{rank}
          </span>
          <span className="inline-flex items-center justify-center px-1 py-0.5 rounded bg-white/[0.07] font-mono text-[9px] font-medium text-slate-300/90 leading-none shrink-0">
            {record.isoCode}
          </span>
          <span className="text-[11px] lg:text-[12.5px] font-medium text-slate-100 truncate tracking-[-0.01em] group-hover:text-white transition-colors">
            {record.shortName}
          </span>
          {delta !== 0 && (
            <span
              className={`font-mono text-[9.5px] font-semibold leading-none px-1 py-0.5 rounded shrink-0 transition-all duration-300 ${
                delta > 0
                  ? 'text-[#7CE8FF] bg-[#7CE8FF]/15'
                  : 'text-[#F5B942] bg-[#F5B942]/12'
              }`}
            >
              {delta > 0 ? `▲${delta}` : `▼${Math.abs(delta)}`}
            </span>
          )}
        </div>

        <span
          className="font-mono text-[11px] lg:text-[12.5px] font-semibold tabular-nums leading-none shrink-0 transition-colors duration-300"
          style={{ color: tier === 'all' ? '#F8FAFC' : activeColor }}
        >
          {formatMetricValue(animatedVal, metric)}
        </span>
      </div>

      {/* Mini stacked horizontal official LEED tier bar */}
      <div className="flex items-center gap-1.5">
        <div className="flex h-[5px] flex-1 overflow-hidden rounded-full bg-slate-800/80 gap-[1.5px]">
          {TIER_ORDER.map((tid) => {
            const pct = (breakdown[tid] / total) * 100;
            const isDim = tier !== 'all' && tier !== tid;
            return (
              <div
                key={tid}
                className="h-full rounded-[1px] transition-all duration-500 ease-out"
                style={{
                  width: `${pct}%`,
                  backgroundColor: LEED_TIERS[tid].color,
                  opacity: isDim ? 0.16 : 0.95,
                  boxShadow:
                    !isDim && tier === tid ? `0 0 8px ${LEED_TIERS[tid].color}` : undefined,
                }}
              />
            );
          })}
        </div>
        <span className="font-mono text-[9.5px] text-slate-400/80 leading-none tabular-nums shrink-0 w-[30px] text-right">
          {metric === 'gsm' ? 'GSM' : 'PROJ'}
        </span>
      </div>
    </button>
  );
};

interface LeaderboardDockProps {
  records: CountryLeedRecord[];
  metric: MetricMode;
  tier: TierFilter;
  prevRanks: Record<string, number>;
  onSelectCountry: (id: string) => void;
  demoMode: boolean;
}

export const LeaderboardDock: React.FC<LeaderboardDockProps> = ({
  records,
  metric,
  tier,
  prevRanks,
  onSelectCountry,
  demoMode,
}) => {
  const top5 = [...records]
    .sort((a, b) => getRecordValue(b, metric, tier) - getRecordValue(a, metric, tier))
    .slice(0, 5);

  const tierLabel =
    tier === 'all' ? 'ALL OFFICIAL TIERS' : `${LEED_TIERS[tier].label.toUpperCase()} · ${LEED_TIERS[tier].points.toUpperCase()}`;

  return (
    <div className="pointer-events-auto mx-auto w-full max-w-[1260px] px-4">
      <div className="glass-dock rounded-2xl border border-white/[0.09] px-3.5 py-2.5">
        <div className="flex items-center justify-between mb-1.5 px-1">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-semibold tracking-[0.14em] uppercase text-slate-300/85">
              Top 5 Leaderboard Index
            </span>
            <span className="h-1 w-1 rounded-full bg-slate-500/70" />
            <span
              className="font-mono text-[10px] font-medium tracking-[0.06em] uppercase transition-colors duration-300"
              style={{ color: tier === 'all' ? '#7CE8FF' : LEED_TIERS[tier].color }}
            >
              {tierLabel}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-3 text-[10px] text-slate-400/85">
            {TIER_ORDER.map((tid) => (
              <span
                key={tid}
                className={`inline-flex items-center gap-1 transition-opacity duration-300 ${
                  tier !== 'all' && tier !== tid ? 'opacity-30' : 'opacity-95'
                }`}
              >
                <span
                  className="inline-block h-[6px] w-[6px] rounded-full"
                  style={{
                    backgroundColor: LEED_TIERS[tid].color,
                    boxShadow: `0 0 6px ${LEED_TIERS[tid].color}66`,
                  }}
                />
                <span>{LEED_TIERS[tid].shortLabel}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-5 gap-2">
          {top5.map((rec, i) => (
            <LeaderboardCard
              key={rec.id}
              rank={i + 1}
              prevRank={prevRanks[rec.id]}
              record={rec}
              metric={metric}
              tier={tier}
              onSelect={onSelectCountry}
              demoMode={demoMode}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
