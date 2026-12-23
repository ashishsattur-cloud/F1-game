import {
  ActiveRacePerk,
  CareerState,
  PressPerkId,
  StoryChoiceEffect,
  WeatherPreset,
} from '../types/game';
import { CIRCUIT_ORDER, CIRCUITS, TEAMS } from '../data/teamsAndCircuits';
import {
  clampPct,
  getBreakthroughSpecInfo,
  getTeamBossName,
  getTitleBattleInfo,
  MAX_INBOX_ITEMS,
  sanitizeStoryState,
} from './careerStory';

export type PressTone = 'bold' | 'composed' | 'humble';

export interface PressChoice {
  id: string;
  label: string;
  quote: string;
  tone: PressTone;
  effect: StoryChoiceEffect;
  reaction: string;
  perkId?: PressPerkId;
}

export interface PressQuestion {
  id: string;
  topicId: string;
  topicLabel: string;
  journalist: string;
  outlet: string;
  prompt: string;
  choices: [PressChoice, PressChoice, PressChoice];
}

export interface RivalFollowUp {
  rivalName: string;
  rivalCode: string;
  teamShortName: string;
  teamColor: string;
  toneLabel: string;
  quote: string;
}

export interface PressConferenceSession {
  roundKey: string;
  season: number;
  roundNumber: number;
  circuitName: string;
  country: string;
  questions: [PressQuestion, PressQuestion];
  rivalPreview: {
    rivalName: string;
    rivalCode: string;
    teamShortName: string;
    teamColor: string;
  };
}

export interface PressConferenceSummary {
  totalDelta: StoryChoiceEffect;
  perkUnlocked: ActiveRacePerk | null;
  rivalFollowUp: RivalFollowUp;
  headlineTitle: string;
}

export const PERK_META: Record<PressPerkId, { label: string; detail: string }> = {
  aero_focus: {
    label: 'Aero Confidence',
    detail: '+1.8% cornering downforce this round',
  },
  power_mode: {
    label: 'Quali Engine Focus',
    detail: '+1.8% power unit punch this round',
  },
  chassis_feel: {
    label: 'Dialed Balance',
    detail: '+1.8% mechanical grip this round',
  },
  tire_care: {
    label: 'Smooth Thermal Plan',
    detail: '+4.5% tire longevity this round',
  },
  sponsor_purse: {
    label: 'Sponsor Spotlight',
    detail: '+350 CR bonus after the race',
  },
};

const JOURNALISTS = [
  { name: 'Claire Beaumont', outlet: 'Paddock Weekly' },
  { name: 'Marco Ferretti', outlet: 'AutoSport Global' },
  { name: 'Hannah Lindholm', outlet: 'Pitwall International' },
  { name: 'David Takahashi', outlet: 'Gridline Broadcast' },
  { name: 'Sofia Alvarez', outlet: 'Apex Press Desk' },
  { name: 'Liam O’Connor', outlet: 'Circuit Chronicle' },
];

export function getPressRoundKey(season: number, roundIndex: number): string {
  return `s${Math.max(1, season)}_r${Math.max(1, roundIndex + 1)}`;
}

export function hasCompletedPressForRound(career: CareerState): boolean {
  const key = getPressRoundKey(career.season, career.roundIndex);
  return career.story?.lastPressRoundKey === key;
}

export function getActiveRacePerkForRound(career: CareerState): ActiveRacePerk | null {
  const perk = career.story?.activeRacePerk;
  if (!perk) return null;
  if (perk.season !== career.season || perk.round !== career.roundIndex + 1) {
    return null;
  }
  return perk;
}

function makePerk(id: PressPerkId, season: number, roundNumber: number): ActiveRacePerk {
  const meta = PERK_META[id];
  return {
    id,
    label: meta.label,
    detail: meta.detail,
    round: roundNumber,
    season,
  };
}

function pickJournalist(seed: number, offset: number) {
  return JOURNALISTS[Math.abs(seed + offset * 3) % JOURNALISTS.length];
}

