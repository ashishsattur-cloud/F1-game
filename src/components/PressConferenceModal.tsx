import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Flag, Mic, Quote, Sparkles, X } from 'lucide-react';
import pressBackdropUrl from '../assets/images/f1_press_room_backdrop_1797962771760.jpg';
import type { CareerState, StoryChoiceEffect, WeatherPreset } from '../types/game';
import {
  applyPressConferenceResult,
  buildPressConference,
  PERK_META,
  PressChoice,
  PressConferenceSummary,
} from '../engine/pressConference';

interface PressConferenceModalProps {
  career: CareerState;
  weatherPreset: WeatherPreset;
  mode: 'prompt' | 'conference';
  willLaunchRaceOnFinish: boolean;
  onEnterConference: () => void;
  onSkip: () => void;
  onCloseToPaddock: () => void;
  onCommitResult: (updatedCareer: CareerState, launchAfter: boolean) => void;
}

function formatEffectLine(effect: StoryChoiceEffect): string {
  const parts: string[] = [];
  if (effect.morale) parts.push(`${effect.morale > 0 ? '+' : ''}${effect.morale} Morale`);
  if (effect.fanHype) parts.push(`${effect.fanHype > 0 ? '+' : ''}${effect.fanHype} Hype`);
  if (effect.rivalHeat) parts.push(`${effect.rivalHeat > 0 ? '+' : ''}${effect.rivalHeat} Heat`);
  if (effect.reputation) parts.push(`${effect.reputation > 0 ? '+' : ''}${effect.reputation} Rep`);
  if (effect.engPoints) parts.push(`+${effect.engPoints} Eng Pts`);
  if (effect.credits) parts.push(`+${effect.credits} CR`);
  return parts.join(' · ');
}

