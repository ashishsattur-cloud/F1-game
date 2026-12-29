export type CameraMode = 'chase' | 'tcam' | 'cockpit' | 'nose' | 'broadcast';

export type WeatherPhase = 'clear' | 'overcast' | 'light_rain' | 'heavy_rain';

export type WeatherPreset = 'dynamic' | 'clear' | 'overcast' | 'light_rain' | 'heavy_rain';

export type TireCompound = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';

export type SectorStatus = 'none' | 'yellow' | 'green' | 'purple';

export type CircuitId =
  | 'monaco'
  | 'spa'
  | 'silverstone'
  | 'suzuka'
  | 'monza'
  | 'interlagos'
  | 'marina_bay'
  | 'miami'
  | 'baku'
  | 'jeddah'
  | 'austin';

import type { MultiplayerRaceLaunchPayload } from './multiplayer.ts';

export type SessionType =
  | 'quick_race'
  | 'qualifying'
  | 'career_race'
  | 'multiplayer_race'
  | 'test_drive';

export type CoolDownShotMode = 'auto' | 'helicopter' | 'trackside' | 'rolling';

export type FrontWingSpec = 'low_drag' | 'balanced' | 'high_downforce';
export type SidepodSpec = 'slim_zero' | 'downwash' | 'high_cooling';
export type RearWingSpec = 'low_drag' | 'medium_biplane' | 'max_downforce';
export type FloorSpec = 'high_clearance' | 'balanced_venturi' | 'extreme_seal';
export type PowerUnitSpec = 'quali_peak' | 'balanced_hybrid' | 'endurance_ers';
export type GearSpacingPreset = 'short_accel' | 'balanced' | 'long_top_speed';

export interface TeamAdminBuildSpecs {
  frontWingSpec: FrontWingSpec;
  sidepodSpec: SidepodSpec;
  rearWingSpec: RearWingSpec;
  floorSpec: FloorSpec;
  powerUnitSpec: PowerUnitSpec;
}

export interface TeamAdminSetup {
  frontWingAngle: number; // 1..50
  rearWingAngle: number; // 1..50
  finalDriveRatio: number; // 0.88..1.14
  gearSpacing: GearSpacingPreset;
  diffOnThrottle: number; // 50..100 %
  diffOffThrottle: number; // 40..90 %
  frontRideHeightMm: number; // 15..45 mm
  rearRideHeightMm: number; // 35..75 mm
  frontSuspStiffness: number; // 1..10
  rearSuspStiffness: number; // 1..10
  frontCamberDeg: number; // -3.8..-1.8
  rearCamberDeg: number; // -2.4..-0.8
  brakeBiasPct: number; // 52..62 %
  brakeDuctCooling: number; // 1..5
  ballastFrontPct: number; // 44..48 %
}

export interface TeamAdminConfig {
  useCustomCarInRaces: boolean;
  customTeamName: string;
  customShortName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  build: TeamAdminBuildSpecs;
  setup: TeamAdminSetup;
}

export interface GamepadInputSource {
  type: 'button' | 'axis';
  index: number;
  restValue: number; // e.g., 0 for button, -1 or 0 for axis
  activeSign: 1 | -1; // direction pressed relative to restValue
}

export interface GamepadMapping {
  preferredPadIndex: number | null;
  steerAxis: number;
  steerInvert: boolean;
  throttleSource: GamepadInputSource;
  brakeSource: GamepadInputSource;
  shiftUpButton: number;
  shiftDownButton: number;
  drsButton: number;
  ersButton: number;
  cameraButton: number;
  pitButton: number;
  pauseButton: number;
}

export type GraphicsQualityPreset = 'auto' | 'high' | 'medium' | 'low';

export interface AssistSettings {
  abs: boolean;
  tractionControl: boolean;
  autoGearbox: boolean;
  racingLine: boolean;
  steeringSensitivity: number; // 0.5 to 1.5
  keyboardAssist: boolean;
  graphicsQuality: GraphicsQualityPreset;
  gamepadDeadzone: number; // 0.02 to 0.25
  audioVolume: number; // 0 to 1
  muted: boolean;
  showTutorialOnLogin?: boolean;
  gamepadMapping: GamepadMapping;
}

