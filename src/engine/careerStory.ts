import {
  CareerHeadlineCard,
  CareerState,
  CareerStoryCategory,
  CareerStoryChoice,
  CareerStoryMessage,
  CareerStoryState,
  CareerTotals,
  PendingBreakthroughCard,
  RnDLevels,
  StoryChoiceEffect,
  WeatherPhase,
} from '../types/game';
import { CIRCUIT_ORDER, CIRCUITS, TEAMS } from '../data/teamsAndCircuits';

export const MAX_RND_LEVEL = 8;
export const ENG_POINT_VALUE_CR = 45;
export const MAX_INBOX_ITEMS = 8;

export interface CareerChapterInfo {
  index: number;
  title: string;
  subtitle: string;
  nextThreshold: number | null;
  progressPct: number;
}

const TEAM_BOSS_NAMES: Record<string, string> = {
  cobalt_bull: 'Christian Vance',
  scuderia_rosso: 'Matteo Bellini',
  papaya_gp: 'Andrea Mercer',
  silver_arrow: 'Toto Halvorsen',
  emerald_aston: 'Mike Gallagher',
};

const ENGINEER_NAMES: Record<string, string> = {
  cobalt_bull: 'Gianluca Rossi',
  scuderia_rosso: 'Elena Conti',
  papaya_gp: 'Will Bennett',
  silver_arrow: 'Peter Brooks',
  emerald_aston: 'Sam Holloway',
};

const BREAKTHROUGH_SPECS: Record<
  keyof RnDLevels,
  Record<4 | 7, { specName: string; bonusText: string }>
> = {
  aero: {
    4: { specName: 'Aero B-Spec Floor', bonusText: '+3.5% breakthrough cornering downforce' },
    7: { specName: 'Works Aero Package', bonusText: '+4.5% championship aero efficiency' },
  },
  powertrain: {
    4: { specName: 'Spec-2 Hybrid Unit', bonusText: '+3.5% breakthrough straight-line punch' },
    7: { specName: 'Works Qualifier Mode', bonusText: '+4.5% championship top-end surge' },
  },
  chassis: {
    4: { specName: 'B-Spec Lightweight Tub', bonusText: '+3.5% breakthrough mechanical bite' },
    7: { specName: 'Works Active Suspension', bonusText: '+4.5% championship curb & trail stability' },
  },
  tirePreservation: {
    4: { specName: 'Thermal Cooling Ducts B', bonusText: '+6.0% breakthrough rubber longevity' },
    7: { specName: 'Works Rim Blanket Spec', bonusText: '+8.0% championship heat-window control' },
  },
};

export function getBreakthroughSpecInfo(dept: keyof RnDLevels, level: number) {
  if (level === 4 || level === 7) {
    return BREAKTHROUGH_SPECS[dept][level];
  }
  return null;
}

export function getTeamBossName(teamId: string): string {
  return TEAM_BOSS_NAMES[teamId] ?? 'Team Principal';
}

export function getRaceEngineerName(teamId: string): string {
  return ENGINEER_NAMES[teamId] ?? 'Lead Race Engineer';
}

