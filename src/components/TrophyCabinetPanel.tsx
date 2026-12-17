import { useMemo, useState } from 'react';
import { Award, Lock, Trophy } from 'lucide-react';
import {
  ACHIEVEMENTS,
  AchievementCategory,
  AchievementDefinition,
  AchievementTier,
} from '../data/achievements';

interface TrophyCabinetPanelProps {
  unlocked: Record<string, number>;
}

const TIER_COLORS: Record<
  AchievementTier,
  { ring: string; fill: string; text: string; label: string }
> = {
  gold: {
    ring: '#FBBF24',
    fill: '#78350F',
    text: 'text-amber-300',
    label: 'Gold',
  },
  silver: {
    ring: '#CBD5E1',
    fill: '#334155',
    text: 'text-slate-200',
    label: 'Silver',
  },
  bronze: {
    ring: '#D97706',
    fill: '#451A03',
    text: 'text-amber-500',
    label: 'Bronze',
  },
};

export function AchievementMedallionSvg({
  def,
  isUnlocked,
  size = 44,
}: {
  def: AchievementDefinition;
  isUnlocked: boolean;
  size?: number;
}) {
  const palette = TIER_COLORS[def.tier];
  const stroke = isUnlocked ? palette.ring : '#334155';
  const fill = isUnlocked ? palette.fill : '#111622';
  const textFill = isUnlocked ? '#FFFFFF' : '#475569';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className="shrink-0"
      aria-hidden="true"
    >
      <polygon
        points="24,3 42,13.5 42,34.5 24,45 6,34.5 6,13.5"
        fill={fill}
        stroke={stroke}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <polygon
        points="24,8 37.5,15.8 37.5,32.2 24,40 10.5,32.2 10.5,15.8"
        fill="none"
        stroke={stroke}
        strokeOpacity={isUnlocked ? 0.55 : 0.25}
        strokeWidth="1"
      />
      <text
        x="24"
        y="25.5"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={def.badgeCode.length >= 3 ? '10.5' : '12'}
        fontWeight="800"
        fontFamily="monospace"
        fill={textFill}
      >
        {def.badgeCode}
      </text>
    </svg>
  );
}

function formatUnlockDate(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return 'Unlocked';
  }
}

export default function TrophyCabinetPanel({ unlocked }: TrophyCabinetPanelProps) {
  const [filter, setFilter] = useState<'all' | AchievementCategory>('all');

  const unlockedCount = useMemo(
    () => ACHIEVEMENTS.filter((a) => Boolean(unlocked[a.id])).length,
    [unlocked]
  );

  const visible = useMemo(() => {
    const list =
      filter === 'all'
        ? ACHIEVEMENTS
        : ACHIEVEMENTS.filter((a) => a.category === filter);
    return [...list].sort((a, b) => {
      const aDone = unlocked[a.id] ? 1 : 0;
      const bDone = unlocked[b.id] ? 1 : 0;
      return bDone - aDone;
    });
  }, [filter, unlocked]);

  const pct = Math.round((unlockedCount / ACHIEVEMENTS.length) * 100);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            Trophy Cabinet &amp; Milestones
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Complete racecraft, engineering, and Championship feats to earn medallions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md border border-white/15 bg-[#0B0D11] p-0.5 text-xs">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'racecraft', label: 'Racecraft' },
                { id: 'championship', label: 'Championship' },
                { id: 'engineering', label: 'Engineering' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                  filter === item.id
                    ? 'bg-[#E10600] text-white font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="text-right font-mono tabular-nums pl-2">
            <div className="text-xs font-bold text-white">
              {unlockedCount} / {ACHIEVEMENTS.length}
            </div>
            <div className="w-24 h-1.5 bg-slate-800 rounded overflow-hidden mt-1">
              <div
                className="h-full bg-amber-400 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[290px] overflow-y-auto pr-1">
        {visible.map((def) => {
          const ts = unlocked[def.id];
          const isUnlocked = Boolean(ts);
          const tier = TIER_COLORS[def.tier];
          return (
            <div
              key={def.id}
              className={`p-3 rounded-lg border flex items-start gap-3 transition-colors ${
                isUnlocked
                  ? 'bg-[#1B202C]/90 border-amber-400/35'
                  : 'bg-[#0B0D11]/65 border-white/8 opacity-70'
              }`}
            >
              <AchievementMedallionSvg def={def} isUnlocked={isUnlocked} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-display text-xs font-bold text-white truncate">
                    {def.title}
                  </div>
                  {isUnlocked ? (
                    <Award className={`w-3.5 h-3.5 shrink-0 ${tier.text}`} />
                  ) : (
                    <Lock className="w-3 h-3 shrink-0 text-slate-500" />
                  )}
                </div>
                <p className="text-[11px] text-slate-400 leading-snug mt-0.5">
                  {def.description}
                </p>
                <div className="flex items-center justify-between mt-1.5 text-[10px] font-mono uppercase tracking-wider">
                  <span className={isUnlocked ? tier.text : 'text-slate-500'}>
                    {tier.label} · {def.category}
                  </span>
                  <span className={isUnlocked ? 'text-emerald-400' : 'text-slate-500'}>
                    {isUnlocked ? formatUnlockDate(ts) : 'Locked'}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