export interface TeamSpecs {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  haloColor: string;
  tier: 1 | 2 | 3;
  baseAero: number; // 0.90 - 1.05
  basePower: number; // 0.90 - 1.05
  baseChassis: number; // 0.90 - 1.05
  baseTireWear: number; // 0.90 - 1.05
  contractTargetPosition: number;
  signingBonus: number;
  drivers: [
    { name: string; code: string; number: number; skill: number },
    { name: string; code: string; number: number; skill: number }
  ];
}

export interface CircuitPoint {
  x: number;
  y: number;
  z: number;
  width?: number;
  banking?: number;
}

export interface CircuitSignatureFeatures {
  signatureTrait?: string;
  curbColors?: string[];
  tunnelRange?: { startT: number; endT: number };
  castleBottleneckRange?: { startT: number; endT: number };
  bridgeArchRanges?: Array<{ startT: number; endT: number; color?: string }>;
  monzaHistoricBanking?: boolean;
  miamiInnerMarina?: boolean;
  runoffAccentPattern?: 'austin_stars' | 'silverstone_union' | 'miami_teal';
}

export interface CircuitDefinition {
  id: CircuitId;
  name: string;
  country: string;
  inspiration: string;
  description: string;
  lengthKm: number;
  defaultLaps: number;
  trackWidth: number;
  skyColorClear: string;
  skyColorRain: string;
  groundColor: string;
  isNightRace?: boolean;
  timeOfDay?: 'day' | 'golden' | 'night';
  barrierStyle: 'street_wall' | 'forest_armco' | 'airfield_runoff' | 'suzuka_tecpro';
  points: CircuitPoint[];
  drsZones: Array<{ startT: number; endT: number }>;
  pitLaneRange: { entryT: number; boxT: number; exitT: number; side: 1 | -1 };
  curbRanges: Array<{ startT: number; endT: number; side: 'left' | 'right' | 'both' }>;
  signatureFeatures?: CircuitSignatureFeatures;
  targetLapTimeSec: number;
}

export interface DamageState {
  frontWingLeft: number; // 0 - 100 (100 = pristine)
  frontWingRight: number; // 0 - 100
  rearWing: number; // 0 - 100
  floor: number; // 0 - 100
  suspension: number; // 0 - 100
  powerUnit: number; // 0 - 100
}

export interface TireState {
  compound: TireCompound;
  wear: number; // 0 (fresh) - 100 (blown)
  temp: number; // Celsius
}

export interface RadioTransmission {
  id: number;
  speaker: 'engineer' | 'driver' | 'crew';
  senderLabel: string;
  message: string;
  accentColor: string;
}

export interface SpectateTargetInfo {
  id: string;
  name: string;
  code: string;
  number: number;
  teamName: string;
  teamColor: string;
  position: number;
  lap: number;
  speedKmh: number;
  gear: number;
  compound: TireCompound;
  retired: boolean;
  dnfReason: string | null;
}

export interface LapAnalyticsEntry {
  lap: number;
  timeSec: number;
  sector1: number | null;
  sector2: number | null;
  sector3: number | null;
  position: number;
  compound: TireCompound;
  wearEnd: number;
  tempEnd: number;
  topSpeedKmh: number;
  weatherPhase: WeatherPhase;
}

export interface TireStintEntry {
  compound: TireCompound;
  startLap: number;
  endLap: number;
  startWear: number;
  endWear: number;
  peakTemp: number;
}

export interface BenchmarkLapEntry {
  lap: number;
  timeSec: number;
  position: number;
  compound: TireCompound;
}

export interface RaceAnalyticsReport {
  totalRaceTimeSec: number;
  topSpeedKmh: number;
  avgSpeedKmh: number;
  peakLatG: number;
  peakLongG: number;
  offTrackCount: number;
  lapHistory: LapAnalyticsEntry[];
  winnerLapHistory: BenchmarkLapEntry[];
  winnerName: string;
  winnerCode: string;
  stints: TireStintEntry[];
  weatherTimeline: Array<{ lap: number; phase: WeatherPhase; wetnessPct: number }>;
}

export interface WeatherForecastWindow {
  phase: WeatherPhase;
  startsInSec: number;
  estimatedLap: number;
  durationSec: number;
  rainChancePct: number;
  recommendedCompound: TireCompound;
  note?: string;
}