export function clampPct(val: number, fallback = 50): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function getCareerChapter(
  reputation: number,
  totals?: CareerTotals | null
): CareerChapterInfo {
  const champs = totals?.championships ?? 0;
  const wins = totals?.wins ?? 0;
  const score = Math.round(reputation + wins * 5 + champs * 25);

  if (champs >= 1 || score >= 120) {
    return {
      index: 5,
      title: 'Apex Legend',
      subtitle: 'Your name is etched into the championship hall of fame.',
      nextThreshold: null,
      progressPct: 100,
    };
  }
  if (score >= 88) {
    return {
      index: 4,
      title: 'Title Challenger',
      subtitle: 'Every weekend counts as the world championship hangs in the balance.',
      nextThreshold: 120,
      progressPct: Math.round(((score - 88) / (120 - 88)) * 100),
    };
  }
  if (score >= 60) {
    return {
      index: 3,
      title: 'Front-Row Contender',
      subtitle: 'Paddock rumors link you to top seats and factory upgrades.',
      nextThreshold: 88,
      progressPct: Math.round(((score - 60) / (88 - 60)) * 100),
    };
  }
  if (score >= 38) {
    return {
      index: 2,
      title: 'Points Hunter',
      subtitle: 'Steady Sunday drives are winning over the garage and sponsors.',
      nextThreshold: 60,
      progressPct: Math.round(((score - 38) / (60 - 38)) * 100),
    };
  }
  return {
    index: 1,
    title: 'Rising Rookie',
    subtitle: 'Prove your pace, rally the crew, and build momentum from the midfield.',
    nextThreshold: 38,
    progressPct: Math.max(8, Math.round((score / 38) * 100)),
  };
}

export function getMoraleLabel(morale: number): {
  label: string;
  costModPct: number;
  toneClass: string;
} {
  if (morale >= 80) {
    return { label: 'Electric', costModPct: -12, toneClass: 'text-[#D4AF37]' };
  }
  if (morale >= 65) {
    return { label: 'High', costModPct: -6, toneClass: 'text-emerald-400' };
  }
  if (morale >= 40) {
    return { label: 'Steady', costModPct: 0, toneClass: 'text-slate-200' };
  }
  if (morale >= 25) {
    return { label: 'Tense', costModPct: 4, toneClass: 'text-amber-300' };
  }
  return { label: 'Fractured', costModPct: 8, toneClass: 'text-red-400' };
}

export function getRivalHeatLabel(heat: number): string {
  if (heat >= 80) return 'Boiling Point';
  if (heat >= 55) return 'Fierce Duel';
  if (heat >= 30) return 'Heating Up';
  return 'Respectful';
}

export function getTitleBattleInfo(career: CareerState): {
  active: boolean;
  isLeading: boolean;
  gapPts: number;
  leaderCode: string;
  leaderName: string;
  roundsLeft: number;
} | null {
  if (!career.driverStandings || career.driverStandings.length < 2) return null;
  const pRow = career.driverStandings.find((d) => d.isPlayer);
  if (!pRow) return null;
  const leader = career.driverStandings[0];
  const challenger = career.driverStandings.find((d) => !d.isPlayer);
  const roundsLeft = CIRCUIT_ORDER.length - career.roundIndex;
  const isLeading = leader.isPlayer;
  const gapPts = isLeading
    ? Math.max(0, pRow.points - (challenger?.points ?? 0))
    : Math.max(0, leader.points - pRow.points);

  const active = career.roundIndex >= 4 && gapPts <= 42 && (leader.points > 0 || pRow.points > 0);
  if (!active) return null;

  return {
    active,
    isLeading,
    gapPts,
    leaderCode: isLeading ? (challenger?.driverCode ?? 'RIV') : leader.driverCode,
    leaderName: isLeading ? (challenger?.driverName ?? 'Rival') : leader.driverName,
    roundsLeft,
  };
}

