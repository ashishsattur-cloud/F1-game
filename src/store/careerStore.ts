import {
  ActiveContract,
  AssistSettings,
  CareerState,
  CareerTotals,
  CircuitId,
  ConstructorStandingEntry,
  ContractOffer,
  DriverPerformanceSummary,
  DriverStandingEntry,
  GamepadMapping,
  PendingQualiGrid,
  PerformanceGrade,
  RivalState,
  SeasonChampionSummary,
  TeamSpecs,
  TelemetrySnapshot,
  WeatherPhase,
} from '../types/game';
import { CIRCUIT_ORDER, CIRCUITS, F1_POINTS_TABLE, TEAMS } from '../data/teamsAndCircuits';
import {
  DEFAULT_TEAM_ADMIN_CONFIG,
  sanitizeTeamAdminConfig,
} from '../data/teamAdminPresets';
import { ACHIEVEMENT_MAP } from '../data/achievements';
import { UpgradeMultipliers } from '../engine/physics';
import {
  createDefaultStoryState,
  ENG_POINT_VALUE_CR,
  evolveStoryAfterRace,
  getBreakthroughSpecInfo,
  getMoraleLabel,
  getTeamBossName,
  MAX_INBOX_ITEMS,
  MAX_RND_LEVEL,
  sanitizeStoryState,
} from '../engine/careerStory';

export const STARTING_TEAM_ID = 'emerald_aston';

export const TEAM_REQUIRED_REP: Record<string, number> = {
  emerald_aston: 0,
  silver_arrows: 38,
  papaya_gp: 48,
  scuderia_rosso: 68,
  cobalt_bull: 78,
};

export const TEAM_RND_FLOORS: Record<string, CareerState['rnd']> = {
  emerald_aston: { aero: 1, powertrain: 1, chassis: 1, tirePreservation: 1 },
  silver_arrows: { aero: 2, powertrain: 2, chassis: 2, tirePreservation: 2 },
  papaya_gp: { aero: 3, powertrain: 2, chassis: 2, tirePreservation: 2 },
  scuderia_rosso: { aero: 4, powertrain: 4, chassis: 4, tirePreservation: 3 },
  cobalt_bull: { aero: 5, powertrain: 5, chassis: 4, tirePreservation: 4 },
};

export function getTeamSpecScore(team: TeamSpecs): number {
  return (team.baseAero + team.basePower + team.baseChassis + team.baseTireWear) / 4;
}

const CAREER_STORAGE_KEY = 'apex_grid_gp_career_v1';
const ASSISTS_STORAGE_KEY = 'apex_grid_gp_assists_v1';
const QUALI_GRID_STORAGE_KEY = 'apex_grid_gp_quali_grid_v1';

export function sanitizeAchievements(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, number> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 32);
  for (const [k, v] of entries) {
    if (ACHIEVEMENT_MAP[k] && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      clean[k] = Math.round(v);
    }
  }
  return clean;
}

export const DEFAULT_GAMEPAD_MAPPING: GamepadMapping = {
  preferredPadIndex: null,
  steerAxis: 0,
  steerInvert: false,
  throttleSource: { type: 'button', index: 7, restValue: 0, activeSign: 1 },
  brakeSource: { type: 'button', index: 6, restValue: 0, activeSign: 1 },
  shiftUpButton: 5,
  shiftDownButton: 4,
  drsButton: 3,
  ersButton: 1,
  cameraButton: 0,
  pitButton: 12,
  pauseButton: 9,
};

export const DEFAULT_ASSISTS: AssistSettings = {
  abs: true,
  tractionControl: true,
  autoGearbox: true,
  racingLine: true,
  steeringSensitivity: 1.0,
  keyboardAssist: true,
  graphicsQuality: 'auto',
  gamepadDeadzone: 0.08,
  audioVolume: 0.75,
  muted: false,
  showTutorialOnLogin: true,
  gamepadMapping: { ...DEFAULT_GAMEPAD_MAPPING },
};

export function sanitizeDriverCode(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3);
  return cleaned || 'MER';
}

export function sanitizeDriverNumber(raw: number): number {
  if (!Number.isFinite(raw)) return 27;
  return Math.max(1, Math.min(99, Math.round(raw)));
}

export function createDefaultContract(teamId: string, reputation = 25): ActiveContract {
  const team = TEAMS.find((t) => t.id === teamId) ?? TEAMS[4];
  const isLead = reputation >= 65 || (team.tier === 3 && reputation >= 42);
  const role: ActiveContract['role'] = isLead ? 'Lead Driver' : 'Second Driver';
  const baseSalary = team.tier === 1 ? 560 : team.tier === 2 ? 390 : 240;
  return {
    teamId: team.id,
    role,
    targetPosition: isLead
      ? Math.max(1, team.contractTargetPosition - 1)
      : team.contractTargetPosition,
    salaryPerRace: baseSalary + (isLead ? 90 : 0),
    winBonus: team.tier === 1 ? 750 : team.tier === 2 ? 600 : 450,
    seasonsRemaining: 2,
    pendingSeasonDecision: false,
  };
}

export function pickSeasonRival(
  playerTeamId: string,
  standings?: DriverStandingEntry[]
): RivalState {
  if (standings && standings.length > 0) {
    const topAi = standings.find((d) => !d.isPlayer);
    if (topAi) {
      return {
        driverCode: topAi.driverCode,
        driverName: topAi.driverName,
        teamId: topAi.teamId,
        teamColor: topAi.teamColor,
        playerWins: 0,
        rivalWins: 0,
      };
    }
  }
  const candidateTeam =
    TEAMS.find((t) => t.id !== playerTeamId) ?? TEAMS[0];
  const lead = candidateTeam.drivers[0];
  return {
    driverCode: lead.code,
    driverName: lead.name,
    teamId: candidateTeam.id,
    teamColor: candidateTeam.primaryColor,
    playerWins: 0,
    rivalWins: 0,
  };
}

