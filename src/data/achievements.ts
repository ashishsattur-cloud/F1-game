import type {
  CareerState,
  RaceLaunchConfig,
  TelemetrySnapshot,
} from '../types/game.ts';

export type AchievementCategory = 'racecraft' | 'championship' | 'engineering';
export type AchievementTier = 'bronze' | 'silver' | 'gold';

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  category: AchievementCategory;
  tier: AchievementTier;
  badgeCode: string;
}

export const ACHIEVEMENTS: AchievementDefinition[] = [
  {
    id: 'first_checkered_flag',
    title: 'Checkered Flag',
    description: 'Complete any Grand Prix race distance from start to finish.',
    category: 'racecraft',
    tier: 'bronze',
    badgeCode: 'FIN',
  },
  {
    id: 'podium_contender',
    title: 'Podium Contender',
    description: 'Finish P3 or higher in a Grand Prix.',
    category: 'racecraft',
    tier: 'silver',
    badgeCode: 'POD',
  },
  {
    id: 'grand_prix_winner',
    title: 'Grand Prix Winner',
    description: 'Cross the finish line P1 to win a Grand Prix.',
    category: 'racecraft',
    tier: 'gold',
    badgeCode: 'P1',
  },
  {
    id: 'hat_trick',
    title: 'Win & Fastest Lap',
    description: 'Win P1 and set the official Fastest Lap in the same race.',
    category: 'racecraft',
    tier: 'gold',
    badgeCode: 'HTR',
  },
  {
    id: 'purple_sector',
    title: 'Purple Sector',
    description: 'Record an overall session-best sector time on track.',
    category: 'racecraft',
    tier: 'bronze',
    badgeCode: 'S-P',
  },
  {
    id: 'velocity_335',
    title: '335 km/h Club',
    description: 'Reach 335 km/h or faster in any on-track session.',
    category: 'racecraft',
    tier: 'silver',
    badgeCode: '335',
  },
  {
    id: 'clean_sheet',
    title: 'Clean Sheet',
    description: 'Finish Top 5 with zero time penalties and at least 90% car integrity.',
    category: 'racecraft',
    tier: 'silver',
    badgeCode: 'CLN',
  },
  {
    id: 'rainmaster',
    title: 'Rainmaster',
    description: 'Win P1 in a Grand Prix featuring wet track conditions.',
    category: 'racecraft',
    tier: 'gold',
    badgeCode: 'WET',
  },
  {
    id: 'pit_strategist',
    title: 'Pit Wall Strategist',
    description: 'Finish P3 or higher in a mandatory-pit race after pitting.',
    category: 'racecraft',
    tier: 'silver',
    badgeCode: 'PIT',
  },
  {
    id: 'monaco_specialist',
    title: 'Principality Master',
    description: 'Win a Grand Prix on the tight street walls of Monte Carlo.',
    category: 'racecraft',
    tier: 'gold',
    badgeCode: 'MCO',
  },
  {
    id: 'online_contender',
    title: 'Grid Rival',
    description: 'Complete a live online Multiplayer Grand Prix.',
    category: 'racecraft',
    tier: 'bronze',
    badgeCode: 'MP',
  },
  {
    id: 'technical_director',
    title: 'Technical Director',
    description: 'Complete a Track Test Drive lap with your Team Admin F1 build.',
    category: 'engineering',
    tier: 'bronze',
    badgeCode: 'ENG',
  },
  {
    id: 'rnd_pioneer',
    title: 'Factory Maxed',
    description: 'Upgrade any Championship R&D department to Level 5.',
    category: 'engineering',
    tier: 'silver',
    badgeCode: 'R&D',
  },
  {
    id: 'world_champion',
    title: 'World Drivers Champion',
    description: 'Finish P1 overall in the Drivers Championship at season end.',
    category: 'championship',
    tier: 'gold',
    badgeCode: 'WDC',
  },
  {
    id: 'constructors_glory',
    title: 'Constructors Title',
    description: 'Lead your constructor to P1 in the Constructors Championship.',
    category: 'championship',
    tier: 'gold',
    badgeCode: 'WCC',
  },
];

export const ACHIEVEMENT_MAP: Record<string, AchievementDefinition> = Object.fromEntries(
  ACHIEVEMENTS.map((a) => [a.id, a])
);