export function createDefaultStoryState(
  driverName = 'Alex Mercer',
  teamId = 'emerald_aston',
  rivalName = 'Max Vermeer',
  season = 1
): CareerStoryState {
  const team = TEAMS.find((t) => t.id === teamId) ?? TEAMS[4];
  const boss = getTeamBossName(team.id);
  const openingCircuit = CIRCUITS[CIRCUIT_ORDER[0]]?.name ?? 'Season Opener';
  return {
    morale: 62,
    fanHype: 28,
    rivalHeat: 24,
    winStreak: 0,
    podiumStreak: 0,
    targetStreak: 0,
    bestWinStreak: 0,
    engPoints: 18,
    latestHeadline: {
      kicker: `Season ${season} Preview`,
      title: `${driverName} steps into the ${team.shortName} cockpit`,
      subtitle: `Eyes are on ${openingCircuit} as the new campaign begins against ${rivalName}.`,
      round: 1,
      season,
    },
    inbox: [
      {
        id: `welcome_s${season}`,
        category: 'boss',
        sender: boss,
        role: `${team.shortName} Team Principal`,
        title: `Welcome to Season ${season} — prove yourself from the back`,
        body: `Our car isn't the quickest on the grid yet, so clean laps, overtakes, and beating your teammate will speak louder than raw pace. Deliver at ${openingCircuit} and top teams will notice.`,
        round: 1,
        season,
        read: false,
        choices: [
          {
            id: 'team_first',
            label: 'Rally the crew',
            tone: 'humble',
            effect: { morale: 6, engPoints: 6 },
            outcome: 'Crew morale jumped and the factory unlocked +6 bonus Engineering Pts.',
          },
          {
            id: 'bold_target',
            label: 'Promise podiums',
            tone: 'bold',
            effect: { fanHype: 8, rivalHeat: 8, reputation: 2 },
            outcome: 'Headlines lit up around the paddock and fans rallied behind you.',
          },
        ],
      },
    ],
    breakthroughs: [],
    pendingBreakthrough: null,
  };
}

function sanitizeEffect(raw: unknown): StoryChoiceEffect {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const clampNum = (v: unknown, lim: number) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(-lim, Math.min(lim, Math.round(v)))
      : undefined;
  const out: StoryChoiceEffect = {};
  const morale = clampNum(src.morale, 30);
  const reputation = clampNum(src.reputation, 20);
  const rivalHeat = clampNum(src.rivalHeat, 30);
  const fanHype = clampNum(src.fanHype, 30);
  const credits = clampNum(src.credits, 5000);
  const engPoints = clampNum(src.engPoints, 40);
  if (morale !== undefined) out.morale = morale;
  if (reputation !== undefined) out.reputation = reputation;
  if (rivalHeat !== undefined) out.rivalHeat = rivalHeat;
  if (fanHype !== undefined) out.fanHype = fanHype;
  if (credits !== undefined) out.credits = credits;
  if (engPoints !== undefined) out.engPoints = engPoints;
  return out;
}

function sanitizeChoice(raw: unknown): CareerStoryChoice | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const id = typeof c.id === 'string' ? c.id.slice(0, 24) : '';
  const label = typeof c.label === 'string' ? c.label.slice(0, 36) : '';
  const outcome = typeof c.outcome === 'string' ? c.outcome.slice(0, 120) : '';
  if (!id || !label) return null;
  const tone = c.tone === 'bold' ? 'bold' : c.tone === 'composed' ? 'composed' : 'humble';
  return {
    id,
    label,
    tone,
    effect: sanitizeEffect(c.effect),
    outcome,
  };
}

function sanitizeMessage(raw: unknown): CareerStoryMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const id = typeof m.id === 'string' ? m.id.slice(0, 48) : '';
  const title = typeof m.title === 'string' ? m.title.slice(0, 96) : '';
  const body = typeof m.body === 'string' ? m.body.slice(0, 240) : '';
  if (!id || !title) return null;
  const validCats: CareerStoryCategory[] = ['headline', 'boss', 'engineer', 'rival', 'breakthrough'];
  const category: CareerStoryCategory = validCats.includes(m.category as CareerStoryCategory)
    ? (m.category as CareerStoryCategory)
    : 'boss';
  const choices = Array.isArray(m.choices)
    ? m.choices.map(sanitizeChoice).filter((c): c is CareerStoryChoice => Boolean(c)).slice(0, 3)
    : undefined;
  return {
    id,
    category,
    sender: typeof m.sender === 'string' ? m.sender.slice(0, 40) : 'Paddock',
    role: typeof m.role === 'string' ? m.role.slice(0, 40) : 'Team',
    title,
    body,
    round: Math.max(1, Math.min(25, Math.round(Number(m.round) || 1))),
    season: Math.max(1, Math.min(999, Math.round(Number(m.season) || 1))),
    read: Boolean(m.read),
    ...(choices && choices.length > 0 ? { choices } : {}),
    ...(typeof m.chosenId === 'string' ? { chosenId: m.chosenId.slice(0, 24) } : {}),
  };
}