export default function PressConferenceModal({
  career,
  weatherPreset,
  mode,
  willLaunchRaceOnFinish,
  onEnterConference,
  onSkip,
  onCloseToPaddock,
  onCommitResult,
}: PressConferenceModalProps) {
  const session = useMemo(
    () => buildPressConference(career, weatherPreset),
    // Freeze session questions for the round once modal mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [career.season, career.roundIndex]
  );

  const [step, setStep] = useState<'q1' | 'q2' | 'rival'>('q1');
  const [choice1, setChoice1] = useState<PressChoice | null>(null);
  const [choice2, setChoice2] = useState<PressChoice | null>(null);
  const [reactionLine, setReactionLine] = useState<string | null>(null);
  const [summary, setSummary] = useState<PressConferenceSummary | null>(null);
  const [committedCareer, setCommittedCareer] = useState<CareerState | null>(null);
  const [flashActive, setFlashActive] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);

  const triggerFlash = () => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 180);
  };

  useEffect(() => {
    if (mode === 'conference') {
      triggerFlash();
    }
  }, [mode]);

  useEffect(() => {
    if (mode !== 'conference') return;
    const t = window.setInterval(() => {
      if (Math.random() < 0.45) {
        triggerFlash();
      }
    }, 3400);
    return () => window.clearInterval(t);
  }, [mode]);

  const handleSelectChoice = (picked: PressChoice) => {
    triggerFlash();
    if (step === 'q1') {
      setChoice1(picked);
      setReactionLine(`${picked.reaction} (${formatEffectLine(picked.effect)})`);
      window.setTimeout(() => {
        setStep('q2');
      }, 280);
      return;
    }

    if (step === 'q2') {
      setChoice2(picked);
      const firstId = choice1?.id ?? session.questions[0].choices[0].id;
      const result = applyPressConferenceResult(career, session, firstId, picked.id);
      setCommittedCareer(result.updated);
      setSummary(result.summary);
      setReactionLine(`${picked.reaction} (${formatEffectLine(picked.effect)})`);
      window.setTimeout(() => {
        triggerFlash();
        setStep('rival');
      }, 280);
    }
  };

  const activeQuestion = step === 'q1' ? session.questions[0] : session.questions[1];

  if (mode === 'prompt') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
        <div className="relative w-full max-w-lg overflow-hidden rounded-xl border border-[#D4AF37]/40 bg-[#090B10] shadow-2xl">
          {!bgFailed && (
            <img
              src={pressBackdropUrl}
              alt="Grand Prix media room"
              referrerPolicy="no-referrer"
              onError={() => setBgFailed(true)}
              className="absolute inset-0 h-full w-full object-cover opacity-35"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/85 to-[#090B10]/70" />

          <div className="relative p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-mono text-[#D4AF37] tabular-nums">
                  <Mic className="w-3.5 h-3.5" />
                  <span>Pre-Race Media Room</span>
                  <span aria-hidden="true">·</span>
                  <span>Round {session.roundNumber}</span>
                  <span aria-hidden="true">·</span>
                  <span>{session.country}</span>
                </div>
                <h2 className="font-display text-2xl font-bold text-white tracking-tight text-balance">
                  Press Conference Awaits
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Journalists want your take on{' '}
                  <span className="text-white font-medium">
                    {session.questions[0].topicLabel}
                  </span>{' '}
                  and{' '}
                  <span className="text-white font-medium">
                    {session.questions[1].topicLabel}
                  </span>
                  , with {session.rivalPreview.rivalName} ready to respond. Earn story boosts, credits, and a one-race perk.
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseToPaddock}
                aria-label="Close"
                className="p-2 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onEnterConference}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-[#D4AF37] hover:bg-[#e4c150] text-[#090B10] text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Mic className="w-4 h-4" />
                Attend Press Conference
              </button>
              <button
                type="button"
                onClick={onSkip}
                className="min-h-[44px] px-4 py-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                Skip to Track
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#090B10]">
      {/* Night-Luxe Media Backdrop + Graceful CSS Fallback */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 22% 18%, rgba(212,175,55,0.16), transparent 46%), radial-gradient(circle at 80% 14%, rgba(225,6,0,0.14), transparent 42%), #090B10',
        }}
      />
      {!bgFailed && (
        <img
          src={pressBackdropUrl}
          alt="Grand Prix press conference room"
          referrerPolicy="no-referrer"
          onError={() => setBgFailed(true)}
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/70 to-[#090B10]/65" />

      {/* Subtle Live Camera Flash Layer (compositor opacity only) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-150"
        style={{
          opacity: flashActive ? 0.22 : 0,
          background:
            'radial-gradient(circle at 68% 28%, rgba(255,255,255,0.95), rgba(255,248,220,0.35) 36%, transparent 72%)',
        }}
      />

      {/* Media Room Stage */}
      <div className="relative w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl border border-white/15 bg-[#0C0F16]/88 backdrop-blur-md shadow-2xl">
        {/* Top Broadcast Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-7 py-4 border-b border-white/10">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-300">
            <Mic className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span className="text-[#D4AF37] font-semibold">Official Press Conference</span>
            <span aria-hidden="true">·</span>
            <span>
              Season {session.season}, Round {session.roundNumber}
            </span>
            <span aria-hidden="true">·</span>
            <span>{session.circuitName}</span>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-xs font-mono text-slate-400 tabular-nums">
              {step === 'q1' ? 'Question 1 of 2' : step === 'q2' ? 'Question 2 of 2' : 'Rival Response'}
            </div>
            <button
              type="button"
              onClick={() => {
                if (committedCareer) {
                  onCommitResult(committedCareer, false);
                } else {
                  onSkip();
                }
              }}
              className="px-3 py-1.5 rounded-md border border-white/15 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              {step === 'rival' ? 'Close' : 'Skip Press'}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-8 space-y-6">
          {step !== 'rival' ? (
            <>
              {/* Journalist Prompt */}
              <div className="space-y-2.5 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="text-[#D4AF37] font-medium">
                    {activeQuestion.topicLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{activeQuestion.journalist}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeQuestion.outlet}</span>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white leading-snug tracking-tight text-balance">
                  &ldquo;{activeQuestion.prompt}&rdquo;
                </h2>
              </div>

              {/* Reaction Line from Previous Answer */}
              {reactionLine && (
                <div className="px-4 py-2.5 rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/8 text-xs text-slate-200 font-mono tabular-nums">
                  {reactionLine}
                </div>
              )}

              {/* 3 Interactive Stance Choices */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {activeQuestion.choices.map((c) => {
                  const isBold = c.tone === 'bold';
                  const isComposed = c.tone === 'composed';
                  const perkInfo = c.perkId ? PERK_META[c.perkId] : null;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectChoice(c)}
                      className={`group text-left p-4 rounded-lg border transition-all duration-150 flex flex-col justify-between gap-4 cursor-pointer min-h-[164px] ${
                        isBold
                          ? 'border-[#E10600]/35 bg-[#160D10]/80 hover:border-[#E10600] hover:bg-[#1E1014]/90'
                          : isComposed
                            ? 'border-[#D4AF37]/30 bg-[#13110C]/80 hover:border-[#D4AF37] hover:bg-[#1A160E]/90'
                            : 'border-white/15 bg-[#0F131C]/80 hover:border-white/40 hover:bg-[#151B27]/90'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              isBold
                                ? 'text-[#ff5952]'
                                : isComposed
                                  ? 'text-[#D4AF37]'
                                  : 'text-slate-300'
                            }`}
                          >
                            {isBold ? 'Bold' : isComposed ? 'Composed' : 'Team-First'}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
                        </div>
                        <div className="font-display text-base font-bold text-white leading-snug">
                          {c.label}
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          &ldquo;{c.quote}&rdquo;
                        </p>
                      </div>

                      <div className="space-y-1 pt-2 border-t border-white/10 text-[11px] font-mono tabular-nums">
                        <div className="text-slate-300">{formatEffectLine(c.effect)}</div>
                        {perkInfo && step === 'q2' && (
                          <div className="text-[#D4AF37]">
                            Perk: {perkInfo.label}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            summary && (
              <div className="space-y-6">
                {/* Rival Follow-Up Quote */}
                <div className="rounded-lg border border-white/15 bg-[#090B10]/85 p-5 sm:p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <Quote className="w-4 h-4 text-[#E10600]" />
                      <span className="font-semibold text-white">
                        {summary.rivalFollowUp.rivalName}
                      </span>
                      <span aria-hidden="true" className="text-slate-500">·</span>
                      <span className="font-mono text-slate-400">
                        {summary.rivalFollowUp.teamShortName}
                      </span>
                    </div>
                    <span className="font-mono text-[#E10600]">
                      {summary.rivalFollowUp.toneLabel}
                    </span>
                  </div>
                  <p className="font-display text-xl sm:text-2xl font-bold text-white leading-snug text-balance">
                    {summary.rivalFollowUp.quote}
                  </p>
                </div>

                {/* Headlines + Rewards Summary */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-white/10 bg-[#090B10]/75 p-4 space-y-1.5">
                    <div className="text-xs font-mono text-slate-400">
                      Tomorrow’s Front Page
                    </div>
                    <div className="font-display text-base font-bold text-white">
                      {summary.headlineTitle}
                    </div>
                    <div className="text-xs font-mono text-slate-300 tabular-nums pt-1">
                      {formatEffectLine(summary.totalDelta)}
                    </div>
                  </div>

                  {summary.perkUnlocked && (
                    <div className="rounded-lg border border-[#D4AF37]/45 bg-[#161209]/80 p-4 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-mono text-[#D4AF37]">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Active Race-Day Perk · Round {summary.perkUnlocked.round}</span>
                      </div>
                      <div className="font-display text-base font-bold text-white">
                        {summary.perkUnlocked.label}
                      </div>
                      <div className="text-xs text-slate-300">
                        {summary.perkUnlocked.detail}
                      </div>
                    </div>
                  )}
                </div>

                {/* Finish Actions */}
                <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (committedCareer) {
                        onCommitResult(committedCareer, false);
                      } else {
                        onCloseToPaddock();
                      }
                    }}
                    className="min-h-[44px] px-4 py-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Return to Paddock
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (committedCareer) {
                        onCommitResult(committedCareer, willLaunchRaceOnFinish || true);
                      }
                    }}
                    className="min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E10600] hover:bg-[#c50500] text-white text-sm font-semibold transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <Flag className="w-4 h-4" />
                    Head to Starting Grid
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
