import {
  AssistSettings,
  CareerState,
  CircuitId,
  DriverStandingEntry,
  GamepadMapping,
  TelemetrySnapshot,
  WeatherPhase,
} from '../types/game';
import { CIRCUIT_ORDER, CIRCUITS, F1_POINTS_TABLE, TEAMS } from '../data/teamsAndCircuits';
import { UpgradeMultipliers } from '../engine/physics';

const CAREER_STORAGE_KEY = 'apex_grid_gp_career_v1';
const ASSISTS_STORAGE_KEY = 'apex_grid_gp_assists_v1';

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
  cameraButton: 8,
  pitButton: 12,
  pauseButton: 9,
};

export const DEFAULT_ASSISTS: AssistSettings = {
  abs: true,
  tractionControl: true,
  autoGearbox: true,
  racingLine: true,
  steeringSensitivity: 1.0,
  gamepadDeadzone: 0.08,
  audioVolume: 0.75,
  muted: false,
  gamepadMapping: { ...DEFAULT_GAMEPAD_MAPPING },
};

export function loadAssists(): AssistSettings {
  try {
    const raw = localStorage.getItem(ASSISTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ASSISTS, gamepadMapping: { ...DEFAULT_GAMEPAD_MAPPING } };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_ASSISTS,
      ...parsed,
      gamepadMapping: {
        ...DEFAULT_GAMEPAD_MAPPING,
        ...(parsed?.gamepadMapping ?? {}),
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

export function buildInitialStandings(playerName: string, playerTeamId: string): DriverStandingEntry[] {
  const entries: DriverStandingEntry[] = [];
  TEAMS.forEach((team) => {
    team.drivers.forEach((drv, idx) => {
      if (team.id === playerTeamId && idx === 1) {
        entries.push({
          driverCode: 'YOU',
          driverName: playerName,
          teamId: team.id,
          teamName: team.name,
          teamColor: team.primaryColor,
          points: 0,
          wins: 0,
          podiums: 0,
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
          isPlayer: false,
        });
      }
    });
  });
  return entries;
}

export function createNewCareer(driverName = 'Alex Mercer', driverNumber = 27, teamId = 'emerald_aston'): CareerState {
  const team = TEAMS.find((t) => t.id === teamId) ?? TEAMS[4];
  return {
    driverName,
    driverNumber,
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
    driverStandings: buildInitialStandings(driverName, team.id),
    raceHistory: [],
    bestLapsByCircuit: {},
  };
}

export function loadCareer(): CareerState {
  try {
    const raw = localStorage.getItem(CAREER_STORAGE_KEY);
    if (!raw) return createNewCareer();
    const parsed = JSON.parse(raw) as CareerState;
    if (!parsed.driverStandings || parsed.driverStandings.length === 0) {
      return createNewCareer();
    }
    return parsed;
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
  weather: WeatherPhase
): { updated: CareerState; creditsEarned: number; pointsEarned: number; targetMet: boolean } {
  const team = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[0];
  const playerEntry = standings.find((s) => s.isPlayer);
  const finishPos = playerEntry?.position ?? 10;
  const pointsEarned = F1_POINTS_TABLE[finishPos - 1] ?? 0;
  const targetMet = finishPos <= team.contractTargetPosition;

  const basePrize = Math.max(600, (11 - finishPos) * 420);
  const contractBonus = targetMet ? 1200 : 0;
  const creditsEarned = basePrize + contractBonus;

  const nextStandings = career.driverStandings.map((ds) => {
    const racePosIdx = standings.findIndex((s) =>
      ds.isPlayer ? s.isPlayer : s.code === ds.driverCode
    );
    const pos = racePosIdx >= 0 ? standings[racePosIdx].position : 10;
    const pts = F1_POINTS_TABLE[pos - 1] ?? 0;
    return {
      ...ds,
      points: ds.points + pts,
      wins: ds.wins + (pos === 1 ? 1 : 0),
      podiums: ds.podiums + (pos <= 3 ? 1 : 0),
    };
  });
  nextStandings.sort((a, b) => b.points - a.points || b.wins - a.wins);

  const prevBest = career.bestLapsByCircuit[circuitId];
  const bestLapsByCircuit = { ...career.bestLapsByCircuit };
  if (playerBestLap !== null && (prevBest === undefined || playerBestLap < prevBest)) {
    bestLapsByCircuit[circuitId] = playerBestLap;
  }

  let nextRound = career.roundIndex + 1;
  let nextSeason = career.season;
  let finalStandings = nextStandings;
  if (nextRound >= CIRCUIT_ORDER.length) {
    nextRound = 0;
    nextSeason += 1;
    finalStandings = buildInitialStandings(career.driverName, career.teamId);
  }

  const repDelta = targetMet ? 12 : finishPos <= 6 ? 4 : -3;

  const updated: CareerState = {
    ...career,
    season: nextSeason,
    roundIndex: nextRound,
    credits: career.credits + creditsEarned,
    reputation: Math.max(10, Math.min(100, career.reputation + repDelta)),
    driverStandings: finalStandings,
    bestLapsByCircuit,
    raceHistory: [
      {
        round: career.roundIndex + 1,
        season: career.season,
        circuitId,
        circuitName: CIRCUITS[circuitId].name,
        finishPosition: finishPos,
        fastestLapSec: playerBestLap,
        creditsEarned,
        pointsEarned,
        weather,
      },
      ...career.raceHistory,
    ].slice(0, 20),
  };

  saveCareer(updated);
  return { updated, creditsEarned, pointsEarned, targetMet };
}