export function sanitizeStoryState(
  raw: Partial<CareerStoryState> | undefined | null,
  fallbackDriverName = 'Alex Mercer',
  fallbackTeamId = 'emerald_aston',
  fallbackRivalName = 'Max Vermeer',
  fallbackSeason = 1
): CareerStoryState {
  if (!raw || typeof raw !== 'object') {
    return createDefaultStoryState(fallbackDriverName, fallbackTeamId, fallbackRivalName, fallbackSeason);
  }
  const latestHeadline =
    raw.latestHeadline && typeof raw.latestHeadline === 'object' && raw.latestHeadline.title
      ? {
          kicker: String(raw.latestHeadline.kicker ?? '').slice(0, 48),
          title: String(raw.latestHeadline.title).slice(0, 96),
          subtitle: String(raw.latestHeadline.subtitle ?? '').slice(0, 160),
          round: Math.max(1, Math.min(25, Math.round(Number(raw.latestHeadline.round) || 1))),
          season: Math.max(1, Math.min(999, Math.round(Number(raw.latestHeadline.season) || fallbackSeason))),
        }
      : null;
  const inbox = Array.isArray(raw.inbox)
    ? raw.inbox.map(sanitizeMessage).filter((m): m is CareerStoryMessage => Boolean(m)).slice(0, MAX_INBOX_ITEMS)
    : [];
  const breakthroughs = Array.isArray(raw.breakthroughs)
    ? raw.breakthroughs
        .filter((k): k is string => typeof k === 'string' && k.length <= 24)
        .slice(0, 16)
    : [];
  let pendingBreakthrough: PendingBreakthroughCard | null = null;
  if (raw.pendingBreakthrough && typeof raw.pendingBreakthrough === 'object') {
    const pb = raw.pendingBreakthrough;
    const validDepts: Array<keyof RnDLevels> = ['aero', 'powertrain', 'chassis', 'tirePreservation'];
    if (validDepts.includes(pb.dept) && (pb.level === 4 || pb.level === 7)) {
      pendingBreakthrough = {
        dept: pb.dept,
        level: pb.level,
        specName: String(pb.specName ?? '').slice(0, 48),
        bonusText: String(pb.bonusText ?? '').slice(0, 96),
      };
    }
  }
  const validPerks = ['aero_focus', 'power_mode', 'chassis_feel', 'tire_care', 'sponsor_purse'] as const;
  let activeRacePerk: CareerStoryState['activeRacePerk'] = null;
  if (raw.activeRacePerk && typeof raw.activeRacePerk === 'object') {
    const ap = raw.activeRacePerk;
    if (validPerks.includes(ap.id as (typeof validPerks)[number])) {
      activeRacePerk = {
        id: ap.id,
        label: String(ap.label ?? '').slice(0, 36),
        detail: String(ap.detail ?? '').slice(0, 64),
        round: Math.max(1, Math.min(25, Math.round(Number(ap.round) || 1))),
        season: Math.max(1, Math.min(999, Math.round(Number(ap.season) || fallbackSeason))),
      };
    }
  }
  const lastPressRoundKey =
    typeof raw.lastPressRoundKey === 'string' && raw.lastPressRoundKey.length <= 16
      ? raw.lastPressRoundKey
      : '';
  return {
    morale: clampPct(Number(raw.morale ?? 62), 62),
    fanHype: clampPct(Number(raw.fanHype ?? 28), 28),
    rivalHeat: clampPct(Number(raw.rivalHeat ?? 24), 24),
    winStreak: Math.max(0, Math.min(99, Math.round(Number(raw.winStreak) || 0))),
    podiumStreak: Math.max(0, Math.min(99, Math.round(Number(raw.podiumStreak) || 0))),
    targetStreak: Math.max(0, Math.min(99, Math.round(Number(raw.targetStreak) || 0))),
    bestWinStreak: Math.max(0, Math.min(99, Math.round(Number(raw.bestWinStreak) || 0))),
    engPoints: Math.max(0, Math.min(9999, Math.round(Number(raw.engPoints) || 0))),
    latestHeadline,
    inbox,
    breakthroughs,
    pendingBreakthrough,
    ...(lastPressRoundKey ? { lastPressRoundKey } : {}),
    activeRacePerk,
  };
}