export function buildPressConference(
  career: CareerState,
  weatherPreset: WeatherPreset = 'dynamic'
): PressConferenceSession {
  const season = Math.max(1, career.season);
  const roundIndex = career.roundIndex % CIRCUIT_ORDER.length;
  const roundNumber = roundIndex + 1;
  const roundKey = getPressRoundKey(season, roundIndex);
  const circuitId = CIRCUIT_ORDER[roundIndex];
  const circuit = CIRCUITS[circuitId];
  const team = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[0];
  const boss = getTeamBossName(team.id);
  const rival = career.rival ?? {
    driverCode: 'VER',
    driverName: 'Max Vermeer',
    teamId: 'cobalt_bull',
    teamColor: '#1E40AF',
    playerWins: 0,
    rivalWins: 0,
  };
  const rivalTeam = TEAMS.find((t) => t.id === rival.teamId) ?? TEAMS[0];
  const story = sanitizeStoryState(
    career.story,
    career.driverName,
    career.teamId,
    rival.driverName,
    season
  );
  const titleBattle = getTitleBattleInfo(career);
  const lastRace = career.raceHistory[0] ?? null;
  const playerRow = career.driverStandings.find((d) => d.isPlayer);
  const playerRank = Math.max(1, career.driverStandings.findIndex((d) => d.isPlayer) + 1);
  const playerPts = playerRow?.points ?? 0;
  const seed = season * 17 + roundNumber * 7 + (lastRace?.finishPosition ?? 0);

  const candidates: Array<{ priority: number; q: PressQuestion }> = [];

  // 1. Season Finale
  if (roundNumber >= CIRCUIT_ORDER.length) {
    const j = pickJournalist(seed, 0);
    candidates.push({
      priority: 100,
      q: {
        id: `${roundKey}_finale`,
        topicId: 'season_finale',
        topicLabel: 'Season Finale',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `Final round at ${circuit.name}. After ${CIRCUIT_ORDER.length - 1} battles this year, what message are you taking onto the grid today?`,
        choices: [
          {
            id: 'fin_bold',
            label: 'Leave everything out there',
            quote: 'No holding back. We came to close this season at the very front.',
            tone: 'bold',
            effect: { fanHype: 9, rivalHeat: 8, credits: 260 },
            reaction: 'Cameras erupted as the media room locked in on your fearless finale call.',
            perkId: 'power_mode',
          },
          {
            id: 'fin_comp',
            label: 'Trust our race execution',
            quote: 'Finales are won by clean laps, smart stops, and cool heads.',
            tone: 'composed',
            effect: { morale: 6, engPoints: 5, credits: 180 },
            reaction: 'Pundits praised your championship composure under finale spotlights.',
            perkId: 'tire_care',
          },
          {
            id: 'fin_team',
            label: 'Thank everyone in the garage',
            quote: `Every late night under ${boss} got us here. Tonight is for the whole crew.`,
            tone: 'humble',
            effect: { morale: 10, reputation: 3, credits: 200 },
            reaction: 'Your garage erupted back in the paddock feed.',
            perkId: 'sponsor_purse',
          },
        ],
      },
    });
  }

  // 2. Title Battle
  if (titleBattle) {
    const j = pickJournalist(seed, 1);
    const gapLine = titleBattle.isLeading
      ? `You lead ${titleBattle.leaderName} by ${titleBattle.gapPts} points with ${titleBattle.roundsLeft} to go.`
      : `You sit ${titleBattle.gapPts} points behind ${titleBattle.leaderName} with ${titleBattle.roundsLeft} to go.`;
    candidates.push({
      priority: 95,
      q: {
        id: `${roundKey}_title`,
        topicId: 'title_battle',
        topicLabel: 'Championship Fight',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `${gapLine} Is the pressure starting to tell inside the ${team.shortName} garage?`,
        choices: [
          {
            id: 'tb_bold',
            label: 'Pressure is on them',
            quote: `We love this fight. ${titleBattle.leaderCode} should be looking in the mirrors.`,
            tone: 'bold',
            effect: { fanHype: 8, rivalHeat: 10, credits: 240 },
            reaction: 'The room buzzed immediately — instant front-page quote.',
            perkId: 'power_mode',
          },
          {
            id: 'tb_comp',
            label: 'One weekend at a time',
            quote: 'Points tables do not drive the car. Clean corners and steady pace do.',
            tone: 'composed',
            effect: { morale: 5, engPoints: 4, reputation: 2, credits: 160 },
            reaction: 'Veterans nodded at the textbook championship mindset.',
            perkId: 'aero_focus',
          },
          {
            id: 'tb_team',
            label: 'We win or lose together',
            quote: 'If we keep trusting each other on the pit wall, the trophy takes care of itself.',
            tone: 'humble',
            effect: { morale: 8, fanHype: 4, credits: 180 },
            reaction: 'Engineers back at the factory applauded the calm vote of confidence.',
            perkId: 'tire_care',
          },
        ],
      },
    });
  }

  // 3. Win Streak
  if (story.winStreak >= 2) {
    const j = pickJournalist(seed, 2);
    candidates.push({
      priority: 88,
      q: {
        id: `${roundKey}_winstreak`,
        topicId: 'streak',
        topicLabel: 'Winning Streak',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `${story.winStreak} straight victories. Does the paddock stand any chance of stopping your momentum at ${circuit.name}?`,
        choices: [
          {
            id: 'ws_bold',
            label: 'Call the next win',
            quote: 'The car feels unstoppable right now. Make it one more.',
            tone: 'bold',
            effect: { fanHype: 9, rivalHeat: 9, credits: 260 },
            reaction: 'Reporters scribbled furiously — the target on your back just grew brighter.',
            perkId: 'power_mode',
          },
          {
            id: 'ws_comp',
            label: 'Every Sunday starts at zero',
            quote: 'Last week earns zero points today. We stay sharp from lap one.',
            tone: 'composed',
            effect: { morale: 5, reputation: 3, credits: 200 },
            reaction: 'Sharp, disciplined, and respected across the media room.',
            perkId: 'chassis_feel',
          },
          {
            id: 'ws_team',
            label: 'Credit the pit wall',
            quote: 'Streaks like this belong to the mechanics and strategists, not just me.',
            tone: 'humble',
            effect: { morale: 8, engPoints: 5, credits: 180 },
            reaction: 'The factory sent a quick thank-you note over the radio channel.',
            perkId: 'tire_care',
          },
        ],
      },
    });
  } else if (story.podiumStreak >= 2) {
    const j = pickJournalist(seed, 2);
    candidates.push({
      priority: 80,
      q: {
        id: `${roundKey}_podstreak`,
        topicId: 'streak',
        topicLabel: 'Podium Form',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `${story.podiumStreak} consecutive podiums have turned heads. Are you ready to turn consistency into dominance?`,
        choices: [
          {
            id: 'ps_bold',
            label: 'Only P1 matters now',
            quote: 'Trophies are nice, but we are chasing the top step today.',
            tone: 'bold',
            effect: { fanHype: 7, rivalHeat: 6, credits: 220 },
            reaction: 'The press loved the rising ambition.',
            perkId: 'aero_focus',
          },
          {
            id: 'ps_comp',
            label: 'Keep banking big points',
            quote: 'Consistency wins long seasons. We stay inside the window.',
            tone: 'composed',
            effect: { morale: 5, engPoints: 4, credits: 180 },
            reaction: 'Measured and strategic — classic title contender talk.',
            perkId: 'tire_care',
          },
          {
            id: 'ps_team',
            label: 'Celebrate the progress',
            quote: 'A few rounds ago we were fighting for scraps. Proud of this squad.',
            tone: 'humble',
            effect: { morale: 8, fanHype: 4, credits: 160 },
            reaction: 'Warm applause echoed from the team PR corner.',
            perkId: 'sponsor_purse',
          },
        ],
      },
    });
  }

  // 4. Last Race Outcome (Win / Podium / Tough Result)
  if (lastRace) {
    const j = pickJournalist(seed, 3);
    if (lastRace.finishPosition === 1) {
      candidates.push({
        priority: 76,
        q: {
          id: `${roundKey}_lastwin`,
          topicId: 'last_race',
          topicLabel: 'After Victory',
          journalist: j.name,
          outlet: j.outlet,
          prompt: `Fresh off winning at ${lastRace.circuitName}, what clicked in the cockpit that rivals missed?`,
          choices: [
            {
              id: 'lw_bold',
              label: 'We out-braked everyone',
              quote: 'Late braking, warm rubber, and zero hesitation when it mattered.',
              tone: 'bold',
              effect: { fanHype: 7, rivalHeat: 7, credits: 220 },
              reaction: 'Fans across social feeds lit up over the confident debrief.',
              perkId: 'chassis_feel',
            },
            {
              id: 'lw_comp',
              label: 'Tire window management',
              quote: 'We brought the rubber in gently and had pace when others blistered.',
              tone: 'composed',
              effect: { engPoints: 6, morale: 4, credits: 160 },
              reaction: 'Technical editors loved the insight into your stint control.',
              perkId: 'tire_care',
            },
            {
              id: 'lw_team',
              label: 'Dedicated to the crew',
              quote: `That win was built in the garage by ${team.shortName}.`,
              tone: 'humble',
              effect: { morale: 8, reputation: 2, credits: 200 },
              reaction: 'Sponsor hospitality guests beamed at the spotlight moment.',
              perkId: 'sponsor_purse',
            },
          ],
        },
      });
    } else if (lastRace.finishPosition >= 8) {
      candidates.push({
        priority: 78,
        q: {
          id: `${roundKey}_bounce`,
          topicId: 'last_race',
          topicLabel: 'Bounce-Back',
          journalist: j.name,
          outlet: j.outlet,
          prompt: `P${lastRace.finishPosition} at ${lastRace.circuitName} wasn’t the weekend you wanted. How do you reset for ${circuit.name}?`,
          choices: [
            {
              id: 'bb_bold',
              label: 'Prove the critics wrong',
              quote: 'One tough Sunday changes nothing. Watch how we answer today.',
              tone: 'bold',
              effect: { fanHype: 6, rivalHeat: 6, morale: 4, credits: 180 },
              reaction: 'A defiant tone sparked immediate chatter across the room.',
              perkId: 'power_mode',
            },
            {
              id: 'bb_comp',
              label: 'Own the data and improve',
              quote: 'We reviewed every stint, fixed our balance, and moved straight on.',
              tone: 'composed',
              effect: { engPoints: 6, morale: 5, credits: 160 },
              reaction: 'Calm accountability earned quiet respect from the press corps.',
              perkId: 'chassis_feel',
            },
            {
              id: 'bb_team',
              label: 'Keep heads up in the garage',
              quote: 'Bad luck tests teams. Our morale is stronger because we stuck together.',
              tone: 'humble',
              effect: { morale: 9, reputation: 2, credits: 180 },
              reaction: 'The garage rallied behind your leadership.',
              perkId: 'aero_focus',
            },
          ],
        },
      });
    }
  }

  // 5. Breakthrough Upgrade Installed
  const lastBtKey = story.breakthroughs[story.breakthroughs.length - 1];
  if (story.pendingBreakthrough || lastBtKey) {
    let specTitle = story.pendingBreakthrough?.specName ?? '';
    if (!specTitle && lastBtKey) {
      const [deptRaw, lvlRaw] = lastBtKey.split('_');
      const info = getBreakthroughSpecInfo(
        deptRaw as keyof CareerState['rnd'],
        Number(lvlRaw)
      );
      specTitle = info?.specName ?? 'new factory spec';
    }
    const j = pickJournalist(seed, 4);
    candidates.push({
      priority: 74,
      q: {
        id: `${roundKey}_bt`,
        topicId: 'breakthrough',
        topicLabel: 'Factory Upgrade',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `Spy shots caught your ${specTitle} rolling out of the garage. How big a leap should rivals expect?`,
        choices: [
          {
            id: 'bt_bold',
            label: 'It is a game-changer',
            quote: 'The simulator numbers were unreal. Everyone else is playing catch-up.',
            tone: 'bold',
            effect: { fanHype: 8, rivalHeat: 7, credits: 220 },
            reaction: 'Technical photographers leaned in for one more burst of flashes.',
            perkId: 'aero_focus',
          },
          {
            id: 'bt_comp',
            label: 'Stopwatch will decide',
            quote: 'We trust track correlation over hype. We will let qualifying speak.',
            tone: 'composed',
            effect: { engPoints: 7, morale: 4, credits: 160 },
            reaction: 'Engineering-first restraint impressed the paddock analysts.',
            perkId: 'chassis_feel',
          },
          {
            id: 'bt_team',
            label: 'Built by tireless hands',
            quote: 'Credit to every aero technician who worked overtime to fly it here.',
            tone: 'humble',
            effect: { morale: 9, fanHype: 3, credits: 180 },
            reaction: 'Factory pride surged across the team channels.',
            perkId: 'sponsor_purse',
          },
        ],
      },
    });
  }

  // 6. Contract Renewal Window
  if (career.contract?.pendingSeasonDecision) {
    const j = pickJournalist(seed, 5);
    candidates.push({
      priority: 82,
      q: {
        id: `${roundKey}_contract`,
        topicId: 'contract_window',
        topicLabel: 'Silly Season',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `The contract market is open and rumors link your name across the grid. Are you committed to ${team.name}?`,
        choices: [
          {
            id: 'ct_bold',
            label: 'I want a title-winning car',
            quote: 'My future depends on whoever gives me the fastest machinery.',
            tone: 'bold',
            effect: { fanHype: 7, reputation: 3, rivalHeat: 5, credits: 240 },
            reaction: 'Team principals in the back row immediately raised eyebrows.',
            perkId: 'sponsor_purse',
          },
          {
            id: 'ct_comp',
            label: 'Keep talks behind closed doors',
            quote: 'Contract noise stays off track. Right now I only care about Sunday.',
            tone: 'composed',
            effect: { morale: 5, reputation: 2, credits: 180 },
            reaction: 'Clean deflection — media moved straight on to pace talk.',
            perkId: 'chassis_feel',
          },
          {
            id: 'ct_team',
            label: 'Back the project here',
            quote: `I believe in what ${boss} and this garage are building together.`,
            tone: 'humble',
            effect: { morale: 9, engPoints: 4, credits: 180 },
            reaction: 'Loyalty paid off instantly in team morale.',
            perkId: 'aero_focus',
          },
        ],
      },
    });
  }

  // 7. Wet Weather Forecast
  if (weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain') {
    const j = pickJournalist(seed, 6);
    const rainWord = weatherPreset === 'heavy_rain' ? 'heavy storm' : 'wet track';
    candidates.push({
      priority: 72,
      q: {
        id: `${roundKey}_wet`,
        topicId: 'weather',
        topicLabel: 'Weather Alert',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `Forecasts call for a ${rainWord} at ${circuit.name}. Does rain play into your hands today?`,
        choices: [
          {
            id: 'wt_bold',
            label: 'Bring on the storm',
            quote: 'Rain equalizes the cars and rewards bravery on the brakes.',
            tone: 'bold',
            effect: { fanHype: 7, rivalHeat: 5, credits: 200 },
            reaction: 'Fans love a fearless wet-weather racer.',
            perkId: 'chassis_feel',
          },
          {
            id: 'wt_comp',
            label: 'Survival and clean lines',
            quote: 'Stay off the painted lines, keep heat in the tires, and finish clean.',
            tone: 'composed',
            effect: { morale: 5, engPoints: 5, credits: 160 },
            reaction: 'Smart call for tricky standing water conditions.',
            perkId: 'tire_care',
          },
          {
            id: 'wt_team',
            label: 'Sharp pit-wall timing',
            quote: 'Crossover laps decide wet races. I trust our strategists completely.',
            tone: 'humble',
            effect: { morale: 8, credits: 180 },
            reaction: 'The strategy desk appreciated the calm backing.',
            perkId: 'aero_focus',
          },
        ],
      },
    });
  }

  // 8. Rival Duel / High Heat
  if (story.rivalHeat >= 40 || rival.playerWins + rival.rivalWins >= 2) {
    const j = pickJournalist(seed, 7);
    candidates.push({
      priority: 70,
      q: {
        id: `${roundKey}_rival`,
        topicId: 'rival_duel',
        topicLabel: 'Rival Tension',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `You stand ${rival.playerWins}-${rival.rivalWins} head-to-head against ${rival.driverName} (${rival.driverCode}). Expecting wheel-to-wheel sparks today?`,
        choices: [
          {
            id: 'rv_bold',
            label: 'Never lift first',
            quote: `If ${rival.driverCode} wants the apex, they will have to earn it cleanly.`,
            tone: 'bold',
            effect: { rivalHeat: 10, fanHype: 7, credits: 220 },
            reaction: 'Headline writers immediately grabbed that soundbite.',
            perkId: 'power_mode',
          },
          {
            id: 'rv_comp',
            label: 'Hard but fair racing',
            quote: 'Great rivalries respect the white lines. May the quicker driver win.',
            tone: 'composed',
            effect: { reputation: 3, morale: 4, credits: 180 },
            reaction: 'Fair-play poise struck the right chord with viewers.',
            perkId: 'chassis_feel',
          },
          {
            id: 'rv_team',
            label: 'Focus on our own race',
            quote: 'We are racing the stopwatch, not just one car on the grid.',
            tone: 'humble',
            effect: { morale: 7, engPoints: 4, credits: 160 },
            reaction: 'Your race engineer loved the disciplined approach.',
            perkId: 'tire_care',
          },
        ],
      },
    });
  }

  // 9. Morale Pulse
  if (story.morale < 42) {
    const j = pickJournalist(seed, 8);
    candidates.push({
      priority: 75,
      q: {
        id: `${roundKey}_morale_low`,
        topicId: 'morale',
        topicLabel: 'Inside the Garage',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `Tension appears high around ${team.shortName} this week. Can you lift the garage ahead of lights out?`,
        choices: [
          {
            id: 'ml_bold',
            label: 'Demand sharper focus',
            quote: 'Good teams feel discomfort. We turn frustration into raw pace.',
            tone: 'bold',
            effect: { fanHype: 5, morale: 5, rivalHeat: 4, credits: 180 },
            reaction: 'Direct and demanding — the paddock sat up straight.',
            perkId: 'power_mode',
          },
          {
            id: 'ml_comp',
            label: 'Reset with calm clarity',
            quote: 'No finger-pointing. Clear minds deliver faster pit stops and better setups.',
            tone: 'composed',
            effect: { morale: 8, engPoints: 4, credits: 160 },
            reaction: 'A grounded answer eased tension across the media line.',
            perkId: 'chassis_feel',
          },
          {
            id: 'ml_team',
            label: 'Back every mechanic publicly',
            quote: 'I stand behind this crew 100 percent. Better Sundays are coming.',
            tone: 'humble',
            effect: { morale: 12, reputation: 2, credits: 180 },
            reaction: 'Visible relief rippled through the garage.',
            perkId: 'tire_care',
          },
        ],
      },
    });
  }

  // 10. Season Opener
  if (roundNumber === 1) {
    const j = pickJournalist(seed, 9);
    candidates.push({
      priority: 85,
      q: {
        id: `${roundKey}_opener`,
        topicId: 'season_opener',
        topicLabel: 'Season Opener',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `Lights out for Season ${season} starts at ${circuit.name}. What counts as a statement weekend for ${team.name}?`,
        choices: [
          {
            id: 'op_bold',
            label: 'Target podiums right away',
            quote: 'We didn’t train all winter just to circulate in the midfield.',
            tone: 'bold',
            effect: { fanHype: 8, rivalHeat: 6, credits: 220 },
            reaction: 'Season preview shows instantly put you on their watchlist.',
            perkId: 'power_mode',
          },
          {
            id: 'op_comp',
            label: 'Learn the package cleanly',
            quote: 'Round 1 is about unlocking true pace and banking solid points.',
            tone: 'composed',
            effect: { engPoints: 6, morale: 4, credits: 160 },
            reaction: 'Smart opening stance ahead of a long 11-round campaign.',
            perkId: 'tire_care',
          },
          {
            id: 'op_team',
            label: 'Reward the winter grind',
            quote: 'Seeing this car ready on the grid is already a win for the crew.',
            tone: 'humble',
            effect: { morale: 9, reputation: 2, credits: 200 },
            reaction: 'Sponsors and mechanics applauded the strong opening tone.',
            perkId: 'sponsor_purse',
          },
        ],
      },
    });
  }

  // 11. Always-available Circuit Challenge
  {
    const j = pickJournalist(seed, 10);
    const trait = circuit.signatureFeatures?.signatureTrait
      ? ` — known for ${circuit.signatureFeatures.signatureTrait.toLowerCase()}`
      : '';
    candidates.push({
      priority: 45,
      q: {
        id: `${roundKey}_circuit`,
        topicId: 'circuit_challenge',
        topicLabel: `${circuit.country} Trackside`,
        journalist: j.name,
        outlet: j.outlet,
        prompt: `${circuit.name} awaits${trait}. Where do you expect to find your biggest edge over the field?`,
        choices: [
          {
            id: 'cc_bold',
            label: 'Attack the fast corners',
            quote: 'High confidence on the entry kerbs is where real lap time lives here.',
            tone: 'bold',
            effect: { fanHype: 6, rivalHeat: 4, credits: 200 },
            reaction: 'Trackside analysts highlighted your aggressive line plan.',
            perkId: 'aero_focus',
          },
          {
            id: 'cc_comp',
            label: 'Protect rear tire grip',
            quote: 'Whoever keeps rubber alive in the final sector takes the positions.',
            tone: 'composed',
            effect: { engPoints: 5, morale: 4, credits: 160 },
            reaction: 'Sharp read on the thermal window ahead of lights out.',
            perkId: 'tire_care',
          },
          {
            id: 'cc_team',
            label: 'Trust our night setup',
            quote: 'Our engineers gave us a super balanced chassis right off the truck.',
            tone: 'humble',
            effect: { morale: 7, credits: 180 },
            reaction: 'Clean boost of confidence for the trackside crew.',
            perkId: 'chassis_feel',
          },
        ],
      },
    });
  }

  // 12. Always-available Standings Check-in
  {
    const j = pickJournalist(seed, 11);
    candidates.push({
      priority: 40,
      q: {
        id: `${roundKey}_standings`,
        topicId: 'standings_check',
        topicLabel: 'Season Pulse',
        journalist: j.name,
        outlet: j.outlet,
        prompt: `You enter Round ${roundNumber} sitting P${playerRank} with ${playerPts} points. Are you ahead of schedule or chasing more?`,
        choices: [
          {
            id: 'sc_bold',
            label: 'We belong higher up',
            quote: 'Our true pace is better than the table shows. Time to climb.',
            tone: 'bold',
            effect: { fanHype: 6, rivalHeat: 5, credits: 220 },
            reaction: 'Strong ambition echoed across the evening broadcast.',
            perkId: 'power_mode',
          },
          {
            id: 'sc_comp',
            label: 'Steady development climb',
            quote: 'Every upgrade and clean Sunday moves us closer to the front.',
            tone: 'composed',
            effect: { engPoints: 5, reputation: 2, credits: 180 },
            reaction: 'Calm, realistic assessment matched the season narrative.',
            perkId: 'aero_focus',
          },
          {
            id: 'sc_team',
            label: 'Appreciate the fans',
            quote: `The crowd energy here in ${circuit.country} makes every lap unforgettable.`,
            tone: 'humble',
            effect: { fanHype: 5, morale: 6, credits: 220 },
            reaction: 'Huge cheer from the trackside broadcast feeds.',
            perkId: 'sponsor_purse',
          },
        ],
      },
    });
  }

  // Sort by priority and pick 2 DISTINCT topics
  candidates.sort((a, b) => b.priority - a.priority);
  const q1 = candidates[0].q;
  const q2 = (candidates.find((c) => c.q.topicId !== q1.topicId) ?? candidates[1]).q;

  return {
    roundKey,
    season,
    roundNumber,
    circuitName: circuit.name,
    country: circuit.country,
    questions: [q1, q2],
    rivalPreview: {
      rivalName: rival.driverName,
      rivalCode: rival.driverCode,
      teamShortName: rivalTeam.shortName,
      teamColor: rivalTeam.primaryColor,
    },
  };
}