export interface StewardBanner {
  id: number;
  title: string;
  detail: string;
  penaltySec: number;
  severity: 'warning' | 'penalty' | 'cleared';
}

export interface RaceIncidentEntry {
  lap: number;
  text: string;
  penaltySec: number;
}

export interface QualifyingGridEntry {
  id: string;
  name: string;
  code: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  lapTimeSec: number | null;
  position: number;
  isPlayer: boolean;
  eliminated?: boolean;
}

export interface ReplayHighlightBookmark {
  id: number;
  label: string;
  timeSec: number;
  kind: 'overtake' | 'incident' | 'fastest';
}

export interface ReplayStatusSnapshot {
  active: boolean;
  playing: boolean;
  speed: 0.25 | 0.5 | 1 | 2;
  camMode: 'tv' | 'helicopter' | 'chase' | 'cockpit';
  cursorSec: number; // 0..durationSec
  durationSec: number; // up to 30s
  replayRaceTimeSec: number;
  highlights: ReplayHighlightBookmark[];
}

export interface TelemetrySnapshot {
  speedKmh: number;
  gear: number; // -1 = R, 0 = N, 1..8
  rpm: number;
  maxRpm: number;
  throttle: number;
  brake: number;
  steer: number;
  ersBattery: number; // 0 - 100
  ersActive: boolean;
  drsAvailable: boolean;
  drsActive: boolean;
  pitLimiter: boolean;
  pitRequested: boolean;
  inPitLane: boolean;
  pitServingTimer: number;
  pitTotalTime: number;
  pitStopHud?: {
    stage: 'none' | 'entry' | 'box' | 'ready_release' | 'exit';
    elapsedSec: number;
    estimatedTotalSec: number;
    repairQueued: boolean;
    earlyHoldWarning: boolean;
    releaseWindowRemainingSec: number;
    wheels: Array<{
      id: 'FL' | 'FR' | 'RL' | 'RR';
      status: 'waiting' | 'removing' | 'mounting' | 'locked';
      progress01: number;
    }>;
    gantryState: 'off' | 'red' | 'amber' | 'green';
    lastStopSummary: {
      totalSec: number;
      reactionSec: number;
      grade: 'LIGHTNING' | 'CLEAN' | 'SAFE' | 'AUTO';
      ageSec: number;
    } | null;
  };
  nextPitCompound: TireCompound;
  repairInPit: boolean;
  pitMandatory: boolean;
  playerPitStops: number;
  pitPenaltySec: number;
  stewardPenaltySec?: number;
  stewardBanner?: StewardBanner | null;
  incidentLog?: RaceIncidentEntry[];
  qualifyingGrid?: QualifyingGridEntry[];
  qualiStage?: 'Q1' | 'Q2' | 'Q3';
  qualiCutlinePos?: number;
  replayStatus?: ReplayStatusSnapshot;
  rivalDriverCode?: string | null;
  lap: number;
  totalLaps: number;
  position: number;
  totalCars: number;
  currentLapTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  fastestLapDriverId: string | null;
  fastestLapDriverCode: string | null;
  fastestLapTime: number | null;
  sectorProgress: number; // 0 - 1
  playerSectors: [number | null, number | null, number | null];
  playerSectorStates: [SectorStatus, SectorStatus, SectorStatus];
  sessionBestSectors: [number | null, number | null, number | null];
  gapToLeader: number;
  weatherPhase: WeatherPhase;
  nextWeatherPhase: WeatherPhase | null;
  weatherCountdownSec: number;
  weatherForecast?: WeatherForecastWindow[];
  recommendedCompound?: TireCompound;
  trackWetness: number; // 0 - 1
  rainIntensity: number; // 0 - 1
  damage: DamageState;
  tires: TireState;
  gForceLat: number;
  gForceLong: number;
  racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' | 'dnf';
  playerRetired: boolean;
  dnfReason: string | null;
  podiumCeremonyMode: 'none' | 'victory' | 'podium';
  coolDownShotMode?: 'helicopter' | 'trackside' | 'rolling';
  countdownLights: number; // 0..5 red lights, -1 = lights out!
  cameraMode: CameraMode;
  gamepadConnected: boolean;
  gamepadName: string;
  standings: Array<{
    id: string;
    name: string;
    code: string;
    teamColor: string;
    position: number;
    lap: number;
    progress: number;
    gapSec: number;
    bestLap: number | null;
    isPlayer: boolean;
    isRival?: boolean;
    pitting: boolean;
    pitStops: number;
    retired: boolean;
    dnfReason?: string | null;
    compound: TireCompound;
    drsActive: boolean;
    penaltiesSec?: number;
    sectors: [SectorStatus, SectorStatus, SectorStatus];
  }>;
  minimapCars: Array<{
    id: string;
    x: number;
    z: number;
    color: string;
    isPlayer: boolean;
  }>;
  penaltiesSec: number;
  offTrackWarning: boolean;
  inGravelWarning?: boolean;
  tireConditionWarning?: 'aquaplaning' | 'overheating' | 'cold' | null;
  tireThermalState?: 'cold' | 'warming' | 'optimal' | 'hot' | 'blister';
  tireGripBonusPct?: number;
  activeRadio: RadioTransmission | null;
  playerTeamShortName: string;
  playerTeamColor: string;
  spectateTarget?: SpectateTargetInfo | null;
  analytics?: RaceAnalyticsReport;
  isMultiplayer?: boolean;
  multiplayerPingMs?: number;
  waitingForFinishers?: boolean;
  dnfSpectateReadyInSec?: number;
  hadPurpleSector?: boolean;
  maxSpeedKmhReached?: number;
  hadWetConditions?: boolean;
  overtakesCount?: number;
}

