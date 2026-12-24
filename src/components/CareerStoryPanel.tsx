import React, { useMemo, useState } from 'react';
import {
  Flame,
  Mail,
  Mic,
  Newspaper,
  Sparkles,
  TrendingUp,
  Trophy,
  Wrench,
  CheckCircle2,
} from 'lucide-react';
import type { CareerState, CareerStoryCategory } from '../types/game';
import {
  applyStoryChoice,
  getCareerChapter,
  getMoraleLabel,
  getRivalHeatLabel,
  getTitleBattleInfo,
  markAllStoryRead,
  sanitizeStoryState,
} from '../engine/careerStory';
import { getActiveRacePerkForRound } from '../engine/pressConference';

interface CareerStoryPanelProps {
  career: CareerState;
  onUpdateCareer: (next: CareerState) => void;
  onOpenPressConference?: () => void;
  pressCompletedThisRound?: boolean;
}

type StoryFilter = 'all' | 'headline' | 'team' | 'rival';

const CATEGORY_LABEL: Record<CareerStoryCategory, string> = {
  headline: 'Press Edition',
  boss: 'Team Principal',
  engineer: 'Race Engineering',
  rival: 'Rival Quote',
  breakthrough: 'Breakthrough Spec',
};

function formatDeltaSummary(effect: {
  morale?: number;
  reputation?: number;
  rivalHeat?: number;
  fanHype?: number;
  credits?: number;
  engPoints?: number;
}): string {
  const parts: string[] = [];
  if (effect.morale) parts.push(`${effect.morale > 0 ? '+' : ''}${effect.morale} Morale`);
  if (effect.reputation) parts.push(`${effect.reputation > 0 ? '+' : ''}${effect.reputation} Rep`);
  if (effect.fanHype) parts.push(`${effect.fanHype > 0 ? '+' : ''}${effect.fanHype} Hype`);
  if (effect.rivalHeat) parts.push(`${effect.rivalHeat > 0 ? '+' : ''}${effect.rivalHeat} Heat`);
  if (effect.engPoints) parts.push(`+${effect.engPoints} Eng Pts`);
  if (effect.credits) parts.push(`+${effect.credits} CR`);
  return parts.join(' · ');
}