export function evaluateLiveSessionAchievements(
  snap: TelemetrySnapshot,
  config: RaceLaunchConfig,
  unlocked: Record<string, number>
): AchievementDefinition[] {
  const newlyUnlocked: AchievementDefinition[] = [];
  const check = (id: string, condition: boolean) => {
    if (!unlocked[id] && condition && ACHIEVEMENT_MAP[id]) {
      newlyUnlocked.push(ACHIEVEMENT_MAP[id]);
    }
  };

  const hasPurple =
    Boolean(snap.hadPurpleSector) ||
    snap.playerSectorStates.some((s) => s === 'purple');
  check('purple_sector', hasPurple);

  const maxSpeed = Math.max(snap.speedKmh, snap.maxSpeedKmhReached ?? 0);
  check('velocity_335', maxSpeed >= 335);

  if (config.mode === 'test_drive') {
    check('technical_director', snap.bestLapTime !== null || snap.lastLapTime !== null);
  }

  return newlyUnlocked;
}

export function evaluatePostRaceAchievements(
  snap: TelemetrySnapshot,
  config: RaceLaunchConfig,
  career: CareerState,
  unlocked: Record<string, number>
): AchievementDefinition[] {
  const newlyUnlocked: AchievementDefinition[] = [];
  const check = (id: string, condition: boolean) => {
    if (!unlocked[id] && condition && ACHIEVEMENT_MAP[id]) {
      newlyUnlocked.push(ACHIEVEMENT_MAP[id]);
    }
  };

  // Evaluate live telemetry triggers too
  for (const liveDef of evaluateLiveSessionAchievements(snap, config, unlocked)) {
    newlyUnlocked.push(liveDef);
  }

  const isCompetitiveRace =
    config.mode === 'quick_race' ||
    config.mode === 'career_race' ||
    config.mode === 'multiplayer_race';
  const finishedCleanly = snap.racePhase === 'finished' && !snap.playerRetired;

  if (isCompetitiveRace && finishedCleanly) {
    check('first_checkered_flag', true);
    check('podium_contender', snap.position <= 3);
    check('grand_prix_winner', snap.position === 1);

    const playerEntry = snap.standings.find((s) => s.isPlayer);
    const hasFastestLap = Boolean(playerEntry && snap.fastestLapDriverId === playerEntry.id);
    check('hat_trick', snap.position === 1 && hasFastestLap);

    const minDamage = Math.min(
      snap.damage.frontWingLeft,
      snap.damage.frontWingRight,
      snap.damage.rearWing,
      snap.damage.floor,
      snap.damage.suspension,
      snap.damage.powerUnit
    );
    check('clean_sheet', snap.position <= 5 && snap.penaltiesSec === 0 && minDamage >= 90);

    const wasWet =
      Boolean(snap.hadWetConditions) ||
      snap.trackWetness >= 0.25 ||
      snap.weatherPhase === 'light_rain' ||
      snap.weatherPhase === 'heavy_rain';
    check('rainmaster', snap.position === 1 && wasWet);

    check(
      'pit_strategist',
      snap.pitMandatory && snap.playerPitStops >= 1 && snap.position <= 3
    );

    check('monaco_specialist', config.circuitId === 'monaco' && snap.position === 1);
    check('online_contender', config.mode === 'multiplayer_race');
  }

  if (config.mode === 'test_drive' && !snap.playerRetired) {
    check(
      'technical_director',
      snap.bestLapTime !== null || snap.lastLapTime !== null || snap.racePhase === 'finished'
    );
  }

  // Career progression checks
  for (const id of evaluateCareerStateAchievements(career, unlocked)) {
    if (!newlyUnlocked.some((a) => a.id === id) && ACHIEVEMENT_MAP[id]) {
      newlyUnlocked.push(ACHIEVEMENT_MAP[id]);
    }
  }

  return newlyUnlocked;
}

export function evaluateCareerStateAchievements(
  career: CareerState,
  unlocked: Record<string, number>
): string[] {
  const ids: string[] = [];
  const hasMaxRnD =
    career.rnd.aero >= 5 ||
    career.rnd.powertrain >= 5 ||
    career.rnd.chassis >= 5 ||
    career.rnd.tirePreservation >= 5;
  if (!unlocked.rnd_pioneer && hasMaxRnD) {
    ids.push('rnd_pioneer');
  }

  if (!unlocked.world_champion && career.lastSeasonSummary?.driverChampionIsPlayer) {
    ids.push('world_champion');
  }

  const playerTeam = career.constructorStandings.find((c) => c.teamId === career.teamId);
  if (
    !unlocked.constructors_glory &&
    career.lastSeasonSummary &&
    playerTeam &&
    career.lastSeasonSummary.constructorChampionName === playerTeam.teamName
  ) {
    ids.push('constructors_glory');
  }

  return ids;
}