export interface RnDLevels {
  aero: number; // 1..8
  powertrain: number; // 1..8
  chassis: number; // 1..8
  tirePreservation: number; // 1..8
}

export type CareerStoryCategory =
  | 'headline'
  | 'boss'
  | 'engineer'
  | 'rival'
  | 'breakthrough';

export interface StoryChoiceEffect {
  morale?: number;
  reputation?: number;
  rivalHeat?: number;
  fanHype?: number;
  credits?: number;
  engPoints?: number;
}

export interface CareerStoryChoice {
  id: string;
  label: string;
  tone: 'humble' | 'composed' | 'bold';
  effect: StoryChoiceEffect;
  outcome: string;
}

export interface CareerStoryMessage {
  id: string;
  category: CareerStoryCategory;
  sender: string;
  role: string;
  title: string;
  body: string;
  round: number;
  season: number;
  read: boolean;
  choices?: CareerStoryChoice[];
  chosenId?: string;
}

export interface CareerHeadlineCard {
  title: string;
  subtitle: string;
  kicker: string;
  round: number;
  season: number;
}

export interface PendingBreakthroughCard {
  dept: keyof RnDLevels;
  level: 4 | 7;
  specName: string;
  bonusText: string;
}

export type PressPerkId =
  | 'aero_focus'
  | 'power_mode'
  | 'chassis_feel'
  | 'tire_care'
  | 'sponsor_purse';

export interface ActiveRacePerk {
  id: PressPerkId;
  label: string;
  detail: string;
  round: number;
  season: number;
}

export interface CareerStoryState {
  morale: number; // 0..100
  fanHype: number; // 0..100
  rivalHeat: number; // 0..100
  winStreak: number;
  podiumStreak: number;
  targetStreak: number;
  bestWinStreak: number;
  engPoints: number;
  latestHeadline: CareerHeadlineCard | null;
  inbox: CareerStoryMessage[];
  breakthroughs: string[];
  pendingBreakthrough: PendingBreakthroughCard | null;
  lastPressRoundKey?: string;
  activeRacePerk?: ActiveRacePerk | null;
}

export interface DriverStandingEntry {
  driverCode: string;
  driverName: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  points: number;
  wins: number;
  podiums: number;
  fastestLaps: number;
  isPlayer: boolean;
}

export interface ConstructorStandingEntry {
  teamId: string;
  teamName: string;
  shortName: string;
  teamColor: string;
  points: number;
  wins: number;
  podiums: number;
  fastestLaps: number;
}

export type PerformanceGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface DriverPerformanceSummary {
  score: number; // 0..100
  grade: PerformanceGrade;
  cleanPts: number; // 0..25
  targetTeammatePts: number; // 0..30
  racecraftPts: number; // 0..25
  paceConsistencyPts: number; // 0..20
  overtakes: number;
  positionsGained: number;
  penaltiesSec: number;
  beatTeammate: boolean;
  teammateCode: string | null;
  consistencyStdSec: number | null;
  cleanRace: boolean;
}