function buildRivalFollowUp(
  career: CareerState,
  session: PressConferenceSession,
  combinedTone: PressTone
): RivalFollowUp {
  const { rivalName, rivalCode, teamShortName, teamColor } = session.rivalPreview;
  const titleBattle = getTitleBattleInfo(career);
  const cName = session.circuitName;

  if (combinedTone === 'bold') {
    const quote = titleBattle
      ? `“Big words before lights out. I don’t race headlines — let’s see if ${career.driverName} backs it up into Turn 1 at ${cName}.”`
      : `“Love the confidence. Just make sure they leave racing room when we go side by side at ${cName}.”`;
    return {
      rivalName,
      rivalCode,
      teamShortName,
      teamColor,
      toneLabel: 'Fired Up',
      quote,
    };
  }
  if (combinedTone === 'composed') {
    const quote = titleBattle
      ? `“Smart, calm talk. That makes them dangerous — one mistake in this title fight and they’ll take it.”`
      : `“Respect to ${career.driverCode} — cool heads always finish strong around ${cName}. We’ll be ready.”`;
    return {
      rivalName,
      rivalCode,
      teamShortName,
      teamColor,
      toneLabel: 'Respectful Tension',
      quote,
    };
  }
  return {
    rivalName,
    rivalCode,
    teamShortName,
    teamColor,
    toneLabel: 'Watchful',
    quote: `“A united garage is tough to beat over a full season. Good luck out there — we’re still pushing flat out.”`,
  };
}