export default function CareerStoryPanel({
  career,
  onUpdateCareer,
  onOpenPressConference,
  pressCompletedThisRound = false,
}: CareerStoryPanelProps) {
  const [filter, setFilter] = useState<StoryFilter>('all');
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  const story = useMemo(
    () =>
      sanitizeStoryState(
        career.story,
        career.driverName,
        career.teamId,
        career.rival?.driverName,
        career.season
      ),
    [career.story, career.driverName, career.teamId, career.rival?.driverName, career.season]
  );

  const chapter = useMemo(
    () => getCareerChapter(career.reputation, career.careerTotals),
    [career.reputation, career.careerTotals]
  );
  const moraleMeta = getMoraleLabel(story.morale);
  const titleBattle = useMemo(() => getTitleBattleInfo(career), [career]);
  const activePerk = useMemo(() => getActiveRacePerkForRound(career), [career]);

  const filteredInbox = useMemo(() => {
    return story.inbox.filter((msg) => {
      if (filter === 'all') return true;
      if (filter === 'headline') return msg.category === 'headline';
      if (filter === 'team')
        return msg.category === 'boss' || msg.category === 'engineer' || msg.category === 'breakthrough';
      return msg.category === 'rival';
    });
  }, [story.inbox, filter]);

  const handleChoose = (msgId: string, choiceId: string) => {
    const res = applyStoryChoice(career, msgId, choiceId);
    if (!res.outcome) return;
    onUpdateCareer(res.updated);
    setFeedbackToast(res.outcome);
    window.setTimeout(() => {
      setFeedbackToast((prev) => (prev === res.outcome ? null : prev));
    }, 4500);
  };

  const handleMarkAllRead = () => {
    onUpdateCareer(markAllStoryRead(career));
  };

  const hasUnread = story.inbox.some((m) => !m.read);

  return (
    <div className="space-y-4">
      {/* Live Title Battle Callout when standings tighten mid/late season */}
      {titleBattle && (
        <div className="rounded-lg border border-[#D4AF37]/50 bg-gradient-to-r from-[#191308] via-[#111218] to-[#1D0B0D] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Trophy className="w-5 h-5 text-[#D4AF37] shrink-0" />
            <div>
              <div className="font-display text-sm font-bold text-white">
                {titleBattle.isLeading
                  ? `Title Battle · Leading ${titleBattle.leaderCode} by ${titleBattle.gapPts} pts`
                  : `Title Battle · Chasing ${titleBattle.leaderCode} (${titleBattle.gapPts} pts behind)`}
              </div>
              <div className="text-xs text-slate-300 font-mono tabular-nums">
                {titleBattle.roundsLeft} {titleBattle.roundsLeft === 1 ? 'round' : 'rounds'} left in Season {career.season}
              </div>
            </div>
          </div>
          <span className="text-xs font-mono text-[#D4AF37] tracking-wide">
            High Stakes
          </span>
        </div>
      )}

      {/* Career Chapter & Live Story Vitals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-lg border border-white/10 bg-[#090B10]/90 p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-mono text-[#D4AF37]">
                Chapter {chapter.index} of 5
              </div>
              <h3 className="font-display text-lg font-bold text-white mt-0.5">
                {chapter.title}
              </h3>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                {chapter.subtitle}
              </p>
            </div>
            <span className="font-mono text-xs text-slate-300 tabular-nums shrink-0">
              {career.reputation} Rep
            </span>
          </div>
          <div className="space-y-1">
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#D4AF37] to-[#f4dc84] transition-all duration-200"
                style={{ width: `${chapter.progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
              <span>{chapter.nextThreshold ? 'Progress to next chapter' : 'Peak career legacy'}</span>
              <span>{chapter.progressPct}%</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-lg border border-white/10 bg-[#090B10]/90 p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Team Morale</span>
              <TrendingUp className="w-3.5 h-3.5 text-[#D4AF37]" />
            </div>
            <div className="mt-2">
              <div className={`font-mono text-xl font-bold tabular-nums ${moraleMeta.toneClass}`}>
                {story.morale}%
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                {moraleMeta.label} · {moraleMeta.costModPct <= 0 ? `${moraleMeta.costModPct}%` : `+${moraleMeta.costModPct}%`} R&amp;D
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#090B10]/90 p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Fan Hype</span>
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
            </div>
            <div className="mt-2">
              <div className="font-mono text-xl font-bold text-white tabular-nums">
                {story.fanHype}%
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                {story.winStreak >= 2
                  ? `${story.winStreak}W streak active`
                  : story.podiumStreak >= 2
                    ? `${story.podiumStreak} podium streak`
                    : 'Crowd building'}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#090B10]/90 p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Rival Heat</span>
              <Flame className="w-3.5 h-3.5 text-[#E10600]" />
            </div>
            <div className="mt-2">
              <div className="font-mono text-xl font-bold text-[#E10600] tabular-nums">
                {story.rivalHeat}%
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                {getRivalHeatLabel(story.rivalHeat)}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#090B10]/90 p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Eng Points</span>
              <Wrench className="w-3.5 h-3.5 text-cyan-300" />
            </div>
            <div className="mt-2">
              <div className="font-mono text-xl font-bold text-cyan-300 tabular-nums">
                {story.engPoints}
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                Discount R&amp;D builds
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Front-Page Headline Showcase */}
      {story.latestHeadline && (
        <div className="rounded-lg border border-[#D4AF37]/30 bg-gradient-to-br from-[#0F1219] via-[#090B10] to-[#170C0E] p-4 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px] font-mono text-[#D4AF37]">
              <Newspaper className="w-3.5 h-3.5" />
              <span>{story.latestHeadline.kicker}</span>
              <span aria-hidden="true">·</span>
              <span>Season {story.latestHeadline.season}, Round {story.latestHeadline.round}</span>
            </div>
            <h3 className="font-display text-xl font-bold text-white mt-1.5 leading-snug">
              {story.latestHeadline.title}
            </h3>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed max-w-3xl">
              {story.latestHeadline.subtitle}
            </p>
            {activePerk && (
              <div className="mt-2.5 text-[11px] font-mono text-[#D4AF37] tabular-nums">
                Active Perk · {activePerk.label} ({activePerk.detail})
              </div>
            )}
          </div>
          {onOpenPressConference && !pressCompletedThisRound && (
            <button
              type="button"
              onClick={onOpenPressConference}
              className="scroll-mt-24 px-3.5 py-2 rounded-md bg-[#D4AF37] hover:bg-[#e5c14d] text-[#090B10] text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Mic className="w-3.5 h-3.5" />
              Press Conference
            </button>
          )}
        </div>
      )}

      {feedbackToast && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-3.5 py-2 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* Filterable Paddock Inbox */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090B10] border border-white/10">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'headline', label: 'Press' },
                { id: 'team', label: 'Team Mail' },
                { id: 'rival', label: 'Rivals' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`scroll-mt-24 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  filter === item.id
                    ? 'bg-[#E10600] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {hasUnread && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="scroll-mt-24 text-xs text-slate-400 hover:text-white underline cursor-pointer whitespace-nowrap"
            >
              Mark all read
            </button>
          )}
        </div>

        {filteredInbox.length === 0 ? (
          <div className="rounded-lg border border-white/10 bg-[#090B10]/70 p-6 text-center text-xs text-slate-400">
            No messages in this section yet. Finish your next Grand Prix to spark new stories.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredInbox.map((msg) => {
              const needsChoice = Boolean(msg.choices && msg.choices.length > 0 && !msg.chosenId);
              return (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    needsChoice
                      ? 'border-[#D4AF37]/45 bg-[#121319]'
                      : msg.category === 'breakthrough'
                        ? 'border-[#D4AF37]/35 bg-[#14110A]'
                        : 'border-white/10 bg-[#090B10]/85'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="font-semibold text-slate-200 truncate">{msg.sender}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{CATEGORY_LABEL[msg.category]}</span>
                    </div>
                    <span className="font-mono tabular-nums shrink-0">
                      S{msg.season} R{msg.round}
                    </span>
                  </div>

                  <div className="font-display text-sm font-bold text-white mt-1.5">
                    {msg.title}
                  </div>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    {msg.body}
                  </p>

                  {msg.choices && msg.choices.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-white/10 space-y-2">
                      {!msg.chosenId ? (
                        <div className="flex flex-wrap gap-2">
                          {msg.choices.map((ch) => (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => handleChoose(msg.id, ch.id)}
                              className={`scroll-mt-24 px-3 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                ch.tone === 'bold'
                                  ? 'border-[#E10600]/60 bg-[#1B0F12] text-red-100 hover:bg-[#E10600] hover:text-white'
                                  : ch.tone === 'composed'
                                    ? 'border-[#D4AF37]/50 bg-[#17140D] text-[#f5de92] hover:bg-[#D4AF37] hover:text-black'
                                    : 'border-white/15 bg-[#131720] text-slate-100 hover:bg-white/15'
                              }`}
                              title={formatDeltaSummary(ch.effect)}
                            >
                              {ch.label}
                              <span className="ml-1.5 font-mono text-[10px] opacity-80">
                                ({formatDeltaSummary(ch.effect)})
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        (() => {
                          const chosen = msg.choices.find((c) => c.id === msg.chosenId);
                          return chosen ? (
                            <div className="text-xs text-emerald-300 flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Replied “{chosen.label}” — {chosen.outcome}
                              </span>
                            </div>
                          ) : null;
                        })()
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