export function getUnreadStoryCount(story?: CareerStoryState | null): number {
  if (!story?.inbox) return 0;
  return story.inbox.filter((m) => !m.read || (m.choices && m.choices.length > 0 && !m.chosenId)).length;
}

export function applyStoryChoice(
  career: CareerState,
  messageId: string,
  choiceId: string
): { updated: CareerState; outcome: string | null } {
  const story = sanitizeStoryState(career.story, career.driverName, career.teamId, career.rival?.driverName, career.season);
  const msgIdx = story.inbox.findIndex((m) => m.id === messageId);
  if (msgIdx < 0) return { updated: career, outcome: null };
  const msg = story.inbox[msgIdx];
  if (msg.chosenId || !msg.choices) return { updated: career, outcome: null };
  const choice = msg.choices.find((c) => c.id === choiceId);
  if (!choice) return { updated: career, outcome: null };

  const eff = choice.effect;
  const nextInbox = story.inbox.map((m, idx) =>
    idx === msgIdx ? { ...m, read: true, chosenId: choiceId } : m
  );

  const nextStory: CareerStoryState = {
    ...story,
    morale: clampPct(story.morale + (eff.morale ?? 0), story.morale),
    fanHype: clampPct(story.fanHype + (eff.fanHype ?? 0), story.fanHype),
    rivalHeat: clampPct(story.rivalHeat + (eff.rivalHeat ?? 0), story.rivalHeat),
    engPoints: Math.max(0, story.engPoints + (eff.engPoints ?? 0)),
    inbox: nextInbox,
  };

  return {
    outcome: choice.outcome,
    updated: {
      ...career,
      credits: Math.max(0, career.credits + (eff.credits ?? 0)),
      reputation: clampPct(career.reputation + (eff.reputation ?? 0), career.reputation),
      story: nextStory,
    },
  };
}

export function markAllStoryRead(career: CareerState): CareerState {
  const story = sanitizeStoryState(career.story, career.driverName, career.teamId, career.rival?.driverName, career.season);
  if (story.inbox.every((m) => m.read)) return career;
  return {
    ...career,
    story: {
      ...story,
      inbox: story.inbox.map((m) => ({ ...m, read: true })),
    },
  };
}

export interface PostRaceStoryParams {
  career: CareerState;
  finishPos: number;
  retired: boolean;
  targetMet: boolean;
  beatRival: boolean;
  fastestLapBonus: boolean;
  gridStart?: number;
  weather: WeatherPhase;
  circuitName: string;
  roundNumber: number;
  seasonNumber: number;
  rivalName: string;
  rivalCode: string;
  seasonCompleted: boolean;
  playerRankAfter: number;
  playerChampion: boolean;
  isFirstWin: boolean;
}