export function sanitizeContract(
  raw: Partial<ActiveContract> | undefined | null,
  fallbackTeamId: string,
  reputation: number
): ActiveContract {
  const def = createDefaultContract(fallbackTeamId, reputation);
  if (!raw || typeof raw !== 'object') return def;
  const teamId = TEAMS.some((t) => t.id === raw.teamId) ? (raw.teamId as string) : fallbackTeamId;
  return {
    teamId,
    role: raw.role === 'Lead Driver' ? 'Lead Driver' : 'Second Driver',
    targetPosition: Math.max(1, Math.min(10, Math.round(raw.targetPosition ?? def.targetPosition))),
    salaryPerRace: Math.max(200, Math.min(5000, Math.round(raw.salaryPerRace ?? def.salaryPerRace))),
    winBonus: Math.max(300, Math.min(8000, Math.round(raw.winBonus ?? def.winBonus))),
    seasonsRemaining: Math.max(0, Math.min(5, Math.round(raw.seasonsRemaining ?? def.seasonsRemaining))),
    pendingSeasonDecision: Boolean(raw.pendingSeasonDecision),
  };
}

export function sanitizeRival(
  raw: Partial<RivalState> | undefined | null,
  playerTeamId: string,
  standings?: DriverStandingEntry[]
): RivalState {
  const def = pickSeasonRival(playerTeamId, standings);
  if (!raw || typeof raw !== 'object' || !raw.driverCode) return def;
  return {
    driverCode: sanitizeDriverCode(raw.driverCode),
    driverName: (raw.driverName || def.driverName).slice(0, 32),
    teamId: TEAMS.some((t) => t.id === raw.teamId) ? (raw.teamId as string) : def.teamId,
    teamColor: typeof raw.teamColor === 'string' && raw.teamColor.length <= 16 ? raw.teamColor : def.teamColor,
    playerWins: Math.max(0, Math.round(raw.playerWins ?? 0)),
    rivalWins: Math.max(0, Math.round(raw.rivalWins ?? 0)),
  };
}

export function sanitizeCareerTotals(
  raw: Partial<CareerTotals> | undefined | null,
  careerFallback?: Partial<CareerState>
): CareerTotals {
  const history = careerFallback?.raceHistory ?? [];
  const fallbackWins = history.filter((r) => r.finishPosition === 1).length;
  const fallbackPodiums = history.filter((r) => r.finishPosition <= 3).length;
  const fallbackPoints = history.reduce((acc, r) => acc + (r.pointsEarned ?? 0), 0);
  if (!raw || typeof raw !== 'object') {
    return {
      races: history.length,
      wins: fallbackWins,
      podiums: fallbackPodiums,
      poles: 0,
      championships: 0,
      points: fallbackPoints,
    };
  }
  return {
    races: Math.max(0, Math.round(raw.races ?? history.length)),
    wins: Math.max(0, Math.round(raw.wins ?? fallbackWins)),
    podiums: Math.max(0, Math.round(raw.podiums ?? fallbackPodiums)),
    poles: Math.max(0, Math.round(raw.poles ?? 0)),
    championships: Math.max(0, Math.round(raw.championships ?? 0)),
    points: Math.max(0, Math.round(raw.points ?? fallbackPoints)),
  };
}

export function generateContractOffers(career: CareerState): ContractOffer[] {
  const playerRank = Math.max(1, career.driverStandings.findIndex((d) => d.isPlayer) + 1);
  const orderedTeams = [...TEAMS].sort(
    (a, b) => (TEAM_REQUIRED_REP[a.id] ?? 0) - (TEAM_REQUIRED_REP[b.id] ?? 0)
  );
  return orderedTeams.map((t) => {
    const reqRep = TEAM_REQUIRED_REP[t.id] ?? (t.tier === 1 ? 68 : t.tier === 2 ? 38 : 0);
    const unlocked = career.reputation >= reqRep || t.id === career.teamId;
    const isLead =
      career.reputation >= reqRep + 20 ||
      (career.season > 1 && playerRank <= 3 && t.tier >= 2) ||
      (t.id === career.teamId && career.reputation >= reqRep + 12);
    const role: ContractOffer['role'] = isLead ? 'Lead Driver' : 'Second Driver';
    const baseSalary = t.tier === 1 ? 560 : t.tier === 2 ? 390 : 240;
    return {
      teamId: t.id,
      teamName: t.name,
      shortName: t.shortName,
      teamColor: t.primaryColor,
      tier: t.tier,
      role,
      targetPosition: isLead ? Math.max(1, t.contractTargetPosition - 1) : t.contractTargetPosition,
      salaryPerRace: baseSalary + (isLead ? 90 : 0),
      winBonus: t.tier === 1 ? 750 : t.tier === 2 ? 600 : 450,
      signingBonus:
        t.id === career.teamId
          ? Math.round(t.signingBonus * 0.4)
          : Math.round(t.signingBonus * 0.65),
      durationSeasons: t.tier === 1 ? 1 : 2,
      requiredReputation: reqRep,
      unlocked,
    };
  });
}

export function signContractOffer(career: CareerState, offer: ContractOffer): CareerState {
  if (!offer.unlocked) return career;
  const target = TEAMS.find((t) => t.id === offer.teamId);
  if (!target) return career;

  const isTeamChange = offer.teamId !== career.teamId;
  const isRenewalDecision = Boolean(career.contract?.pendingSeasonDecision);
  const bonusCredits = isTeamChange || isRenewalDecision ? offer.signingBonus : 0;
  const floor = TEAM_RND_FLOORS[target.id] ?? {
    aero: 1,
    powertrain: 1,
    chassis: 1,
    tirePreservation: 1,
  };
  const nextRnd = isTeamChange
    ? {
        aero: Math.max(career.rnd.aero, floor.aero),
        powertrain: Math.max(career.rnd.powertrain, floor.powertrain),
        chassis: Math.max(career.rnd.chassis, floor.chassis),
        tirePreservation: Math.max(career.rnd.tirePreservation, floor.tirePreservation),
      }
    : career.rnd;

  let nextStandings = career.driverStandings.map((d) =>
    d.isPlayer
      ? {
          ...d,
          teamId: target.id,
          teamName: target.name,
          teamColor: target.primaryColor,
        }
      : d
  );

  // If changing teams before Round 1, rebuild clean 2-driver constructor lineups
  if (isTeamChange && career.roundIndex === 0) {
    nextStandings = buildInitialStandings(career.driverName, career.driverCode, target.id);
  }

  return {
    ...career,
    teamId: target.id,
    credits: career.credits + bonusCredits,
    rnd: nextRnd,
    driverStandings: nextStandings,
    constructorStandings: computeConstructorStandings(nextStandings),
    contract: {
      teamId: target.id,
      role: offer.role,
      targetPosition: offer.targetPosition,
      salaryPerRace: offer.salaryPerRace,
      winBonus: offer.winBonus,
      seasonsRemaining: offer.durationSeasons,
      pendingSeasonDecision: false,
    },
    rival:
      career.rival?.teamId === target.id &&
      career.rival?.driverCode === target.drivers[1].code
        ? pickSeasonRival(target.id, nextStandings)
        : career.rival,
  };
}