export interface CareerRaceRecord {
  round: number;
  season: number;
  circuitId: CircuitId;
  circuitName: string;
  finishPosition: number;
  fastestLapSec: number | null;
  fastestLapBonus: boolean;
  creditsEarned: number;
  pointsEarned: number;
  weather: WeatherPhase;
  gridStart?: number;
  beatRival?: boolean;
  performanceScore?: number;
  performanceGrade?: PerformanceGrade;
  overtakes?: number;
  cleanRace?: boolean;
  beatTeammate?: boolean;
  penaltiesSec?: number;
}

export interface SeasonChampionSummary {
  season: number;
  driverChampionName: string;
  driverChampionCode: string;
  driverChampionPoints: number;
  driverChampionIsPlayer: boolean;
  constructorChampionName: string;
  constructorChampionColor: string;
  constructorChampionPoints: number;
  playerFinalRank: number;
  playerFinalPoints: number;
  definingHeadline?: string;
}

export interface ActiveContract {
  teamId: string;
  role: 'Lead Driver' | 'Second Driver';
  targetPosition: number;
  salaryPerRace: number;
  winBonus: number;
  seasonsRemaining: number;
  pendingSeasonDecision?: boolean;
}

export interface ContractOffer {
  teamId: string;
  teamName: string;
  shortName: string;
  teamColor: string;
  tier: 1 | 2 | 3;
  role: 'Lead Driver' | 'Second Driver';
  targetPosition: number;
  salaryPerRace: number;
  winBonus: number;
  signingBonus: number;
  durationSeasons: number;
  requiredReputation: number;
  unlocked: boolean;
}

export interface RivalState {
  driverCode: string;
  driverName: string;
  teamId: string;
  teamColor: string;
  playerWins: number;
  rivalWins: number;
}

export interface CareerTotals {
  races: number;
  wins: number;
  podiums: number;
  poles: number;
  championships: number;
  points: number;
}

export interface PendingQualiGrid {
  mode: 'quick_race' | 'career_race';
  circuitId: CircuitId;
  roundIndex?: number;
  season?: number;
  gridPosition: number;
  bestLapSec: number | null;
  poleLapSec: number | null;
}

export interface CareerState {
  driverName: string;
  driverCode: string;
  driverNumber: number;
  teamId: string;
  season: number;
  roundIndex: number; // 0..10 across the 11 circuits
  credits: number;
  reputation: number; // 0..100
  rnd: RnDLevels;
  driverStandings: DriverStandingEntry[];
  constructorStandings: ConstructorStandingEntry[];
  raceHistory: CareerRaceRecord[];
  bestLapsByCircuit: Partial<Record<CircuitId, number>>;
  lastSeasonSummary: SeasonChampionSummary | null;
  achievements: Record<string, number>; // achievementId -> epoch ms unlocked
  teamAdminConfig: TeamAdminConfig;
  contract?: ActiveContract;
  rival?: RivalState;
  seasonHistory?: SeasonChampionSummary[];
  careerTotals?: CareerTotals;
  story?: CareerStoryState;
}

export interface RaceLaunchConfig {
  mode: SessionType;
  circuitId: CircuitId;
  teamId: string;
  laps: number;
  weatherPreset: WeatherPreset;
  startingCompound: TireCompound;
  gridStartPosition: number;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  rivalDriverCode?: string | null;
  weekendTarget?: 'quick_race' | 'career_race';
  weekendLaps?: number;
  multiplayer?: MultiplayerRaceLaunchPayload;
  spectateOnly?: boolean;
  teamAdminConfig?: TeamAdminConfig;
}

export interface CloudAccountMeta {
  uid: string;
  email: string;
  displayName: string;
  friendCode: string;
  providerId: string;
}

export interface PublicDriverProfile {
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  friendCode: string;
  teamId: string;
  season: number;
  careerPoints: number;
  wins: number;
  podiums: number;
  fastestLaps: number;
  racesCompleted: number;
  bestLapsByCircuit: Partial<Record<CircuitId, number>>;
  isPublicProfile: boolean;
  onlineStatus: 'idle' | 'in_paddock' | 'in_race';
  updatedAtMs?: number;
}

