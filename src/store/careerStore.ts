import {
  AssistSettings,
  CareerState,
  CircuitId,
  ConstructorStandingEntry,
  DriverStandingEntry,
  GamepadMapping,
  SeasonChampionSummary,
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

const CAREER_STORAGE_KEY = 'apex_grid_gp_career_v1';
const ASSISTS_STORAGE_KEY = 'apex_grid_gp_assists_v1';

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
  driverNumber = 27,
  teamId = 'emerald_aston'
): CareerState {
  const team = TEAMS.find((t) => t.id === teamId) ?? TEAMS[4];
  const cleanName = driverName.trim() || 'Alex Mercer';
  const cleanCode = sanitizeDriverCode(driverCode);
  const cleanNum = sanitizeDriverNumber(driverNumber);
  const driverStandings = buildInitialStandings(cleanName, cleanCode, team.id);
  return {
    driverName: cleanName,
    driverCode: cleanCode,
    driverNumber: cleanNum,
    teamId: team.id,
    season: 1,
    roundIndex: 0,
    credits: team.signingBonus,
    reputation: 25,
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
      teamId: parsed.teamId || 'emerald_aston',
      season: parsed.season ?? 1,
      roundIndex: Math.max(0, (parsed.roundIndex ?? 0) % CIRCUIT_ORDER.length),
      credits: parsed.credits ?? 4200,
      reputation: parsed.reputation ?? 25,
      rnd: parsed.rnd ?? { aero: 1, powertrain: 1, chassis: 1, tirePreservation: 1 },
      driverStandings: migratedStandings,
      constructorStandings,
      raceHistory: migratedHistory,
      bestLapsByCircuit: parsed.bestLapsByCircuit ?? {},
      lastSeasonSummary: parsed.lastSeasonSummary ?? null,
      achievements: sanitizeAchievements(parsed.achievements),
      teamAdminConfig: sanitizeTeamAdminConfig(parsed.teamAdminConfig),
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

export function getRnDUpgradeCost(currentLevel: number): number {
  return currentLevel * 1400;
}

export function getUpgradeMultipliers(career: CareerState, isCareerMode: boolean): UpgradeMultipliers {
  if (!isCareerMode) {
    return { aero: 1, power: 1, chassis: 1, tireWear: 1 };
  }
  return {
    aero: 1 + (career.rnd.aero - 1) * 0.032,
    power: 1 + (career.rnd.powertrain - 1) * 0.03,
    chassis: 1 + (career.rnd.chassis - 1) * 0.028,
    tireWear: 1 + (career.rnd.tirePreservation - 1) * 0.06,
  };
}

export function applyRaceResultToCareer(
  career: CareerState,
  circuitId: CircuitId,
  standings: TelemetrySnapshot['standings'],
  playerBestLap: number | null,
  weather: WeatherPhase,
  fastestLapDriverId: string | null = null
): {
  updated: CareerState;
  creditsEarned: number;
  pointsEarned: number;
  targetMet: boolean;
  fastestLapBonus: boolean;
} {
  const team = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[0];
  const playerEntry = standings.find((s) => s.isPlayer);
  const playerRetired = Boolean(playerEntry?.retired);
  const finishPos = playerEntry?.position ?? 10;

  const flRaceEntry = fastestLapDriverId
    ? standings.find((s) => s.id === fastestLapDriverId)
    : undefined;
  const flEligible = Boolean(flRaceEntry && !flRaceEntry.retired && flRaceEntry.position <= 10);
  const playerFlBonus = Boolean(flEligible && flRaceEntry?.isPlayer);

  const pointsEarned = (playerRetired ? 0 : (F1_POINTS_TABLE[finishPos - 1] ?? 0)) + (playerFlBonus ? 1 : 0);
  const targetMet = !playerRetired && finishPos <= team.contractTargetPosition;

  const basePrize = playerRetired ? 250 : Math.max(600, (11 - finishPos) * 420);
  const contractBonus = targetMet ? 1200 : 0;
  const flPrize = playerFlBonus ? 300 : 0;
  const creditsEarned = basePrize + contractBonus + flPrize;

  const nextStandings = career.driverStandings.map((ds) => {
    const raceEntry = standings.find((s) =>
      ds.isPlayer ? s.isPlayer : s.id === `${ds.teamId}_${ds.driverCode}` || s.code === ds.driverCode
    );
    const retired = Boolean(raceEntry?.retired);
    const pos = raceEntry?.position ?? 10;
    const isFlHolder = Boolean(flEligible && flRaceEntry && raceEntry && raceEntry.id === flRaceEntry.id);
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

  if (nextRound >= CIRCUIT_ORDER.length) {
    const dChamp = nextStandings[0];
    const cChamp = nextConstructorStandings[0];
    const pIdx = nextStandings.findIndex((d) => d.isPlayer);
    lastSeasonSummary = {
      season: career.season,
      driverChampionName: dChamp.driverName,
      driverChampionCode: dChamp.driverCode,
      driverChampionPoints: dChamp.points,
      driverChampionIsPlayer: dChamp.isPlayer,
      constructorChampionName: cChamp.teamName,
      constructorChampionColor: cChamp.teamColor,
      constructorChampionPoints: cChamp.points,
      playerFinalRank: pIdx >= 0 ? pIdx + 1 : 10,
      playerFinalPoints: pIdx >= 0 ? nextStandings[pIdx].points : 0,
    };

    nextRound = 0;
    nextSeason += 1;
    finalStandings = buildInitialStandings(career.driverName, career.driverCode, career.teamId);
    finalConstructors = computeConstructorStandings(finalStandings);
  }

  const repDelta = playerRetired ? -4 : targetMet ? 12 : finishPos <= 6 ? 4 : -3;

  const updated: CareerState = {
    ...career,
    season: nextSeason,
    roundIndex: nextRound,
    credits: career.credits + creditsEarned,
    reputation: Math.max(10, Math.min(100, career.reputation + repDelta)),
    driverStandings: finalStandings,
    constructorStandings: finalConstructors,
    bestLapsByCircuit,
    lastSeasonSummary,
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
      },
      ...career.raceHistory,
    ].slice(0, 24),
  };

  saveCareer(updated);
  return {
    updated,
    creditsEarned,
    pointsEarned,
    targetMet,
    fastestLapBonus: playerFlBonus,
  };
}