export function evolveStoryAfterRace(params: PostRaceStoryParams): {
  nextStory: CareerStoryState;
  streakBonusCredits: number;
  engPointsEarned: number;
  definingHeadline: string;
} {
  const {
    career,
    finishPos,
    retired,
    targetMet,
    beatRival,
    fastestLapBonus,
    gridStart,
    weather,
    circuitName,
    roundNumber,
    seasonNumber,
    rivalName,
    rivalCode,
    seasonCompleted,
    playerRankAfter,
    playerChampion,
    isFirstWin,
  } = params;

  const team = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[4];
  const boss = getTeamBossName(team.id);
  const engineer = getRaceEngineerName(team.id);
  const prev = sanitizeStoryState(career.story, career.driverName, career.teamId, rivalName, seasonNumber);

  const isWet = weather === 'light_rain' || weather === 'heavy_rain';
  const gainedPlaces = gridStart !== undefined && !retired ? gridStart - finishPos : 0;

  const winStreak = !retired && finishPos === 1 ? prev.winStreak + 1 : 0;
  const podiumStreak = !retired && finishPos <= 3 ? prev.podiumStreak + 1 : 0;
  const targetStreak = targetMet ? prev.targetStreak + 1 : 0;
  const bestWinStreak = Math.max(prev.bestWinStreak, winStreak);

  // Reward streaks with modest bonus cash & morale feel
  const streakBonusCredits =
    (winStreak >= 2 ? 150 * Math.min(3, winStreak - 1) : 0) +
    (podiumStreak >= 3 ? 120 : 0) +
    (targetStreak >= 3 ? 100 : 0);

  // Engineering points fuel R&D discounts & breakthrough grind
  const engPointsEarned =
    (retired ? 6 : 12) +
    (targetMet ? 15 : 0) +
    (beatRival ? 10 : 0) +
    (fastestLapBonus ? 8 : 0) +
    (!retired && finishPos === 1 ? 15 : !retired && finishPos <= 3 ? 8 : 0);

  const moraleDelta =
    (retired ? -10 : finishPos === 1 ? 12 : finishPos <= 3 ? 8 : targetMet ? 6 : finishPos <= 7 ? 2 : -6) +
    (beatRival ? 4 : -2) +
    (fastestLapBonus ? 3 : 0);
  const hypeDelta =
    (retired ? -4 : finishPos === 1 ? 12 : finishPos <= 3 ? 7 : gainedPlaces >= 3 ? 6 : 2) +
    (isWet && !retired && finishPos <= 5 ? 5 : 0) +
    (winStreak >= 2 ? 4 : 0);
  const heatDelta = beatRival ? 9 : retired ? -3 : Math.abs(finishPos - 2) <= 2 ? 6 : 3;

  // Dynamic Media Headline based on what actually happened on track
  let headline: CareerHeadlineCard;
  if (seasonCompleted && playerChampion) {
    headline = {
      kicker: `Season ${seasonNumber} Finale`,
      title: `${career.driverName} crowned World Champion`,
      subtitle: `After ${CIRCUIT_ORDER.length} intense rounds, ${team.shortName} celebrates an unforgettable title triumph.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (isFirstWin) {
    headline = {
      kicker: 'Historic Breakthrough',
      title: `Maiden Grand Prix victory at ${circuitName}`,
      subtitle: `${career.driverName} delivers a statement win for ${team.shortName} and sends the paddock into raptures.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (winStreak >= 3) {
    headline = {
      kicker: 'Unstoppable Form',
      title: `${winStreak} straight wins — ${career.driverName} rules ${circuitName}`,
      subtitle: `${rivalName} searches for answers as ${team.shortName} builds a dream momentum run.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (!retired && finishPos === 1 && gridStart === 1) {
    headline = {
      kicker: 'Lights to Flag',
      title: `Dominant pole-to-flag masterclass in ${circuitName}`,
      subtitle: `Flawless pace, razor-sharp exits, and zero mistakes under pressure.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (!retired && finishPos === 1 && isWet) {
    headline = {
      kicker: 'Rain Master',
      title: `${career.driverName} tames the storm at ${circuitName}`,
      subtitle: `Bold grip on soaked tarmac turns chaotic weather into pure gold.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (!retired && finishPos <= 3 && gainedPlaces >= 4) {
    headline = {
      kicker: 'Drive of the Day',
      title: `From P${gridStart} to P${finishPos} — stunner at ${circuitName}`,
      subtitle: `Relentless overtaking turns a tough grid slot into champagne and headlines.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (!retired && finishPos === 1) {
    headline = {
      kicker: `Round ${roundNumber} Winner`,
      title: `${career.driverName} conquers ${circuitName}`,
      subtitle: `${team.shortName} erupts on the pit wall after a thrilling race victory.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (!retired && finishPos <= 3) {
    headline = {
      kicker: 'Podium Finish',
      title: `${team.shortName} back on the podium in ${circuitName}`,
      subtitle: `P${finishPos} keeps championship hopes burning bright${beatRival ? ` ahead of ${rivalCode}` : ''}.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (retired) {
    headline = {
      kicker: 'Heartbreak',
      title: `Drama ends ${career.driverName}'s ${circuitName} run early`,
      subtitle: `The crew promises a swift rebuild ahead of Round ${Math.min(CIRCUIT_ORDER.length, roundNumber + 1)}.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else if (targetMet) {
    headline = {
      kicker: 'Target Secured',
      title: `Composed P${finishPos} delivers big points at ${circuitName}`,
      subtitle: `${boss} praises steady execution as the factory closes in on new upgrades.`,
      round: roundNumber,
      season: seasonNumber,
    };
  } else {
    headline = {
      kicker: `Round ${roundNumber} Debrief`,
      title: `Gritty battle leaves ${career.driverName} P${finishPos}`,
      subtitle: `Tight margins at ${circuitName} keep pressure high heading to the next stop.`,
      round: roundNumber,
      season: seasonNumber,
    };
  }

  const stamp = `s${seasonNumber}r${roundNumber}`;
  const newMsgs: CareerStoryMessage[] = [];

  // Team Principal / Race Engineer interactive debrief
  if (retired) {
    newMsgs.push({
      id: `boss_${stamp}`,
      category: 'boss',
      sender: boss,
      role: `${team.shortName} Team Principal`,
      title: `Tough break at ${circuitName} — how do we respond?`,
      body: `We leave with zero points, but the pace is in the car. Tell the garage how we move forward.`,
      round: roundNumber,
      season: seasonNumber,
      read: false,
      choices: [
        {
          id: 'own_it',
          label: 'Take blame & back crew',
          tone: 'humble',
          effect: { morale: 10, engPoints: 8 },
          outcome: 'The garage respected your honesty — morale surged and engineers pushed overtime.',
        },
        {
          id: 'demand_more',
          label: 'Demand reliability push',
          tone: 'bold',
          effect: { morale: -4, reputation: 3, engPoints: 14 },
          outcome: 'Factory intensity spiked: +14 Engineering Pts, though nerves are slightly frayed.',
        },
      ],
    });
  } else if (finishPos <= 3 || targetMet) {
    newMsgs.push({
      id: `boss_${stamp}`,
      category: 'boss',
      sender: finishPos === 1 ? boss : engineer,
      role: finishPos === 1 ? `${team.shortName} Team Principal` : 'Lead Race Engineer',
      title:
        finishPos === 1
          ? `What a drive! P1 at ${circuitName}!`
          : `Mega shift — P${finishPos} ticks every box`,
      body:
        streakBonusCredits > 0
          ? `Streaks are paying off (+${streakBonusCredits.toLocaleString()} CR bonus). Press wants a soundbite before we pack up.`
          : `The chassis felt alive late in the stint. How do you want to frame today's result?`,
      round: roundNumber,
      season: seasonNumber,
      read: false,
      choices: [
        {
          id: 'credit_factory',
          label: 'Credit the whole factory',
          tone: 'humble',
          effect: { morale: 8, engPoints: 10 },
          outcome: 'Every department loved the shoutout — +8 Morale and +10 Engineering Pts.',
        },
        {
          id: 'call_out_rival',
          label: `Call out ${rivalCode}`,
          tone: 'bold',
          effect: { fanHype: 10, rivalHeat: 12, reputation: 3 },
          outcome: `The clip went viral! Rival heat against ${rivalName} just spiked.`,
        },
        {
          id: 'stay_focused',
          label: 'Stay locked on title',
          tone: 'composed',
          effect: { morale: 4, reputation: 4, credits: 350 },
          outcome: 'Sponsors loved the champion mindset and wired a +350 CR bonus.',
        },
      ],
    });
  } else {
    newMsgs.push({
      id: `eng_${stamp}`,
      category: 'engineer',
      sender: engineer,
      role: 'Lead Race Engineer',
      title: `Data debrief from ${circuitName} (P${finishPos})`,
      body: `We missed the target slot, but tire data gave us clear leads for the next upgrade. What's the priority?`,
      round: roundNumber,
      season: seasonNumber,
      read: false,
      choices: [
        {
          id: 'factory_sim',
          label: 'Put in extra sim work',
          tone: 'composed',
          effect: { morale: 5, engPoints: 12 },
          outcome: 'Late-night sim runs paid off with +12 Engineering Pts.',
        },
        {
          id: 'promise_rebound',
          label: 'Promise a rebound',
          tone: 'bold',
          effect: { fanHype: 6, rivalHeat: 6, credits: 250 },
          outcome: 'Fans stayed loud and sponsors backed the comeback push (+250 CR).',
        },
      ],
    });
  }

  // Rival quote when heat rises or head-to-head swings
  const nextRivalHeat = clampPct(prev.rivalHeat + heatDelta, prev.rivalHeat);
  if (beatRival || nextRivalHeat >= 55 || roundNumber >= 8) {
    newMsgs.push({
      id: `rival_${stamp}`,
      category: 'rival',
      sender: rivalName,
      role: `Championship Rival (${rivalCode})`,
      title: beatRival
        ? `"Enjoy today, ${career.driverCode}."`
        : `"Still chasing our rear wing."`,
      body: beatRival
        ? `"You had the edge at ${circuitName}, I'll give you that. Don't get comfortable — I'm coming back harder next round."`
        : `"Clean race, solid points. Keep pushing though, because we aren't leaving anything on the table."`,
      round: roundNumber,
      season: seasonNumber,
      read: false,
    });
  }

  // Always drop the crisp front-page press card at the top of the feed
  newMsgs.unshift({
    id: `press_${stamp}`,
    category: 'headline',
    sender: 'Apex Paddock Press',
    role: `Round ${roundNumber} Edition`,
    title: headline.title,
    body: headline.subtitle,
    round: roundNumber,
    season: seasonNumber,
    read: false,
  });

  // Reset streak/heat softly if advancing to a brand-new season
  const nextStory: CareerStoryState = {
    morale: clampPct(prev.morale + moraleDelta, prev.morale),
    fanHype: clampPct(prev.fanHype + hypeDelta, prev.fanHype),
    rivalHeat: seasonCompleted ? Math.max(25, Math.round(nextRivalHeat * 0.5)) : nextRivalHeat,
    winStreak: seasonCompleted ? 0 : winStreak,
    podiumStreak: seasonCompleted ? 0 : podiumStreak,
    targetStreak: seasonCompleted ? 0 : targetStreak,
    bestWinStreak,
    engPoints: Math.min(9999, prev.engPoints + engPointsEarned),
    latestHeadline: headline,
    inbox: [...newMsgs, ...prev.inbox].slice(0, MAX_INBOX_ITEMS),
    breakthroughs: prev.breakthroughs,
    pendingBreakthrough:
      seasonCompleted && playerRankAfter === 1 ? prev.pendingBreakthrough : prev.pendingBreakthrough,
  };

  return {
    nextStory,
    streakBonusCredits,
    engPointsEarned,
    definingHeadline: headline.title,
  };
}