export function skipPressConferenceForRound(career: CareerState): CareerState {
  const story = sanitizeStoryState(
    career.story,
    career.driverName,
    career.teamId,
    career.rival?.driverName,
    career.season
  );
  const roundKey = getPressRoundKey(career.season, career.roundIndex);
  return {
    ...career,
    story: {
      ...story,
      lastPressRoundKey: roundKey,
    },
  };
}

export function applyPressConferenceResult(
  career: CareerState,
  session: PressConferenceSession,
  choice1Id: string,
  choice2Id: string
): { updated: CareerState; summary: PressConferenceSummary } {
  const story = sanitizeStoryState(
    career.story,
    career.driverName,
    career.teamId,
    career.rival?.driverName,
    career.season
  );

  const c1 = session.questions[0].choices.find((c) => c.id === choice1Id) ?? session.questions[0].choices[0];
  const c2 = session.questions[1].choices.find((c) => c.id === choice2Id) ?? session.questions[1].choices[0];

  const sum = (k: keyof StoryChoiceEffect) => (c1.effect[k] ?? 0) + (c2.effect[k] ?? 0);
  const totalDelta: StoryChoiceEffect = {
    morale: sum('morale'),
    fanHype: sum('fanHype'),
    rivalHeat: sum('rivalHeat'),
    reputation: sum('reputation'),
    engPoints: sum('engPoints'),
    credits: sum('credits'),
  };

  // Pick dominant tone for rival follow-up
  const tones = [c1.tone, c2.tone];
  const combinedTone: PressTone =
    tones.filter((t) => t === 'bold').length >= 1 && c2.tone === 'bold'
      ? 'bold'
      : tones.includes('bold') && !tones.includes('humble')
        ? 'bold'
        : tones.includes('composed')
          ? 'composed'
          : 'humble';

  const rivalFollowUp = buildRivalFollowUp(career, session, combinedTone);

  // Lock in the perk from Q2 (or Q1 fallback) for this race round only
  const perkId = c2.perkId ?? c1.perkId ?? null;
  const perkUnlocked = perkId ? makePerk(perkId, session.season, session.roundNumber) : null;

  const headlineTitle =
    combinedTone === 'bold'
      ? `${career.driverName} fires warning shot ahead of ${session.country}`
      : combinedTone === 'composed'
        ? `Ice-cool ${career.driverName} locks focus for ${session.circuitName}`
        : `${career.driverName} rallies the garage before ${session.country} GP`;

  const nextStory = {
    ...story,
    morale: clampPct(story.morale + (totalDelta.morale ?? 0), story.morale),
    fanHype: clampPct(story.fanHype + (totalDelta.fanHype ?? 0), story.fanHype),
    rivalHeat: clampPct(story.rivalHeat + (totalDelta.rivalHeat ?? 0), story.rivalHeat),
    engPoints: Math.max(0, Math.min(9999, story.engPoints + (totalDelta.engPoints ?? 0))),
    latestHeadline: {
      kicker: `Pre-Race Press · R${session.roundNumber}`,
      title: headlineTitle,
      subtitle: `${rivalFollowUp.rivalCode} fires back: ${rivalFollowUp.quote.replace(/[“”"]/g, '').slice(0, 120)}`,
      round: session.roundNumber,
      season: session.season,
    },
    inbox: [
      {
        id: `press_${session.roundKey}`,
        category: 'headline' as const,
        sender: session.questions[0].outlet,
        role: 'Pre-Race Media Room',
        title: headlineTitle,
        body: perkUnlocked
          ? `${c1.reaction} Locked perk for Round ${session.roundNumber}: ${perkUnlocked.label} (${perkUnlocked.detail}).`
          : c1.reaction,
        round: session.roundNumber,
        season: session.season,
        read: true,
      },
      ...story.inbox.filter((m) => m.id !== `press_${session.roundKey}`),
    ].slice(0, MAX_INBOX_ITEMS),
    lastPressRoundKey: session.roundKey,
    activeRacePerk: perkUnlocked,
  };

  const updated: CareerState = {
    ...career,
    credits: Math.max(0, career.credits + (totalDelta.credits ?? 0)),
    reputation: Math.max(10, Math.min(100, career.reputation + (totalDelta.reputation ?? 0))),
    story: nextStory,
  };

  return {
    updated,
    summary: {
      totalDelta,
      perkUnlocked,
      rivalFollowUp,
      headlineTitle,
    },
  };
}