export function loadPendingQualiGrid(): PendingQualiGrid | null {
  try {
    const raw = localStorage.getItem(QUALI_GRID_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingQualiGrid>;
    if (!parsed || !parsed.circuitId || typeof parsed.gridPosition !== 'number') return null;
    return {
      mode: parsed.mode === 'career_race' ? 'career_race' : 'quick_race',
      circuitId: parsed.circuitId,
      roundIndex: typeof parsed.roundIndex === 'number' ? parsed.roundIndex : undefined,
      season: typeof parsed.season === 'number' ? parsed.season : undefined,
      gridPosition: Math.max(1, Math.min(10, Math.round(parsed.gridPosition))),
      bestLapSec: typeof parsed.bestLapSec === 'number' ? parsed.bestLapSec : null,
      poleLapSec: typeof parsed.poleLapSec === 'number' ? parsed.poleLapSec : null,
    };
  } catch {
    return null;
  }
}

export function savePendingQualiGrid(grid: PendingQualiGrid | null) {
  try {
    if (!grid) {
      localStorage.removeItem(QUALI_GRID_STORAGE_KEY);
    } else {
      localStorage.setItem(QUALI_GRID_STORAGE_KEY, JSON.stringify(grid));
    }
  } catch {
    // Ignore storage quota issues
  }
}

export function loadAssists(): AssistSettings {
  try {
    const raw = localStorage.getItem(ASSISTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ASSISTS, gamepadMapping: { ...DEFAULT_GAMEPAD_MAPPING } };
    const parsed = JSON.parse(raw);
    const savedCamBtn = parsed?.gamepadMapping?.cameraButton;
    const validQuality =
      parsed?.graphicsQuality === 'auto' ||
      parsed?.graphicsQuality === 'high' ||
      parsed?.graphicsQuality === 'medium' ||
      parsed?.graphicsQuality === 'low'
        ? parsed.graphicsQuality
        : DEFAULT_ASSISTS.graphicsQuality;
    return {
      ...DEFAULT_ASSISTS,
      ...parsed,
      keyboardAssist:
        typeof parsed?.keyboardAssist === 'boolean'
          ? parsed.keyboardAssist
          : DEFAULT_ASSISTS.keyboardAssist,
      showTutorialOnLogin:
        typeof parsed?.showTutorialOnLogin === 'boolean'
          ? parsed.showTutorialOnLogin
          : DEFAULT_ASSISTS.showTutorialOnLogin,
      graphicsQuality: validQuality,
      gamepadMapping: {
        ...DEFAULT_GAMEPAD_MAPPING,
        ...(parsed?.gamepadMapping ?? {}),
        cameraButton: savedCamBtn === undefined || savedCamBtn === 8 ? 0 : savedCamBtn,
      },
    };
  } catch {
    return { ...DEFAULT_ASSISTS, gamepadMapping: { ...DEFAULT_GAMEPAD_MAPPING } };
  }
}

export function saveAssists(assists: AssistSettings) {
  try {
    localStorage.setItem(ASSISTS_STORAGE_KEY, JSON.stringify(assists));
  } catch {
    // Ignore storage quota issues
  }
}

export function buildInitialStandings(
  playerName: string,
  playerCode: string,
  playerTeamId: string
): DriverStandingEntry[] {
  const code = sanitizeDriverCode(playerCode);
  const entries: DriverStandingEntry[] = [];
  TEAMS.forEach((team) => {
    team.drivers.forEach((drv, idx) => {
      if (team.id === playerTeamId && idx === 1) {
        entries.push({
          driverCode: code,
          driverName: playerName.trim() || 'Alex Mercer',
          teamId: team.id,
          teamName: team.name,
          teamColor: team.primaryColor,
          points: 0,
          wins: 0,
          podiums: 0,
          fastestLaps: 0,
          isPlayer: true,
        });
      } else {
        entries.push({
          driverCode: drv.code,
          driverName: drv.name,
          teamId: team.id,
          teamName: team.name,
          teamColor: team.primaryColor,
          points: 0,
          wins: 0,
          podiums: 0,
          fastestLaps: 0,
          isPlayer: false,
        });
      }
    });
  });
  return entries;
}

export function computeConstructorStandings(
  driverStandings: DriverStandingEntry[]
): ConstructorStandingEntry[] {
  const map = new Map<string, ConstructorStandingEntry>();
  TEAMS.forEach((t) => {
    map.set(t.id, {
      teamId: t.id,
      teamName: t.name,
      shortName: t.shortName,
      teamColor: t.primaryColor,
      points: 0,
      wins: 0,
      podiums: 0,
      fastestLaps: 0,
    });
  });

  driverStandings.forEach((d) => {
    const teamRow = map.get(d.teamId);
    if (!teamRow) return;
    teamRow.points += d.points;
    teamRow.wins += d.wins;
    teamRow.podiums += d.podiums;
    teamRow.fastestLaps += d.fastestLaps ?? 0;
  });

  return Array.from(map.values()).sort(
    (a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums
  );
}

export function createNewCareer(
  driverName = 'Alex Mercer',
  driverCode = 'MER',
  driverNumber = 27
): CareerState {
  // Every new Championship career always starts on the single weakest Tier 3 constructor
  const team = TEAMS.find((t) => t.id === STARTING_TEAM_ID) ?? TEAMS[TEAMS.length - 1];
  const cleanName = driverName.trim() || 'Alex Mercer';
  const cleanCode = sanitizeDriverCode(driverCode);
  const cleanNum = sanitizeDriverNumber(driverNumber);
  const driverStandings = buildInitialStandings(cleanName, cleanCode, team.id);
  const reputation = 15;
  return {
    driverName: cleanName,
    driverCode: cleanCode,
    driverNumber: cleanNum,
    teamId: team.id,
    season: 1,
    roundIndex: 0,
    credits: team.signingBonus,
    reputation,
    rnd: {
      aero: 1,
      powertrain: 1,
      chassis: 1,
      tirePreservation: 1,
    },
    driverStandings,
    constructorStandings: computeConstructorStandings(driverStandings),
    raceHistory: [],
    bestLapsByCircuit: {},
    lastSeasonSummary: null,
    achievements: {},
    teamAdminConfig: sanitizeTeamAdminConfig(DEFAULT_TEAM_ADMIN_CONFIG),
    contract: createDefaultContract(team.id, reputation),
    rival: pickSeasonRival(team.id, driverStandings),
    seasonHistory: [],
    careerTotals: {
      races: 0,
      wins: 0,
      podiums: 0,
      poles: 0,
      championships: 0,
      points: 0,
    },
    story: createDefaultStoryState(
      cleanName,
      team.id,
      pickSeasonRival(team.id, driverStandings).driverName,
      1
    ),
  };
}

export function loadCareer(): CareerState {
  try {
    const raw = localStorage.getItem(CAREER_STORAGE_KEY);
    if (!raw) return createNewCareer();
    const parsed = JSON.parse(raw) as Partial<CareerState>;
    if (!parsed.driverStandings || parsed.driverStandings.length === 0) {
      return createNewCareer();
    }
    const cleanName = (parsed.driverName || 'Alex Mercer').trim() || 'Alex Mercer';
    const cleanCode = sanitizeDriverCode(parsed.driverCode || cleanName.slice(0, 3) || 'MER');
    const cleanNumber = sanitizeDriverNumber(parsed.driverNumber ?? 27);
    const teamId = TEAMS.some((t) => t.id === parsed.teamId) ? (parsed.teamId as string) : 'emerald_aston';
    const reputation = Math.max(0, Math.min(100, parsed.reputation ?? 25));
    const migratedStandings: DriverStandingEntry[] = parsed.driverStandings.map((d) => ({
      ...d,
      fastestLaps: d.fastestLaps ?? 0,
      driverName: d.isPlayer ? cleanName : d.driverName,
      driverCode: d.isPlayer ? cleanCode : d.driverCode,
    }));
    const constructorStandings =
      parsed.constructorStandings && parsed.constructorStandings.length > 0
        ? parsed.constructorStandings
        : computeConstructorStandings(migratedStandings);
    const migratedHistory = (parsed.raceHistory ?? []).map((r) => ({
      ...r,
      fastestLapBonus: r.fastestLapBonus ?? false,
    }));

    return {
      driverName: cleanName,
      driverCode: cleanCode,
      driverNumber: cleanNumber,
      teamId,
      season: parsed.season ?? 1,
      roundIndex: Math.max(0, (parsed.roundIndex ?? 0) % CIRCUIT_ORDER.length),
      credits: parsed.credits ?? 4200,
      reputation,
      rnd: parsed.rnd ?? { aero: 1, powertrain: 1, chassis: 1, tirePreservation: 1 },
      driverStandings: migratedStandings,
      constructorStandings,
      raceHistory: migratedHistory,
      bestLapsByCircuit: parsed.bestLapsByCircuit ?? {},
      lastSeasonSummary: parsed.lastSeasonSummary ?? null,
      achievements: sanitizeAchievements(parsed.achievements),
      teamAdminConfig: sanitizeTeamAdminConfig(parsed.teamAdminConfig),
      contract: sanitizeContract(parsed.contract, teamId, reputation),
      rival: sanitizeRival(parsed.rival, teamId, migratedStandings),
      seasonHistory: Array.isArray(parsed.seasonHistory) ? parsed.seasonHistory.slice(0, 8) : [],
      careerTotals: sanitizeCareerTotals(parsed.careerTotals, parsed),
      story: sanitizeStoryState(
        parsed.story,
        cleanName,
        teamId,
        sanitizeRival(parsed.rival, teamId, migratedStandings).driverName,
        parsed.season ?? 1
      ),
    };
  } catch {
    return createNewCareer();
  }
}

export function saveCareer(career: CareerState) {
  try {
    localStorage.setItem(CAREER_STORAGE_KEY, JSON.stringify(career));
  } catch {
    // Ignore storage quota issues
  }
}

export function clearLocalDriverData() {
  try {
    localStorage.removeItem(CAREER_STORAGE_KEY);
    localStorage.removeItem(ASSISTS_STORAGE_KEY);
    localStorage.removeItem(QUALI_GRID_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function updateDriverProfile(
  career: CareerState,
  driverName: string,
  driverCode: string,
  driverNumber: number
): CareerState {
  const cleanName = driverName.trim() || 'Alex Mercer';
  const cleanCode = sanitizeDriverCode(driverCode);
  const cleanNumber = sanitizeDriverNumber(driverNumber);

  const driverStandings = career.driverStandings.map((d) =>
    d.isPlayer ? { ...d, driverName: cleanName, driverCode: cleanCode } : d
  );

  return {
    ...career,
    driverName: cleanName,
    driverCode: cleanCode,
    driverNumber: cleanNumber,
    driverStandings,
    constructorStandings: computeConstructorStandings(driverStandings),
  };
}

const RND_BASE_COSTS = [0, 1250, 1950, 2900, 3850, 5100, 6800, 8800];

export function getRnDUpgradeCost(currentLevel: number): number {
  const idx = Math.max(1, Math.min(MAX_RND_LEVEL - 1, Math.round(currentLevel)));
  return RND_BASE_COSTS[idx] ?? 8800;
}

export function getRnDUpgradeBreakdown(
  currentLevel: number,
  morale = 55,
  availableEngPoints = 0
): {
  baseCost: number;
  moralePct: number;
  moraleAdjustedCost: number;
  engPtsUsed: number;
  engDiscountCr: number;
  engCoveragePct: number;
  finalCreditCost: number;
} {
  const baseCost = getRnDUpgradeCost(currentLevel);
  const { costModPct } = getMoraleLabel(morale);
  const moraleAdjustedCost = Math.max(500, Math.round((baseCost * (100 + costModPct)) / 100));
  // Driving-earned Engineering Points can now cover up to 65% of an upgrade
  const maxDiscount = Math.round(moraleAdjustedCost * 0.65);
  const maxPts = Math.floor(maxDiscount / ENG_POINT_VALUE_CR);
  const engPtsUsed = Math.max(0, Math.min(Math.round(availableEngPoints), maxPts));
  const engDiscountCr = engPtsUsed * ENG_POINT_VALUE_CR;
  const engCoveragePct =
    moraleAdjustedCost > 0 ? Math.round((engDiscountCr / moraleAdjustedCost) * 100) : 0;
  const finalCreditCost = Math.max(300, moraleAdjustedCost - engDiscountCr);
  return {
    baseCost,
    moralePct: costModPct,
    moraleAdjustedCost,
    engPtsUsed,
    engDiscountCr,
    engCoveragePct,
    finalCreditCost,
  };
}

export function applyRnDUpgrade(
  career: CareerState,
  key: keyof CareerState['rnd']
): { updated: CareerState; unlockedBreakthrough: boolean } {
  const level = career.rnd[key];
  if (level >= MAX_RND_LEVEL) return { updated: career, unlockedBreakthrough: false };

  const story = sanitizeStoryState(
    career.story,
    career.driverName,
    career.teamId,
    career.rival?.driverName,
    career.season
  );
  const breakdown = getRnDUpgradeBreakdown(level, story.morale, story.engPoints);
  if (career.credits < breakdown.finalCreditCost) {
    return { updated: career, unlockedBreakthrough: false };
  }

  const nextLevel = level + 1;
  const btInfo = getBreakthroughSpecInfo(key, nextLevel);
  const btKey = `${key}_${nextLevel}`;
  const isNewBreakthrough = Boolean(btInfo && !story.breakthroughs.includes(btKey));

  const nextStory = {
    ...story,
    engPoints: Math.max(0, story.engPoints - breakdown.engPtsUsed),
    morale: Math.min(100, story.morale + (isNewBreakthrough ? 10 : 2)),
    fanHype: Math.min(100, story.fanHype + (isNewBreakthrough ? 8 : 1)),
    breakthroughs: isNewBreakthrough ? [...story.breakthroughs, btKey].slice(0, 16) : story.breakthroughs,
    pendingBreakthrough:
      isNewBreakthrough && btInfo && (nextLevel === 4 || nextLevel === 7)
        ? {
            dept: key,
            level: nextLevel as 4 | 7,
            specName: btInfo.specName,
            bonusText: btInfo.bonusText,
          }
        : story.pendingBreakthrough,
    inbox:
      isNewBreakthrough && btInfo
        ? [
            {
              id: `bt_${key}_${nextLevel}_s${career.season}r${career.roundIndex + 1}`,
              category: 'breakthrough' as const,
              sender: 'Factory Aero Lab',
              role: `Spec Breakthrough (Lvl ${nextLevel})`,
              title: `${btInfo.specName} cleared for race duty`,
              body: `Track correlation exceeded targets — ${btInfo.bonusText}.`,
              round: career.roundIndex + 1,
              season: career.season,
              read: false,
            },
            ...story.inbox,
          ].slice(0, MAX_INBOX_ITEMS)
        : story.inbox,
  };

  return {
    unlockedBreakthrough: isNewBreakthrough,
    updated: {
      ...career,
      credits: career.credits - breakdown.finalCreditCost,
      rnd: {
        ...career.rnd,
        [key]: nextLevel,
      },
      story: nextStory,
    },
  };
}

export function getUpgradeMultipliers(career: CareerState, isCareerMode: boolean): UpgradeMultipliers {
  if (!isCareerMode) {
    return { aero: 1, power: 1, chassis: 1, tireWear: 1 };
  }
  const spike = (lvl: number, bSpec: number, works: number) =>
    (lvl >= 4 ? bSpec : 0) + (lvl >= 7 ? works : 0);
  const rawPerk = career.story?.activeRacePerk;
  const perk =
    rawPerk &&
    rawPerk.season === career.season &&
    rawPerk.round === career.roundIndex + 1
      ? rawPerk.id
      : null;
  return {
    aero:
      1 +
      (career.rnd.aero - 1) * 0.022 +
      spike(career.rnd.aero, 0.035, 0.045) +
      (perk === 'aero_focus' ? 0.018 : 0),
    power:
      1 +
      (career.rnd.powertrain - 1) * 0.02 +
      spike(career.rnd.powertrain, 0.035, 0.045) +
      (perk === 'power_mode' ? 0.018 : 0),
    chassis:
      1 +
      (career.rnd.chassis - 1) * 0.02 +
      spike(career.rnd.chassis, 0.035, 0.045) +
      (perk === 'chassis_feel' ? 0.018 : 0),
    tireWear:
      1 +
      (career.rnd.tirePreservation - 1) * 0.042 +
      spike(career.rnd.tirePreservation, 0.06, 0.08) +
      (perk === 'tire_care' ? 0.045 : 0),
  };
}

export function evaluateDriverPerformance(params: {
  playerTeamId: string;
  standings: TelemetrySnapshot['standings'];
  finishPos: number;
  playerRetired: boolean;
  targetPosition: number;
  gridStartPosition?: number;
  playerFlBonus: boolean;
  playerBestLap: number | null;
  penaltiesSec?: number;
  overtakesCount?: number;
  offTrackCount?: number;
  lapTimesSec?: number[];
  winnerBestLapSec?: number | null;
}): DriverPerformanceSummary {
  const {
    playerTeamId,
    standings,
    finishPos,
    playerRetired,
    targetPosition,
    gridStartPosition,
    playerFlBonus,
    playerBestLap,
    penaltiesSec = 0,
    overtakesCount = 0,
    offTrackCount = 0,
    lapTimesSec = [],
    winnerBestLapSec = null,
  } = params;

  const cleanPen = Math.max(0, Math.round(penaltiesSec));
  const cleanOffTrack = Math.max(0, Math.round(offTrackCount));
  const overtakes = Math.max(0, Math.round(overtakesCount));
  const positionsGained =
    typeof gridStartPosition === 'number' && !playerRetired
      ? Math.max(0, gridStartPosition - finishPos)
      : 0;

  // 1) Clean racing & steward discipline (0..25)
  const penPenalty = Math.min(20, Math.round(cleanPen * 1.4));
  const offPenalty = Math.min(8, Math.max(0, cleanOffTrack - 2) * 1.5);
  const dnfPenalty = playerRetired ? 6 : 0;
  const cleanPts = Math.max(0, Math.min(25, Math.round(25 - penPenalty - offPenalty - dnfPenalty)));
  const cleanRace = cleanPen === 0 && cleanOffTrack <= 3 && !playerRetired;

  // 2) Beating teammate & meeting constructor target (0..30)
  const team = TEAMS.find((t) => t.id === playerTeamId);
  const teammateCode = team?.drivers[0]?.code ?? null;
  const teammateEntry = teammateCode
    ? standings.find((s) => !s.isPlayer && s.code === teammateCode)
    : undefined;
  const effectivePlayerPos = playerRetired ? 99 : finishPos;
  const effectiveTeammatePos = teammateEntry?.retired ? 99 : (teammateEntry?.position ?? 99);
  const beatTeammate = Boolean(teammateEntry && !playerRetired && effectivePlayerPos < effectiveTeammatePos);

  let targetPts = 0;
  if (!playerRetired) {
    if (finishPos <= targetPosition) {
      targetPts = Math.min(16, 12 + (targetPosition - finishPos) * 2);
    } else {
      const miss = finishPos - targetPosition;
      targetPts = Math.max(0, 10 - miss * 3);
    }
  }
  const matePts = beatTeammate ? 14 : !playerRetired && teammateEntry && effectivePlayerPos - effectiveTeammatePos === 1 ? 6 : 0;
  const targetTeammatePts = Math.min(30, targetPts + matePts);

  // 3) Racecraft & overtakes / grid progression (0..25)
  const overtakePts = Math.min(16, overtakes * 4);
  const gainPts = Math.min(10, Math.round(positionsGained * 2.5));
  const frontHoldBonus =
    !playerRetired &&
    typeof gridStartPosition === 'number' &&
    gridStartPosition <= 3 &&
    finishPos <= gridStartPosition + 1
      ? 10
      : 0;
  const racecraftPts = Math.min(25, overtakePts + Math.max(gainPts, frontHoldBonus));

  // 4) Pace & lap-to-lap consistency (0..20)
  let pacePts = 4;
  if (playerFlBonus) {
    pacePts = 10;
  } else if (
    playerBestLap !== null &&
    winnerBestLapSec !== null &&
    winnerBestLapSec > 0
  ) {
    const ratio = (playerBestLap - winnerBestLapSec) / winnerBestLapSec;
    pacePts =
      ratio <= 0.01 ? 9 : ratio <= 0.025 ? 7 : ratio <= 0.045 ? 5 : ratio <= 0.07 ? 3 : 2;
  } else if (!playerRetired && finishPos <= 5) {
    pacePts = 7;
  }

  const validLaps = lapTimesSec.filter((t) => Number.isFinite(t) && t > 10 && t < 400);
  let consistencyStdSec: number | null = null;
  let consistencyPts = playerRetired ? 2 : 5;
  if (validLaps.length >= 2) {
    const mean = validLaps.reduce((a, b) => a + b, 0) / validLaps.length;
    const variance =
      validLaps.reduce((sum, t) => sum + (t - mean) * (t - mean), 0) / validLaps.length;
    const std = Math.sqrt(variance);
    consistencyStdSec = Number(std.toFixed(2));
    consistencyPts =
      std <= 0.8 ? 10 : std <= 1.6 ? 8 : std <= 2.8 ? 6 : std <= 4.5 ? 4 : 2;
  }
  const paceConsistencyPts = Math.min(20, pacePts + consistencyPts);

  const score = Math.max(
    0,
    Math.min(100, cleanPts + targetTeammatePts + racecraftPts + paceConsistencyPts)
  );
  const grade: PerformanceGrade =
    score >= 86 ? 'S' : score >= 72 ? 'A' : score >= 56 ? 'B' : score >= 40 ? 'C' : 'D';

  return {
    score,
    grade,
    cleanPts,
    targetTeammatePts,
    racecraftPts,
    paceConsistencyPts,
    overtakes,
    positionsGained,
    penaltiesSec: cleanPen,
    beatTeammate,
    teammateCode,
    consistencyStdSec,
    cleanRace,
  };
}

export function applyRaceResultToCareer(
  career: CareerState,
  circuitId: CircuitId,
  standings: TelemetrySnapshot['standings'],
  playerBestLap: number | null,
  weather: WeatherPhase,
  fastestLapDriverId: string | null = null,
  gridStartPosition?: number,
  raceMetrics?: Partial<Pick<TelemetrySnapshot, 'penaltiesSec' | 'overtakesCount' | 'analytics'>>
): {
  updated: CareerState;
  creditsEarned: number;
  pointsEarned: number;
  targetMet: boolean;
  fastestLapBonus: boolean;
  beatRival: boolean;
  rivalCode: string | null;
  seasonCompleted: boolean;
  performance: DriverPerformanceSummary;
  unlockedOffers: Array<{ teamId: string; teamName: string; shortName: string; tier: 1 | 2 | 3 }>;
} {
  const activeContract = sanitizeContract(career.contract, career.teamId, career.reputation);
  const activeRival = sanitizeRival(career.rival, career.teamId, career.driverStandings);
  const totals = sanitizeCareerTotals(career.careerTotals, career);
  const beforeOffers = generateContractOffers(career);
  const beforeUnlocked = new Set(beforeOffers.filter((o) => o.unlocked).map((o) => o.teamId));
  const currentTeam = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[TEAMS.length - 1];

  const playerEntry = standings.find((s) => s.isPlayer);
  const playerRetired = Boolean(playerEntry?.retired);
  const finishPos = playerEntry?.position ?? 10;

  const rivalRaceEntry = standings.find((s) => !s.isPlayer && s.code === activeRival.driverCode);
  const rivalPos = rivalRaceEntry?.retired ? 99 : (rivalRaceEntry?.position ?? 10);
  const effectivePlayerPos = playerRetired ? 99 : finishPos;
  const beatRival = Boolean(rivalRaceEntry) && effectivePlayerPos < rivalPos;

  const flRaceEntry = fastestLapDriverId
    ? standings.find((s) => s.id === fastestLapDriverId)
    : undefined;
  const flEligible = Boolean(flRaceEntry && !flRaceEntry.retired && flRaceEntry.position <= 10);
  const playerFlBonus = Boolean(flEligible && flRaceEntry?.isPlayer);

  const lapTimesSec =
    raceMetrics?.analytics?.lapHistory?.map((l) => l.timeSec) ?? [];
  const winnerLaps =
    raceMetrics?.analytics?.winnerLapHistory
      ?.map((l) => l.timeSec)
      .filter((t) => Number.isFinite(t) && t > 10) ?? [];
  const winnerBestLapSec = winnerLaps.length > 0 ? Math.min(...winnerLaps) : null;

  const performance = evaluateDriverPerformance({
    playerTeamId: career.teamId,
    standings,
    finishPos,
    playerRetired,
    targetPosition: activeContract.targetPosition,
    gridStartPosition,
    playerFlBonus,
    playerBestLap,
    penaltiesSec: raceMetrics?.penaltiesSec ?? playerEntry?.penaltiesSec ?? 0,
    overtakesCount: raceMetrics?.overtakesCount ?? 0,
    offTrackCount: raceMetrics?.analytics?.offTrackCount ?? 0,
    lapTimesSec,
    winnerBestLapSec,
  });

  const pointsEarned =
    (playerRetired ? 0 : (F1_POINTS_TABLE[finishPos - 1] ?? 0)) + (playerFlBonus ? 1 : 0);
  const targetMet = !playerRetired && finishPos <= activeContract.targetPosition;

  const basePrize = playerRetired ? 100 : Math.max(220, (11 - finishPos) * 145);
  const salaryPrize = activeContract.salaryPerRace;
  const winPrize = !playerRetired && finishPos === 1 ? activeContract.winBonus : 0;
  const contractBonus = targetMet ? 300 : 0;
  const flPrize = playerFlBonus ? 150 : 0;
  const rivalBonus = beatRival ? 200 : 0;
  const perfBonusCredits =
    performance.grade === 'S'
      ? 320
      : performance.grade === 'A'
        ? 200
        : performance.grade === 'B'
          ? 90
          : 0;
  const perfEngPts =
    performance.grade === 'S'
      ? 16
      : performance.grade === 'A'
        ? 11
        : performance.grade === 'B'
          ? 7
          : performance.grade === 'C'
            ? 3
            : 0;
  let creditsEarned =
    basePrize + salaryPrize + winPrize + contractBonus + flPrize + rivalBonus + perfBonusCredits;

  const nextStandings = career.driverStandings.map((ds) => {
    const raceEntry = standings.find((s) =>
      ds.isPlayer ? s.isPlayer : s.id === `${ds.teamId}_${ds.driverCode}` || s.code === ds.driverCode
    );
    const retired = Boolean(raceEntry?.retired);
    const pos = raceEntry?.position ?? 10;
    const isFlHolder = Boolean(
      flEligible && flRaceEntry && raceEntry && raceEntry.id === flRaceEntry.id
    );
    const pts = (retired ? 0 : (F1_POINTS_TABLE[pos - 1] ?? 0)) + (isFlHolder ? 1 : 0);
    return {
      ...ds,
      points: ds.points + pts,
      wins: ds.wins + (!retired && pos === 1 ? 1 : 0),
      podiums: ds.podiums + (!retired && pos <= 3 ? 1 : 0),
      fastestLaps: (ds.fastestLaps ?? 0) + (isFlHolder ? 1 : 0),
    };
  });
  nextStandings.sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums);
  const nextConstructorStandings = computeConstructorStandings(nextStandings);

  const prevBest = career.bestLapsByCircuit[circuitId];
  const bestLapsByCircuit = { ...career.bestLapsByCircuit };
  if (playerBestLap !== null && (prevBest === undefined || playerBestLap < prevBest)) {
    bestLapsByCircuit[circuitId] = playerBestLap;
  }

  let nextRound = career.roundIndex + 1;
  let nextSeason = career.season;
  let finalStandings = nextStandings;
  let finalConstructors = nextConstructorStandings;
  let lastSeasonSummary: SeasonChampionSummary | null = career.lastSeasonSummary;
  let nextSeasonHistory = Array.isArray(career.seasonHistory) ? [...career.seasonHistory] : [];
  let nextRnd = { ...career.rnd };
  let nextContract: ActiveContract = { ...activeContract };
  let nextRival: RivalState = {
    ...activeRival,
    playerWins: activeRival.playerWins + (beatRival ? 1 : 0),
    rivalWins: activeRival.rivalWins + (rivalRaceEntry && !beatRival ? 1 : 0),
  };
  let nextTotals: CareerTotals = {
    races: totals.races + 1,
    wins: totals.wins + (!playerRetired && finishPos === 1 ? 1 : 0),
    podiums: totals.podiums + (!playerRetired && finishPos <= 3 ? 1 : 0),
    poles: totals.poles + (gridStartPosition === 1 ? 1 : 0),
    championships: totals.championships,
    points: totals.points + pointsEarned,
  };

  let seasonCompleted = false;

  if (nextRound >= CIRCUIT_ORDER.length) {
    seasonCompleted = true;
    const dChamp = nextStandings[0];
    const cChamp = nextConstructorStandings[0];
    const pIdx = nextStandings.findIndex((d) => d.isPlayer);
    const playerFinalRank = pIdx >= 0 ? pIdx + 1 : 10;
    const seasonPrize =
      playerFinalRank === 1
        ? 2600
        : playerFinalRank === 2
          ? 1800
          : playerFinalRank === 3
            ? 1250
            : 700;
    creditsEarned += seasonPrize;

    lastSeasonSummary = {
      season: career.season,
      driverChampionName: dChamp.driverName,
      driverChampionCode: dChamp.driverCode,
      driverChampionPoints: dChamp.points,
      driverChampionIsPlayer: dChamp.isPlayer,
      constructorChampionName: cChamp.teamName,
      constructorChampionColor: cChamp.teamColor,
      constructorChampionPoints: cChamp.points,
      playerFinalRank,
      playerFinalPoints: pIdx >= 0 ? nextStandings[pIdx].points : 0,
    };
    nextSeasonHistory = [lastSeasonSummary, ...nextSeasonHistory].slice(0, 6);
    if (dChamp.isPlayer) {
      nextTotals = { ...nextTotals, championships: nextTotals.championships + 1 };
    }

    // Regulation evolution between seasons: carry over 50% of R&D above Level 1
    nextRnd = {
      aero: Math.max(1, Math.ceil((career.rnd.aero + 1) / 2)),
      powertrain: Math.max(1, Math.ceil((career.rnd.powertrain + 1) / 2)),
      chassis: Math.max(1, Math.ceil((career.rnd.chassis + 1) / 2)),
      tirePreservation: Math.max(1, Math.ceil((career.rnd.tirePreservation + 1) / 2)),
    };

    nextContract = {
      ...activeContract,
      seasonsRemaining: Math.max(0, activeContract.seasonsRemaining - 1),
      pendingSeasonDecision: true,
    };

    nextRound = 0;
    nextSeason += 1;
    finalStandings = buildInitialStandings(career.driverName, career.driverCode, career.teamId);
    finalConstructors = computeConstructorStandings(finalStandings);
    nextRival = pickSeasonRival(career.teamId, nextStandings);
  }

  const isFirstWin = !playerRetired && finishPos === 1 && totals.wins === 0;
  const playerRankAfter = Math.max(1, nextStandings.findIndex((d) => d.isPlayer) + 1);
  const playerChampionAfter = seasonCompleted && Boolean(nextStandings[0]?.isPlayer);

  const storyEvo = evolveStoryAfterRace({
    career,
    finishPos,
    retired: playerRetired,
    targetMet,
    beatRival,
    fastestLapBonus: playerFlBonus,
    gridStart: gridStartPosition,
    weather,
    circuitName: CIRCUITS[circuitId].name,
    roundNumber: career.roundIndex + 1,
    seasonNumber: career.season,
    rivalName: activeRival.driverName,
    rivalCode: activeRival.driverCode,
    seasonCompleted,
    playerRankAfter,
    playerChampion: playerChampionAfter,
    isFirstWin,
  });

  const activePerk = career.story?.activeRacePerk;
  const sponsorBonusCredits =
    activePerk &&
    activePerk.id === 'sponsor_purse' &&
    activePerk.season === career.season &&
    activePerk.round === career.roundIndex + 1
      ? 350
      : 0;
  creditsEarned += storyEvo.streakBonusCredits + sponsorBonusCredits;
  if (seasonCompleted && lastSeasonSummary) {
    lastSeasonSummary = {
      ...lastSeasonSummary,
      definingHeadline: storyEvo.definingHeadline,
    };
    nextSeasonHistory = [lastSeasonSummary, ...nextSeasonHistory.slice(1)].slice(0, 6);
  }

  // Holistic Reputation growth based on driving performance (not just wins)
  const perfRep =
    performance.grade === 'S'
      ? 12
      : performance.grade === 'A'
        ? 8
        : performance.grade === 'B'
          ? 4
          : performance.grade === 'C'
            ? 0
            : -4;
  const repDelta =
    perfRep +
    (targetMet ? 3 : 0) +
    (performance.beatTeammate ? 2 : 0) +
    (performance.cleanRace ? 2 : performance.penaltiesSec >= 10 ? -3 : 0) +
    (beatRival ? 2 : 0);

  const nextReputation = Math.max(10, Math.min(100, career.reputation + repDelta));

  const interimUpdated: CareerState = {
    ...career,
    season: nextSeason,
    roundIndex: nextRound,
    credits: career.credits + creditsEarned,
    reputation: nextReputation,
    rnd: nextRnd,
    driverStandings: finalStandings,
    constructorStandings: finalConstructors,
    bestLapsByCircuit,
    lastSeasonSummary,
    contract: nextContract,
    rival: nextRival,
    seasonHistory: nextSeasonHistory,
    careerTotals: nextTotals,
    story: {
      ...storyEvo.nextStory,
      engPoints: storyEvo.nextStory.engPoints + perfEngPts,
      activeRacePerk: null,
    },
    raceHistory: [
      {
        round: career.roundIndex + 1,
        season: career.season,
        circuitId,
        circuitName: CIRCUITS[circuitId].name,
        finishPosition: finishPos,
        fastestLapSec: playerBestLap,
        fastestLapBonus: playerFlBonus,
        creditsEarned,
        pointsEarned,
        weather,
        gridStart: gridStartPosition,
        beatRival,
        performanceScore: performance.score,
        performanceGrade: performance.grade,
        overtakes: performance.overtakes,
        cleanRace: performance.cleanRace,
        beatTeammate: performance.beatTeammate,
        penaltiesSec: performance.penaltiesSec,
      },
      ...career.raceHistory,
    ].slice(0, 24),
  };

  // Detect newly unlocked stronger seats & deliver mid-season scout promotion alerts in Story & Inbox
  const afterOffers = generateContractOffers(interimUpdated);
  const currentSpecAvg = getTeamSpecScore(currentTeam);
  const unlockedOffers = afterOffers
    .filter((o) => {
      if (!o.unlocked || beforeUnlocked.has(o.teamId) || o.teamId === career.teamId) return false;
      const t = TEAMS.find((team) => team.id === o.teamId);
      return Boolean(t && getTeamSpecScore(t) >= currentSpecAvg);
    })
    .map((o) => ({
      teamId: o.teamId,
      teamName: o.teamName,
      shortName: o.shortName,
      tier: o.tier,
    }));

  let finalStory = interimUpdated.story!;
  if (unlockedOffers.length > 0 && !seasonCompleted) {
    const scoutInbox = unlockedOffers.map((offer) => {
      const targetTeam = TEAMS.find((t) => t.id === offer.teamId);
      const specJumpPct = targetTeam
        ? Math.round((getTeamSpecScore(targetTeam) - currentSpecAvg) * 100)
        : 0;
      const floor = TEAM_RND_FLOORS[offer.teamId];
      const floorLabel = floor ? `Level ${floor.aero}+ factory specs` : 'upgraded specs';
      return {
        id: `promo_${offer.teamId}_s${career.season}r${career.roundIndex + 1}`,
        category: 'boss' as const,
        sender: getTeamBossName(offer.teamId),
        role: `${offer.shortName} Team Principal`,
        title: `Mid-season promotion offer: ${offer.teamName}`,
        body: `Your Grade ${performance.grade} (${performance.score}/100) drive caught our board's attention. Our seat is unlocked now in Race Prep & Contracts — step up for +${Math.max(1, specJumpPct)}% car specs and ${floorLabel}.`,
        round: career.roundIndex + 1,
        season: career.season,
        read: false,
      };
    });
    finalStory = {
      ...finalStory,
      inbox: [...scoutInbox, ...finalStory.inbox].slice(0, MAX_INBOX_ITEMS),
    };
  }

  const updated: CareerState = {
    ...interimUpdated,
    story: finalStory,
  };

  saveCareer(updated);
  return {
    updated,
    creditsEarned,
    pointsEarned,
    targetMet,
    fastestLapBonus: playerFlBonus,
    beatRival,
    rivalCode: rivalRaceEntry ? activeRival.driverCode : null,
    seasonCompleted,
    performance,
    unlockedOffers,
  };
}
