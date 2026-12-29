import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  AssistSettings,
  BenchmarkLapEntry,
  CameraMode,
  CoolDownShotMode,
  DamageState,
  LapAnalyticsEntry,
  QualifyingGridEntry,
  RaceAnalyticsReport,
  RaceIncidentEntry,
  RaceLaunchConfig,
  RadioTransmission,
  ReplayHighlightBookmark,
  ReplayStatusSnapshot,
  SectorStatus,
  SpectateTargetInfo,
  StewardBanner,
  TeamSpecs,
  TelemetrySnapshot,
  TireCompound,
  TireStintEntry,
  WeatherForecastWindow,
  WeatherPhase,
} from '../types/game';
import type {
  ClientTelemetryFrame,
  MultiplayerImpulseEvent,
  MultiplayerServerMessage,
  MultiplayerStandingEntry,
} from '../types/multiplayer';
import { CIRCUITS, TEAMS, TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';
import type { DerivedSetupPhysics } from '../data/teamAdminPresets';
import { createProceduralTextures, TextureBundle } from './textures';
import { buildF1CarModel, type CarDetailLevel, type DetachableAeroPartKey, F1CarRig } from './carModel';
import { buildCircuit, BuiltTrack } from './trackBuilder';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ApexPostEffectsShader, createSkyDome, type SkyDomeController, type SkyMood } from './shaders';
import { buildPodiumCeremonyRig, PodiumCeremonyRig, PodiumWinnerInfo } from './podiumCeremony';
import {
  applyCollisionDamage,
  CarDynamicState,
  computeTireWeatherGripMetrics,
  createInitialCarState,
  PhysicsInputs,
  stepVehiclePhysics,
  UpgradeMultipliers,
} from './physics';
import { PIT_BAY_OFFSET } from './trackSpline';
import { InputManager, type TouchInputState } from './input';
import { ProceduralF1Audio } from './audio';
import { voiceMesh } from '../store/voiceMesh';

export interface RaceEngineMultiplayerHooks {
  localUid: string;
  onSendTelemetry: (frame: ClientTelemetryFrame) => void;
}

interface RacerAgent {
  id: string;
  uid?: string;
  isHuman: boolean;
  name: string;
  code: string;
  number: number;
  team: TeamSpecs;
  skill: number;
  isPlayer: boolean;
  isRival: boolean;
  stewardPenaltiesSec: number;
  car: CarDynamicState;
  rig: F1CarRig;
  lap: number;
  startedRaceLine: boolean;
  totalProgress: number; // lap + sample.t (negative pre-start)
  lastT: number;
  currentLapStartTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  lapHistory: BenchmarkLapEntry[];
  finished: boolean;
  finishTime: number | null;
  finishOrder: number | null;
  aiLaneOffset: number;
  aiTargetLaneOffset: number;
  aiSteer: number;
  gridSlotOffset: number;
  pitting: boolean;
  pitStops: number;
  pitStage: 'none' | 'entry' | 'box' | 'exit';
  pitBoxTimer: number;
  pitTotalBoxDuration: number;
  pitInitialCompound: TireCompound;
  pitTargetCompound: TireCompound;
  pitMountedInBox: boolean;
  aiPitTargetLap: number;
  lastSpeedMs: number;
  sectorStartTimes: [number | null, number | null, number | null];
  sectorTimes: [number | null, number | null, number | null];
  bestSectorTimes: [number | null, number | null, number | null];
  sectorStates: [SectorStatus, SectorStatus, SectorStatus];
  lastSectorIdx: 0 | 1 | 2;
  targetPos?: THREE.Vector3;
  targetVel?: THREE.Vector3;
  targetHeading?: number;
  targetSteer?: number;
  targetDrs?: boolean;
  targetErs?: boolean;
  rxPos?: THREE.Vector3;
  rxVel?: THREE.Vector3;
  rxHeading?: number;
  rxSteer?: number;
  rxPacketAge?: number;
  rxSampleHint?: number;
  predPos?: THREE.Vector3;
  predVel?: THREE.Vector3;
  predHeading?: number;
  visualOffset?: THREE.Vector3;
  hasRemotePacket?: boolean;
  wasExtrapolating?: boolean;
  exhaustFlame?: number;
  rxBuffer?: Array<{
    timeMs: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vz: number;
    heading: number;
    steerAngle: number;
  }>;
  prevPosX?: number;
  prevPosY?: number;
  prevPosZ?: number;
  prevHeading?: number;
  prevRoadPitch?: number;
  prevRoadRoll?: number;
  hasPrevPose?: boolean;
  cachedAiInputs?: PhysicsInputs;
  detachedMask?: number;
}

const REPLAY_CAPACITY = 600; // 30s @ 20Hz
const REPLAY_STEP_SEC = 0.05;
const REPLAY_STRIDE = 14; // x,y,z,heading,roadPitch,roadRoll,steer,wheelSpin,suspPitch,suspRoll,drs,brakeHeat,retired,sampleIdx

interface ReplayFrame {
  valid: boolean;
  raceElapsed: number;
  carCount: number;
  carData: Float32Array;
}

interface DebrisParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

interface DetachedAeroPiece {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  bounces: number;
}

const DETACH_SPECS: ReadonlyArray<{
  key: DetachableAeroPartKey;
  bit: number;
  field: 'frontWingLeft' | 'frontWingRight' | 'rearWing';
  threshold: number;
  sidePush: number;
  upPush: number;
}> = [
  { key: 'fwLeftEndplate', bit: 1 << 0, field: 'frontWingLeft', threshold: 82, sidePush: -1.0, upPush: 1.0 },
  { key: 'fwLeftCascade', bit: 1 << 1, field: 'frontWingLeft', threshold: 62, sidePush: -0.7, upPush: 1.25 },
  { key: 'fwLeftFlap', bit: 1 << 2, field: 'frontWingLeft', threshold: 42, sidePush: -0.65, upPush: 1.15 },
  { key: 'fwLeftMain', bit: 1 << 3, field: 'frontWingLeft', threshold: 20, sidePush: -0.8, upPush: 0.9 },
  { key: 'fwRightEndplate', bit: 1 << 4, field: 'frontWingRight', threshold: 82, sidePush: 1.0, upPush: 1.0 },
  { key: 'fwRightCascade', bit: 1 << 5, field: 'frontWingRight', threshold: 62, sidePush: 0.7, upPush: 1.25 },
  { key: 'fwRightFlap', bit: 1 << 6, field: 'frontWingRight', threshold: 42, sidePush: 0.65, upPush: 1.15 },
  { key: 'fwRightMain', bit: 1 << 7, field: 'frontWingRight', threshold: 20, sidePush: 0.8, upPush: 0.9 },
  { key: 'rwLeftEndplate', bit: 1 << 8, field: 'rearWing', threshold: 74, sidePush: -1.1, upPush: 1.1 },
  { key: 'rwRightEndplate', bit: 1 << 9, field: 'rearWing', threshold: 70, sidePush: 1.1, upPush: 1.1 },
  { key: 'rwDrsFlap', bit: 1 << 10, field: 'rearWing', threshold: 48, sidePush: 0.35, upPush: 1.45 },
  { key: 'rwMain', bit: 1 << 11, field: 'rearWing', threshold: 20, sidePush: -0.25, upPush: 1.25 },
];

const RAIN_MAX_STREAKS = 850;

const CAMERA_MODES: CameraMode[] = ['chase', 'tcam', 'cockpit', 'nose', 'broadcast'];
const TIRE_COMPOUND_CYCLE: TireCompound[] = ['soft', 'medium', 'hard', 'inter', 'wet'];

interface WeatherPlanSegment {
  phase: WeatherPhase;
  durationSec: number;
  rainChancePct: number;
}

// Pre-allocated scratch vectors for zero-GC render loop
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _skyColorA = new THREE.Color();
const _skyColorB = new THREE.Color();
const _nearbyCars: Array<{ fwd: number; lat: number; trackLat: number; agent: RacerAgent }> = [];

/** Constant-time, NaN-safe angle wrap to [-PI, PI] (replaces unbounded while loops). */
function wrapAngleRad(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = (rad + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function isNearbyLaneBlocked(candLat: number, ignoreAgent: RacerAgent): boolean {
  for (let i = 0; i < _nearbyCars.length; i++) {
    const n = _nearbyCars[i];
    if (n.agent !== ignoreAgent && n.fwd > -2 && n.fwd < 16 && Math.abs(n.trackLat - candLat) < 2.4) {
      return true;
    }
  }
  return false;
}

export function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class RaceEngine {
  private container: HTMLElement;
  private config: RaceLaunchConfig;
  private upgrades: UpgradeMultipliers;
  private assists: AssistSettings;
  private onTelemetry: (snap: TelemetrySnapshot) => void;
  private onPauseToggle: () => void;
  private onLeaderboardToggle: () => void;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fog: THREE.FogExp2;
  private textures: TextureBundle;
  private track: BuiltTrack;
  private skyDome!: SkyDomeController;
  private envSkyDome?: SkyDomeController;
  private envSkyScene?: THREE.Scene;
  private envPmrem?: THREE.PMREMGenerator;
  private studioEnvTex: THREE.Texture | null = null;
  private dynamicEnvTex: THREE.Texture | null = null;
  private lastEnvWeatherMix = -1;
  private sunDirVec = new THREE.Vector3(0.45, 0.72, 0.36).normalize();
  private composer: EffectComposer | null = null;
  private postPass: ShaderPass | null = null;
  private planarReflTarget: THREE.WebGLRenderTarget | null = null;
  private planarCam: THREE.PerspectiveCamera | null = null;
  private currentSpeedBlur = 0;
  private postFwdVec = new THREE.Vector3();
  private postSunPosVec = new THREE.Vector3();
  private postTargetVec = new THREE.Vector3();
  private postDrawBufSize = new THREE.Vector2();
  private smoothedFrameMs = 16.6;
  private trafficTrimLevel: 0 | 1 | 2 = 0;
  private trafficTrimCooldown = 0;
  private planarFrameParity = 0;
  private nightPoolLights: THREE.PointLight[] = [];
  private detachedPiecePool: DetachedAeroPiece[] = [];
  private sortedRacersBuf: RacerAgent[] = [];
  private mpOrderMap = new Map<string, number>();
  private heavyTelemetryAccumSec = 10;
  private cachedStandings: TelemetrySnapshot['standings'] | null = null;
  private cachedMinimapCars: TelemetrySnapshot['minimapCars'] | null = null;
  private cachedWeatherForecast: TelemetrySnapshot['weatherForecast'] | null = null;
  private cachedIncidentLog: RaceIncidentEntry[] | null = null;
  private lastCachedIncidentLen = -1;
  private lastCachedWeatherPhase: WeatherPhase | null = null;
  private podiumRig: PodiumCeremonyRig;

  private racers: RacerAgent[] = [];
  private playerAgent!: RacerAgent;
  private inputManager = new InputManager();
  private forceTouchAutoGear = false;
  private audio = new ProceduralF1Audio();

  private cameraMode: CameraMode = 'chase';
  private paused = false;
  private disposed = false;
  private contextLost = false;
  private static readonly FIXED_PHYSICS_DT = 1 / 120;
  private rafId = 0;
  private timeoutId = 0;
  private pendingGpuSync: WebGLSync | null = null;
  private physicsAccumSec = 0;
  private pendingShiftUp = false;
  private pendingShiftDown = false;
  private pendingDrsToggle = false;
  private lastFrameMs = 0;
  private lastPlayerLateralSlip = 0;
  private touchAssistCache: AssistSettings | null = null;
  private aiAssistCache: AssistSettings | null = null;
  private static readonly NEUTRAL_UPGRADES: UpgradeMultipliers = {
    aero: 1,
    power: 1,
    chassis: 1,
    tireWear: 1,
  };

  // Adaptive Graphics Quality & Frame Pacing Governor (0 = low, 1 = medium, 2 = high)
  private resolvedQuality: 0 | 1 | 2 = 2;
  private activeRainCount = 900;
  private perfFrameAccumMs = 0;
  private perfFrameCount = 0;
  private perfGoodSeconds = 0;
  private perfCooldownSec = 0;
  private spectatorAccum = 0;
  private sceneryAccum = 0;
  private shadowFrameParity = 0;
  private weatherAlertAccum = 0;
  private lastAppliedWeatherMix = -1;
  private lastAppliedRainIntensity = -1;
  private lastAppliedWetness = -1;
  private lastShadowCenterX = Infinity;
  private lastShadowCenterY = Infinity;
  private lastShadowCenterZ = Infinity;
  private shadowSnapMoved = true;
  private pitServicingByTeam = new Map<string, RacerAgent>();
  private pitActiveTeams = new Set<string>();
  private pitLastActiveTeams = new Set<string>();
  private lastHiddenHelmetAgent: RacerAgent | null = null;

  // Countdown & Race clock
  private racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' | 'dnf' = 'countdown';
  private podiumCeremonyMode: 'none' | 'victory' | 'podium' = 'none';
  private podiumElapsed = 0;
  private coolDownShotMode: CoolDownShotMode = 'auto';
  private activeCoolDownShot: 'helicopter' | 'trackside' | 'rolling' = 'helicopter';
  private coolDownTracksideSampleIdx = -999;
  private coolDownTracksideAnchor = new THREE.Vector3();
  private playerDerivedSetup: DerivedSetupPhysics | null = null;
  private hadPurpleSector = false;
  private hadWetConditions = false;
  private countdownTimer = 0;
  private lastCountdownLight = 0;
  private raceElapsed = 0;

  // Pit Stop state
  private pitRequested = false;
  private nextPitCompound: TireCompound = 'medium';
  private repairInPit = true;
  private pitServingTimer = 0;
  private pitTotalTime = 2.5;
  private pitGuidedStage: 'none' | 'entry' | 'box' | 'ready_release' | 'exit' = 'none';
  private pitPenaltySec = 0;
  private pitElapsedTimer = 0;
  private pitReadyElapsed = 0;
  private pitEarlyHoldTimer = 0;
  private pitWheelTargets: [number, number, number, number] = [0.68, 0.74, 0.71, 0.78];
  private pitThrottleWasDownOnReady = false;
  private pitBoxHasDamage = false;
  private readonly pitReleaseGraceSec = 2.0;
  private lastPitStopSummary: {
    totalSec: number;
    reactionSec: number;
    grade: 'LIGHTNING' | 'CLEAN' | 'SAFE' | 'AUTO';
    ageSec: number;
  } | null = null;

  // Weather state (1-2 realistic synoptic fronts in dynamic mode)
  private weatherPhase: WeatherPhase = 'clear';
  private weatherPlan: WeatherPlanSegment[] = [];
  private weatherPlanIdx = 0;
  private weatherTimer = 9999;
  private lastWeatherAlertKey = '';
  private dryingRadioSent = false;
  private rainIntensity = 0;
  private trackWetness = 0;
  private rainPoints!: THREE.LineSegments;
  private rainPositions!: Float32Array;
  private rainAnchors!: Float32Array;
  private rainTexture?: THREE.CanvasTexture;
  private lastPuddleSplashAudioAt = -10;
  private sprayPoints!: THREE.Points;
  private sprayPositions!: Float32Array;
  private sprayTexture?: THREE.CanvasTexture;
  private sprayVelocities: Float32Array = new Float32Array(240 * 3);
  private sprayCursor = 0;
  private sprayActive = false;
  private sparkPoints!: THREE.Points;
  private sparkPositions!: Float32Array;
  private sparkVelocities: Float32Array = new Float32Array(220 * 3);
  private sparkCursor = 0;
  private sparkActive = false;
  private sparkTexture?: THREE.CanvasTexture;
  private damageSmokePoints!: THREE.Points;
  private damageSmokePositions!: Float32Array;
  private damageSmokeVelocities: Float32Array = new Float32Array(180 * 3);
  private damageSmokeLife: Float32Array = new Float32Array(180);
  private damageSmokeCursor = 0;
  private damageSmokeActive = false;
  private smokeTexture?: THREE.CanvasTexture;
  private gravelDustPoints!: THREE.Points;
  private gravelDustPositions!: Float32Array;
  private gravelDustVelocities: Float32Array = new Float32Array(220 * 3);
  private gravelDustLife: Float32Array = new Float32Array(220);
  private gravelDustCursor = 0;
  private gravelDustActive = false;
  private gravelDustTexture?: THREE.CanvasTexture;
  private gravelPebblePoints!: THREE.Points;
  private gravelPebblePositions!: Float32Array;
  private gravelPebbleVelocities: Float32Array = new Float32Array(200 * 3);
  private gravelPebbleCursor = 0;
  private gravelPebbleActive = false;
  private resizeObserver?: ResizeObserver;
  private debrisPool: DebrisParticle[] = [];
  private debrisCursor = 0;
  private debrisActive = false;
  private debrisGroup = new THREE.Group();
  private debrisGeo?: THREE.BoxGeometry;
  private debrisMat?: THREE.MeshStandardMaterial;
  private detachedAeroPieces: DetachedAeroPiece[] = [];

  // Penalties, FIA Stewards & Camera smoothness
  private penaltiesSec = 0;
  private stewardPenaltySec = 0;
  private offTrackAccum = 0;
  private trackLimitsWarnings = 0;
  private forcedOffGraceTimer = 0;
  private stewardBanner: StewardBanner | null = null;
  private stewardBannerTimer = 0;
  private stewardSeq = 0;
  private incidentLog: RaceIncidentEntry[] = [];
  private stewardPairCooldowns = new Map<string, number>();
  private qualiAiBenchmarks: QualifyingGridEntry[] = [];
  private currentCamFov = 60;
  private currentCamRoll = 0;
  private smoothOnboardPitch = 0;
  private smoothOnboardRoll = 0;
  private onboardCamInitialized = false;
  private smoothCamPos = new THREE.Vector3();
  private smoothCamLook = new THREE.Vector3();
  private camInitialized = false;
  private telemetryThrottle = 0;
  private broadcastAnchor = new THREE.Vector3();
  private broadcastSampleIdx = -999;

  // Zero-allocation 30-second Instant Replay & Overtake Highlights ring buffer
  private replayBuffer: ReplayFrame[] = [];
  private replayHead = 0;
  private replayCount = 0;
  private replaySampleAccum = 0;
  private replayActive = false;
  private replayPlaying = false;
  private replaySpeed: 0.25 | 0.5 | 1 | 2 = 1;
  private replayCamMode: 'tv' | 'helicopter' | 'chase' | 'cockpit' = 'tv';
  private replayCursorSec = 0;
  private replayTracksideIdx = -999;
  private replayTracksideAnchor = new THREE.Vector3();
  private replayHighlights: ReplayHighlightBookmark[] = [];
  private replayHighlightSeq = 0;
  private prevPlayerRacePos = 0;
  private lastOvertakeBookmarkTime = -10;
  private playerOvertakesCount = 0;
  private replaySavedLivePoses: Array<{
    x: number;
    y: number;
    z: number;
    heading: number;
    roadPitch: number;
    roadRoll: number;
    steer: number;
    spin: number;
    suspRoll: number;
    suspPitch: number;
    lockup: number;
    drs: boolean;
    brakeHeat: number;
    helmetVis: boolean;
  }> = [];

  // Driver-Crew Team Radio Queue
  private activeRadio: RadioTransmission | null = null;
  private radioTimer = 0;
  private radioSeq = 0;
  private startRadioSent = false;
  private rainRadioSent = false;
  private overheatRadioSent = false;
  private wearRadioSent = false;
  private damageRadioSent = false;
  private limpModeAlertSent = false;
  private rivalRadioSent = false;
  private aiDnfRadioCooldown = 0;
  private aiPitRadioCooldown = 0;
  private mandatoryPitRadioSent = false;
  private pendingEngineerReplyTimer = 0;
  private pendingEngineerReplyText = '';

  // DNF Spectator Target & Post-Race Telemetry Analytics
  private spectateTargetId: string | null = null;
  private dnfSpectateLockSec = 0;
  private cachedEndAnalytics: RaceAnalyticsReport | null = null;
  private cachedEndAnalyticsAge = 999;
  private playerSpeedAccum = 0;
  private playerSpeedSamples = 0;
  private playerTopSpeedKmh = 0;
  private playerCurrentLapTopSpeedKmh = 0;
  private playerPeakLatG = 0;
  private playerPeakLongG = 0;
  private playerOffTrackCount = 0;
  private wasPlayerOffTrack = false;
  private playerLapAnalytics: LapAnalyticsEntry[] = [];
  private playerStints: TireStintEntry[] = [];
  private weatherTimeline: Array<{ lap: number; phase: WeatherPhase; wetnessPct: number }> = [];
  private lastWeatherRecordedPhase: WeatherPhase | null = null;

  // Fastest lap & sector tracking across all drivers
  private fastestLapDriverId: string | null = null;
  private fastestLapDriverCode: string | null = null;
  private fastestLapTime: number | null = null;
  private sessionBestSectors: [number | null, number | null, number | null] = [null, null, null];
  private sessionBestSectorOwners: [string | null, string | null, string | null] = [null, null, null];

  // Online Multiplayer Sync State
  private isMultiplayer = false;
  private spectateOnly = false;
  private spectateAutoPicked = false;
  private playerDnfDisabled = false;
  private mpHooks?: RaceEngineMultiplayerHooks;
  private mpServerCountdownLights = 0;
  private mpNextWeatherPhase: WeatherPhase | null = null;
  private mpWeatherCountdownSec = 0;
  private mpStandings: MultiplayerStandingEntry[] | null = null;
  private mpWaitingForFinishers = false;
  private mpFinishedAll = false;
  private mpPingMs = 0;
  private mpServerClockOffsetMs: number | null = null;
  private mpLastSnapArrivalMs = 0;
  private mpSnapIntervalAvgMs = 40;
  private mpSnapJitterMs = 8;
  private mpCollisionGraceTimer = 0;
  private mpTelemetrySendAccum = 0;
  private nameTagTextures: THREE.Texture[] = [];
  private nameTagMaterials: THREE.SpriteMaterial[] = [];

  constructor(
    container: HTMLElement,
    config: RaceLaunchConfig,
    upgrades: UpgradeMultipliers,
    assists: AssistSettings,
    onTelemetry: (snap: TelemetrySnapshot) => void,
    onPauseToggle: () => void,
    onLeaderboardToggle: () => void,
    mpHooks?: RaceEngineMultiplayerHooks
  ) {
    this.container = container;
    this.config = config;
    this.upgrades = upgrades;
    this.assists = { ...assists };
    this.onTelemetry = onTelemetry;
    this.onPauseToggle = onPauseToggle;
    this.onLeaderboardToggle = onLeaderboardToggle;
    this.mpHooks = mpHooks;
    this.isMultiplayer = config.mode === 'multiplayer_race' && Boolean(config.multiplayer);
    this.spectateOnly = this.isMultiplayer && Boolean(config.spectateOnly);
    this.playerDnfDisabled =
      this.isMultiplayer && Boolean(config.multiplayer?.room.settings.disablePlayerDnf);

    this.isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const circuitDef = CIRCUITS[config.circuitId];
    this.scene.background = new THREE.Color(circuitDef.skyColorClear);
    this.fog = new THREE.FogExp2(circuitDef.skyColorClear, 0.0012);
    this.scene.fog = this.fog;

    // Studio environment map (shared by Low & Medium, and fallback for High) + dynamic sky dome (High)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.studioEnvTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.studioEnvTex;
    this.envPmrem = pmrem;

    this.camera = new THREE.PerspectiveCamera(
      60,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      2600
    );

    // Bright, crisp daylight, warm golden hour & floodlit night stadium lighting rig
    const isNight = Boolean(circuitDef.isNightRace);
    const skyMood: SkyMood = circuitDef.timeOfDay ?? (isNight ? 'night' : 'day');
    if (skyMood === 'golden') {
      this.sunDirVec.set(0.78, 0.24, 0.56).normalize();
    } else {
      this.sunDirVec.set(0.45, 0.72, 0.36).normalize();
    }

    this.renderer.toneMappingExposure =
      skyMood === 'night' ? 1.24 : skyMood === 'golden' ? 1.2 : 1.18;
    this.hemiLight =
      skyMood === 'night'
        ? new THREE.HemisphereLight(0xc8e1ff, 0x4f6482, 1.78)
        : skyMood === 'golden'
          ? new THREE.HemisphereLight(0xc5dcf2, 0x727880, 1.22)
          : new THREE.HemisphereLight(0xd4ebff, 0x627082, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      skyMood === 'night' ? 0xf4f8ff : skyMood === 'golden' ? 0xfff0d4 : 0xfff6e2,
      skyMood === 'night' ? 2.75 : skyMood === 'golden' ? 2.72 : 2.65
    );
    this.sunLight.position.copy(this.sunDirVec).multiplyScalar(280);
    if (!this.isSoftwareGl) {
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.camera.near = 20;
      this.sunLight.shadow.camera.far = 310;
      const d = 52;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.03;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Rolling stadium fill PointLight cluster (night races only, zero shadow casting)
    if (isNight) {
      for (let i = 0; i < 3; i++) {
        const pl = new THREE.PointLight(0xeef6ff, 38, 95, 1.45);
        pl.castShadow = false;
        this.scene.add(pl);
        this.nightPoolLights.push(pl);
      }
    }

    // Procedural HDRI Atmospheric Sky & Drifting Cloud Dome (hidden automatically on Low graphics)
    this.skyDome = createSkyDome(isNight, 1950, skyMood);
    this.skyDome.update(
      0,
      this.sunDirVec,
      circuitDef.skyColorClear,
      circuitDef.skyColorRain,
      0,
      0,
      isNight,
      skyMood
    );
    this.scene.add(this.skyDome.mesh);

    // Lightweight sky-only scene for crisp weather-matched HDRI car & puddle reflections on High
    this.envSkyScene = new THREE.Scene();
    this.envSkyDome = createSkyDome(isNight, 40, skyMood);
    this.envSkyScene.add(this.envSkyDome.mesh);

    // Textures & 3D Circuit
    this.textures = createProceduralTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.track = buildCircuit(circuitDef, this.textures);
    this.track.racingLineMesh.visible = this.assists.racingLine;
    this.scene.add(this.track.group);

    this.podiumRig = buildPodiumCeremonyRig();
    this.scene.add(this.podiumRig.group);

    // Weather setup
    this.initWeatherAndParticles();
    this.scene.add(this.debrisGroup);

    // Apply initial Graphics Quality tier (Auto or explicit preset)
    this.applyGraphicsTier(this.resolveInitialQuality(this.assists.graphicsQuality));

    // Pre-allocate 600-frame (30s @ 20Hz) replay ring buffer
    for (let i = 0; i < REPLAY_CAPACITY; i++) {
      this.replayBuffer.push({
        valid: false,
        raceElapsed: 0,
        carCount: 0,
        carData: new Float32Array(10 * REPLAY_STRIDE),
      });
    }

    // Spawn 10-Car Grid
    this.spawnGrid();

    if (this.spectateOnly) {
      this.racePhase =
        config.multiplayer?.room.status === 'racing' ? 'racing' : 'countdown';
      this.spectateTargetId = this.pickDefaultPostFinishSpectateTarget();
      this.camInitialized = false;
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.inputManager.attach();
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('pointerdown', this.unlockAudio);
    window.addEventListener('keydown', this.unlockAudio);

    this.lastFrameMs = performance.now();
    this.tick();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.clearScheduledTimeout();
    this.clearPendingGpuSync();
    if (!this.disposed && !this.rafId) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private resetPhysicsInterpolation() {
    this.physicsAccumSec = 0;
    for (const r of this.racers) {
      r.hasPrevPose = false;
    }
  }

  private handleContextRestored = () => {
    this.contextLost = false;
    this.resetPhysicsInterpolation();
    this.clearPendingGpuSync();
    this.lastFrameMs = performance.now();
    this.applyGraphicsTier(this.resolvedQuality, true);
  };

  private resolveInitialQuality(preset: AssistSettings['graphicsQuality']): 0 | 1 | 2 {
    if (this.isSoftwareGl) return 0;
    if (preset === 'low') return 0;
    if (preset === 'medium') return 1;
    if (preset === 'high') return 2;
    // Start Auto at the balanced 60 FPS-first tier and promote only after sustained headroom
    return 1;
  }

  private refreshHighEnvReflection(weatherMix: number, rainIntensity: number) {
    if (
      this.isSoftwareGl ||
      this.resolvedQuality !== 2 ||
      !this.envPmrem ||
      !this.envSkyScene ||
      !this.envSkyDome
    ) {
      return;
    }
    const circuitDef = CIRCUITS[this.config.circuitId];
    const isNight = Boolean(circuitDef.isNightRace);
    const skyMood: SkyMood = circuitDef.timeOfDay ?? (isNight ? 'night' : 'day');
    this.envSkyDome.update(
      this.raceElapsed,
      this.sunDirVec,
      circuitDef.skyColorClear,
      circuitDef.skyColorRain,
      weatherMix,
      rainIntensity,
      isNight,
      skyMood
    );
    try {
      const nextEnv = this.envPmrem.fromScene(this.envSkyScene, 0.018).texture;
      if (this.dynamicEnvTex) {
        this.dynamicEnvTex.dispose();
      }
      this.dynamicEnvTex = nextEnv;
      this.scene.environment = nextEnv;
      this.lastEnvWeatherMix = weatherMix;
    } catch {
      this.scene.environment = this.studioEnvTex;
    }
  }

  private applyGraphicsTier(tier: 0 | 1 | 2, forceResize = false) {
    this.resolvedQuality = tier;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    let targetDpr = 1;
    let shadowSize = 0;

    if (tier === 0 || this.isSoftwareGl) {
      // Zero custom shaders & zero shadows for lag-free Low mode, keeping bright studio ambient fill so cars stay well-lit
      targetDpr = 1;
      shadowSize = 0;
      this.activeRainCount = 220;
      this.skyDome.mesh.visible = false;
      this.scene.environment = this.studioEnvTex;
    } else if (tier === 1) {
      targetDpr = Math.min(dpr, 1.08);
      shadowSize = 512;
      this.activeRainCount = 520;
      this.skyDome.mesh.visible = true;
      this.scene.environment = this.studioEnvTex;
    } else {
      // Crisp 1024px shadows over tight 104m frustum (~0.10m/texel, 4x fewer shadow pixels shaded!)
      targetDpr = Math.min(dpr, 1.35);
      shadowSize = 1024;
      this.activeRainCount = RAIN_MAX_STREAKS;
      this.skyDome.mesh.visible = true;
      this.refreshHighEnvReflection(Math.max(0, this.lastAppliedWeatherMix), this.rainIntensity);
    }

    if (this.track?.setAsphaltQualityTier) {
      this.track.setAsphaltQualityTier(this.isSoftwareGl ? 0 : tier);
    }
    if (this.track?.setVolumetricQualityTier) {
      this.track.setVolumetricQualityTier(this.isSoftwareGl ? 0 : tier);
    }
    if (this.track?.setSceneryQualityTier) {
      this.track.setSceneryQualityTier(this.isSoftwareGl ? 0 : tier);
    }

    const dprChanged = Math.abs(this.renderer.getPixelRatio() - targetDpr) > 0.01;
    if (dprChanged || forceResize) {
      this.renderer.setPixelRatio(targetDpr);
    }

    if (shadowSize === 0) {
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    } else {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      this.sunLight.castShadow = true;
      if (this.sunLight.shadow.mapSize.x !== shadowSize) {
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
        this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      }
    }
    this.lastShadowCenterX = Infinity;
    this.shadowSnapMoved = true;

    if (this.rainPoints) {
      this.rainPoints.geometry.setDrawRange(0, this.activeRainCount * 2);
    }

    if (tier < 2 || this.isSoftwareGl) {
      this.track?.setPlanarReflection(null, 0);
      this.currentSpeedBlur = 0;
    }

    // Scale rolling stadium fill PointLights by quality tier on night races (0 on Low for max FPS)
    if (this.nightPoolLights.length > 0) {
      const targetInt = tier === 0 || this.isSoftwareGl ? 0 : tier === 1 ? 26 : 38;
      for (let i = 0; i < this.nightPoolLights.length; i++) {
        this.nightPoolLights[i].intensity = targetInt;
        this.nightPoolLights[i].visible = targetInt > 0 && (tier === 2 || i < 2);
      }
    }

    if (dprChanged || forceResize) {
      const w = this.container.clientWidth;
      const h = Math.max(1, this.container.clientHeight);
      if (w > 0 && h > 0) {
        this.renderer.setSize(w, h);
        this.resizeHighPostAndPlanar(w, h);
      }
    }
  }

  private ensureHighPostAndPlanar(): boolean {
    if (this.isSoftwareGl || this.disposed) return false;
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    if (w <= 0 || h <= 0) return false;

    if (!this.composer) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.postPass = new ShaderPass(ApexPostEffectsShader);
      this.composer.addPass(this.postPass);
      this.composer.addPass(new OutputPass());
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }

    if (!this.planarCam) {
      this.planarCam = new THREE.PerspectiveCamera();
    }

    if (!this.planarReflTarget) {
      this.renderer.getDrawingBufferSize(this.postDrawBufSize);
      const pw = Math.max(256, Math.floor(this.postDrawBufSize.x * 0.5));
      const ph = Math.max(144, Math.floor(this.postDrawBufSize.y * 0.5));
      this.planarReflTarget = new THREE.WebGLRenderTarget(pw, ph, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        depthBuffer: true,
        stencilBuffer: false,
      });
    }
    return true;
  }

  private resizeHighPostAndPlanar(w: number, h: number) {
    if (this.composer && w > 0 && h > 0) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
    if (this.planarReflTarget) {
      this.renderer.getDrawingBufferSize(this.postDrawBufSize);
      const pw = Math.max(256, Math.floor(this.postDrawBufSize.x * 0.5));
      const ph = Math.max(144, Math.floor(this.postDrawBufSize.y * 0.5));
      if (this.planarReflTarget.width !== pw || this.planarReflTarget.height !== ph) {
        this.planarReflTarget.setSize(pw, ph);
      }
    }
  }

  private renderActiveFrame(dt: number, isReplay: boolean) {
    if (this.skyDome?.mesh.visible) {
      this.skyDome.mesh.position.copy(this.camera.position);
    }

    // Leapfrog night stadium PointLights cleanly ahead of the player along the track
    if (this.nightPoolLights.length > 0 && this.resolvedQuality > 0 && !this.isSoftwareGl) {
      const samples = this.track.samples;
      const total = samples.length;
      if (total > 0) {
        const baseIdx = this.playerAgent?.car.lastSampleIdx ?? 0;
        const offsets = [8, 28, 50];
        for (let i = 0; i < this.nightPoolLights.length; i++) {
          const sp = samples[(baseIdx + offsets[i]) % total];
          this.nightPoolLights[i].position.set(sp.point.x, sp.point.y + 11.5, sp.point.z);
        }
      }
    }

    // Traffic-aware 60 FPS frame governor (with calm hysteresis so effects never flicker)
    const rawMs = dt * 1000;
    if (rawMs > 1 && rawMs < 120) {
      this.smoothedFrameMs = THREE.MathUtils.lerp(this.smoothedFrameMs, rawMs, 0.08);
    }
    this.trafficTrimCooldown = Math.max(0, this.trafficTrimCooldown - dt);
    let nearbyCars = 0;
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      if (r.isPlayer) continue;
      const dx = r.car.position.x - camX;
      const dz = r.car.position.z - camZ;
      if (dx * dx + dz * dz < 3025) {
        nearbyCars++;
      }
    }
    if (this.resolvedQuality === 2 && !this.isSoftwareGl && !this.paused && !isReplay) {
      const wantedTrim: 0 | 1 | 2 =
        nearbyCars >= 7 || this.smoothedFrameMs >= 22.0
          ? 2
          : nearbyCars >= 4 || this.smoothedFrameMs >= 18.0
            ? 1
            : 0;
      if (wantedTrim > this.trafficTrimLevel) {
        this.trafficTrimLevel = wantedTrim;
        this.trafficTrimCooldown = 1.6;
      } else if (
        wantedTrim < this.trafficTrimLevel &&
        this.trafficTrimCooldown <= 0 &&
        this.smoothedFrameMs < (wantedTrim === 0 ? 16.4 : 18.8)
      ) {
        this.trafficTrimLevel = wantedTrim;
        this.trafficTrimCooldown = 1.2;
      }
    } else if (this.resolvedQuality < 2 || this.isSoftwareGl) {
      this.trafficTrimLevel = 0;
    }

    if (
      this.resolvedQuality === 2 &&
      !this.isSoftwareGl &&
      this.trafficTrimLevel < 2 &&
      this.ensureHighPostAndPlanar()
    ) {
      this.renderer.getDrawingBufferSize(this.postDrawBufSize);

      // 1. Half-resolution real-time planar reflection pass on wet asphalt puddles
      //    (throttled to every 2nd frame under moderate traffic to protect 60 FPS)
      if (this.trackWetness >= 0.08 && this.planarReflTarget && this.planarCam) {
        this.planarFrameParity = (this.planarFrameParity + 1) & 1;
        const shouldCapture = this.trafficTrimLevel === 0 || this.planarFrameParity === 0;
        if (shouldCapture) {
          const planeY = (this.playerAgent?.car.position.y ?? 0) + 0.03;
          this.planarCam.position.set(
            this.camera.position.x,
            2 * planeY - this.camera.position.y,
            this.camera.position.z
          );
          this.camera.getWorldDirection(this.postFwdVec);
          this.postFwdVec.y = -this.postFwdVec.y;
          this.postTargetVec.copy(this.planarCam.position).add(this.postFwdVec);
          this.planarCam.up.set(0, 1, 0);
          this.planarCam.fov = this.camera.fov;
          this.planarCam.aspect = this.camera.aspect;
          this.planarCam.near = this.camera.near;
          this.planarCam.far = this.camera.far;
          this.planarCam.updateProjectionMatrix();
          this.planarCam.lookAt(this.postTargetVec);

          const prevRainVis = this.rainPoints.visible;
          this.rainPoints.visible = false;
          this.track.setPlanarCaptureHidden(true);
          if (this.skyDome?.mesh.visible) {
            this.skyDome.mesh.position.copy(this.planarCam.position);
          }

          const prevTarget = this.renderer.getRenderTarget();
          this.renderer.setRenderTarget(this.planarReflTarget);
          this.renderer.render(this.scene, this.planarCam);
          this.renderer.setRenderTarget(prevTarget);

          this.track.setPlanarCaptureHidden(false);
          this.rainPoints.visible = prevRainVis;
          if (this.skyDome?.mesh.visible) {
            this.skyDome.mesh.position.copy(this.camera.position);
          }
        }

        const planarMix = THREE.MathUtils.clamp((this.trackWetness - 0.06) / 0.55, 0, 0.92);
        this.track.setPlanarReflection(
          this.planarReflTarget.texture,
          planarMix,
          this.postDrawBufSize.x,
          this.postDrawBufSize.y
        );
      } else {
        this.track.setPlanarReflection(null, 0);
      }

      // 2. Soft radial god rays + subtle edge-only speed motion blur
      if (this.postPass && this.composer) {
        const cDef = CIRCUITS[this.config.circuitId];
        const isNight = Boolean(cDef.isNightRace);
        const skyMood: SkyMood = cDef.timeOfDay ?? (isNight ? 'night' : 'day');
        this.camera.getWorldDirection(this.postFwdVec);
        const sunDot = this.postFwdVec.dot(this.sunDirVec);
        this.postSunPosVec
          .copy(this.camera.position)
          .addScaledVector(this.sunDirVec, 500)
          .project(this.camera);

        let godStrength = 0;
        if (sunDot > 0.08 && this.postSunPosVec.z < 1.0) {
          const base = THREE.MathUtils.clamp((sunDot - 0.08) * 1.45, 0, 1);
          const trimScale = this.trafficTrimLevel === 1 ? 0.65 : 1.0;
          godStrength =
            (skyMood === 'night'
              ? base * 0.36
              : skyMood === 'golden'
                ? base * 0.64 * (1 - this.rainIntensity * 0.72)
                : base * 0.68 * (1 - this.rainIntensity * 0.72)) * trimScale;
        }

        this.postPass.uniforms.uSunScreenPos.value.set(
          this.postSunPosVec.x * 0.5 + 0.5,
          this.postSunPosVec.y * 0.5 + 0.5
        );
        this.postPass.uniforms.uGodRayStrength.value = godStrength;
        this.postPass.uniforms.uGodRayColor.value.setHex(
          skyMood === 'night' ? 0xdbeafe : skyMood === 'golden' ? 0xfff5e3 : 0xfff1cc
        );

        const speedKmh = this.playerAgent?.car ? this.playerAgent.car.velocity.length() * 3.6 : 0;
        const targetBlur =
          isReplay || this.paused || this.racePhase !== 'racing'
            ? 0
            : THREE.MathUtils.clamp((speedKmh - 140) / 195, 0, 1);
        this.currentSpeedBlur = THREE.MathUtils.damp(this.currentSpeedBlur, targetBlur, 6, dt);
        this.postPass.uniforms.uSpeedBlur.value = this.currentSpeedBlur;
        this.postPass.uniforms.uAspect.value = this.camera.aspect;

        this.composer.render();
        return;
      }
    }

    this.track.setPlanarReflection(null, 0);
    this.currentSpeedBlur = 0;
    this.renderer.render(this.scene, this.camera);
  }

  private unlockAudio = () => {
    this.audio.unlock();
  };

  private handleResize = () => {
    if (this.disposed) return;
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.resizeHighPostAndPlanar(w, h);
  };

  private buildDynamicWeatherPlan(): WeatherPlanSegment[] {
    const circuitDef = CIRCUITS[this.config.circuitId];
    const estRaceSec = Math.max(150, this.config.laps * circuitDef.targetLapTimeSec);
    const twoFronts = this.config.laps >= 4 && Math.random() < 0.65;

    if (!twoFronts) {
      // Single coherent synoptic rain band moving across the circuit
      const peakRain: WeatherPhase = Math.random() < 0.45 ? 'heavy_rain' : 'light_rain';
      const leadDry = Math.max(36, Math.round(estRaceSec * (0.28 + Math.random() * 0.08)));
      const buildOvercast = Math.max(24, Math.round(estRaceSec * 0.16));
      const rainDur = Math.max(44, Math.round(estRaceSec * 0.32));
      const trailOvercast = Math.max(26, Math.round(estRaceSec * 0.14));
      return [
        { phase: 'clear', durationSec: leadDry, rainChancePct: 12 },
        { phase: 'overcast', durationSec: buildOvercast, rainChancePct: 55 },
        { phase: peakRain, durationSec: rainDur, rainChancePct: peakRain === 'heavy_rain' ? 95 : 85 },
        { phase: 'overcast', durationSec: trailOvercast, rainChancePct: 35 },
        { phase: 'clear', durationSec: 360, rainChancePct: 8 },
      ];
    }

    // Two distinct weather fronts (e.g. passing shower -> brief drying -> heavier second squall)
    const front1Dur = Math.max(38, Math.round(estRaceSec * 0.22));
    const breakDur = Math.max(30, Math.round(estRaceSec * 0.18));
    const front2: WeatherPhase = Math.random() < 0.6 ? 'heavy_rain' : 'light_rain';
    return [
      { phase: 'clear', durationSec: Math.max(34, Math.round(estRaceSec * 0.20)), rainChancePct: 15 },
      { phase: 'overcast', durationSec: Math.max(22, Math.round(estRaceSec * 0.12)), rainChancePct: 50 },
      { phase: 'light_rain', durationSec: front1Dur, rainChancePct: 85 },
      { phase: 'overcast', durationSec: breakDur, rainChancePct: 45 },
      { phase: front2, durationSec: Math.max(40, Math.round(estRaceSec * 0.24)), rainChancePct: front2 === 'heavy_rain' ? 96 : 84 },
      { phase: 'overcast', durationSec: 36, rainChancePct: 30 },
      { phase: 'clear', durationSec: 360, rainChancePct: 10 },
    ];
  }

  private getWeatherSurfaceParams(phase: WeatherPhase, currentWet: number): { targetWet: number; wetRate: number } {
    if (phase === 'heavy_rain') return { targetWet: 0.96, wetRate: 0.15 };
    if (phase === 'light_rain') return { targetWet: 0.55, wetRate: 0.095 };
    if (phase === 'overcast') return { targetWet: Math.max(0.04, currentWet * 0.96), wetRate: 0.01 };
    return { targetWet: 0, wetRate: 0.025 };
  }

  private getEstimatedPlayerLapSec(): number {
    const circuitDef = CIRCUITS[this.config.circuitId];
    const fallback = Math.max(20, circuitDef.targetLapTimeSec);
    const p = this.playerAgent;
    if (!p) return fallback;
    if (p.lapHistory.length > 0) {
      const recent = p.lapHistory.slice(-2).map((l) => l.timeSec).filter((t) => Number.isFinite(t) && t >= 15 && t <= 180);
      if (recent.length > 0) {
        const avg = recent.reduce((acc, v) => acc + v, 0) / recent.length;
        return THREE.MathUtils.clamp(avg, 18, 180);
      }
    }
    if (p.lastLapTime && p.lastLapTime >= 15 && p.lastLapTime <= 180) {
      return p.lastLapTime;
    }
    return fallback;
  }

  private estimateArrivalLap(etaSec: number): number {
    const lapSec = this.getEstimatedPlayerLapSec();
    const p = this.playerAgent;
    const curLap = Math.min(p?.lap ?? 1, this.config.laps);
    const curLapFrac = p ? THREE.MathUtils.clamp(p.totalProgress - Math.floor(p.totalProgress), 0, 0.999) : 0;
    const exactLap = curLap + curLapFrac + Math.max(0, etaSec) / lapSec;
    return Math.min(this.config.laps, Math.max(curLap, Math.floor(exactLap)));
  }

  private getWeatherPhaseAtOffset(offsetSec: number): WeatherPhase {
    if (this.isMultiplayer) {
      if (!this.mpNextWeatherPhase) return this.weatherPhase;
      return offsetSec < this.mpWeatherCountdownSec ? this.weatherPhase : this.mpNextWeatherPhase;
    }
    if (this.config.weatherPreset !== 'dynamic' || this.weatherPlan.length === 0) {
      return this.weatherPhase;
    }
    let remaining = offsetSec;
    if (remaining < Math.max(0, this.weatherTimer)) return this.weatherPhase;
    remaining -= Math.max(0, this.weatherTimer);
    for (let i = this.weatherPlanIdx + 1; i < this.weatherPlan.length; i++) {
      const seg = this.weatherPlan[i];
      if (remaining < seg.durationSec || i === this.weatherPlan.length - 1) return seg.phase;
      remaining -= seg.durationSec;
    }
    return this.weatherPhase;
  }

  private simulateWeatherCrossovers(horizonSec = 95): {
    interEtaSec: number | null;
    wetEtaSec: number | null;
    dryEtaSec: number | null;
    peakWetIn24s: number;
    minWetIn24s: number;
  } {
    let simWet = this.trackWetness;
    let interEtaSec: number | null = null;
    let wetEtaSec: number | null = null;
    let dryEtaSec: number | null = null;
    let peakWetIn24s = simWet;
    let minWetIn24s = simWet;

    const startWasDry = simWet < 0.28;
    const startWasBelowWet = simWet < 0.68;
    const startWasWet = simWet >= 0.22;

    for (let t = 1; t <= horizonSec; t++) {
      const ph = this.getWeatherPhaseAtOffset(t);
      const { targetWet, wetRate } = this.getWeatherSurfaceParams(ph, simWet);
      simWet = THREE.MathUtils.damp(simWet, targetWet, wetRate, 1.0);
      if (t <= 24) {
        if (simWet > peakWetIn24s) peakWetIn24s = simWet;
        if (simWet < minWetIn24s) minWetIn24s = simWet;
      }
      if (startWasDry && interEtaSec === null && simWet >= 0.28) interEtaSec = t;
      if (startWasBelowWet && wetEtaSec === null && simWet >= 0.68) wetEtaSec = t;
      if (startWasWet && dryEtaSec === null && simWet < 0.20) dryEtaSec = t;
    }

    return { interEtaSec, wetEtaSec, dryEtaSec, peakWetIn24s, minWetIn24s };
  }

  private getRecommendedCompound(lapsRemaining: number): TireCompound {
    const { interEtaSec, wetEtaSec, dryEtaSec, peakWetIn24s } = this.simulateWeatherCrossovers(30);
    // Prioritize actual surface wetness + imminent crossover within 22s (accounting for wetting/drying lag)
    if (this.trackWetness >= 0.68 || (wetEtaSec !== null && wetEtaSec <= 20)) return 'wet';
    if (this.trackWetness >= 0.28 || (interEtaSec !== null && interEtaSec <= 22) || peakWetIn24s >= 0.30) {
      return 'inter';
    }
    if (this.trackWetness >= 0.20 && (dryEtaSec === null || dryEtaSec > 16)) {
      return 'inter';
    }
    if (lapsRemaining <= 2) return 'soft';
    if (lapsRemaining <= 5) return 'medium';
    return 'hard';
  }

  private getWeatherForecastWindows(): WeatherForecastWindow[] {
    const out: WeatherForecastWindow[] = [];
    const { interEtaSec, wetEtaSec, dryEtaSec } = this.simulateWeatherCrossovers(120);

    const slickForRemaining = (): TireCompound => {
      const rem = Math.max(0, this.config.laps - (this.playerAgent?.lap ?? 1));
      if (rem <= 2) return 'soft';
      if (rem <= 5) return 'medium';
      return 'hard';
    };

    const compoundAtWetness = (wet: number): TireCompound =>
      wet >= 0.68 ? 'wet' : wet >= 0.26 ? 'inter' : slickForRemaining();

    if (this.isMultiplayer) {
      if (!this.mpNextWeatherPhase) return [];
      const eta = Math.max(1, Math.round(this.mpWeatherCountdownSec));
      const nextPh = this.mpNextWeatherPhase;
      const wetAfterLag = (() => {
        let w = this.trackWetness;
        const sampleEnd = Math.min(120, eta + 14);
        for (let t = 1; t <= sampleEnd; t++) {
          const ph = t < eta ? this.weatherPhase : nextPh;
          const p = this.getWeatherSurfaceParams(ph, w);
          w = THREE.MathUtils.damp(w, p.targetWet, p.wetRate, 1.0);
        }
        return w;
      })();
      const note =
        nextPh === 'heavy_rain'
          ? this.weatherPhase === 'light_rain'
            ? 'Intensifying'
            : 'Rain'
          : nextPh === 'light_rain'
            ? 'Rain'
            : this.trackWetness >= 0.26
              ? 'Drying'
              : 'Next';
      out.push({
        phase: nextPh,
        startsInSec: eta,
        estimatedLap: this.estimateArrivalLap(eta),
        durationSec: 45,
        rainChancePct:
          nextPh === 'heavy_rain' ? 95 : nextPh === 'light_rain' ? 85 : nextPh === 'overcast' ? 45 : 10,
        recommendedCompound: compoundAtWetness(wetAfterLag),
        note,
      });
      if (this.trackWetness >= 0.26 && dryEtaSec !== null && (nextPh === 'clear' || nextPh === 'overcast')) {
        out.push({
          phase: 'clear',
          startsInSec: dryEtaSec,
          estimatedLap: this.estimateArrivalLap(dryEtaSec),
          durationSec: 60,
          rainChancePct: 10,
          recommendedCompound: slickForRemaining(),
          note: 'Slicks',
        });
      }
      return out.slice(0, 2);
    }

    if (this.config.weatherPreset !== 'dynamic' || this.weatherPlan.length === 0) {
      // Static weather: still show drying/wetting crossover if surface is transitioning
      if (this.trackWetness >= 0.26 && dryEtaSec !== null && (this.weatherPhase === 'clear' || this.weatherPhase === 'overcast')) {
        out.push({
          phase: 'clear',
          startsInSec: dryEtaSec,
          estimatedLap: this.estimateArrivalLap(dryEtaSec),
          durationSec: 60,
          rainChancePct: 8,
          recommendedCompound: slickForRemaining(),
          note: 'Slicks',
        });
      }
      return out;
    }

    // Build physics-simulated upcoming weather & surface crossover windows (skipping redundant overcast noise when rain sits right behind it)
    let accSec = Math.max(0, this.weatherTimer);
    let simWet = this.trackWetness;
    // Advance simWet through current remaining segment
    for (let t = 0; t < Math.floor(accSec); t++) {
      const p = this.getWeatherSurfaceParams(this.weatherPhase, simWet);
      simWet = THREE.MathUtils.damp(simWet, p.targetWet, p.wetRate, 1.0);
    }

    for (let i = this.weatherPlanIdx + 1; i < this.weatherPlan.length && out.length < 2; i++) {
      const seg = this.weatherPlan[i];
      const segStart = Math.max(1, Math.round(accSec));
      const nextSeg = this.weatherPlan[i + 1];

      // Skip brief lead-in overcast when rain is immediately behind it so the radar highlights the real rain front
      const isBriefLeadOvercast =
        seg.phase === 'overcast' &&
        (this.weatherPhase === 'clear' || this.weatherPhase === 'overcast') &&
        nextSeg &&
        (nextSeg.phase === 'light_rain' || nextSeg.phase === 'heavy_rain') &&
        seg.durationSec <= 40;

      // Advance surface wetness ~14s into this segment to reflect true grip level
      let segMidWet = simWet;
      const sampleSteps = Math.min(Math.round(seg.durationSec), 18);
      for (let t = 0; t < sampleSteps; t++) {
        const p = this.getWeatherSurfaceParams(seg.phase, segMidWet);
        segMidWet = THREE.MathUtils.damp(segMidWet, p.targetWet, p.wetRate, 1.0);
      }

      if (!isBriefLeadOvercast) {
        let note = out.length === 0 ? 'Next' : 'Later';
        let recComp = compoundAtWetness(segMidWet);
        let displayEta = segStart;

        if (seg.phase === 'heavy_rain') {
          note = this.weatherPhase === 'light_rain' ? 'Heavy' : 'Storm';
          if (wetEtaSec !== null && wetEtaSec >= segStart - 4 && wetEtaSec <= segStart + 25) {
            displayEta = segStart;
          }
          recComp = 'wet';
        } else if (seg.phase === 'light_rain') {
          note = this.weatherPhase === 'heavy_rain' ? 'Easing' : 'Rain';
          recComp = 'inter';
        } else if (this.trackWetness >= 0.24 && (seg.phase === 'clear' || seg.phase === 'overcast')) {
          note = segMidWet < 0.20 ? 'Slicks' : 'Drying';
          if (dryEtaSec !== null && dryEtaSec > segStart && dryEtaSec <= segStart + seg.durationSec + 20) {
            displayEta = dryEtaSec;
            recComp = slickForRemaining();
          }
        }

        // Keep ETA honest with physical Inter crossover if dry right now and rain is imminent
        if (this.trackWetness < 0.28 && seg.phase === 'light_rain' && interEtaSec !== null && interEtaSec > displayEta) {
          displayEta = Math.round((displayEta + interEtaSec) * 0.5);
        }

        out.push({
          phase: seg.phase,
          startsInSec: displayEta,
          estimatedLap: this.estimateArrivalLap(displayEta),
          durationSec: Math.round(seg.durationSec),
          rainChancePct: seg.rainChancePct,
          recommendedCompound: recComp,
          note,
        });
      }

      for (let t = 0; t < Math.floor(seg.durationSec); t++) {
        const p = this.getWeatherSurfaceParams(seg.phase, simWet);
        simWet = THREE.MathUtils.damp(simWet, p.targetWet, p.wetRate, 1.0);
      }
      accSec += seg.durationSec;
    }
    return out;
  }

  private initWeatherAndParticles() {
    if (this.config.weatherPreset === 'dynamic') {
      this.weatherPlan = this.buildDynamicWeatherPlan();
      this.weatherPlanIdx = 0;
      this.weatherPhase = this.weatherPlan[0].phase;
      this.weatherTimer = this.weatherPlan[0].durationSec;
    } else {
      this.weatherPlan = [];
      this.weatherPlanIdx = 0;
      this.weatherPhase = this.config.weatherPreset;
      this.weatherTimer = 9999;
    }

    if (this.weatherPhase === 'light_rain') {
      this.rainIntensity = 0.45;
      this.trackWetness = 0.45;
    } else if (this.weatherPhase === 'heavy_rain') {
      this.rainIntensity = 1.0;
      this.trackWetness = 0.92;
    } else if (this.weatherPhase === 'overcast') {
      this.rainIntensity = 0;
      this.trackWetness = 0.1;
    }

    // Pre-allocate fixed carbon-fiber debris ring buffer (zero per-crash Mesh allocations)
    const maxDebris = 28;
    this.debrisGeo = new THREE.BoxGeometry(0.18, 0.04, 0.24);
    this.debrisMat = new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.7 });
    this.debrisPool = [];
    this.debrisCursor = 0;
    for (let i = 0; i < maxDebris; i++) {
      const mesh = new THREE.Mesh(this.debrisGeo, this.debrisMat);
      mesh.visible = false;
      this.debrisGroup.add(mesh);
      this.debrisPool.push({
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        life: 0,
      });
    }

    // Crisp 3D wind-and-speed slanted rain streak lines (readable across daylight, rain & night floodlights)
    this.rainAnchors = new Float32Array(RAIN_MAX_STREAKS * 3);
    this.rainPositions = new Float32Array(RAIN_MAX_STREAKS * 6);
    for (let i = 0; i < RAIN_MAX_STREAKS; i++) {
      const span = i < RAIN_MAX_STREAKS * 0.45 ? 24 : 54;
      const rx = (Math.random() - 0.5) * span;
      const ry = Math.random() * 20;
      const rz = (Math.random() - 0.5) * span;
      this.rainAnchors[i * 3] = rx;
      this.rainAnchors[i * 3 + 1] = ry;
      this.rainAnchors[i * 3 + 2] = rz;
      const v = i * 6;
      this.rainPositions[v] = rx;
      this.rainPositions[v + 1] = ry;
      this.rainPositions[v + 2] = rz;
      this.rainPositions[v + 3] = rx + 0.14;
      this.rainPositions[v + 4] = ry - 1.35;
      this.rainPositions[v + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainPoints = new THREE.LineSegments(rainGeo, rainMat);
    this.rainPoints.frustumCulled = false;
    this.rainPoints.visible = false;
    this.scene.add(this.rainPoints);

    // Soft radial tire spray mist sprite (rain / wet plume)
    const sprayCanvas = document.createElement('canvas');
    sprayCanvas.width = 64;
    sprayCanvas.height = 64;
    const spCtx = sprayCanvas.getContext('2d')!;
    const spGrad = spCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
    spGrad.addColorStop(0, 'rgba(219, 234, 254, 0.72)');
    spGrad.addColorStop(0.55, 'rgba(203, 213, 225, 0.34)');
    spGrad.addColorStop(1, 'rgba(203, 213, 225, 0)');
    spCtx.fillStyle = spGrad;
    spCtx.fillRect(0, 0, 64, 64);
    this.sprayTexture = new THREE.CanvasTexture(sprayCanvas);
    this.sprayTexture.colorSpace = THREE.SRGBColorSpace;

    const sprayCount = 240;
    this.sprayPositions = new Float32Array(sprayCount * 3);
    for (let i = 0; i < sprayCount * 3; i++) this.sprayPositions[i] = -9999;
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    const sprayMat = new THREE.PointsMaterial({
      map: this.sprayTexture,
      color: 0xcbd5e1,
      size: 0.72,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.sprayPoints.visible = false;
    this.scene.add(this.sprayPoints);

    // Dedicated Titanium Skid-Plank Sparks (additive hot amber-orange glow)
    const sparkCanvas = document.createElement('canvas');
    sparkCanvas.width = 64;
    sparkCanvas.height = 64;
    const sCtx = sparkCanvas.getContext('2d')!;
    const sGrad = sCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
    sGrad.addColorStop(0, 'rgba(255,255,240,1)');
    sGrad.addColorStop(0.3, 'rgba(255,195,40,0.95)');
    sGrad.addColorStop(0.7, 'rgba(255,95,0,0.45)');
    sGrad.addColorStop(1, 'rgba(255,60,0,0)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 64, 64);
    this.sparkTexture = new THREE.CanvasTexture(sparkCanvas);
    this.sparkTexture.colorSpace = THREE.SRGBColorSpace;

    const sparkCount = 220;
    this.sparkPositions = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount * 3; i++) this.sparkPositions[i] = -9999;
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      map: this.sparkTexture,
      color: 0xffc857,
      size: 0.36,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.sparkPoints.visible = false;
    this.scene.add(this.sparkPoints);

    // Pre-allocated Dark Damage Smoke Plume Buffer (power unit / collision damage smoke)
    const smokeCanvas = document.createElement('canvas');
    smokeCanvas.width = 64;
    smokeCanvas.height = 64;
    const smCtx = smokeCanvas.getContext('2d')!;
    const smGrad = smCtx.createRadialGradient(32, 32, 3, 32, 32, 30);
    smGrad.addColorStop(0, 'rgba(30, 34, 42, 0.92)');
    smGrad.addColorStop(0.5, 'rgba(51, 65, 85, 0.55)');
    smGrad.addColorStop(1, 'rgba(30, 34, 42, 0)');
    smCtx.fillStyle = smGrad;
    smCtx.fillRect(0, 0, 64, 64);
    this.smokeTexture = new THREE.CanvasTexture(smokeCanvas);
    this.smokeTexture.colorSpace = THREE.SRGBColorSpace;

    const smokeCount = 180;
    this.damageSmokePositions = new Float32Array(smokeCount * 3);
    for (let i = 0; i < smokeCount * 3; i++) this.damageSmokePositions[i] = -9999;
    const smokeGeo = new THREE.BufferGeometry();
    smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.damageSmokePositions, 3));
    const smokeMat = new THREE.PointsMaterial({
      map: this.smokeTexture,
      color: 0x475569,
      size: 1.25,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    this.damageSmokePoints = new THREE.Points(smokeGeo, smokeMat);
    this.damageSmokePoints.frustumCulled = false;
    this.damageSmokePoints.visible = false;
    this.scene.add(this.damageSmokePoints);

    // Pre-allocated Gravel Trap Dust Plume Buffer (golden-tan billowing clouds)
    const dustCanvas = document.createElement('canvas');
    dustCanvas.width = 64;
    dustCanvas.height = 64;
    const dCtx = dustCanvas.getContext('2d')!;
    const dGrad = dCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
    dGrad.addColorStop(0, 'rgba(218, 194, 152, 0.88)');
    dGrad.addColorStop(0.55, 'rgba(186, 158, 114, 0.48)');
    dGrad.addColorStop(1, 'rgba(164, 134, 92, 0)');
    dCtx.fillStyle = dGrad;
    dCtx.fillRect(0, 0, 64, 64);
    this.gravelDustTexture = new THREE.CanvasTexture(dustCanvas);
    this.gravelDustTexture.colorSpace = THREE.SRGBColorSpace;

    const dustCount = 220;
    this.gravelDustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount * 3; i++) this.gravelDustPositions[i] = -9999;
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(this.gravelDustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      map: this.gravelDustTexture,
      color: 0xdcc49a,
      size: 1.55,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.gravelDustPoints = new THREE.Points(dustGeo, dustMat);
    this.gravelDustPoints.frustumCulled = false;
    this.gravelDustPoints.visible = false;
    this.scene.add(this.gravelDustPoints);

    // Pre-allocated Flying Gravel Pebbles Buffer (crisp bouncing stones kicked up behind tires)
    const pebbleCount = 200;
    this.gravelPebblePositions = new Float32Array(pebbleCount * 3);
    for (let i = 0; i < pebbleCount * 3; i++) this.gravelPebblePositions[i] = -9999;
    const pebbleGeo = new THREE.BufferGeometry();
    pebbleGeo.setAttribute('position', new THREE.BufferAttribute(this.gravelPebblePositions, 3));
    const pebbleMat = new THREE.PointsMaterial({
      color: 0xc9ab7c,
      size: 0.24,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.gravelPebblePoints = new THREE.Points(pebbleGeo, pebbleMat);
    this.gravelPebblePoints.frustumCulled = false;
    this.gravelPebblePoints.visible = false;
    this.scene.add(this.gravelPebblePoints);
  }

  private buildDriverTagSprite(code: string, num: number, accentColor: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);

    ctx.fillStyle = 'rgba(11, 13, 17, 0.88)';
    ctx.beginPath();
    ctx.roundRect(4, 6, 248, 52, 10);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = accentColor;
    ctx.fillRect(14, 14, 10, 36);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 28px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${code} #${num}`, 36, 33);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.nameTagTextures.push(tex);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
    this.nameTagMaterials.push(mat);
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(0, 1.55, 0);
    sprite.scale.set(2.3, 0.58, 1);
    return sprite;
  }

  private spawnGrid() {
    const basePlayerTeam = TEAMS.find((t) => t.id === this.config.teamId) ?? TEAMS[0];
    this.playerDerivedSetup = null;
    const playerTeam = basePlayerTeam;
    const gridDrivers: Array<{
      id: string;
      uid?: string;
      isHuman: boolean;
      name: string;
      code: string;
      number: number;
      team: TeamSpecs;
      skill: number;
      isPlayer: boolean;
      compound?: TireCompound;
    }> = [];

    const playerName = (this.config.driverName || 'Alex Mercer').trim() || 'Alex Mercer';
    const playerCode = (this.config.driverCode || 'MER').trim().slice(0, 3).toUpperCase() || 'MER';
    const playerNumber = Number.isFinite(this.config.driverNumber) ? this.config.driverNumber : 27;

    if (this.isMultiplayer && this.config.multiplayer) {
      const localUid = this.mpHooks?.localUid;
      this.config.multiplayer.gridOrder.forEach((entry) => {
        const team = TEAMS.find((t) => t.id === entry.teamId) ?? TEAMS[0];
        const isLocal = Boolean(entry.isHuman && localUid && entry.uid === localUid);
        const drvSkill =
          team.drivers.find((d) => `ai_${team.id}_${d.code}` === entry.id)?.skill ?? 0.94;
        gridDrivers.push({
          id: entry.id,
          uid: entry.uid,
          isHuman: entry.isHuman,
          name: entry.name,
          code: entry.code,
          number: entry.number,
          team,
          skill: drvSkill,
          isPlayer: isLocal,
          compound: entry.startingCompound,
        });
      });
      if (!gridDrivers.some((d) => d.isPlayer)) {
        const firstHuman = gridDrivers.find((d) => d.isHuman);
        if (firstHuman) firstHuman.isPlayer = true;
      }
    } else if (this.config.mode === 'qualifying' || this.config.mode === 'test_drive') {
      gridDrivers.push({
        id: 'player',
        isHuman: true,
        name: playerName,
        code: playerCode,
        number: playerNumber,
        team: playerTeam,
        skill: 1.0,
        isPlayer: true,
      });

      if (this.config.mode === 'qualifying') {
        const circuitTarget = CIRCUITS[this.config.circuitId].targetLapTimeSec;
        const wetPenalty =
          this.weatherPhase === 'heavy_rain'
            ? 1.14
            : this.weatherPhase === 'light_rain'
              ? 1.06
              : 1.0;
        const benchList: QualifyingGridEntry[] = [];
        TEAMS.forEach((team) => {
          team.drivers.forEach((drv, idx) => {
            if (team.id === basePlayerTeam.id && idx === 1) return;
            const carEdge = (team.baseAero + team.basePower + team.baseChassis) / 3;
            const paceMult = 1.0 / (0.94 + (drv.skill - 0.96) * 0.55 + (carEdge - 1.0) * 0.48);
            const jitter = 0.992 + Math.random() * 0.017;
            const lapTimeSec = Number((circuitTarget * wetPenalty * paceMult * jitter).toFixed(3));
            benchList.push({
              id: `${team.id}_${drv.code}`,
              name: drv.name,
              code: drv.code,
              teamId: team.id,
              teamName: team.name,
              teamColor: team.primaryColor,
              lapTimeSec,
              position: 1,
              isPlayer: false,
            });
          });
        });
        this.qualiAiBenchmarks = benchList;
      }
    } else {
      // Build 10-car field across the 5 constructors (replacing 2nd driver of player's team)
      const aiPool: typeof gridDrivers = [];
      TEAMS.forEach((team) => {
        team.drivers.forEach((drv, idx) => {
          if (team.id === playerTeam.id && idx === 1) return;
          const isRival = Boolean(
            this.config.rivalDriverCode && drv.code === this.config.rivalDriverCode
          );
          aiPool.push({
            id: `${team.id}_${drv.code}`,
            isHuman: false,
            name: drv.name,
            code: drv.code,
            number: drv.number,
            team,
            skill: drv.skill + (isRival ? 0.016 : 0),
            isPlayer: false,
          });
        });
      });

      const playerSlot = THREE.MathUtils.clamp(this.config.gridStartPosition - 1, 0, 9);
      for (let slot = 0; slot < 10; slot++) {
        if (slot === playerSlot) {
          gridDrivers.push({
            id: 'player',
            isHuman: true,
            name: playerName,
            code: playerCode,
            number: playerNumber,
            team: playerTeam,
            skill: 1.0,
            isPlayer: true,
          });
        } else {
          const nextAi = aiPool.shift();
          if (nextAi) gridDrivers.push(nextAi);
        }
      }
    }

    const totalSamples = this.track.samples.length;
    const isSoloSession = this.config.mode === 'qualifying' || this.config.mode === 'test_drive';
    this.nextPitCompound = this.config.startingCompound;

    gridDrivers.forEach((entry, idx) => {
      // Staggered 2-wide F1 starting grid behind start/finish line
      const rowOffsetSamples = isSoloSession ? -28 : -(idx * 3 + 4);
      const sampleIdx = (rowOffsetSamples + totalSamples * 4) % totalSamples;
      const sample = this.track.samples[sampleIdx];
      const sideOffset = isSoloSession ? 0 : idx % 2 === 0 ? -2.6 : 2.6;

      const startPos = sample.point.clone().addScaledVector(sample.right, sideOffset);
      const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);

      const compound: TireCompound = entry.compound
        ? entry.compound
        : entry.isPlayer
          ? this.config.startingCompound
          : this.weatherPhase === 'heavy_rain'
            ? 'wet'
            : this.weatherPhase === 'light_rain'
              ? 'inter'
              : idx % 3 === 0
                ? 'soft'
                : 'medium';

      const carNum = entry.number;
      if (entry.isPlayer) {
        this.nextPitCompound = compound;
      }

      const carMass =
        entry.isPlayer && this.playerDerivedSetup ? this.playerDerivedSetup.carMassKg : 798;
      const car = createInitialCarState(entry.id, startPos, heading, compound, sampleIdx, carMass);
      const carDetail: CarDetailLevel =
        this.resolvedQuality === 0 || this.isSoftwareGl
          ? 'low'
          : this.resolvedQuality === 2
            ? 'high'
            : 'medium';
      const rig = buildF1CarModel(
        entry.team,
        this.textures,
        compound,
        carNum,
        undefined,
        undefined,
        carDetail
      );
      rig.root.position.copy(startPos);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.set(0, heading, 0, 'YXZ');
      if (this.isMultiplayer && entry.isHuman && !entry.isPlayer) {
        rig.root.add(this.buildDriverTagSprite(entry.code, carNum, entry.team.primaryColor));
      }
      this.scene.add(rig.root);

      const pitWindowSpan = Math.max(1, this.config.laps - 2);
      const targetPitLap =
        this.config.laps >= 3
          ? Math.min(Math.max(2, this.config.laps - 1), 2 + (idx % pitWindowSpan))
          : 999;

      const agent: RacerAgent = {
        id: entry.id,
        uid: entry.uid,
        isHuman: entry.isHuman,
        name: entry.name,
        code: entry.code,
        number: carNum,
        team: entry.team,
        skill: entry.skill,
        isPlayer: entry.isPlayer,
        isRival: Boolean(
          !entry.isPlayer && this.config.rivalDriverCode && entry.code === this.config.rivalDriverCode
        ),
        stewardPenaltiesSec: 0,
        car,
        rig,
        lap: 1,
        startedRaceLine: false,
        totalProgress: sample.t > 0.5 ? sample.t - 1 : sample.t, // behind start line before crossing lap 1 start
        lastT: sample.t,
        currentLapStartTime: 0,
        lastLapTime: null,
        bestLapTime: null,
        lapHistory: [],
        finished: false,
        finishTime: null,
        finishOrder: null,
        aiLaneOffset: sideOffset,
        aiTargetLaneOffset: (Math.random() - 0.5) * 3.0,
        aiSteer: 0,
        gridSlotOffset: sideOffset,
        pitting: false,
        pitStops: 0,
        pitStage: 'none',
        pitBoxTimer: 0,
        pitTotalBoxDuration: 2.5,
        pitInitialCompound: compound,
        pitTargetCompound: compound,
        pitMountedInBox: false,
        aiPitTargetLap: targetPitLap,
        lastSpeedMs: 0,
        sectorStartTimes: [null, null, null],
        sectorTimes: [null, null, null],
        bestSectorTimes: [null, null, null],
        sectorStates: ['none', 'none', 'none'],
        lastSectorIdx: 0,
        targetPos: startPos.clone(),
        targetVel: new THREE.Vector3(),
        targetHeading: heading,
        targetSteer: 0,
        targetDrs: false,
        targetErs: false,
        rxPos: startPos.clone(),
        rxVel: new THREE.Vector3(),
        rxHeading: heading,
        rxSteer: 0,
        rxPacketAge: 0,
        rxSampleHint: sampleIdx,
        predPos: startPos.clone(),
        predVel: new THREE.Vector3(),
        predHeading: heading,
        visualOffset: new THREE.Vector3(),
        hasRemotePacket: false,
      };
      this.racers.push(agent);
      if (entry.isPlayer) {
        this.playerAgent = agent;
      }
    });

    // Highlight player's constructor pit bay stop frame in gold
    const playerBox = this.track.pitBoxes[this.playerAgent.team.id];
    if (playerBox) {
      playerBox.stopFrameMat.color.setHex(0xfacc15);
    }

    // Initialize player's opening tire stint & weather timeline for Post-Race Analytics
    this.playerStints = [
      {
        compound: this.playerAgent.car.tires.compound,
        startLap: 1,
        endLap: 1,
        startWear: 0,
        endWear: 0,
        peakTemp: Math.round(this.playerAgent.car.tires.temp),
      },
    ];
    this.weatherTimeline = [
      {
        lap: 1,
        phase: this.weatherPhase,
        wetnessPct: Math.round(this.trackWetness * 100),
      },
    ];
    this.lastWeatherRecordedPhase = this.weatherPhase;

    if (isSoloSession) {
      // Flying start for Qualifying hotlap & Team Admin track test drive
      this.racePhase = 'racing';
      this.countdownTimer = 99;
      const pSample = this.track.samples[this.playerAgent.car.lastSampleIdx];
      this.playerAgent.car.velocity
        .copy(pSample.tangent)
        .multiplyScalar(this.config.mode === 'test_drive' ? 46 : 62);
      this.playerAgent.car.gear = this.config.mode === 'test_drive' ? 4 : 6;
      if (this.config.mode === 'test_drive') {
        this.pushRadio(
          'engineer',
          `${playerTeam.shortName} RACE ENGINEER`,
          'Track test session green! Full telemetry active — DRS unlocked anywhere on circuit.'
        );
      }
    } else {
      this.racePhase = 'countdown';
      this.countdownTimer = 0;
    }
  }

  private getTeamBoxIndex(teamId: string): number {
    return this.track.pitBoxes[teamId]?.sampleIndex ?? this.track.pitBoxSampleIndex;
  }

  private wrappedSampleDist(a: number, b: number): number {
    const total = this.track.samples.length;
    const diff = Math.abs(a - b);
    return Math.min(diff, total - diff);
  }

  private signedSampleDelta(fromIdx: number, toIdx: number): number {
    const total = this.track.samples.length;
    let d = (toIdx - fromIdx + total) % total;
    if (d > total / 2) d -= total;
    return d;
  }

  private isSameTeamBayBusy(agent: RacerAgent): boolean {
    const teamId = agent.team.id;
    for (const other of this.racers) {
      if (other === agent || other.car.retired || other.finished) continue;
      if (other.team.id !== teamId) continue;
      if (other.isPlayer) {
        if (this.pitGuidedStage === 'box' || this.pitGuidedStage === 'ready_release') {
          return true;
        }
      } else if (other.pitStage === 'box') {
        return true;
      }
    }
    return false;
  }

  private computePitTargetLateralOffset(
    lookSampleIdx: number,
    myBoxIdx: number,
    stage: 'entry' | 'exit',
    pitSide: number,
    sameTeamBusy: boolean
  ): number {
    const signedLookToBox = this.signedSampleDelta(lookSampleIdx, myBoxIdx);
    if (stage === 'entry') {
      if (sameTeamBusy && signedLookToBox > 0) {
        return 0;
      }
      const pullInBlend =
        signedLookToBox <= 0.5
          ? 1
          : 1 - THREE.MathUtils.smoothstep(signedLookToBox, 0.5, 7.2);
      return pitSide * PIT_BAY_OFFSET * pullInBlend;
    }
    const distPast = -signedLookToBox;
    const stayInBayBlend =
      distPast <= 0.4 ? 1 : 1 - THREE.MathUtils.smoothstep(distPast, 0.4, 5.8);
    return pitSide * PIT_BAY_OFFSET * stayInBayBlend;
  }

  private getPitZoneProgress(t: number): number {
    const { entryT, exitT } = CIRCUITS[this.config.circuitId].pitLaneRange;
    const span = entryT <= exitT ? exitT - entryT : 1 - entryT + exitT;
    const dist = entryT <= exitT ? t - entryT : t >= entryT ? t - entryT : 1 - entryT + t;
    return THREE.MathUtils.clamp(dist / Math.max(0.0001, span), 0, 1);
  }

  private pushRadio(
    speaker: RadioTransmission['speaker'],
    senderLabel: string,
    message: string,
    accentColor?: string
  ) {
    const color = accentColor ?? this.playerAgent?.team.primaryColor ?? '#E10600';
    this.radioSeq += 1;
    this.activeRadio = {
      id: this.radioSeq,
      speaker,
      senderLabel,
      message,
      accentColor: color,
    };
    this.radioTimer = 4.8;
    this.audio.playRadioTransmission(
      speaker,
      message,
      this.assists.audioVolume,
      this.assists.muted
    );
  }

  public triggerDriverRadio() {
    if (!this.playerAgent || this.racePhase === 'finished' || this.racePhase === 'dnf') return;
    const pCar = this.playerAgent.car;
    const tireLife = Math.max(0, Math.round(100 - pCar.tires.wear));
    const wetPct = Math.round(this.trackWetness * 100);
    const pitMandatory =
      this.config.mode !== 'qualifying' &&
      this.config.mode !== 'test_drive' &&
      this.config.laps >= 3;
    const pitNote =
      pitMandatory && this.playerAgent.pitStops === 0
        ? `Mandatory stop open at ${this.playerAgent.team.shortName} bay.`
        : `Next tire set ${TIRE_COMPOUND_SPECS[this.nextPitCompound].label} ready.`;

    const forecastList = this.getWeatherForecastWindows();
    const leadForecast = forecastList[0];
    const radarSummary = leadForecast
      ? `Radar: ${leadForecast.phase === 'heavy_rain' ? 'heavy rain' : leadForecast.phase === 'light_rain' ? 'light rain' : leadForecast.note === 'Slicks' ? 'dry line crossover' : leadForecast.phase} in ~${leadForecast.startsInSec}s (L${leadForecast.estimatedLap}), call ${TIRE_COMPOUND_SPECS[leadForecast.recommendedCompound].label}.`
      : `Radar: ${this.weatherPhase === 'clear' ? 'clear' : this.weatherPhase.replace('_', ' ')} holding steady.`;

    this.pushRadio('driver', `DRIVER · ${this.playerAgent.code}`, 'Radio check. Give me tire, weather, and pit status.');
    this.pendingEngineerReplyText = `Copy! ${TIRE_COMPOUND_SPECS[pCar.tires.compound].short} tires at ${tireLife}%, track ${wetPct}% wet. ${radarSummary} ${pitNote}`;
    this.pendingEngineerReplyTimer = 1.9;
  }

  public setCoolDownShotMode(mode: CoolDownShotMode) {
    this.coolDownShotMode = mode;
    if (mode === 'trackside') {
      this.coolDownTracksideSampleIdx = -999;
    }
  }

  public playAchievementChime() {
    if (!this.assists.muted) {
      this.audio.playAchievementUnlock();
    }
  }

  public setCameraMode(mode: CameraMode) {
    if (this.cameraMode !== mode) {
      this.cameraMode = mode;
      this.camInitialized = false;
      this.onboardCamInitialized = false;
    }
  }

  public cycleCameraMode(): CameraMode {
    const idx = CAMERA_MODES.indexOf(this.cameraMode);
    this.cameraMode = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
    this.camInitialized = false;
    this.onboardCamInitialized = false;
    return this.cameraMode;
  }

  private isSpectatingMode(): boolean {
    return (
      this.spectateOnly ||
      this.racePhase === 'dnf' ||
      (this.isMultiplayer && this.racePhase === 'finished')
    );
  }

  private pickDefaultPostFinishSpectateTarget(): string {
    const ordered = this.getSortedRacers();
    const racingHuman = ordered.find(
      (r) => r.isHuman && !r.isPlayer && !r.finished && !r.car.retired
    );
    if (racingHuman) return racingHuman.id;
    const racingAny = ordered.find((r) => !r.isPlayer && !r.finished && !r.car.retired);
    if (racingAny) return racingAny.id;
    return this.playerAgent.id;
  }

  private getSortedRacers(): RacerAgent[] {
    this.sortedRacersBuf.length = this.racers.length;
    for (let i = 0; i < this.racers.length; i++) {
      this.sortedRacersBuf[i] = this.racers[i];
    }
    if (this.isMultiplayer && this.mpStandings && this.mpStandings.length > 0) {
      this.mpOrderMap.clear();
      for (let i = 0; i < this.mpStandings.length; i++) {
        this.mpOrderMap.set(this.mpStandings[i].id, this.mpStandings[i].position);
      }
      this.sortedRacersBuf.sort(
        (a, b) => (this.mpOrderMap.get(a.id) ?? 99) - (this.mpOrderMap.get(b.id) ?? 99)
      );
      return this.sortedRacersBuf;
    }
    this.sortedRacersBuf.sort((a, b) => {
      if (a.finished && b.finished) {
        const oa = a.finishOrder ?? Number.MAX_SAFE_INTEGER;
        const ob = b.finishOrder ?? Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
        return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      if (a.car.retired !== b.car.retired) return a.car.retired ? 1 : -1;
      return b.totalProgress - a.totalProgress;
    });
    return this.sortedRacersBuf;
  }

  private pushStewardBanner(
    title: string,
    detail: string,
    penaltySec: number,
    severity: StewardBanner['severity'],
    logText?: string
  ) {
    this.stewardSeq += 1;
    this.stewardBanner = {
      id: this.stewardSeq,
      title,
      detail,
      penaltySec,
      severity,
    };
    this.stewardBannerTimer = 4.8;
    if (logText) {
      this.incidentLog.unshift({
        lap: Math.min(this.playerAgent?.lap ?? 1, this.config.laps),
        text: logText,
        penaltySec,
      });
      if (this.incidentLog.length > 14) {
        this.incidentLog.length = 14;
      }
    }
  }

  private recordHighlight(
    label: string,
    timeSec: number,
    kind: ReplayHighlightBookmark['kind']
  ) {
    this.replayHighlightSeq += 1;
    this.replayHighlights.unshift({
      id: this.replayHighlightSeq,
      label,
      timeSec,
      kind,
    });
    if (this.replayHighlights.length > 10) {
      this.replayHighlights.length = 10;
    }
  }

  private getReplayBounds(): { minTime: number; maxTime: number; duration: number; startSlot: number } {
    if (this.replayCount === 0) {
      return { minTime: 0, maxTime: 0, duration: 0, startSlot: 0 };
    }
    const startSlot =
      (this.replayHead - this.replayCount + REPLAY_CAPACITY) % REPLAY_CAPACITY;
    const newestSlot =
      (this.replayHead - 1 + REPLAY_CAPACITY) % REPLAY_CAPACITY;
    const minTime = this.replayBuffer[startSlot].raceElapsed;
    const maxTime = this.replayBuffer[newestSlot].raceElapsed;
    return {
      minTime,
      maxTime,
      duration: Math.max(0, maxTime - minTime),
      startSlot,
    };
  }

  private recordReplayFrame() {
    const slot = this.replayBuffer[this.replayHead];
    slot.valid = true;
    slot.raceElapsed = this.raceElapsed;
    const count = Math.min(10, this.racers.length);
    slot.carCount = count;
    const data = slot.carData;
    for (let i = 0; i < count; i++) {
      const r = this.racers[i];
      const c = r.car;
      const base = i * REPLAY_STRIDE;
      data[base] = c.position.x;
      data[base + 1] = c.position.y;
      data[base + 2] = c.position.z;
      data[base + 3] = c.heading;
      data[base + 4] = c.roadPitch;
      data[base + 5] = c.roadRoll;
      data[base + 6] = c.steerAngle;
      data[base + 7] = c.velocity.length();
      data[base + 8] = c.suspensionPitch;
      data[base + 9] = c.suspensionRoll;
      data[base + 10] = c.drsActive ? 1 : 0;
      data[base + 11] = c.brakeHeat;
      data[base + 12] = c.retired ? 1 : 0;
      data[base + 13] = c.lastSampleIdx;
    }
    this.replayHead = (this.replayHead + 1) % REPLAY_CAPACITY;
    if (this.replayCount < REPLAY_CAPACITY) {
      this.replayCount += 1;
    }
  }

  private applyReplayPose(cursorSec: number, dt: number) {
    const bounds = this.getReplayBounds();
    if (this.replayCount < 2) return;

    const clampedCursor = THREE.MathUtils.clamp(cursorSec, 0, bounds.duration);
    const targetRaceTime = bounds.minTime + clampedCursor;

    // Locate bracketing frame indices via linear walk over <= 600 items (fast, zero-alloc)
    let idxA = bounds.startSlot;
    let idxB = bounds.startSlot;
    for (let i = 0; i < this.replayCount; i++) {
      const sIdx = (bounds.startSlot + i) % REPLAY_CAPACITY;
      const f = this.replayBuffer[sIdx];
      if (f.raceElapsed <= targetRaceTime) {
        idxA = sIdx;
        idxB = (bounds.startSlot + Math.min(i + 1, this.replayCount - 1)) % REPLAY_CAPACITY;
      } else {
        break;
      }
    }

    const fA = this.replayBuffer[idxA];
    const fB = this.replayBuffer[idxB];
    const span = Math.max(1e-4, fB.raceElapsed - fA.raceElapsed);
    const alpha = idxA === idxB ? 0 : THREE.MathUtils.clamp((targetRaceTime - fA.raceElapsed) / span, 0, 1);

    const count = Math.min(this.racers.length, fA.carCount);
    const dA = fA.carData;
    const dB = fB.carData;

    let playerX = 0;
    let playerY = 0;
    let playerZ = 0;
    let playerH = 0;
    let playerPitch = 0;
    let playerRoll = 0;
    let playerSpd = 0;
    let playerSampleIdx = 0;

    for (let i = 0; i < count; i++) {
      const r = this.racers[i];
      const base = i * REPLAY_STRIDE;

      const x = THREE.MathUtils.lerp(dA[base], dB[base], alpha);
      const y = THREE.MathUtils.lerp(dA[base + 1], dB[base + 1], alpha);
      const z = THREE.MathUtils.lerp(dA[base + 2], dB[base + 2], alpha);

      const hDiff = wrapAngleRad(dB[base + 3] - dA[base + 3]);
      const heading = dA[base + 3] + hDiff * alpha;

      const roadPitch = THREE.MathUtils.lerp(dA[base + 4], dB[base + 4], alpha);
      const roadRoll = THREE.MathUtils.lerp(dA[base + 5], dB[base + 5], alpha);
      const steer = THREE.MathUtils.lerp(dA[base + 6], dB[base + 6], alpha);
      const spdMs = THREE.MathUtils.lerp(dA[base + 7], dB[base + 7], alpha);
      const suspPitch = THREE.MathUtils.lerp(dA[base + 8], dB[base + 8], alpha);
      const suspRoll = THREE.MathUtils.lerp(dA[base + 9], dB[base + 9], alpha);
      const drs = dA[base + 10] > 0.5;
      const brakeHeat = THREE.MathUtils.lerp(dA[base + 11], dB[base + 11], alpha);

      r.rig.root.position.set(x, y, z);
      r.rig.root.rotation.order = 'YXZ';
      r.rig.root.rotation.set(roadPitch, heading, roadRoll, 'YXZ');
      const frontSpinDelta = this.replayPlaying ? (spdMs / 0.363) * dt * this.replaySpeed : 0;
      const rearSpinDelta = this.replayPlaying ? (spdMs / 0.385) * dt * this.replaySpeed : 0;
      r.rig.setSteerAndSpin(steer, frontSpinDelta, suspRoll, suspPitch, 0, rearSpinDelta);
      r.rig.setDrsOpen(drs, dt);
      r.rig.setBrakeGlow(brakeHeat);
      const hideCockpitBlockers = r.isPlayer && this.replayCamMode === 'cockpit';
      r.rig.helmetGroup.visible = !hideCockpitBlockers;
      r.rig.haloGroup.visible = true;

      if (r.isPlayer) {
        playerX = x;
        playerY = y;
        playerZ = z;
        playerH = heading;
        playerPitch = roadPitch;
        playerRoll = roadRoll;
        playerSpd = spdMs;
        playerSampleIdx = Math.round(dA[base + 13]) % this.track.samples.length;
      }
    }

    // Update Broadcast Replay Camera
    const sinH = Math.sin(playerH);
    const cosH = Math.cos(playerH);
    _v1.set(-sinH, 0, -cosH);
    _v2.set(cosH, 0, -sinH);

    if (this.replayCamMode === 'cockpit') {
      const cosP = Math.cos(playerPitch);
      const sinP = Math.sin(playerPitch);
      _v3.set(-sinH * cosP, sinP, -cosH * cosP);
      _camPos.set(playerX + sinH * 0.11, playerY + 1.04, playerZ + cosH * 0.11);
      _camTarget.copy(_camPos).addScaledVector(_v3, 22);
      _camTarget.y -= 1.24;
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
      this.camera.rotateZ(playerRoll * 0.72);
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 72, 8, dt);
    } else if (this.replayCamMode === 'helicopter') {
      const orbitAngle = clampedCursor * 0.32;
      _camPos.set(
        playerX + Math.sin(orbitAngle) * 16.5,
        playerY + 11.5,
        playerZ + Math.cos(orbitAngle) * 16.5
      );
      _camTarget.set(playerX, playerY + 0.55, playerZ);
      this.camera.position.lerp(_camPos, 1 - Math.exp(-8 * dt));
      this.camera.lookAt(_camTarget);
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 46, 6, dt);
    } else if (this.replayCamMode === 'chase') {
      const speedKmh = playerSpd * 3.6;
      const dist = 6.2 + (speedKmh / 350) * 1.2;
      _camPos.set(playerX - _v1.x * dist, playerY + 2.35, playerZ - _v1.z * dist);
      _camTarget.set(playerX + _v1.x * 9, playerY + 0.85, playerZ + _v1.z * 9);
      this.camera.position.lerp(_camPos, 1 - Math.exp(-12 * dt));
      this.camera.lookAt(_camTarget);
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 63, 6, dt);
    } else {
      // Broadcast Trackside Telephoto Cam jumping smoothly along corners
      const total = this.track.samples.length;
      const fwdDelta =
        this.replayTracksideIdx >= 0
          ? (this.replayTracksideIdx - playerSampleIdx + total) % total
          : 999;
      if (this.replayTracksideIdx < 0 || (fwdDelta > 95 && fwdDelta < total - 18)) {
        const nextIdx = (playerSampleIdx + 36) % total;
        this.replayTracksideIdx = nextIdx;
        const sp = this.track.samples[nextIdx];
        const sideSign = nextIdx % 2 === 0 ? 1 : -1;
        const latDist = Math.min(sp.wallDist - 1.2, sp.halfWidth + 6.4);
        this.replayTracksideAnchor
          .copy(sp.point)
          .addScaledVector(sp.right, sideSign * latDist);
        this.replayTracksideAnchor.y += 2.2;
        this.camera.position.copy(this.replayTracksideAnchor);
      }
      _camTarget.set(playerX, playerY + 0.55, playerZ);
      const dist = this.camera.position.distanceTo(_camTarget);
      this.camera.lookAt(_camTarget);
      this.currentCamFov = THREE.MathUtils.clamp(44 - (dist - 12) * 0.25, 28, 44);
    }

    if (Math.abs(this.camera.fov - this.currentCamFov) > 0.05) {
      this.camera.fov = this.currentCamFov;
      this.camera.updateProjectionMatrix();
    }
    this.sunLight.position.set(playerX + 120, playerY + 180, playerZ + 90);
    this.sunLight.target.position.set(playerX, playerY, playerZ);
  }

  public enterReplay(targetRaceTimeSec?: number) {
    if (this.disposed || this.replayCount < 2 || this.replayActive) return;
    this.replaySavedLivePoses = this.racers.map((r) => ({
      x: r.rig.root.position.x,
      y: r.rig.root.position.y,
      z: r.rig.root.position.z,
      heading: r.car.heading,
      roadPitch: r.car.roadPitch,
      roadRoll: r.car.roadRoll,
      steer: r.car.steerAngle,
      spin: r.car.wheelSpinAccum,
      suspRoll: r.car.suspensionRoll,
      suspPitch: r.car.suspensionPitch,
      lockup: r.car.frontLockupFactor,
      drs: r.car.drsActive,
      brakeHeat: r.car.brakeHeat,
      helmetVis: r.rig.helmetGroup.visible,
    }));

    const bounds = this.getReplayBounds();
    this.replayActive = true;
    this.replayPlaying = true;
    this.replaySpeed = 1;
    this.replayTracksideIdx = -999;
    if (typeof targetRaceTimeSec === 'number') {
      this.replayCursorSec = THREE.MathUtils.clamp(
        targetRaceTimeSec - bounds.minTime - 3.0,
        0,
        Math.max(0, bounds.duration - 0.2)
      );
    } else {
      this.replayCursorSec = Math.max(0, bounds.duration - Math.min(8, bounds.duration));
    }
    this.applyReplayPose(this.replayCursorSec, 0.016);
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public exitReplay() {
    if (!this.replayActive) return;
    this.replayActive = false;
    this.replayPlaying = false;
    this.racers.forEach((r, i) => {
      const saved = this.replaySavedLivePoses[i];
      if (!saved) return;
      r.rig.root.position.set(saved.x, saved.y, saved.z);
      r.rig.root.rotation.order = 'YXZ';
      r.rig.root.rotation.set(saved.roadPitch, saved.heading, saved.roadRoll, 'YXZ');
      r.rig.setSteerAndSpin(saved.steer, 0, saved.suspRoll, saved.suspPitch, saved.lockup);
      r.rig.setDrsOpen(saved.drs, 0.016);
      r.rig.setBrakeGlow(saved.brakeHeat);
      r.rig.helmetGroup.visible = saved.helmetVis;
    });
    this.replaySavedLivePoses.length = 0;
    this.resetPhysicsInterpolation();
    this.camInitialized = false;
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public setReplayPlaying(playing: boolean) {
    if (!this.replayActive) return;
    const bounds = this.getReplayBounds();
    if (playing && this.replayCursorSec >= bounds.duration - 0.05) {
      this.replayCursorSec = 0;
    }
    this.replayPlaying = playing;
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public setReplaySpeed(speed: 0.25 | 0.5 | 1 | 2) {
    this.replaySpeed = speed;
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public setReplayCamMode(mode: 'tv' | 'helicopter' | 'chase' | 'cockpit') {
    this.replayCamMode = mode;
    this.replayTracksideIdx = -999;
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public seekReplay(cursorSec: number) {
    if (!this.replayActive) return;
    const bounds = this.getReplayBounds();
    this.replayCursorSec = THREE.MathUtils.clamp(cursorSec, 0, bounds.duration);
    this.applyReplayPose(this.replayCursorSec, 0.016);
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public jumpToReplayHighlight(highlightId: number) {
    const item = this.replayHighlights.find((h) => h.id === highlightId);
    if (!item) return;
    if (!this.replayActive) {
      this.enterReplay(item.timeSec);
      return;
    }
    const bounds = this.getReplayBounds();
    this.replayCursorSec = THREE.MathUtils.clamp(
      item.timeSec - bounds.minTime - 3.0,
      0,
      Math.max(0, bounds.duration - 0.2)
    );
    this.replayPlaying = true;
    this.replayTracksideIdx = -999;
    this.applyReplayPose(this.replayCursorSec, 0.016);
    this.emitTelemetry(this.inputManager.poll(this.assists, 0.016, 0));
  }

  public cycleSpectateTarget(delta: -1 | 1) {
    if (!this.isSpectatingMode() || this.racers.length === 0) return;
    if (this.racePhase === 'dnf' && this.dnfSpectateLockSec > 0) return;
    const ordered = this.getSortedRacers();
    const curIdx = ordered.findIndex((r) => r.id === this.spectateTargetId);
    const startIdx = curIdx >= 0 ? curIdx : 0;
    const nextIdx = (startIdx + delta + ordered.length) % ordered.length;
    const nextAgent = ordered[nextIdx];
    if (nextAgent && nextAgent.id !== this.spectateTargetId) {
      this.spectateTargetId = nextAgent.id;
      this.camInitialized = false;
      this.broadcastSampleIdx = -999;
    }
  }

  public setSpectateTarget(agentId: string) {
    if (!this.isSpectatingMode()) return;
    if (this.racePhase === 'dnf' && this.dnfSpectateLockSec > 0) return;
    const exists = this.racers.some((r) => r.id === agentId);
    if (exists && agentId !== this.spectateTargetId) {
      this.spectateTargetId = agentId;
      this.camInitialized = false;
      this.broadcastSampleIdx = -999;
    }
  }

  public getMinimapInfo() {
    const playerBox = this.track.pitBoxes[this.playerAgent.team.id];
    return {
      pitPath: this.track.pitMinimapPath,
      pitEntry: this.track.pitEntryPoint,
      pitBox: playerBox
        ? { x: playerBox.pos.x, z: playerBox.pos.z }
        : this.track.pitEntryPoint,
      teamColor: this.playerAgent.team.primaryColor,
    };
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    this.lastFrameMs = performance.now();
    this.resetPhysicsInterpolation();
    if (paused) {
      this.pendingShiftUp = false;
      this.pendingShiftDown = false;
      this.pendingDrsToggle = false;
      this.inputManager.clearTouchInput();
    }
  }

  public setTouchInput(partial: Partial<TouchInputState>) {
    this.inputManager.setTouchInput(partial);
  }

  public triggerTouchDrs() {
    this.inputManager.triggerTouchDrs();
  }

  public triggerTouchPit() {
    this.inputManager.triggerTouchPit();
  }

  public clearTouchInput() {
    this.inputManager.clearTouchInput();
  }

  public setTouchAutoGear(enabled: boolean) {
    this.forceTouchAutoGear = enabled;
  }

  private syncAssistCaches() {
    if (!this.touchAssistCache) {
      this.touchAssistCache = { ...this.assists, autoGearbox: true };
    } else {
      Object.assign(this.touchAssistCache, this.assists);
      this.touchAssistCache.autoGearbox = true;
    }
    if (!this.aiAssistCache) {
      this.aiAssistCache = {
        ...this.assists,
        abs: true,
        tractionControl: true,
        autoGearbox: true,
        steeringSensitivity: 1.0,
        keyboardAssist: false,
      };
    } else {
      Object.assign(this.aiAssistCache, this.assists);
      this.aiAssistCache.abs = true;
      this.aiAssistCache.tractionControl = true;
      this.aiAssistCache.autoGearbox = true;
      this.aiAssistCache.steeringSensitivity = 1.0;
      this.aiAssistCache.keyboardAssist = false;
    }
  }

  public updateAssists(next: AssistSettings) {
    const qualityChanged = next.graphicsQuality !== this.assists.graphicsQuality;
    this.assists = { ...next };
    this.syncAssistCaches();
    this.track.racingLineMesh.visible = next.racingLine;
    if (qualityChanged) {
      this.perfFrameAccumMs = 0;
      this.perfFrameCount = 0;
      this.perfGoodSeconds = 0;
      this.perfCooldownSec = 0;
      this.applyGraphicsTier(this.resolveInitialQuality(next.graphicsQuality));
    }
  }

  public requestPitStop(compound?: TireCompound, repair?: boolean) {
    if (compound) this.nextPitCompound = compound;
    if (repair !== undefined) this.repairInPit = repair;
    this.pitRequested = true;
    const label = TIRE_COMPOUND_SPECS[this.nextPitCompound].label;
    if (this.racePhase === 'pitting') {
      this.pushRadio(
        'crew',
        `${this.playerAgent.team.shortName} PIT CREW`,
        `Switching to ${label} tires right now!`
      );
    } else {
      this.pushRadio(
        'driver',
        `DRIVER · ${this.playerAgent.code}`,
        `Box this lap, get the ${label}s ready.`
      );
    }
  }

  public cancelPitStop() {
    this.pitRequested = false;
    this.pushRadio('engineer', 'RACE ENGINEER', 'Copy, stay out. Pit call cancelled.');
  }

  public setPitStrategy(compound: TireCompound, repair: boolean) {
    this.nextPitCompound = compound;
    this.repairInPit = repair;
  }

  public triggerPitRelease() {
    if (this.pitGuidedStage === 'ready_release') {
      if (!this.assists.muted) {
        this.audio.playPitReleaseChirp();
      }
      this.inputManager.triggerHaptics(this.assists, 0.24, 0.16, 48, true);
      this.completePitRelease(false);
    } else if (this.pitGuidedStage === 'box') {
      this.pitEarlyHoldTimer = 0.85;
    }
  }

  private completePitRelease(autoReleased: boolean) {
    const pCar = this.playerAgent.car;
    if (!this.playerAgent.pitMountedInBox) {
      this.mountPlayerPitTires();
    }
    if (this.repairInPit) {
      pCar.damage.frontWingLeft = 100;
      pCar.damage.frontWingRight = 100;
      pCar.damage.rearWing = 100;
      pCar.damage.floor = 100;
      pCar.damage.suspension = 100;
      pCar.damage.powerUnit = 100;
      pCar.severeImpactCount = 0;
      this.limpModeAlertSent = false;
      this.damageRadioSent = false;
    }
    const reactionSec = Number(Math.max(0, this.pitReadyElapsed).toFixed(2));
    const totalSec = Number(Math.max(0.5, this.pitElapsedTimer).toFixed(2));
    const grade: 'LIGHTNING' | 'CLEAN' | 'SAFE' | 'AUTO' = autoReleased
      ? 'AUTO'
      : reactionSec < 0.35
        ? 'LIGHTNING'
        : reactionSec < 0.9
          ? 'CLEAN'
          : 'SAFE';
    this.lastPitStopSummary = {
      totalSec,
      reactionSec,
      grade,
      ageSec: 0,
    };
    this.pitGuidedStage = 'exit';
    this.pitRequested = false;
    this.pitEarlyHoldTimer = 0;
    this.playerAgent.pitStops += 1;
    this.racePhase = 'racing';
    const label = TIRE_COMPOUND_SPECS[pCar.tires.compound].label;
    this.pushRadio(
      'crew',
      `${this.playerAgent.team.shortName} PIT CREW`,
      autoReleased
        ? `Auto-release on ${label}s (${totalSec.toFixed(2)}s)! Go go go!`
        : `${grade} release! ${totalSec.toFixed(2)}s stop on ${label}s — go go go!`
    );
  }

  private mountPlayerPitTires() {
    const pCar = this.playerAgent.car;
    this.playerAgent.pitMountedInBox = true;
    const prevWear = Number(pCar.tires.wear.toFixed(1));
    const activeStint = this.playerStints[this.playerStints.length - 1];
    if (activeStint) {
      activeStint.endLap = this.playerAgent.lap;
      activeStint.endWear = prevWear;
    }
    const mountedComp = this.playerAgent.pitTargetCompound;
    pCar.tires.compound = mountedComp;
    pCar.tires.wear = 0;
    pCar.tires.temp = TIRE_COMPOUND_SPECS[mountedComp].optimalTemp - 18;
    this.playerAgent.rig.setTireCompound(mountedComp);
    this.overheatRadioSent = false;
    this.wearRadioSent = false;
    this.playerStints.push({
      compound: mountedComp,
      startLap: this.playerAgent.lap,
      endLap: this.playerAgent.lap,
      startWear: 0,
      endWear: 0,
      peakTemp: Math.round(pCar.tires.temp),
    });
  }

  private getPitQueueSpeedCap(agent: RacerAgent, fwdX: number, fwdZ: number, rightX: number, rightZ: number): number {
    let capKmh = 999;
    for (const other of this.racers) {
      if (other === agent || other.car.retired || other.finished) continue;
      const otherInPit = other.isPlayer
        ? this.pitGuidedStage !== 'none' || other.car.inPitLane
        : other.pitStage !== 'none' || other.car.inPitLane;
      if (!otherInPit) continue;
      const dx = other.car.position.x - agent.car.position.x;
      const dz = other.car.position.z - agent.car.position.z;
      const fwd = dx * fwdX + dz * fwdZ;
      const lat = Math.abs(dx * rightX + dz * rightZ);
      if (fwd > 0.6 && fwd < 22 && lat < 2.2) {
        const otherKmh = other.car.velocity.length() * 3.6;
        if (fwd < 6.8) {
          capKmh = Math.min(capKmh, 0);
        } else {
          const blend = THREE.MathUtils.clamp((fwd - 6.8) / 14, 0, 1);
          capKmh = Math.min(capKmh, THREE.MathUtils.lerp(Math.min(18, otherKmh), 78, blend));
        }
      }
    }
    return capKmh;
  }

  private computePitWheelStatuses(prog: number, ready: boolean) {
    const ids: Array<'FL' | 'FR' | 'RL' | 'RR'> = ['FL', 'FR', 'RL', 'RR'];
    return ids.map((id, idx) => {
      if (ready) {
        return { id, status: 'locked' as const, progress01: 1 };
      }
      const finish = this.pitWheelTargets[idx];
      const start = Math.max(0.06, finish - 0.56);
      const local = THREE.MathUtils.clamp((prog - start) / Math.max(0.18, finish - start), 0, 1);
      const status: 'waiting' | 'removing' | 'mounting' | 'locked' =
        local <= 0.02
          ? 'waiting'
          : local < 0.42
            ? 'removing'
            : local < 0.98
              ? 'mounting'
              : 'locked';
      return { id, status, progress01: Number(local.toFixed(3)) };
    });
  }

  private handlePlayerRetirement(reason: string | null) {
    if (
      this.playerDnfDisabled ||
      this.racePhase === 'dnf' ||
      this.racePhase === 'finished' ||
      this.playerAgent?.finished
    ) {
      return;
    }
    this.racePhase = 'dnf';
    this.pitRequested = false;
    this.pitGuidedStage = 'none';
    this.pitEarlyHoldTimer = 0;
    this.playerAgent.pitting = false;
    this.spectateTargetId = this.playerAgent.id;
    this.dnfSpectateLockSec = 2.5;
    this.cachedEndAnalytics = null;
    this.cachedEndAnalyticsAge = 999;
    this.pushRadio(
      'engineer',
      'RACE ENGINEER',
      `${reason ?? 'Terminal damage'}! Switch the car off, we have to retire — DNF.`
    );
    if (this.isMultiplayer) {
      this.sendMultiplayerTelemetryNow();
    }
  }

  public setMultiplayerPing(pingMs: number) {
    this.mpPingMs = pingMs;
  }

  public applyMultiplayerSnapshot(
    snap: Extract<MultiplayerServerMessage, { type: 'race:snapshot' }>
  ) {
    if (!this.isMultiplayer || this.disposed) return;

    this.raceElapsed = snap.raceElapsed;
    this.mpServerCountdownLights = snap.countdownLights;
    this.mpNextWeatherPhase = snap.nextWeatherPhase;
    this.mpWeatherCountdownSec = Math.max(0, Math.ceil(snap.weatherCountdownSec));
    this.weatherPhase = snap.weatherPhase;
    this.trackWetness = snap.trackWetness;
    this.rainIntensity = snap.rainIntensity;
    this.fastestLapDriverId = snap.fastestLapDriverId;
    this.fastestLapDriverCode = snap.fastestLapDriverCode;
    this.fastestLapTime = snap.fastestLapTime;
    this.mpStandings = snap.standings;
    const myStanding = snap.standings.find((s) => s.id === this.playerAgent.id);
    if (myStanding && typeof myStanding.finishOrder === 'number') {
      this.playerAgent.finishOrder = myStanding.finishOrder;
    }

    if (this.racePhase === 'countdown') {
      const lights = Math.max(0, Math.min(5, snap.countdownLights));
      if (lights > this.lastCountdownLight && lights <= 5) {
        this.lastCountdownLight = lights;
        this.audio.playStartBeep(false);
      }
      this.track.startLights.forEach((bulb, idx) => {
        (bulb.material as THREE.MeshStandardMaterial).emissiveIntensity =
          snap.phase === 'countdown' && idx < lights ? 3.5 : 0;
      });
      if (snap.phase === 'racing' || snap.countdownLights === -1) {
        this.racePhase = 'racing';
        this.audio.playStartBeep(true);
        if (!this.startRadioSent) {
          this.startRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            'Lights out and away we go! Watch turn one traffic.'
          );
        }
      }
    }

    const recvMs = performance.now();
    if (this.mpLastSnapArrivalMs > 0) {
      const arrivalDt = recvMs - this.mpLastSnapArrivalMs;
      if (arrivalDt > 4 && arrivalDt < 250) {
        const deltaErr = Math.abs(arrivalDt - this.mpSnapIntervalAvgMs);
        this.mpSnapJitterMs = this.mpSnapJitterMs * 0.85 + Math.min(80, deltaErr) * 0.15;
        this.mpSnapIntervalAvgMs = this.mpSnapIntervalAvgMs * 0.9 + Math.min(120, arrivalDt) * 0.1;
      }
    }
    this.mpLastSnapArrivalMs = recvMs;

    const snapServerMs =
      typeof snap.serverTimeMs === 'number' && Number.isFinite(snap.serverTimeMs)
        ? snap.serverTimeMs
        : Date.now();
    const rawClockOffset = recvMs - snapServerMs;
    if (this.mpServerClockOffsetMs === null) {
      this.mpServerClockOffsetMs = rawClockOffset;
    } else if (Math.abs(rawClockOffset - this.mpServerClockOffsetMs) > 800) {
      this.mpServerClockOffsetMs = rawClockOffset;
    } else if (rawClockOffset < this.mpServerClockOffsetMs) {
      // Pull quickly toward lower-latency packets to track minimum queue delay
      this.mpServerClockOffsetMs += (rawClockOffset - this.mpServerClockOffsetMs) * 0.28;
    } else {
      // Drift upward gently so network jitter spikes never advance the render clock
      this.mpServerClockOffsetMs += (rawClockOffset - this.mpServerClockOffsetMs) * 0.025;
    }

    for (const remote of snap.cars) {
      const agent = this.racers.find((r) => r.id === remote.id);
      if (!agent || (agent.isPlayer && !this.spectateOnly)) continue;

      const wasRetired = agent.car.retired;

      // Timestamp jitter buffer using per-car server sample time and deduplicate unchanged frames
      // so duplicate positions with non-zero velocity never cause sawtooth Hermite overshoot
      if (!agent.rxBuffer) agent.rxBuffer = [];
      const buf = agent.rxBuffer;
      const carSampleMs =
        typeof remote.sampleTimeMs === 'number' && Number.isFinite(remote.sampleTimeMs)
          ? remote.sampleTimeMs
          : snapServerMs;
      const prevSample = buf.length > 0 ? buf[buf.length - 1] : null;
      const isDuplicatePose =
        prevSample !== null &&
        Math.hypot(remote.x - prevSample.x, remote.z - prevSample.z) < 0.015 &&
        Math.abs(remote.vx - prevSample.vx) < 0.05 &&
        Math.abs(remote.vz - prevSample.vz) < 0.05 &&
        Math.hypot(remote.vx, remote.vz) > 1.0;

      if (!isDuplicatePose) {
        const sampleTimeMs =
          prevSample && carSampleMs <= prevSample.timeMs
            ? prevSample.timeMs + 1
            : carSampleMs;
        buf.push({
          timeMs: sampleTimeMs,
          x: remote.x,
          y: remote.y,
          z: remote.z,
          vx: remote.vx,
          vz: remote.vz,
          heading: remote.heading,
          steerAngle: remote.steerAngle,
        });
        if (buf.length > 18) {
          buf.splice(0, buf.length - 18);
        }
      }

      const rxP = agent.rxPos!;
      const rxV = agent.rxVel!;
      rxP.set(remote.x, remote.y, remote.z);
      rxV.set(remote.vx, 0, remote.vz);
      agent.rxHeading = remote.heading;
      agent.rxSteer = remote.steerAngle;
      agent.rxPacketAge = 0;

      agent.targetPos?.set(remote.x, remote.y, remote.z);
      agent.targetVel?.set(remote.vx, 0, remote.vz);
      agent.targetHeading = remote.heading;
      agent.targetSteer = remote.steerAngle;

      if (!agent.hasRemotePacket) {
        agent.hasRemotePacket = true;
        agent.wasExtrapolating = false;
        agent.predPos?.copy(rxP);
        agent.predVel?.copy(rxV);
        agent.predHeading = remote.heading;
        agent.visualOffset?.set(0, 0, 0);
        agent.car.position.copy(rxP);
        agent.car.velocity.copy(rxV);
        agent.car.heading = remote.heading;
      }

      const prevLap = agent.lap;
      const prevComp = agent.car.tires.compound;
      agent.targetDrs = remote.drsActive;
      agent.targetErs = remote.ersActive;
      agent.car.rpm = remote.rpm;
      agent.car.gear = remote.gear;
      agent.car.drsActive = remote.drsActive;
      agent.car.ersActive = remote.ersActive;
      agent.car.inPitLane = remote.pitting;
      agent.lap = remote.lap;
      agent.totalProgress = remote.totalProgress;
      agent.bestLapTime = remote.bestLapTime;
      agent.lastLapTime = remote.lastLapTime;
      agent.pitting = remote.pitting;
      agent.pitStops = remote.pitStops;
      agent.finished = remote.finished;
      agent.finishTime = remote.finishTime;
      if (typeof remote.finishOrder === 'number') {
        agent.finishOrder = remote.finishOrder;
      }
      const protectFromDnf = this.playerDnfDisabled && agent.isHuman;
      agent.car.retired = protectFromDnf ? false : remote.retired;
      agent.car.dnfReason = protectFromDnf ? null : remote.dnfReason;
      agent.car.damage = { ...remote.damage };

      if (
        (remote.lap > prevLap || (!agent.finished && remote.finished)) &&
        remote.lastLapTime &&
        remote.lastLapTime > 12
      ) {
        const completedLap = remote.lap > prevLap ? prevLap : remote.lap;
        if (!agent.lapHistory.some((l) => l.lap === completedLap)) {
          const mpPos =
            this.mpStandings?.find((s) => s.id === agent.id)?.position ??
            this.getSortedRacers().findIndex((r) => r.id === agent.id) + 1;
          agent.lapHistory.push({
            lap: completedLap,
            timeSec: remote.lastLapTime,
            position: mpPos,
            compound: prevComp,
          });
        }
      }

      if (remote.compound !== agent.car.tires.compound) {
        agent.car.tires.compound = remote.compound;
        agent.rig.setTireCompound(remote.compound);
      }
      if (!wasRetired && agent.car.retired) {
        this.handleAiRetirement(agent);
      }
    }

    if (this.spectateOnly && !this.spectateAutoPicked) {
      this.spectateAutoPicked = true;
      this.spectateTargetId = this.pickDefaultPostFinishSpectateTarget();
      this.camInitialized = false;
    }
  }

  public applyMultiplayerCollision(event: MultiplayerImpulseEvent) {
    if (!this.isMultiplayer || this.spectateOnly || !this.playerAgent || this.disposed) return;
    if (this.mpHooks?.localUid && event.targetUid !== this.mpHooks.localUid) return;
    const pCar = this.playerAgent.car;
    if (pCar.retired || this.playerAgent.finished || this.racePhase === 'finished') return;

    pCar.velocity.x += THREE.MathUtils.clamp(event.dvx, -9, 9);
    pCar.velocity.z += THREE.MathUtils.clamp(event.dvz, -9, 9);
    pCar.angularVel = THREE.MathUtils.clamp(pCar.angularVel + event.dAngVel, -1.6, 1.6);
    pCar.suspensionRoll = THREE.MathUtils.clamp(pCar.suspensionRoll + event.dRoll, -0.06, 0.06);
    // Brief grace window so local soft overlap guard doesn't double-bounce against the server impulse
    this.mpCollisionGraceTimer = 0.38;

    if (event.impactMag > 3.0) {
      const retiredNow =
        event.impactMag > 5.4
          ? applyCollisionDamage(
              pCar,
              event.impactMag,
              event.localFront,
              event.localSide,
              this.playerDnfDisabled
            )
          : false;
      this.audio.playImpact(event.impactMag);
      const strong = THREE.MathUtils.clamp(event.impactMag / 14, 0.3, 1.0);
      this.inputManager.triggerHaptics(this.assists, strong, Math.min(1, strong * 1.15), 160, true);
      _v4.set(event.posX, pCar.position.y, event.posZ);
      this.emitSparks(_v4, pCar.heading, pCar.velocity, event.impactMag > 5.4 ? 10 : 5);
      if (event.impactMag > 4.2) {
        this.spawnDebris(_v4, event.impactMag > 6.0 ? 8 : 4);
      }
      if (retiredNow) {
        this.handlePlayerRetirement(pCar.dnfReason);
      } else if (event.impactMag > 5.4) {
        this.sendMultiplayerTelemetryNow();
      }
    }
  }

  public applyMultiplayerFinish(data: {
    results: MultiplayerStandingEntry[];
    fastestLapDriverId: string | null;
    fastestLapDriverCode: string | null;
    fastestLapTime: number | null;
  }) {
    if (!this.isMultiplayer || this.disposed) return;
    this.mpFinishedAll = true;
    this.mpWaitingForFinishers = false;
    this.mpStandings = data.results;
    this.fastestLapDriverId = data.fastestLapDriverId;
    this.fastestLapDriverCode = data.fastestLapDriverCode;
    this.fastestLapTime = data.fastestLapTime;

    for (const r of data.results) {
      const agent = this.racers.find((a) => a.id === r.id);
      if (agent) {
        agent.finished = r.finished;
        agent.finishTime = r.finishTime;
        if (typeof r.finishOrder === 'number') {
          agent.finishOrder = r.finishOrder;
        }
        agent.car.retired = r.retired;
        agent.car.dnfReason = r.dnfReason ?? agent.car.dnfReason;
      }
    }

    this.cachedEndAnalytics = null;
    this.cachedEndAnalyticsAge = 999;

    if (!this.playerAgent.car.retired) {
      this.racePhase = 'finished';
      this.triggerPodiumCeremonyIfEarned();
    }
  }

  private sendMultiplayerTelemetryNow() {
    if (!this.isMultiplayer || this.spectateOnly || !this.mpHooks || !this.playerAgent) return;
    const p = this.playerAgent;
    const c = p.car;
    this.mpHooks.onSendTelemetry({
      x: c.position.x,
      y: c.position.y,
      z: c.position.z,
      vx: c.velocity.x,
      vz: c.velocity.z,
      heading: c.heading,
      steerAngle: c.steerAngle,
      rpm: c.rpm,
      gear: c.gear,
      drsActive: c.drsActive,
      ersActive: c.ersActive,
      compound: c.tires.compound,
      lap: Math.min(p.lap, this.config.laps),
      totalProgress: p.totalProgress,
      bestLapTime: p.bestLapTime,
      lastLapTime: p.lastLapTime,
      pitting: p.pitting,
      pitStops: p.pitStops,
      retired: c.retired,
      dnfReason: c.dnfReason,
      finished: p.finished,
      finishTime: p.finishTime,
      finishOrder: p.finishOrder ?? null,
      damage: { ...c.damage },
    });
  }

  private handleAiRetirement(agent: RacerAgent) {
    if (agent.finished || this.racePhase === 'finished') return;
    agent.pitting = false;
    agent.pitStage = 'none';
    if (this.aiDnfRadioCooldown <= 0 && this.racePhase === 'racing') {
      this.aiDnfRadioCooldown = 8;
      this.pushRadio(
        'engineer',
        'RACE ENGINEER',
        `Yellow flags — ${agent.name} has retired with ${agent.car.dnfReason ?? 'damage'} (DNF).`
      );
    }
  }

  private spawnDebris(worldPos: THREE.Vector3, count: number) {
    const poolLen = this.debrisPool.length;
    if (poolLen === 0) return;
    const scaled = this.resolvedQuality === 0 ? Math.max(1, Math.ceil(count * 0.55)) : count;
    const spawnCount = Math.min(scaled, poolLen);
    this.debrisActive = true;
    for (let i = 0; i < spawnCount; i++) {
      const slot = this.debrisPool[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % poolLen;
      slot.mesh.position.copy(worldPos);
      slot.mesh.position.y += 0.25;
      slot.mesh.rotation.set(0, 0, 0);
      slot.mesh.visible = true;
      slot.vel.set(
        (Math.random() - 0.5) * 14,
        4 + Math.random() * 8,
        (Math.random() - 0.5) * 14
      );
      slot.rotVel.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18
      );
      slot.life = 1.6 + Math.random() * 0.8;
    }
  }

  private emitSpray(pos: THREE.Vector3, heading: number, isSpark: boolean) {
    const idx = this.sprayCursor * 3;
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    this.sprayPositions[idx] = pos.x + sinH * 2.1 + (Math.random() - 0.5) * 1.1;
    this.sprayPositions[idx + 1] = pos.y + 0.25;
    this.sprayPositions[idx + 2] = pos.z + cosH * 2.1 + (Math.random() - 0.5) * 1.1;

    this.sprayVelocities[idx] = (Math.random() - 0.5) * 2.4;
    this.sprayVelocities[idx + 1] = isSpark ? 3.5 : 1.8 + Math.random() * 2.2;
    this.sprayVelocities[idx + 2] = (Math.random() - 0.5) * 2.4;
    this.sprayCursor = (this.sprayCursor + 1) % 240;
    this.sprayActive = true;
    this.sprayPoints.visible = true;
  }

  private emitSparks(pos: THREE.Vector3, heading: number, vel: THREE.Vector3, count = 4) {
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const burst = this.resolvedQuality === 0 ? Math.max(1, Math.ceil(count * 0.5)) : count;
    for (let i = 0; i < burst; i++) {
      const idx = this.sparkCursor * 3;
      this.sparkPositions[idx] = pos.x + sinH * (1.2 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.65;
      this.sparkPositions[idx + 1] = pos.y + 0.09 + Math.random() * 0.08;
      this.sparkPositions[idx + 2] = pos.z + cosH * (1.2 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.65;

      this.sparkVelocities[idx] = vel.x * 0.35 + sinH * (5 + Math.random() * 5) + (Math.random() - 0.5) * 4.5;
      this.sparkVelocities[idx + 1] = 1.6 + Math.random() * 4.2;
      this.sparkVelocities[idx + 2] = vel.z * 0.35 + cosH * (5 + Math.random() * 5) + (Math.random() - 0.5) * 4.5;
      this.sparkCursor = (this.sparkCursor + 1) % 220;
    }
    this.sparkActive = true;
    this.sparkPoints.visible = true;
  }

  private emitTireSmoke(pos: THREE.Vector3, heading: number, isFront: boolean) {
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const axleZ = isFront ? -1.65 : 1.55;
    for (let s = -1; s <= 1; s += 2) {
      const idx = this.sprayCursor * 3;
      const sideX = s * 0.88;
      // Forward = (-sinH, -cosH), Right = (cosH, -sinH)
      this.sprayPositions[idx] = pos.x + sinH * axleZ + cosH * sideX + (Math.random() - 0.5) * 0.25;
      this.sprayPositions[idx + 1] = pos.y + 0.18 + Math.random() * 0.12;
      this.sprayPositions[idx + 2] = pos.z + cosH * axleZ - sinH * sideX + (Math.random() - 0.5) * 0.25;

      this.sprayVelocities[idx] = (Math.random() - 0.5) * 2.2;
      this.sprayVelocities[idx + 1] = 1.5 + Math.random() * 1.4;
      this.sprayVelocities[idx + 2] = (Math.random() - 0.5) * 2.2;
      this.sprayCursor = (this.sprayCursor + 1) % 240;
    }
    this.sprayActive = true;
    this.sprayPoints.visible = true;
  }

  private emitDamageSmoke(pos: THREE.Vector3, heading: number, count = 1) {
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    for (let i = 0; i < count; i++) {
      const idx = this.damageSmokeCursor * 3;
      this.damageSmokePositions[idx] = pos.x + sinH * 1.15 + (Math.random() - 0.5) * 0.45;
      this.damageSmokePositions[idx + 1] = pos.y + 0.58 + Math.random() * 0.15;
      this.damageSmokePositions[idx + 2] = pos.z + cosH * 1.15 + (Math.random() - 0.5) * 0.45;

      this.damageSmokeVelocities[idx] = (Math.random() - 0.5) * 1.6;
      this.damageSmokeVelocities[idx + 1] = 1.8 + Math.random() * 1.8;
      this.damageSmokeVelocities[idx + 2] = (Math.random() - 0.5) * 1.6;
      this.damageSmokeLife[this.damageSmokeCursor] = 1.15 + Math.random() * 0.55;
      this.damageSmokeCursor = (this.damageSmokeCursor + 1) % 180;
    }
    this.damageSmokeActive = true;
    this.damageSmokePoints.visible = true;
  }

  private emitGravelSpray(pos: THREE.Vector3, heading: number, vel: THREE.Vector3, speedMs: number) {
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const intensity = THREE.MathUtils.clamp(speedMs / 35, 0.25, 1.0);
    // Billowing tan dust from rear wheels
    for (let s = -1; s <= 1; s += 2) {
      const idx = this.gravelDustCursor * 3;
      const sideX = s * 0.95;
      this.gravelDustPositions[idx] = pos.x + sinH * 1.55 + cosH * sideX + (Math.random() - 0.5) * 0.35;
      this.gravelDustPositions[idx + 1] = pos.y + 0.22 + Math.random() * 0.16;
      this.gravelDustPositions[idx + 2] = pos.z + cosH * 1.55 - sinH * sideX + (Math.random() - 0.5) * 0.35;
      this.gravelDustVelocities[idx] = vel.x * 0.12 + (Math.random() - 0.5) * 3.4;
      this.gravelDustVelocities[idx + 1] = 1.6 + Math.random() * 2.2 * intensity;
      this.gravelDustVelocities[idx + 2] = vel.z * 0.12 + (Math.random() - 0.5) * 3.4;
      this.gravelDustLife[this.gravelDustCursor] = 0.9 + Math.random() * 0.55;
      this.gravelDustCursor = (this.gravelDustCursor + 1) % 220;
    }
    this.gravelDustActive = true;
    this.gravelDustPoints.visible = true;
    // Bouncing stones kicked backward
    const basePebbles = Math.round(2 + intensity * 3);
    const pebbleBurst = this.resolvedQuality === 0 ? Math.max(1, Math.ceil(basePebbles * 0.5)) : basePebbles;
    for (let i = 0; i < pebbleBurst; i++) {
      const idx = this.gravelPebbleCursor * 3;
      const sideX = (Math.random() > 0.5 ? 1 : -1) * (0.75 + Math.random() * 0.45);
      this.gravelPebblePositions[idx] = pos.x + sinH * 1.4 + cosH * sideX + (Math.random() - 0.5) * 0.28;
      this.gravelPebblePositions[idx + 1] = pos.y + 0.12 + Math.random() * 0.1;
      this.gravelPebblePositions[idx + 2] = pos.z + cosH * 1.4 - sinH * sideX + (Math.random() - 0.5) * 0.28;
      this.gravelPebbleVelocities[idx] = vel.x * 0.18 + sinH * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 5.2;
      this.gravelPebbleVelocities[idx + 1] = 2.0 + Math.random() * 3.8 * intensity;
      this.gravelPebbleVelocities[idx + 2] = vel.z * 0.18 + cosH * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 5.2;
      this.gravelPebbleCursor = (this.gravelPebbleCursor + 1) % 200;
    }
    this.gravelPebbleActive = true;
    this.gravelPebblePoints.visible = true;
  }

  private updateWeather(dt: number) {
    if (!this.isMultiplayer) {
      if (
        this.config.weatherPreset === 'dynamic' &&
        this.racePhase !== 'countdown' &&
        this.weatherPlan.length > 0
      ) {
        this.weatherTimer -= dt;
        if (this.weatherTimer <= 0 && this.weatherPlanIdx + 1 < this.weatherPlan.length) {
          this.weatherPlanIdx += 1;
          const nextSeg = this.weatherPlan[this.weatherPlanIdx];
          this.weatherPhase = nextSeg.phase;
          this.weatherTimer = nextSeg.durationSec;
        }
      }

      const targetRain =
        this.weatherPhase === 'heavy_rain' ? 1.0 : this.weatherPhase === 'light_rain' ? 0.48 : 0;
      const targetWet =
        this.weatherPhase === 'heavy_rain'
          ? 0.96
          : this.weatherPhase === 'light_rain'
            ? 0.55
            : this.weatherPhase === 'overcast'
              ? Math.max(0.04, this.trackWetness * 0.96)
              : 0;

      this.rainIntensity = THREE.MathUtils.damp(this.rainIntensity, targetRain, 0.22, dt);
      const wetRate =
        targetWet > this.trackWetness
          ? this.weatherPhase === 'heavy_rain'
            ? 0.15
            : 0.095
          : this.weatherPhase === 'clear'
            ? 0.025
            : 0.01;
      this.trackWetness = THREE.MathUtils.damp(this.trackWetness, targetWet, wetRate, dt);
    }

    if (this.trackWetness >= 0.25 || this.rainIntensity >= 0.25) {
      if (this.racePhase === 'racing' || this.racePhase === 'pitting') {
        this.hadWetConditions = true;
      }
    }

    if (
      this.racePhase !== 'countdown' &&
      this.weatherPhase !== this.lastWeatherRecordedPhase
    ) {
      this.lastWeatherRecordedPhase = this.weatherPhase;
      this.weatherTimeline.push({
        lap: Math.min(this.playerAgent?.lap ?? 1, this.config.laps),
        phase: this.weatherPhase,
        wetnessPct: Math.round(this.trackWetness * 100),
      });
      if (this.weatherPhase === 'clear' || this.weatherPhase === 'overcast') {
        this.rainRadioSent = false;
      } else {
        this.overheatRadioSent = false;
        this.dryingRadioSent = false;
      }
    }

    // Dirty-checked sky, fog, lighting, puddle shader, and wet asphalt updates
    const overcastMix =
      this.weatherPhase === 'clear' ? 0 : this.weatherPhase === 'overcast' ? 0.65 : 1.0;
    const weatherMix = Math.max(overcastMix, this.rainIntensity);
    const circuitDef = CIRCUITS[this.config.circuitId];
    if (
      Math.abs(weatherMix - this.lastAppliedWeatherMix) >= 0.004 ||
      Math.abs(this.rainIntensity - this.lastAppliedRainIntensity) >= 0.004
    ) {
      this.lastAppliedWeatherMix = weatherMix;
      this.lastAppliedRainIntensity = this.rainIntensity;
      _skyColorA.set(circuitDef.skyColorClear);
      _skyColorB.set(circuitDef.skyColorRain);
      _skyColorA.lerp(_skyColorB, weatherMix);

      (this.scene.background as THREE.Color).copy(_skyColorA);
      this.fog.color.copy(_skyColorA);
      const isNightMood = Boolean(circuitDef.isNightRace);
      const skyMood: SkyMood = circuitDef.timeOfDay ?? (isNightMood ? 'night' : 'day');
      if (skyMood === 'night') {
        this.fog.density = THREE.MathUtils.lerp(0.00062, 0.00175, Math.max(overcastMix * 0.4, this.rainIntensity));
        this.sunLight.intensity = THREE.MathUtils.lerp(2.75, 2.05, Math.max(overcastMix * 0.35, this.rainIntensity));
        this.hemiLight.intensity = THREE.MathUtils.lerp(1.78, 1.48, this.rainIntensity);
      } else if (skyMood === 'golden') {
        this.fog.density = THREE.MathUtils.lerp(0.00088, 0.0023, Math.max(overcastMix * 0.45, this.rainIntensity));
        this.sunLight.intensity = THREE.MathUtils.lerp(2.85, 1.55, Math.max(overcastMix * 0.52, this.rainIntensity));
        this.hemiLight.intensity = THREE.MathUtils.lerp(1.28, 0.95, this.rainIntensity);
      } else {
        this.fog.density = THREE.MathUtils.lerp(0.00095, 0.0025, Math.max(overcastMix * 0.45, this.rainIntensity));
        this.sunLight.intensity = THREE.MathUtils.lerp(2.65, 1.55, Math.max(overcastMix * 0.55, this.rainIntensity));
        this.hemiLight.intensity = THREE.MathUtils.lerp(1.15, 0.92, this.rainIntensity);
      }
      // Refresh weather-matched reflection probe on High when sky shifts meaningfully
      if (
        this.resolvedQuality === 2 &&
        Math.abs(weatherMix - this.lastEnvWeatherMix) >= 0.14
      ) {
        this.refreshHighEnvReflection(weatherMix, this.rainIntensity);
      }
    }

    // Drive procedural drifting clouds on High & Medium (zero cost on Low when hidden)
    if (this.resolvedQuality > 0 && this.skyDome.mesh.visible) {
      const isNightMood = Boolean(circuitDef.isNightRace);
      const skyMood: SkyMood = circuitDef.timeOfDay ?? (isNightMood ? 'night' : 'day');
      this.skyDome.update(
        this.raceElapsed + this.countdownTimer,
        this.sunDirVec,
        circuitDef.skyColorClear,
        circuitDef.skyColorRain,
        overcastMix,
        this.rainIntensity,
        isNightMood,
        skyMood
      );
    }

    // Standard tiers modulate scalar roughness; High preserves per-pixel puddle shader roughness & syncs sky mirror colors
    if (this.resolvedQuality < 2 && Math.abs(this.trackWetness - this.lastAppliedWetness) >= 0.004) {
      this.lastAppliedWetness = this.trackWetness;
      this.track.asphaltMaterial.roughness = THREE.MathUtils.lerp(0.84, 0.34, this.trackWetness);
      this.track.asphaltMaterial.metalness = THREE.MathUtils.lerp(0.08, 0.22, this.trackWetness);
    }
    if (this.resolvedQuality === 2) {
      this.lastAppliedWetness = this.trackWetness;
      this.track.updateAsphaltWeather(
        this.trackWetness,
        this.rainIntensity,
        this.raceElapsed,
        this.skyDome.uniforms.uHorizonColor.value,
        this.skyDome.uniforms.uZenithColor.value,
        this.sunDirVec
      );
    }

    // Animate clearly readable 3D wind-and-speed slanted rain streaks around active camera
    const rainMat = this.rainPoints.material as THREE.LineBasicMaterial;
    const rainVis = this.rainIntensity > 0.03;
    this.rainPoints.visible = rainVis;
    if (rainVis) {
      rainMat.opacity = Math.min(0.76, 0.28 + this.rainIntensity * 0.48);
      const cx = this.camera.position.x;
      const cy = this.camera.position.y;
      const cz = this.camera.position.z;
      const focusCar = this.playerAgent?.car;
      const vx = focusCar ? focusCar.velocity.x : 0;
      const vz = focusCar ? focusCar.velocity.z : 0;
      const windX = 2.8 + this.rainIntensity * 2.4;
      const windZ = -1.4 - this.rainIntensity * 1.1;
      const dropSpeed = 24 + this.rainIntensity * 12;
      const streakDt = 0.048 + this.rainIntensity * 0.022;
      const tailX = THREE.MathUtils.clamp((windX - vx * 0.14) * streakDt, -2.2, 2.2);
      const tailY = -dropSpeed * streakDt;
      const tailZ = THREE.MathUtils.clamp((windZ - vz * 0.14) * streakDt, -2.2, 2.2);
      const streakCount = Math.min(RAIN_MAX_STREAKS, this.activeRainCount);

      for (let i = 0; i < streakCount; i++) {
        const a = i * 3;
        let ax = this.rainAnchors[a] + windX * dt;
        let ay = this.rainAnchors[a + 1] - dropSpeed * dt;
        let az = this.rainAnchors[a + 2] + windZ * dt;
        const span = i < RAIN_MAX_STREAKS * 0.45 ? 24 : 54;
        const halfSpan = span * 0.5;

        if (ay < cy - 5) {
          ay = cy + 13 + Math.random() * 11;
          ax = cx + (Math.random() - 0.5) * span;
          az = cz + (Math.random() - 0.5) * span;
        } else {
          if (ax < cx - halfSpan) ax += span;
          else if (ax > cx + halfSpan) ax -= span;
          if (az < cz - halfSpan) az += span;
          else if (az > cz + halfSpan) az -= span;
        }

        this.rainAnchors[a] = ax;
        this.rainAnchors[a + 1] = ay;
        this.rainAnchors[a + 2] = az;

        const v = i * 6;
        this.rainPositions[v] = ax;
        this.rainPositions[v + 1] = ay;
        this.rainPositions[v + 2] = az;
        this.rainPositions[v + 3] = ax + tailX;
        this.rainPositions[v + 4] = ay + tailY;
        this.rainPositions[v + 5] = az + tailZ;
      }
      this.rainPoints.geometry.attributes.position.needsUpdate = true;
    }

    // Update spray particles (skip loop and hide Points when idle)
    if (this.sprayActive) {
      let sprayMoved = false;
      for (let i = 0; i < 240; i++) {
        const idx = i * 3;
        if (this.sprayPositions[idx + 1] > -100) {
          sprayMoved = true;
          this.sprayPositions[idx] += this.sprayVelocities[idx] * dt;
          this.sprayPositions[idx + 1] += this.sprayVelocities[idx + 1] * dt;
          this.sprayPositions[idx + 2] += this.sprayVelocities[idx + 2] * dt;
          this.sprayVelocities[idx + 1] -= 5.5 * dt;
          if (this.sprayPositions[idx + 1] < -1) {
            this.sprayPositions[idx + 1] = -9999;
          }
        }
      }
      if (sprayMoved) {
        this.sprayPoints.geometry.attributes.position.needsUpdate = true;
      } else {
        this.sprayActive = false;
        this.sprayPoints.visible = false;
      }
    }

    // Update titanium skid-plank sparks with crisp asphalt bounce
    if (this.sparkActive) {
      let sparkMoved = false;
      for (let i = 0; i < 220; i++) {
        const idx = i * 3;
        if (this.sparkPositions[idx + 1] > -100) {
          sparkMoved = true;
          this.sparkPositions[idx] += this.sparkVelocities[idx] * dt;
          this.sparkPositions[idx + 1] += this.sparkVelocities[idx + 1] * dt;
          this.sparkPositions[idx + 2] += this.sparkVelocities[idx + 2] * dt;
          this.sparkVelocities[idx + 1] -= 13.5 * dt;
          this.sparkVelocities[idx] *= 1 - 1.4 * dt;
          this.sparkVelocities[idx + 2] *= 1 - 1.4 * dt;
          if (this.sparkPositions[idx + 1] < 0.03 && this.sparkVelocities[idx + 1] < 0) {
            this.sparkPositions[idx + 1] = 0.03;
            this.sparkVelocities[idx + 1] *= -0.35;
            if (Math.abs(this.sparkVelocities[idx + 1]) < 0.45) {
              this.sparkPositions[idx + 1] = -9999;
            }
          } else if (this.sparkPositions[idx + 1] < -1) {
            this.sparkPositions[idx + 1] = -9999;
          }
        }
      }
      if (sparkMoved) {
        this.sparkPoints.geometry.attributes.position.needsUpdate = true;
      } else {
        this.sparkActive = false;
        this.sparkPoints.visible = false;
      }
    }

    // Update billowing gravel trap dust plumes
    if (this.gravelDustActive) {
      let dustMoved = false;
      for (let i = 0; i < 220; i++) {
        if (this.gravelDustLife[i] > 0) {
          dustMoved = true;
          this.gravelDustLife[i] -= dt;
          const idx = i * 3;
          if (this.gravelDustLife[i] <= 0) {
            this.gravelDustPositions[idx + 1] = -9999;
          } else {
            this.gravelDustPositions[idx] += this.gravelDustVelocities[idx] * dt;
            this.gravelDustPositions[idx + 1] += this.gravelDustVelocities[idx + 1] * dt;
            this.gravelDustPositions[idx + 2] += this.gravelDustVelocities[idx + 2] * dt;
            this.gravelDustVelocities[idx] *= 1 - 1.5 * dt;
            this.gravelDustVelocities[idx + 2] *= 1 - 1.5 * dt;
            this.gravelDustVelocities[idx + 1] = Math.max(0.25, this.gravelDustVelocities[idx + 1] - 1.4 * dt);
          }
        }
      }
      if (dustMoved) {
        this.gravelDustPoints.geometry.attributes.position.needsUpdate = true;
      } else {
        this.gravelDustActive = false;
        this.gravelDustPoints.visible = false;
      }
    }

    // Update bouncing gravel pebbles
    if (this.gravelPebbleActive) {
      let pebbleMoved = false;
      for (let i = 0; i < 200; i++) {
        const idx = i * 3;
        if (this.gravelPebblePositions[idx + 1] > -100) {
          pebbleMoved = true;
          this.gravelPebblePositions[idx] += this.gravelPebbleVelocities[idx] * dt;
          this.gravelPebblePositions[idx + 1] += this.gravelPebbleVelocities[idx + 1] * dt;
          this.gravelPebblePositions[idx + 2] += this.gravelPebbleVelocities[idx + 2] * dt;
          this.gravelPebbleVelocities[idx + 1] -= 15.0 * dt;
          if (this.gravelPebblePositions[idx + 1] < 0.04 && this.gravelPebbleVelocities[idx + 1] < 0) {
            this.gravelPebblePositions[idx + 1] = 0.04;
            this.gravelPebbleVelocities[idx + 1] *= -0.32;
            this.gravelPebbleVelocities[idx] *= 0.65;
            this.gravelPebbleVelocities[idx + 2] *= 0.65;
            if (Math.abs(this.gravelPebbleVelocities[idx + 1]) < 0.5) {
              this.gravelPebblePositions[idx + 1] = -9999;
            }
          }
        }
      }
      if (pebbleMoved) {
        this.gravelPebblePoints.geometry.attributes.position.needsUpdate = true;
      } else {
        this.gravelPebbleActive = false;
        this.gravelPebblePoints.visible = false;
      }
    }

    // Update dark engine/crash damage smoke plumes
    if (this.damageSmokeActive) {
      let smokeMoved = false;
      for (let i = 0; i < 180; i++) {
        if (this.damageSmokeLife[i] > 0) {
          smokeMoved = true;
          this.damageSmokeLife[i] -= dt;
          const idx = i * 3;
          if (this.damageSmokeLife[i] <= 0) {
            this.damageSmokePositions[idx + 1] = -9999;
          } else {
            this.damageSmokePositions[idx] += this.damageSmokeVelocities[idx] * dt;
            this.damageSmokePositions[idx + 1] += this.damageSmokeVelocities[idx + 1] * dt;
            this.damageSmokePositions[idx + 2] += this.damageSmokeVelocities[idx + 2] * dt;
            this.damageSmokeVelocities[idx] *= 1 - 1.2 * dt;
            this.damageSmokeVelocities[idx + 1] += 0.35 * dt;
            this.damageSmokeVelocities[idx + 2] *= 1 - 1.2 * dt;
          }
        }
      }
      if (smokeMoved) {
        this.damageSmokePoints.geometry.attributes.position.needsUpdate = true;
      } else {
        this.damageSmokeActive = false;
        this.damageSmokePoints.visible = false;
      }
    }

    // Update pre-allocated carbon-fiber debris ring buffer (zero allocations/removals)
    if (this.debrisActive) {
      let debrisMoved = false;
      for (let i = 0; i < this.debrisPool.length; i++) {
        const d = this.debrisPool[i];
        if (d.life <= 0) continue;
        debrisMoved = true;
        d.life -= dt;
        if (d.life <= 0) {
          d.mesh.visible = false;
          continue;
        }
        d.mesh.position.addScaledVector(d.vel, dt);
        d.vel.y -= 16 * dt;
        if (d.mesh.position.y < 0.04 && d.vel.y < 0) {
          d.mesh.position.y = 0.04;
          d.vel.y *= -0.34;
          d.vel.x *= 0.72;
          d.vel.z *= 0.72;
          d.rotVel.multiplyScalar(0.68);
        }
        d.mesh.rotation.x += d.rotVel.x * dt;
        d.mesh.rotation.y += d.rotVel.y * dt;
        d.mesh.rotation.z += d.rotVel.z * dt;
      }
      if (!debrisMoved) {
        this.debrisActive = false;
      }
    }

    // Update detached sculpted F1 wing flaps, endplates & mainplanes tumbling & bouncing on tarmac
    if (this.detachedAeroPieces.length > 0) {
      for (let i = this.detachedAeroPieces.length - 1; i >= 0; i--) {
        const p = this.detachedAeroPieces[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.scene.remove(p.obj);
          this.detachedAeroPieces.splice(i, 1);
          if (this.detachedPiecePool.length < 24) this.detachedPiecePool.push(p);
          continue;
        }
        p.obj.position.addScaledVector(p.vel, dt);
        p.vel.y -= 14.5 * dt;
        p.vel.x *= 1 - 0.55 * dt;
        p.vel.z *= 1 - 0.55 * dt;
        const groundY = (this.playerAgent?.car.position.y ?? 0) + 0.08;
        if (p.obj.position.y < groundY && p.vel.y < 0) {
          p.obj.position.y = groundY;
          p.vel.y *= -0.32;
          p.vel.x *= 0.62;
          p.vel.z *= 0.62;
          p.rotVel.multiplyScalar(0.58);
          if (p.bounces < 2 && Math.hypot(p.vel.x, p.vel.z) > 6) {
            this.emitSparks(p.obj.position, 0, p.vel, 3);
          }
          p.bounces += 1;
        }
        p.obj.rotation.x += p.rotVel.x * dt;
        p.obj.rotation.y += p.rotVel.y * dt;
        p.obj.rotation.z += p.rotVel.z * dt;
      }
    }
  }

  private checkAndSpawnDetachedParts(agent: RacerAgent) {
    const dmg = agent.car.damage;
    let mask = agent.detachedMask ?? 0;
    const car = agent.car;
    const sinH = Math.sin(car.heading);
    const cosH = Math.cos(car.heading);
    const rightX = cosH;
    const rightZ = -sinH;

    for (let i = 0; i < DETACH_SPECS.length; i++) {
      const spec = DETACH_SPECS[i];
      const val = dmg[spec.field];
      const alreadyOff = (mask & spec.bit) !== 0;

      // Pit stop repair or restart restores part bit so it can detach again in a future crash
      if (val >= spec.threshold) {
        if (alreadyOff) mask &= ~spec.bit;
        continue;
      }
      if (alreadyOff) continue;

      mask |= spec.bit;
      const src = agent.rig.detachableParts[spec.key];
      if (!src) continue;

      // Clone sculpted painted geometry (reuses existing GPU geometries/materials — zero memory bloat)
      src.updateWorldMatrix(true, false);
      const clone = src.clone(true);
      clone.visible = true;
      src.getWorldPosition(clone.position);
      src.getWorldQuaternion(clone.quaternion);
      src.getWorldScale(clone.scale);
      this.scene.add(clone);

      const latSpeed = spec.sidePush * (4.2 + Math.random() * 4.5);
      const upSpeed = spec.upPush * (4.0 + Math.random() * 3.8);
      const fwdRetain = 0.55 + Math.random() * 0.25;
      const recycled = this.detachedPiecePool.pop();
      const vx = car.velocity.x * fwdRetain + rightX * latSpeed + (Math.random() - 0.5) * 2.2;
      const vz = car.velocity.z * fwdRetain + rightZ * latSpeed + (Math.random() - 0.5) * 2.2;
      const rvx = (Math.random() - 0.5) * 14;
      const rvy = (Math.random() - 0.5) * 14;
      const rvz = (Math.random() - 0.5) * 14;
      let piece: DetachedAeroPiece;
      if (recycled) {
        recycled.obj = clone;
        recycled.vel.set(vx, upSpeed, vz);
        recycled.rotVel.set(rvx, rvy, rvz);
        recycled.life = 10.5;
        recycled.bounces = 0;
        piece = recycled;
      } else {
        piece = {
          obj: clone,
          vel: new THREE.Vector3(vx, upSpeed, vz),
          rotVel: new THREE.Vector3(rvx, rvy, rvz),
          life: 10.5,
          bounces: 0,
        };
      }
      if (this.detachedAeroPieces.length >= 24) {
        const oldest = this.detachedAeroPieces.shift();
        if (oldest) {
          this.scene.remove(oldest.obj);
          if (this.detachedPiecePool.length < 24) this.detachedPiecePool.push(oldest);
        }
      }
      this.detachedAeroPieces.push(piece);
      this.emitSparks(clone.position, car.heading, car.velocity, 5);
    }
    agent.detachedMask = mask;
  }

  private computeSlipstreamFactor(targetAgent: RacerAgent): number {
    const car = targetAgent.car;
    if (car.retired || car.inPitLane) return 0;
    const curSample = this.track.samples[car.lastSampleIdx];
    let bestTow = 0;
    for (const other of this.racers) {
      if (other === targetAgent || other.car.retired || other.car.inPitLane) continue;
      _v1.subVectors(other.car.position, car.position);
      const fwdDist = _v1.dot(curSample.tangent);
      if (fwdDist > 3.2 && fwdDist < 28) {
        const relLat = Math.abs(_v1.dot(curSample.right));
        if (relLat < 2.2) {
          const tow = (1 - (fwdDist - 3.2) / 24.8) * (1 - relLat / 2.2);
          if (tow > bestTow) bestTow = tow;
        }
      }
    }
    return bestTow;
  }

  private computeAiCornerLimitMs(
    agent: RacerAgent,
    sampleCurvature: number,
    sampleDist: number,
    bankAngle = 0
  ): number {
    const dmg = agent.car.damage;
    const fwAvg = (dmg.frontWingLeft + dmg.frontWingRight) * 0.5;
    const frontAeroDmg = 0.45 + 0.55 * (fwAvg / 100);
    const rearAeroDmg = 0.42 + 0.58 * (dmg.rearWing / 100);
    const floorAeroDmg = 0.65 + 0.35 * (dmg.floor / 100);
    const suspDmg = 0.72 + 0.28 * (dmg.suspension / 100);
    const puDmg = 0.68 + 0.32 * (dmg.powerUnit / 100);
    const straightCapMs = 96 * puDmg * (0.85 + 0.15 * floorAeroDmg);

    if (sampleCurvature < 0.022) return straightCapMs;

    const speedKmh = agent.car.velocity.length() * 3.6;
    const tireMetrics = computeTireWeatherGripMetrics(
      agent.car.tires.compound,
      agent.car.tires.wear,
      agent.car.tires.temp,
      this.trackWetness,
      speedKmh
    );
    const aeroFactor =
      agent.team.baseAero * agent.team.baseChassis * frontAeroDmg * rearAeroDmg * floorAeroDmg;
    const wetCaution = 1 - this.trackWetness * 0.16;
    const bankGripBoost = 1 + Math.abs(Math.sin(bankAngle)) * 0.62;

    const turnRadius = (5 * sampleDist) / Math.max(0.022, sampleCurvature);
    const baseLatAccel =
      18.6 *
      tireMetrics.effectiveCompoundGrip *
      tireMetrics.wearPenalty *
      tireMetrics.tempPenalty *
      aeroFactor *
      wetCaution *
      bankGripBoost *
      suspDmg *
      (0.78 + 0.22 * frontAeroDmg);
    const denom = Math.max(
      0.00285,
      1 / turnRadius - 0.0027 * aeroFactor * tireMetrics.effectiveCompoundGrip
    );
    // Balanced F1 driver pace spread (~0.91 midfield backmarker .. ~0.98 championship contender)
    const paceSkill = 0.91 + (agent.skill - 0.94) * 0.75;
    const vCorner = Math.sqrt(baseLatAccel / denom) * paceSkill;
    return THREE.MathUtils.clamp(vCorner, 13.2, straightCapMs);
  }

  private computeAiInputs(agent: RacerAgent, dt: number): PhysicsInputs {
    const car = agent.car;
    if (car.retired) {
      return {
        throttle: 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
        slipstream: 0,
      };
    }

    const samples = this.track.samples;
    const total = samples.length;
    const curIdx = car.lastSampleIdx;
    const curSample = samples[curIdx];
    const pitMandatory =
      this.config.mode !== 'qualifying' &&
      this.config.mode !== 'test_drive' &&
      this.config.laps >= 3;
    const lapsRemaining = Math.max(0, this.config.laps - agent.lap);

    // Damage metrics matching player physics parity
    const fwAvg = (car.damage.frontWingLeft + car.damage.frontWingRight) * 0.5;
    const frontAeroDmg = 0.45 + 0.55 * (fwAvg / 100);
    const suspDmg = 0.72 + 0.28 * (car.damage.suspension / 100);
    const puDmg = 0.68 + 0.32 * (car.damage.powerUnit / 100);
    const isLimpMode =
      car.severeImpactCount >= 1 ||
      car.damage.powerUnit < 45 ||
      car.damage.suspension < 45 ||
      car.damage.floor < 45;

    // Proactive Dynamic Pit Strategy matching current wetness, imminent weather forecast, tire wear, damage & mandatory stops
    const onSlicks =
      car.tires.compound === 'soft' ||
      car.tires.compound === 'medium' ||
      car.tires.compound === 'hard';
    const onWetTires = car.tires.compound === 'inter' || car.tires.compound === 'wet';
    const nextPlanPhase =
      !this.isMultiplayer &&
      this.config.weatherPreset === 'dynamic' &&
      this.weatherPlanIdx + 1 < this.weatherPlan.length
        ? this.weatherPlan[this.weatherPlanIdx + 1].phase
        : null;
    const rainImminent =
      (nextPlanPhase === 'light_rain' || nextPlanPhase === 'heavy_rain') &&
      this.weatherTimer <= 18;
    const forecastClearWindow =
      (nextPlanPhase === null || nextPlanPhase === 'clear' || nextPlanPhase === 'overcast');

    const needInter = this.trackWetness >= 0.28 && this.trackWetness < 0.68;
    const needFullWet = this.trackWetness >= 0.68;

    const proactiveWetPit =
      onSlicks &&
      lapsRemaining >= 2 &&
      (this.trackWetness >= 0.26 || (rainImminent && this.trackWetness >= 0.14));
    const proactiveDryPit =
      onWetTires &&
      lapsRemaining >= 1 &&
      this.trackWetness < 0.16 &&
      forecastClearWindow &&
      !rainImminent;

    const wrongTireForWeather =
      proactiveWetPit ||
      proactiveDryPit ||
      (car.tires.compound === 'inter' && needFullWet && lapsRemaining >= 1) ||
      (car.tires.compound === 'wet' && needInter && lapsRemaining >= 2);
    const tireCliff = car.tires.wear >= 68 && lapsRemaining >= 1;
    const heavyDamage =
      (car.damage.frontWingLeft < 60 ||
        car.damage.frontWingRight < 60 ||
        car.damage.rearWing < 60 ||
        car.damage.floor < 65 ||
        car.damage.suspension < 65 ||
        car.damage.powerUnit < 65 ||
        car.severeImpactCount >= 1) &&
      lapsRemaining >= 1;
    const mandatoryStopReady =
      pitMandatory && agent.pitStops === 0 && agent.lap >= agent.aiPitTargetLap && !rainImminent;

    const canEmergencyPit = agent.lap >= 2 || (agent.lap >= 1 && this.raceElapsed > 18);
    const shouldPit =
      this.config.mode !== 'qualifying' &&
      this.config.mode !== 'test_drive' &&
      ((canEmergencyPit && (wrongTireForWeather || heavyDamage)) ||
        (agent.lap >= 2 && (tireCliff || mandatoryStopReady)));

    const pitProg = curSample.inPitZone ? this.getPitZoneProgress(curSample.t) : 0;

    if (
      agent.pitStage === 'none' &&
      shouldPit &&
      curSample.inPitZone &&
      pitProg < 0.28 &&
      Math.abs(curSample.pitOffset) > 1.2
    ) {
      agent.pitStage = 'entry';
      agent.pitting = true;
      if (this.aiPitRadioCooldown <= 0 && (wrongTireForWeather || tireCliff)) {
        this.aiPitRadioCooldown = 12;
        this.pushRadio(
          'engineer',
          'RACE ENGINEER',
          wrongTireForWeather
            ? `${agent.name} boxing for weather tires!`
            : `${agent.name} pitting early on worn rubber.`
        );
      }
    }

    // Handle AI pit-lane traversal & constructor box service
    if (agent.pitStage === 'box') {
      car.velocity.multiplyScalar(0.8);
      car.rpm = IDLE_RPM_HOVER(this.raceElapsed);
      const aiTeamBox = this.track.pitBoxes[agent.team.id];
      if (aiTeamBox) {
        car.position.x = THREE.MathUtils.damp(car.position.x, aiTeamBox.pos.x, 8.5, dt);
        car.position.z = THREE.MathUtils.damp(car.position.z, aiTeamBox.pos.z, 8.5, dt);
        const hDiff = wrapAngleRad(aiTeamBox.heading - car.heading);
        car.heading += hDiff * Math.min(1, dt * 8.5);
      }
      agent.pitBoxTimer -= dt;
      const aiProg = 1 - agent.pitBoxTimer / Math.max(0.1, agent.pitTotalBoxDuration);
      if (aiProg >= 0.6 && !agent.pitMountedInBox) {
        agent.pitMountedInBox = true;
        car.tires.compound = agent.pitTargetCompound;
        car.tires.wear = 0;
        car.tires.temp = TIRE_COMPOUND_SPECS[agent.pitTargetCompound].optimalTemp - 18;
        agent.rig.setTireCompound(agent.pitTargetCompound);
      }
      if (agent.pitBoxTimer <= 0) {
        car.damage.frontWingLeft = 100;
        car.damage.frontWingRight = 100;
        car.damage.rearWing = 100;
        car.damage.floor = 100;
        car.damage.suspension = 100;
        car.damage.powerUnit = 100;
        car.severeImpactCount = 0;
        agent.pitStops += 1;
        agent.pitStage = 'exit';
      }
      return {
        throttle: 0,
        brake: 1,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
        slipstream: 0,
      };
    }

    if (agent.pitStage === 'entry' || agent.pitStage === 'exit') {
      if (!curSample.inPitZone) {
        agent.pitStage = 'none';
        agent.pitting = false;
      } else {
        const myBoxIdx = this.getTeamBoxIndex(agent.team.id);
        const distToBox = this.wrappedSampleDist(curIdx, myBoxIdx);
        const signedToBox = this.signedSampleDelta(curIdx, myBoxIdx);
        const sameTeamBusy = agent.pitStage === 'entry' && this.isSameTeamBayBusy(agent);
        const pitSide = Math.sign(curSample.pitOffset) || CIRCUITS[this.config.circuitId].pitLaneRange.side;
        const lookAhead = distToBox <= 8 ? 3 : 5;
        const lookIdx = (curIdx + lookAhead) % total;
        const lookSample = samples[lookIdx];
        const targetLat = this.computePitTargetLateralOffset(
          lookIdx,
          myBoxIdx,
          agent.pitStage,
          pitSide,
          sameTeamBusy
        );
        this.track.getPitLanePoint(lookSample, targetLat, _v2);
        _v1.subVectors(_v2, car.position);
        const targetHeading = Math.atan2(-_v1.x, -_v1.z);
        const angleDiff = wrapAngleRad(targetHeading - car.heading);
        const steer = THREE.MathUtils.clamp(-angleDiff * 2.5, -1, 1);
        agent.aiSteer = THREE.MathUtils.damp(agent.aiSteer, steer, 12, dt);

        if (agent.pitStage === 'entry' && distToBox <= 2.4 && !sameTeamBusy) {
          const needsRepair =
            car.damage.frontWingLeft < 95 ||
            car.damage.frontWingRight < 95 ||
            car.damage.rearWing < 95 ||
            car.damage.floor < 95 ||
            car.damage.suspension < 95 ||
            car.damage.powerUnit < 95 ||
            car.severeImpactCount >= 1;
          const nextComp = this.getRecommendedCompound(lapsRemaining);
          agent.pitStage = 'box';
          agent.pitInitialCompound = car.tires.compound;
          agent.pitTargetCompound = nextComp;
          agent.pitMountedInBox = false;
          // Match pit repair timing with the player (4.4s with repairs, 2.35s tire stop)
          agent.pitTotalBoxDuration = needsRepair ? 4.4 : 2.35;
          agent.pitBoxTimer = agent.pitTotalBoxDuration;
        } else if (
          agent.pitStage === 'entry' &&
          !sameTeamBusy &&
          (signedToBox < -3 || pitProg > 0.78)
        ) {
          agent.pitStage = 'exit';
        }

        const inSepPit = car.inPitLane || Math.abs(curSample.pitOffset) >= 3.2;
        let targetKmh = !inSepPit ? 112 : 78;
        if (agent.pitStage === 'entry' && inSepPit) {
          if (sameTeamBusy && signedToBox > 0 && signedToBox <= 11.5) {
            targetKmh =
              signedToBox <= 5.5
                ? 0
                : THREE.MathUtils.lerp(0, 78, THREE.MathUtils.clamp((signedToBox - 5.5) / 6.0, 0, 1));
          } else if (distToBox <= 18) {
            targetKmh = THREE.MathUtils.lerp(
              18,
              78,
              THREE.MathUtils.clamp((distToBox - 2.4) / 15.6, 0, 1)
            );
          }
        } else if (agent.pitStage === 'exit' && pitProg > 0.8) {
          targetKmh = 132;
        }
        const queueCap = this.getPitQueueSpeedCap(
          agent,
          curSample.tangent.x,
          curSample.tangent.z,
          curSample.right.x,
          curSample.right.z
        );
        targetKmh = Math.min(targetKmh, queueCap);

        const speedKmh = car.velocity.length() * 3.6;
        const speedErr = targetKmh - speedKmh;
        return {
          throttle: speedErr > 2 ? THREE.MathUtils.clamp(speedErr * 0.032 + 0.14, 0.12, 0.78) : 0,
          brake: speedErr < -3 ? THREE.MathUtils.clamp(-speedErr * 0.045, 0.14, 0.92) : 0,
          steer: agent.aiSteer,
          shiftUp: false,
          shiftDown: false,
          drsToggle: false,
          ersHold: false,
          slipstream: 0,
        };
      }
    }

    const speedMs = car.velocity.length();
    const myTrackLat = _v1.subVectors(car.position, curSample.point).dot(curSample.right);

    // Grid launch stabilization: hold staggered slot straight while avoiding slow launchers safely
    if (this.raceElapsed < 1.65 && this.config.mode !== 'qualifying') {
      let launchBlockedDist = 99;
      let launchBlockingSpeed = 999;
      for (const other of this.racers) {
        if (other === agent || other.car.inPitLane) continue;
        _v1.subVectors(other.car.position, car.position);
        const fwd = _v1.dot(curSample.tangent);
        const lat = Math.abs(_v1.dot(curSample.right));
        if (fwd > 0.4 && fwd < 18 && lat < 2.55 && fwd < launchBlockedDist) {
          launchBlockedDist = fwd;
          launchBlockingSpeed = Math.max(0, other.car.velocity.dot(curSample.tangent));
        }
      }

      const launchSample = samples[(curIdx + 4) % total];
      agent.aiLaneOffset = agent.gridSlotOffset;
      _v2.copy(launchSample.point).addScaledVector(launchSample.right, agent.gridSlotOffset);
      _v1.subVectors(_v2, car.position);
      const launchHeading = Math.atan2(-_v1.x, -_v1.z);
      const launchDiff = wrapAngleRad(launchHeading - car.heading);

      const rawLaunchSteer = THREE.MathUtils.clamp(-launchDiff * 1.4, -0.35, 0.35);
      agent.aiSteer = THREE.MathUtils.damp(agent.aiSteer, rawLaunchSteer, 11, dt);
      const closingLaunch = speedMs > launchBlockingSpeed + 0.6;
      const blockedSlow = launchBlockedDist < 10.5 && closingLaunch;
      return {
        throttle: blockedSlow ? 0.12 : 0.96,
        brake: launchBlockedDist < 8.5 && speedMs > launchBlockingSpeed + 1.2 ? 0.72 : 0,
        steer: agent.aiSteer,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: !blockedSlow && this.raceElapsed > 0.95 && car.ersBattery > 50,
        slipstream: 0,
      };
    }

    // Apex Racing Line + Traffic Avoidance + Slipstream + Clean Overtake + Defense
    // Smooth meter-based lookahead (consistent across short Monaco & long Spa circuits)
    const sampleDist = this.track.totalLength / total;
    const lookDistMeters = THREE.MathUtils.lerp(
      11.5,
      34.0,
      THREE.MathUtils.clamp(speedMs / 82, 0, 1)
    );
    const lookSamples = THREE.MathUtils.clamp(lookDistMeters / sampleDist, 2, 16);
    const lookBase = Math.floor(lookSamples);
    const lookFrac = lookSamples - lookBase;
    const steerSampleA = samples[(curIdx + lookBase) % total];
    const steerSampleB = samples[(curIdx + lookBase + 1) % total];
    const blendedRacingLine = THREE.MathUtils.lerp(
      steerSampleA.racingLineOffset,
      steerSampleB.racingLineOffset,
      lookFrac
    );
    const maxSafeEdge = Math.max(
      2.6,
      Math.min(curSample.halfWidth, steerSampleA.halfWidth) - 1.5
    );
    let desiredLane = THREE.MathUtils.clamp(blendedRacingLine, -maxSafeEdge, maxSafeEdge);

    // If heavily limping with damage, drift off the main racing line to yield safely
    if (isLimpMode) {
      const yieldSide = myTrackLat >= 0 ? 1 : -1;
      desiredLane = THREE.MathUtils.clamp(
        yieldSide * (maxSafeEdge - 0.6),
        -maxSafeEdge,
        maxSafeEdge
      );
    }

    const scanAheadDist = THREE.MathUtils.clamp(34 + speedMs * 0.58, 36, 78);
    let battling = false;
    let sideBySide = false;
    let closestAheadDist = scanAheadDist;
    let aheadAgent: RacerAgent | null = null;
    let aheadLat = 0;

    let closestBlockDist = scanAheadDist;
    let blockingAgent: RacerAgent | null = null;
    let blockingLat = 0;

    _nearbyCars.length = 0;

    for (const other of this.racers) {
      if (other === agent || other.car.inPitLane) continue;
      _v1.subVectors(other.car.position, car.position);
      const fwdDist = _v1.dot(curSample.tangent);
      const relLat = _v1.dot(curSample.right);
      const otherTrackLat = myTrackLat + relLat;
      const otherLatVel = other.car.velocity.dot(curSample.right);
      const projOtherLat = otherTrackLat + THREE.MathUtils.clamp(otherLatVel * 0.35, -1.8, 1.8);

      if (fwdDist > -7.5 && fwdDist < scanAheadDist) {
        _nearbyCars.push({ fwd: fwdDist, lat: relLat, trackLat: otherTrackLat, agent: other });
      }

      if (fwdDist > 0.4 && fwdDist < closestAheadDist && Math.abs(relLat) < 4.2) {
        closestAheadDist = fwdDist;
        aheadAgent = other;
        aheadLat = otherTrackLat;
      }

      // Dynamic forward traffic corridor (including predicted lateral drift) prevents rear-ending!
      const inCurrentPath = Math.abs(relLat) < 2.85;
      const inProjectedPath = Math.abs(projOtherLat - myTrackLat) < 2.75;
      const inTargetPath = Math.abs(otherTrackLat - agent.aiLaneOffset) < 2.65;
      if (fwdDist > 0.2 && fwdDist < closestBlockDist && (inCurrentPath || inProjectedPath || inTargetPath)) {
        closestBlockDist = fwdDist;
        blockingAgent = other;
        blockingLat = otherTrackLat;
      }

      // Maintain generous clean door-to-door racing room & respect occupied corner apexes
      if (Math.abs(fwdDist) < 6.8 && Math.abs(relLat) < 3.85) {
        const rightCandidate = otherTrackLat + 3.45;
        const leftCandidate = otherTrackLat - 3.45;
        const rightValid = rightCandidate <= maxSafeEdge;
        const leftValid = leftCandidate >= -maxSafeEdge;
        let safeSide = agent.aiLaneOffset;

        if (relLat >= 0 && leftValid) {
          safeSide = leftCandidate;
        } else if (relLat < 0 && rightValid) {
          safeSide = rightCandidate;
        } else if (leftValid) {
          safeSide = leftCandidate;
        } else if (rightValid) {
          safeSide = rightCandidate;
        } else {
          // Track edge pinched on the preferred side: yield toward whichever edge gives greater separation
          const sepLeft = Math.abs(-maxSafeEdge - otherTrackLat);
          const sepRight = Math.abs(maxSafeEdge - otherTrackLat);
          safeSide = sepRight >= sepLeft ? maxSafeEdge : -maxSafeEdge;
        }

        desiredLane = THREE.MathUtils.clamp(safeSide, -maxSafeEdge, maxSafeEdge);
        battling = true;
        sideBySide = true;
      }
    }

    // Attacking & Overtake Planning: pull out cleanly WELL before entering rear-end braking range
    if (aheadAgent && !sideBySide && !isLimpMode) {
      const otherSpeed = Math.max(0, aheadAgent.car.velocity.dot(curSample.tangent));
      const closingSpeed = speedMs - otherSpeed;
      const canPassHere =
        aheadAgent.car.retired ||
        (curSample.curvature < 0.08 &&
          curSample.halfWidth >= 5.6 &&
          steerSampleA.halfWidth >= 5.6);
      if (
        canPassHere &&
        (aheadAgent.car.retired || (closestAheadDist < 30 && closingSpeed > -1.0))
      ) {
        const rightCandidate = THREE.MathUtils.clamp(aheadLat + 3.45, -maxSafeEdge, maxSafeEdge);
        const leftCandidate = THREE.MathUtils.clamp(aheadLat - 3.45, -maxSafeEdge, maxSafeEdge);
        const rightGap = Math.abs(rightCandidate - aheadLat);
        const leftGap = Math.abs(leftCandidate - aheadLat);

        const rightOpen = rightGap >= 2.8 && !isNearbyLaneBlocked(rightCandidate, aheadAgent);
        const leftOpen = leftGap >= 2.8 && !isNearbyLaneBlocked(leftCandidate, aheadAgent);

        if (rightOpen || leftOpen) {
          desiredLane =
            rightOpen && (!leftOpen || maxSafeEdge - aheadLat >= aheadLat + maxSafeEdge)
              ? rightCandidate
              : leftCandidate;
          battling = true;
        }
      } else if (
        closestAheadDist >= 22 &&
        closestAheadDist < 38 &&
        closingSpeed < 4.5 &&
        curSample.curvature < 0.045 &&
        !blockingAgent
      ) {
        // Tuck into aerodynamic slipstream tow safely OUTSIDE braking range
        desiredLane = THREE.MathUtils.clamp(aheadLat, -maxSafeEdge, maxSafeEdge);
        battling = true;
      }
    }

    // Defensive logic: fair straight-line positioning only when attacker is clearly behind
    if (
      !battling &&
      !isLimpMode &&
      curSample.curvature < 0.04 &&
      this.playerAgent &&
      !this.playerAgent.car.retired &&
      !this.playerAgent.car.inPitLane
    ) {
      _v1.subVectors(this.playerAgent.car.position, car.position);
      const pFwdDist = _v1.dot(curSample.tangent);
      const pRelLat = _v1.dot(curSample.right);
      const pSpeed = this.playerAgent.car.velocity.length();
      const closingFast = pSpeed - speedMs > 6.5;
      if (
        pFwdDist < -12 &&
        pFwdDist > -24 &&
        !closingFast &&
        pSpeed > speedMs - 1.5 &&
        Math.abs(pRelLat) < 6.5
      ) {
        const nextTurn = samples[(curIdx + 14) % total];
        const insideSign =
          Math.abs(nextTurn.signedCurvature) > 0.025
            ? Math.sign(nextTurn.signedCurvature)
            : pRelLat >= 0
              ? 1
              : -1;
        desiredLane = THREE.MathUtils.clamp(
          insideSign * (maxSafeEdge - 0.95),
          -maxSafeEdge,
          maxSafeEdge
        );
        battling = true;
      }
    }

    agent.aiLaneOffset = THREE.MathUtils.damp(agent.aiLaneOffset, desiredLane, sideBySide ? 7.2 : 5.2, dt);

    // Interpolate lookahead point and lateral normal smoothly to match human steering continuity
    _v2.lerpVectors(steerSampleA.point, steerSampleB.point, lookFrac);
    _v3.lerpVectors(steerSampleA.right, steerSampleB.right, lookFrac).normalize();
    _v2.addScaledVector(_v3, agent.aiLaneOffset);
    _v1.subVectors(_v2, car.position);
    const targetHeading = Math.atan2(-_v1.x, -_v1.z);

    const angleDiff = wrapAngleRad(targetHeading - car.heading);

    const rawSteer = THREE.MathUtils.clamp(-angleDiff * 1.9, -1, 1);
    // Match player keyboard rack damping (11/s) so AI front wheels turn with human physical weight
    agent.aiSteer = THREE.MathUtils.damp(agent.aiSteer, rawSteer, 11, dt);

    // Distance-integrated braking & damage-matched corner limit solver
    const aiTireMetrics = computeTireWeatherGripMetrics(
      car.tires.compound,
      car.tires.wear,
      car.tires.temp,
      this.trackWetness,
      speedMs * 3.6
    );
    const slickStandingWater = onSlicks
      ? THREE.MathUtils.clamp((this.trackWetness - 0.22) / 0.78, 0, 1)
      : 0;
    const brakeDecelCap =
      26.8 *
      aiTireMetrics.effectiveCompoundGrip *
      aiTireMetrics.wearPenalty *
      aiTireMetrics.tempPenalty *
      (1 - this.trackWetness * 0.18) *
      (1 - slickStandingWater * 0.3) *
      Math.min(frontAeroDmg, suspDmg);

    let targetSpeedMs = this.computeAiCornerLimitMs(
      agent,
      curSample.curvature,
      sampleDist,
      curSample.bankAngle
    );
    for (let k = 1; k <= 44; k++) {
      const sAhead = samples[(curIdx + k) % total];
      const vLimitK = this.computeAiCornerLimitMs(
        agent,
        sAhead.curvature,
        sampleDist,
        sAhead.bankAngle
      );
      const distAhead = k * sampleDist;
      const vSafeEntry = Math.sqrt(vLimitK * vLimitK + 2 * brakeDecelCap * distAhead);
      if (vSafeEntry < targetSpeedMs) {
        targetSpeedMs = vSafeEntry;
      }
    }

    // Car-length safe follow gap & decisive closing-speed braking so AI never rams from behind
    let trafficBlocked = false;
    let emergencyBrake = false;
    if (blockingAgent) {
      const lateralClear = Math.abs(blockingLat - myTrackLat) >= 2.95;
      if (!lateralClear || curSample.curvature >= 0.065) {
        const otherSpeed = Math.max(0, blockingAgent.car.velocity.dot(curSample.tangent));
        const closingSpeed = Math.max(0, speedMs - otherSpeed);
        const safeGap = 8.4 + THREE.MathUtils.clamp(speedMs / 75, 0, 1) * 7.8;
        const effectiveDist = Math.max(0, closestBlockDist - safeGap);
        const followBrakeDecel = Math.max(14, brakeDecelCap * 0.96);
        const safeFollowSpeed =
          closestBlockDist < safeGap
            ? Math.max(0, otherSpeed - (safeGap - closestBlockDist) * 3.2)
            : Math.sqrt(otherSpeed * otherSpeed + 2 * followBrakeDecel * effectiveDist);

        if (safeFollowSpeed < targetSpeedMs) {
          targetSpeedMs = safeFollowSpeed;
        }
        if (closestBlockDist < safeGap + 8.5 && closingSpeed > 0.4) {
          trafficBlocked = true;
        }
        if (closestBlockDist < safeGap + 2.5 && closingSpeed > 0.8) {
          emergencyBrake = true;
        }
      }
    }

    if (isLimpMode) {
      targetSpeedMs = Math.min(targetSpeedMs, 64 * puDmg);
    }

    let throttle = 0;
    let brake = 0;
    if (emergencyBrake) {
      throttle = 0;
      brake = THREE.MathUtils.clamp(0.45 + (speedMs - targetSpeedMs) * 0.42, 0.45, 1.0);
    } else if (speedMs < targetSpeedMs - 0.8) {
      throttle = trafficBlocked
        ? THREE.MathUtils.clamp((targetSpeedMs - speedMs) * 0.16 + 0.35, 0.2, 0.72)
        : THREE.MathUtils.clamp((targetSpeedMs - speedMs) * 0.22 + 0.72, 0.5, 1.0);
    } else if (speedMs > targetSpeedMs + 1.0) {
      const brakeGain = trafficBlocked ? 0.42 : 0.18;
      brake = THREE.MathUtils.clamp((speedMs - targetSpeedMs) * brakeGain, 0.18, 1.0);
    } else {
      throttle = trafficBlocked ? 0.1 : 0.72;
    }

    if (isLimpMode) {
      throttle = Math.min(throttle, 0.72);
    }

    // Traction-aware corner exit modulation so AI obeys the same rear-grip limits as the player
    const steerDemand = Math.abs(agent.aiSteer);
    if (steerDemand > 0.35 && speedMs < 46) {
      const tractionScale =
        1 - (steerDemand - 0.35) * (0.28 + this.trackWetness * 0.25 + (1 - car.damage.rearWing / 100) * 0.2);
      throttle *= THREE.MathUtils.clamp(tractionScale, 0.58, 1.0);
    }

    const slipstream = this.computeSlipstreamFactor(agent);
    const straightExit = curSample.curvature < 0.045;
    const ersHold =
      !trafficBlocked &&
      !isLimpMode &&
      throttle > 0.88 &&
      speedMs > 30 &&
      ((sideBySide && car.ersBattery > 22) || (straightExit && car.ersBattery > 48));

    return {
      throttle,
      brake,
      steer: agent.aiSteer,
      shiftUp: false,
      shiftDown: false,
      drsToggle: !trafficBlocked && car.drsAvailable && !car.drsActive && throttle > 0.85,
      ersHold,
      slipstream,
    };
  }

  private resolveCarCollisions() {
    if ((!this.isMultiplayer && this.racePhase === 'finished') || (this.isMultiplayer && this.mpFinishedAll)) {
      return;
    }

    if (this.isMultiplayer) {
      // Soft non-damaging core overlap guard — yields during server collision grace window so
      // delayed ghost positions never cause ping-pong bouncing while racing wheel-to-wheel
      if (this.mpCollisionGraceTimer > 0) return;
      const p = this.playerAgent;
      if (!p || p.car.inPitLane || this.pitGuidedStage !== 'none' || p.finished) return;
      for (const other of this.racers) {
        if (other === p || other.car.inPitLane || other.pitStage !== 'none' || other.finished) continue;
        _v1.subVectors(other.car.position, p.car.position);
        _v1.y = 0;
        const dist = _v1.length();
        const minDist = 2.18;
        if (dist > 0.01 && dist < minDist) {
          _v1.divideScalar(dist);
          const overlap = Math.min(0.65, minDist - dist);
          const push = Math.min(0.12, overlap * 0.18);
          p.car.position.addScaledVector(_v1, -push);
        }
      }
      return;
    }

    for (let i = 0; i < this.racers.length; i++) {
      for (let j = i + 1; j < this.racers.length; j++) {
        const ra = this.racers[i];
        const rb = this.racers[j];
        const a = ra.car;
        const b = rb.car;
        const aProtectedPit =
          a.inPitLane || (ra.isPlayer ? this.pitGuidedStage !== 'none' : ra.pitStage !== 'none');
        const bProtectedPit =
          b.inPitLane || (rb.isPlayer ? this.pitGuidedStage !== 'none' : rb.pitStage !== 'none');
        if (aProtectedPit || bProtectedPit || ra.finished || rb.finished) continue;
        _v1.subVectors(b.position, a.position);
        _v1.y = 0;
        const dist = _v1.length();
        const minDist = 2.55;
        if (dist > 0.01 && dist < minDist) {
          _v1.divideScalar(dist);
          const overlap = minDist - dist;
          const totalMass = a.massKg + b.massKg;
          const shareA = b.massKg / totalMass;
          const shareB = a.massKg / totalMass;
          a.position.addScaledVector(_v1, -overlap * shareA);
          b.position.addScaledVector(_v1, overlap * shareB);

          _v2.subVectors(b.velocity, a.velocity);
          const relVn = _v2.dot(_v1);
          if (relVn < 0) {
            // Mass-weighted F1 chassis impulse (firm carbon-fiber restitution e = 0.32, not bouncy)
            const invMassSum = 1 / a.massKg + 1 / b.massKg;
            const restitution = 0.32;
            const jNormal = (-(1 + restitution) * relVn) / invMassSum;

            a.velocity.addScaledVector(_v1, -jNormal / a.massKg);
            b.velocity.addScaledVector(_v1, jNormal / b.massKg);

            // Tangential wheel-rub friction along collision plane
            _v3.set(-_v1.z, 0, _v1.x);
            const relVt = _v2.dot(_v3);
            const jTang = THREE.MathUtils.clamp(-relVt / invMassSum, -jNormal * 0.24, jNormal * 0.24);
            a.velocity.addScaledVector(_v3, -jTang / a.massKg);
            b.velocity.addScaledVector(_v3, jTang / b.massKg);

            // Directional frame vectors for rotational yaw torque, suspension jolt, & crash damage
            const fwdAx = -Math.sin(a.heading);
            const fwdAz = -Math.cos(a.heading);
            const rightAx = Math.cos(a.heading);
            const rightAz = -Math.sin(a.heading);
            // Normal pointing INTO car A is -_v1
            const localFrontA = -_v1.x * fwdAx - _v1.z * fwdAz;
            const localSideA = -_v1.x * rightAx - _v1.z * rightAz;

            const fwdBx = -Math.sin(b.heading);
            const fwdBz = -Math.cos(b.heading);
            const rightBx = Math.cos(b.heading);
            const rightBz = -Math.sin(b.heading);
            // Normal pointing INTO car B is +_v1
            const localFrontB = _v1.x * fwdBx + _v1.z * fwdBz;
            const localSideB = _v1.x * rightBx + _v1.z * rightBz;

            // Off-center yaw torque (r x J / Iz, where Iz ~ mass * 1.45 kg*m^2) + suspension weight kick
            const jVecX = _v1.x * jNormal + _v3.x * jTang;
            const jVecZ = _v1.z * jNormal + _v3.z * jTang;

            const rAx = -localFrontA * 2.05 * fwdAx - localSideA * 0.9 * rightAx;
            const rAz = -localFrontA * 2.05 * fwdAz - localSideA * 0.9 * rightAz;
            const torqueImpulseA = rAz * -jVecX - rAx * -jVecZ;
            const izA = a.massKg * 1.45;
            a.angularVel = THREE.MathUtils.clamp(
              a.angularVel + torqueImpulseA / izA,
              -2.2,
              2.2
            );
            a.suspensionRoll = THREE.MathUtils.clamp(
              a.suspensionRoll + localSideA * (jNormal / a.massKg) * 0.004,
              -0.08,
              0.08
            );

            const rBx = -localFrontB * 2.05 * fwdBx - localSideB * 0.9 * rightBx;
            const rBz = -localFrontB * 2.05 * fwdBz - localSideB * 0.9 * rightBz;
            const torqueImpulseB = rBz * jVecX - rBx * jVecZ;
            const izB = b.massKg * 1.45;
            b.angularVel = THREE.MathUtils.clamp(
              b.angularVel + torqueImpulseB / izB,
              -2.2,
              2.2
            );
            b.suspensionRoll = THREE.MathUtils.clamp(
              b.suspensionRoll + localSideB * (jNormal / b.massKg) * 0.004,
              -0.08,
              0.08
            );

            const impactMag = Math.abs(relVn);
            if (impactMag > 2.8) {
              if (impactMag > 6.2) {
                // Apply identical directional crash damage to BOTH cars (AI can still DNF in Friends Non-DNF mode)
                const aRetired = applyCollisionDamage(
                  a,
                  impactMag,
                  localFrontA,
                  localSideA,
                  ra.isPlayer ? this.playerDnfDisabled : false
                );
                const bRetired = applyCollisionDamage(
                  b,
                  impactMag,
                  localFrontB,
                  localSideB,
                  rb.isPlayer ? this.playerDnfDisabled : false
                );

                if (aRetired) {
                  if (ra.isPlayer) this.handlePlayerRetirement(a.dnfReason);
                  else this.handleAiRetirement(ra);
                }
                if (bRetired) {
                  if (rb.isPlayer) this.handlePlayerRetirement(b.dnfReason);
                  else this.handleAiRetirement(rb);
                }
              }

              // Grant forced-off track limits grace window on any meaningful AI wheel-to-wheel contact
              if (
                impactMag > 3.6 &&
                (ra.isPlayer || rb.isPlayer) &&
                this.racePhase === 'racing'
              ) {
                this.forcedOffGraceTimer = Math.max(this.forcedOffGraceTimer, 4.0);
              }

              // Symmetric FIA Stewards Collision Fault Evaluation (vector lateral convergence + true rear-end check)
              if (
                impactMag > 4.6 &&
                (ra.isPlayer || rb.isPlayer) &&
                this.racePhase === 'racing' &&
                this.raceElapsed > 2.5 &&
                this.config.mode !== 'test_drive'
              ) {
                const pairKey = ra.id < rb.id ? `${ra.id}_${rb.id}` : `${rb.id}_${ra.id}`;
                const lastEval = this.stewardPairCooldowns.get(pairKey) ?? -99;
                if (this.raceElapsed - lastEval > 3.8) {
                  this.stewardPairCooldowns.set(pairKey, this.raceElapsed);
                  const playerSide = ra.isPlayer ? ra : rb;
                  const aiSide = ra.isPlayer ? rb : ra;
                  const pLocalFront = ra.isPlayer ? localFrontA : localFrontB;
                  const aiLocalFront = ra.isPlayer ? localFrontB : localFrontA;
                  const pSpd = playerSide.car.velocity.length();
                  const aiSpd = aiSide.car.velocity.length();

                  const trackSample = this.track.samples[playerSide.car.lastSampleIdx] ?? this.track.samples[0];
                  const tRight = trackSample.right;
                  const latToAi =
                    (aiSide.car.position.x - playerSide.car.position.x) * tRight.x +
                    (aiSide.car.position.z - playerSide.car.position.z) * tRight.z;
                  const latSign = latToAi >= 0 ? 1 : -1;

                  const pLatVel =
                    playerSide.car.velocity.x * tRight.x + playerSide.car.velocity.z * tRight.z;
                  const aiLatVel =
                    aiSide.car.velocity.x * tRight.x + aiSide.car.velocity.z * tRight.z;

                  // Positive = moving laterally INTO the other car's line
                  const pMoveTowardAi = pLatVel * latSign;
                  const aiMoveTowardPlayer = -aiLatVel * latSign;

                  // True rear-end: clear nose-into-gearbox impact with meaningful closing speed while lead car holds line
                  const aiRearEndedPlayer =
                    aiLocalFront > 0.56 && pLocalFront < -0.22 && aiSpd > pSpd + 2.0;
                  const playerRearEndedAi =
                    pLocalFront > 0.64 &&
                    aiLocalFront < -0.25 &&
                    pSpd > aiSpd + 3.4 &&
                    aiMoveTowardPlayer < 2.0;

                  // Unsafe lateral chop / swerving into opponent's established lane
                  const aiChoppedPlayer =
                    aiMoveTowardPlayer > 2.0 && aiMoveTowardPlayer > pMoveTowardAi + 1.3;
                  const playerChoppedAi =
                    pMoveTowardAi > 3.8 &&
                    pMoveTowardAi > aiMoveTowardPlayer + 2.6 &&
                    Math.abs(pLocalFront) < 0.58;

                  if ((aiRearEndedPlayer || aiChoppedPlayer) && !playerRearEndedAi) {
                    const aiPenSec = impactMag >= 9.2 ? 10 : 5;
                    aiSide.stewardPenaltiesSec += aiPenSec;
                    this.pushStewardBanner(
                      'NO FURTHER ACTION',
                      `${aiSide.code} handed +${aiPenSec}s penalty for causing collision`,
                      0,
                      'cleared',
                      `${aiSide.code} +${aiPenSec}s for contact (NFA)`
                    );
                    this.recordHighlight(
                      `Contact by ${aiSide.code} (NFA)`,
                      this.raceElapsed,
                      'incident'
                    );
                    this.pushRadio(
                      'engineer',
                      'RACE ENGINEER',
                      `Stewards penalized ${aiSide.code} +${aiPenSec}s for hitting us. No penalty on our side.`
                    );
                  } else if (playerRearEndedAi && impactMag > 6.2) {
                    const penSec = impactMag >= 10.5 ? 10 : 5;
                    this.stewardPenaltySec += penSec;
                    this.penaltiesSec += penSec;
                    this.pushStewardBanner(
                      `+${penSec}s TIME PENALTY`,
                      `Rear-end collision with ${aiSide.code} (${aiSide.name})`,
                      penSec,
                      'penalty',
                      `+${penSec}s Rear-end w/ ${aiSide.code}`
                    );
                    this.recordHighlight(
                      `Contact w/ ${aiSide.code} (+${penSec}s)`,
                      this.raceElapsed,
                      'incident'
                    );
                    this.pushRadio(
                      'engineer',
                      'RACE ENGINEER',
                      `FIA Stewards gave us a +${penSec}s penalty for rear-ending ${aiSide.code}. Keep it clean!`
                    );
                  } else if (playerChoppedAi && impactMag > 6.8) {
                    this.stewardPenaltySec += 5;
                    this.penaltiesSec += 5;
                    this.pushStewardBanner(
                      '+5s TIME PENALTY',
                      `Causing a collision with ${aiSide.code} (${aiSide.name})`,
                      5,
                      'penalty',
                      `+5s Unsafe move w/ ${aiSide.code}`
                    );
                    this.recordHighlight(
                      `Contact w/ ${aiSide.code} (+5s)`,
                      this.raceElapsed,
                      'incident'
                    );
                    this.pushRadio(
                      'engineer',
                      'RACE ENGINEER',
                      `Stewards noted an unsafe lateral move on ${aiSide.code}: +5s penalty.`
                    );
                  } else if (impactMag > 5.8) {
                    this.pushStewardBanner(
                      'NO FURTHER ACTION',
                      `Wheel-to-wheel contact with ${aiSide.code} — Racing incident`,
                      0,
                      'cleared'
                    );
                  }
                }
              }

              _v3.copy(a.position).lerp(b.position, 0.5);
              this.emitSparks(_v3, a.heading, a.velocity, impactMag > 5.4 ? 10 : 5);
              if (impactMag > 4.2) {
                this.spawnDebris(_v3, impactMag > 6.2 ? 8 : 4);
              }
              if (ra.isPlayer || rb.isPlayer) {
                this.audio.playImpact(impactMag);
                const strong = THREE.MathUtils.clamp(impactMag / 14, 0.28, 1.0);
                this.inputManager.triggerHaptics(
                  this.assists,
                  strong,
                  Math.min(1, strong * 1.15),
                  160,
                  true
                );
              }
            }
          }
        }
      }
    }
  }

  private handlePitLaneAutomation(dt: number, playerThrottle = 0): PhysicsInputs | null {
    const pCar = this.playerAgent.car;
    if (pCar.retired || this.racePhase === 'dnf') return null;
    const samples = this.track.samples;
    const total = samples.length;
    const curSample = samples[pCar.lastSampleIdx];
    const pitProg = curSample.inPitZone ? this.getPitZoneProgress(curSample.t) : 0;

    if (this.pitGuidedStage === 'none') {
      // Full autopilot engages smoothly on the pit entry ramp once Box This Lap is active
      if (this.pitRequested && curSample.inPitZone && pitProg < 0.36 && Math.abs(curSample.pitOffset) > 0.9) {
        this.pitGuidedStage = 'entry';
        this.playerAgent.pitting = true;
        this.pitEarlyHoldTimer = 0;
        this.pitElapsedTimer = 0;
        this.pitReadyElapsed = 0;
      } else {
        return null;
      }
    }

    if (this.pitGuidedStage === 'box') {
      pCar.velocity.multiplyScalar(0.8);
      pCar.rpm = IDLE_RPM_HOVER(this.raceElapsed);
      const pTeamBox = this.track.pitBoxes[this.playerAgent.team.id];
      if (pTeamBox) {
        pCar.position.x = THREE.MathUtils.damp(pCar.position.x, pTeamBox.pos.x, 8.5, dt);
        pCar.position.z = THREE.MathUtils.damp(pCar.position.z, pTeamBox.pos.z, 8.5, dt);
        const hDiff = wrapAngleRad(pTeamBox.heading - pCar.heading);
        pCar.heading += hDiff * Math.min(1, dt * 8.5);
      }
      this.racePhase = 'pitting';
      this.pitElapsedTimer += dt;
      this.pitServingTimer = Math.max(0, this.pitServingTimer - dt);
      const playerBoxProg = 1 - this.pitServingTimer / Math.max(0.1, this.pitTotalTime);
      if (playerBoxProg < 0.56) {
        this.playerAgent.pitTargetCompound = this.nextPitCompound;
      } else if (!this.playerAgent.pitMountedInBox) {
        this.mountPlayerPitTires();
      }
      if (this.pitServingTimer <= 0) {
        if (!this.playerAgent.pitMountedInBox) {
          this.mountPlayerPitTires();
        }
        if (this.repairInPit) {
          pCar.damage.frontWingLeft = 100;
          pCar.damage.frontWingRight = 100;
          pCar.damage.rearWing = 100;
          pCar.damage.floor = 100;
          pCar.damage.suspension = 100;
          pCar.damage.powerUnit = 100;
          pCar.severeImpactCount = 0;
          this.limpModeAlertSent = false;
          this.damageRadioSent = false;
        }
        this.pitGuidedStage = 'ready_release';
        this.pitReadyElapsed = 0;
        this.pitEarlyHoldTimer = 0;
        this.pitThrottleWasDownOnReady = playerThrottle > 0.35;
        this.pushRadio(
          'crew',
          `${this.playerAgent.team.shortName} PIT CREW`,
          'All four locked! Green light — hit Release, Space, or throttle!'
        );
      }
      return {
        throttle: 0,
        brake: 1,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
      };
    }

    if (this.pitGuidedStage === 'ready_release') {
      pCar.velocity.multiplyScalar(0.8);
      pCar.rpm = IDLE_RPM_HOVER(this.raceElapsed) + Math.min(2600, playerThrottle * 2400);
      this.racePhase = 'pitting';
      this.pitElapsedTimer += dt;
      this.pitReadyElapsed += dt;

      if (this.pitThrottleWasDownOnReady && playerThrottle < 0.18) {
        this.pitThrottleWasDownOnReady = false;
      }
      const freshThrottleRelease =
        this.pitReadyElapsed > 0.12 && !this.pitThrottleWasDownOnReady && playerThrottle > 0.45;
      if (freshThrottleRelease) {
        this.completePitRelease(false);
      } else if (this.pitReadyElapsed >= this.pitReleaseGraceSec) {
        this.completePitRelease(true);
      }
      return {
        throttle: 0,
        brake: 1,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
      };
    }

    if (!curSample.inPitZone) {
      this.pitGuidedStage = 'none';
      this.playerAgent.pitting = false;
      return null;
    }

    // Steer down the fast lane, smoothly turn into own offset team bay, and rejoin on exit
    const playerBoxIdx = this.getTeamBoxIndex(this.playerAgent.team.id);
    const distToBox = this.wrappedSampleDist(pCar.lastSampleIdx, playerBoxIdx);
    const signedToBox = this.signedSampleDelta(pCar.lastSampleIdx, playerBoxIdx);
    const sameTeamBusy = this.pitGuidedStage === 'entry' && this.isSameTeamBayBusy(this.playerAgent);
    const pitSide = Math.sign(curSample.pitOffset) || CIRCUITS[this.config.circuitId].pitLaneRange.side;
    const lookAhead = distToBox <= 8 ? 3 : 5;
    const lookIdx = (pCar.lastSampleIdx + lookAhead) % total;
    const lookSample = samples[lookIdx];
    const targetLat = this.computePitTargetLateralOffset(
      lookIdx,
      playerBoxIdx,
      this.pitGuidedStage,
      pitSide,
      sameTeamBusy
    );
    this.track.getPitLanePoint(lookSample, targetLat, _v2);
    _v1.subVectors(_v2, pCar.position);
    const targetHeading = Math.atan2(-_v1.x, -_v1.z);
    const angleDiff = wrapAngleRad(targetHeading - pCar.heading);
    const steer = THREE.MathUtils.clamp(-angleDiff * 2.8, -1, 1);

    if (this.pitGuidedStage === 'entry' && distToBox <= 2.4 && !sameTeamBusy) {
      this.pitGuidedStage = 'box';
      this.pitBoxHasDamage =
        pCar.damage.frontWingLeft < 95 ||
        pCar.damage.frontWingRight < 95 ||
        pCar.damage.rearWing < 95 ||
        pCar.damage.floor < 95 ||
        pCar.damage.suspension < 95 ||
        pCar.damage.powerUnit < 95 ||
        pCar.severeImpactCount >= 1;
      this.pitTotalTime = this.repairInPit && this.pitBoxHasDamage ? 4.4 : 2.35;
      this.pitServingTimer = this.pitTotalTime;
      this.pitElapsedTimer = 0;
      this.pitReadyElapsed = 0;
      this.pitEarlyHoldTimer = 0;
      this.pitWheelTargets = [
        0.64 + Math.random() * 0.08,
        0.70 + Math.random() * 0.08,
        0.67 + Math.random() * 0.08,
        0.74 + Math.random() * 0.09,
      ];
      this.playerAgent.pitInitialCompound = pCar.tires.compound;
      this.playerAgent.pitTargetCompound = this.nextPitCompound;
      this.playerAgent.pitMountedInBox = false;
      this.pushRadio(
        'crew',
        `${this.playerAgent.team.shortName} PIT CREW`,
        `In the ${this.playerAgent.team.shortName} box! Fitting ${TIRE_COMPOUND_SPECS[this.nextPitCompound].label} tires.`
      );
      return {
        throttle: 0,
        brake: 1,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
      };
    }

    if (this.pitGuidedStage === 'entry' && !sameTeamBusy && (signedToBox < -3 || pitProg > 0.78)) {
      this.pitGuidedStage = 'exit';
    }

    const inSepPit = pCar.inPitLane || Math.abs(curSample.pitOffset) >= 3.2;
    let targetKmh = !inSepPit ? 115 : 78;
    if (this.pitGuidedStage === 'entry' && inSepPit) {
      if (sameTeamBusy && signedToBox > 0 && signedToBox <= 11.5) {
        targetKmh =
          signedToBox <= 5.5
            ? 0
            : THREE.MathUtils.lerp(0, 78, THREE.MathUtils.clamp((signedToBox - 5.5) / 6.0, 0, 1));
      } else if (distToBox <= 18) {
        targetKmh = THREE.MathUtils.lerp(
          16,
          78,
          THREE.MathUtils.clamp((distToBox - 2.4) / 15.6, 0, 1)
        );
      }
    } else if (this.pitGuidedStage === 'exit' && pitProg > 0.8) {
      targetKmh = 135;
    }
    const queueCap = this.getPitQueueSpeedCap(
      this.playerAgent,
      curSample.tangent.x,
      curSample.tangent.z,
      curSample.right.x,
      curSample.right.z
    );
    targetKmh = Math.min(targetKmh, queueCap);

    const speedKmh = pCar.velocity.length() * 3.6;
    const speedErr = targetKmh - speedKmh;
    return {
      throttle: speedErr > 2 ? THREE.MathUtils.clamp(speedErr * 0.032 + 0.14, 0.12, 0.82) : 0,
      brake: speedErr < -3 ? THREE.MathUtils.clamp(-speedErr * 0.045, 0.15, 0.92) : 0,
      steer,
      shiftUp: false,
      shiftDown: false,
      drsToggle: false,
      ersHold: false,
    };
  }

  private recordSectorSplit(agent: RacerAgent, sectorIdx: 0 | 1 | 2) {
    const startT = agent.sectorStartTimes[sectorIdx];
    if (startT === null) return;
    const dur = this.raceElapsed - startT;
    if (dur <= 2.5) return;

    agent.sectorTimes[sectorIdx] = dur;
    const sessBest = this.sessionBestSectors[sectorIdx];
    const persBest = agent.bestSectorTimes[sectorIdx];

    let status: SectorStatus = 'yellow';
    if (sessBest === null || dur < sessBest) {
      const prevOwnerId = this.sessionBestSectorOwners[sectorIdx];
      if (prevOwnerId && prevOwnerId !== agent.id) {
        const prevOwner = this.racers.find((r) => r.id === prevOwnerId);
        if (prevOwner && prevOwner.sectorStates[sectorIdx] === 'purple') {
          prevOwner.sectorStates[sectorIdx] = 'green';
        }
      }
      this.sessionBestSectors[sectorIdx] = dur;
      this.sessionBestSectorOwners[sectorIdx] = agent.id;
      agent.bestSectorTimes[sectorIdx] = dur;
      status = 'purple';
      if (agent.isPlayer) {
        this.hadPurpleSector = true;
      }
    } else if (persBest === null || dur < persBest) {
      agent.bestSectorTimes[sectorIdx] = dur;
      status = 'green';
    }

    if (sectorIdx === 0) {
      agent.sectorStates = [status, 'none', 'none'];
    } else {
      agent.sectorStates[sectorIdx] = status;
    }
  }

  private updateSectorProgress(agent: RacerAgent, lapT: number) {
    if (agent.car.retired || this.racePhase === 'countdown') return;
    if (!agent.startedRaceLine) {
      if (this.isMultiplayer && !agent.isPlayer && agent.totalProgress >= 0 && agent.totalProgress < 0.5) {
        agent.startedRaceLine = true;
        agent.sectorStartTimes[0] = this.raceElapsed;
        agent.lastSectorIdx = 0;
      }
      return;
    }

    if (agent.sectorStartTimes[0] === null && agent.lastSectorIdx === 0) {
      agent.sectorStartTimes[0] = this.raceElapsed;
    }

    if (agent.lastSectorIdx === 0 && lapT >= 0.3333 && lapT < 0.6667) {
      this.recordSectorSplit(agent, 0);
      agent.sectorStartTimes[1] = this.raceElapsed;
      agent.lastSectorIdx = 1;
    } else if (agent.lastSectorIdx === 1 && lapT >= 0.6667) {
      this.recordSectorSplit(agent, 1);
      agent.sectorStartTimes[2] = this.raceElapsed;
      agent.lastSectorIdx = 2;
    } else if (agent.lastSectorIdx === 2 && lapT < 0.25) {
      this.recordSectorSplit(agent, 2);
      agent.sectorStartTimes[0] = this.raceElapsed;
      agent.lastSectorIdx = 0;
    }
  }

  private updateLapProgress(agent: RacerAgent) {
    if (this.isMultiplayer && !agent.isPlayer) {
      const mpT =
        agent.totalProgress >= 0
          ? agent.totalProgress - Math.floor(agent.totalProgress)
          : ((agent.totalProgress % 1) + 1) % 1;
      this.updateSectorProgress(agent, mpT);
      return;
    }
    if (agent.car.retired || agent.finished) return;
    const t = this.track.samples[agent.car.lastSampleIdx].t;
    const deltaT = t - agent.lastT;

    if (!agent.startedRaceLine) {
      if (deltaT < -0.5) {
        // First forward crossing of the start/finish line begins Lap 1 cleanly without bumping to Lap 2
        agent.startedRaceLine = true;
        agent.sectorStartTimes[0] = this.raceElapsed;
        agent.lastSectorIdx = 0;
        if (this.config.mode === 'qualifying') {
          agent.currentLapStartTime = this.raceElapsed;
        }
      }
      agent.lastT = t;
      agent.totalProgress = agent.startedRaceLine
        ? (agent.lap - 1) + t
        : t > 0.5
          ? t - 1
          : t;
      return;
    }

    if (deltaT < -0.5) {
      // Crossed Finish Line forward after completing a lap
      const lapProgress = agent.totalProgress - (agent.lap - 1);
      if (lapProgress > 0.4) {
        const lapTime = this.raceElapsed - agent.currentLapStartTime;
        if (lapTime > 12) {
          agent.lastLapTime = lapTime;
          if (agent.bestLapTime === null || lapTime < agent.bestLapTime) {
            agent.bestLapTime = lapTime;
          }
          if (this.fastestLapTime === null || lapTime < this.fastestLapTime) {
            this.fastestLapTime = lapTime;
            this.fastestLapDriverId = agent.id;
            this.fastestLapDriverCode = agent.code;
          }

          const currentPos = Math.max(
            1,
            this.getSortedRacers().findIndex((r) => r.id === agent.id) + 1
          );
          if (!agent.lapHistory.some((l) => l.lap === agent.lap)) {
            agent.lapHistory.push({
              lap: agent.lap,
              timeSec: lapTime,
              position: currentPos,
              compound: agent.car.tires.compound,
            });
          }

          if (agent.isPlayer && !this.playerLapAnalytics.some((l) => l.lap === agent.lap)) {
            const s1 = agent.sectorTimes[0];
            const s2 = agent.sectorTimes[1];
            const s3 =
              s1 !== null && s2 !== null ? Math.max(2.5, lapTime - s1 - s2) : agent.sectorTimes[2];
            this.playerLapAnalytics.push({
              lap: agent.lap,
              timeSec: lapTime,
              sector1: s1,
              sector2: s2,
              sector3: s3,
              position: currentPos,
              compound: agent.car.tires.compound,
              wearEnd: Number(agent.car.tires.wear.toFixed(1)),
              tempEnd: Math.round(agent.car.tires.temp),
              topSpeedKmh: Math.round(
                Math.max(this.playerCurrentLapTopSpeedKmh, agent.car.velocity.length() * 3.6)
              ),
              weatherPhase: this.weatherPhase,
            });
            this.playerCurrentLapTopSpeedKmh = 0;
          }
          if (agent.isPlayer && (agent.bestLapTime === lapTime || this.config.mode === 'qualifying')) {
            if (agent.bestLapTime === lapTime && this.raceElapsed > 15) {
              this.recordHighlight(
                `Personal Best ${lapTime.toFixed(2)}s`,
                Math.max(0, this.raceElapsed - 1.5),
                'fastest'
              );
            }
          }
        }
        agent.currentLapStartTime = this.raceElapsed;
        if (agent.lap >= this.config.laps && !agent.finished) {
          agent.finished = true;
          const pitMandatory =
            this.config.mode !== 'qualifying' &&
            this.config.mode !== 'test_drive' &&
            this.config.laps >= 3;
          let extraPen = agent.isPlayer ? 0 : agent.stewardPenaltiesSec;
          if (agent.isPlayer) {
            if (pitMandatory && agent.pitStops === 0) {
              this.pitPenaltySec = 20;
              this.penaltiesSec += 20;
            }
            extraPen = this.penaltiesSec;
            this.racePhase = 'finished';
          }
          agent.finishTime = this.raceElapsed + extraPen;

          if (agent.isPlayer && this.isMultiplayer) {
            // Pin finished car progress strictly above unfinished laps so local sorting stays locked too
            agent.totalProgress = Math.max(agent.totalProgress, this.config.laps + 0.001);
            this.mpWaitingForFinishers = !this.mpFinishedAll;
            this.sendMultiplayerTelemetryNow();
            if (!this.mpFinishedAll) {
              this.spectateTargetId = this.pickDefaultPostFinishSpectateTarget();
              this.camInitialized = false;
              this.broadcastSampleIdx = -999;
            } else {
              this.triggerPodiumCeremonyIfEarned();
            }
          } else if (agent.isPlayer) {
            if (this.config.mode !== 'qualifying' && this.config.mode !== 'test_drive') {
              this.triggerPodiumCeremonyIfEarned();
            }
          }
        } else {
          agent.lap += 1;
        }
      }
    } else if (deltaT > 0.5) {
      // Reversed backwards across start/finish line
      if (agent.lap > 1) {
        agent.lap -= 1;
      } else {
        agent.startedRaceLine = false;
      }
    }

    agent.lastT = t;
    agent.totalProgress = agent.finished
      ? Math.max(agent.totalProgress, this.config.laps + 0.001)
      : !agent.startedRaceLine
        ? t > 0.5
          ? t - 1
          : t
        : (agent.lap - 1) + t;
    this.updateSectorProgress(agent, t);
  }

  private computeCoolDownInputs(agent: RacerAgent, dt: number): PhysicsInputs {
    const car = agent.car;
    if (car.retired) {
      return {
        throttle: 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
      };
    }

    const samples = this.track.samples;
    const total = samples.length;
    const curIdx = car.lastSampleIdx;
    const curSample = samples[curIdx];
    const lookSample = samples[(curIdx + 9) % total];

    // Gentle celebratory straight-line tire weave for player car on victory/podium cool-down lap
    const weave =
      agent.isPlayer && curSample.curvature < 0.035
        ? Math.sin(this.podiumElapsed * 1.45) * 1.8
        : 0;
    const slotSide = ((this.racers.indexOf(agent) % 3) - 1) * 1.4;
    const targetOffset = THREE.MathUtils.clamp(
      slotSide + weave,
      -lookSample.halfWidth * 0.58,
      lookSample.halfWidth * 0.58
    );

    _v2.copy(lookSample.point).addScaledVector(lookSample.right, targetOffset);
    _v1.subVectors(_v2, car.position);
    const targetHeading = Math.atan2(-_v1.x, -_v1.z);
    const angleDiff = wrapAngleRad(targetHeading - car.heading);
    const steer = THREE.MathUtils.clamp(-angleDiff * 2.2, -0.95, 0.95);
    agent.aiSteer = THREE.MathUtils.damp(agent.aiSteer, steer, 10, dt);

    const speedMs = car.velocity.length();
    const cornerCruiseCap =
      curSample.curvature > 0.14 ? 19 : curSample.curvature > 0.06 ? 25 : 33; // ~68..119 km/h cool-down pace
    let throttle = 0;
    let brake = 0;
    if (speedMs < cornerCruiseCap - 1.2) {
      throttle = THREE.MathUtils.clamp((cornerCruiseCap - speedMs) * 0.14 + 0.25, 0.2, 0.65);
    } else if (speedMs > cornerCruiseCap + 2.5) {
      brake = THREE.MathUtils.clamp((speedMs - cornerCruiseCap) * 0.12, 0.08, 0.45);
    } else {
      throttle = 0.24;
    }

    car.drsActive = false;
    car.ersActive = false;

    return {
      throttle,
      brake,
      steer: agent.aiSteer,
      shiftUp: false,
      shiftDown: false,
      drsToggle: false,
      ersHold: false,
    };
  }

  private triggerPodiumCeremonyIfEarned() {
    const sorted = this.getSortedRacers();
    const playerPos = sorted.findIndex((r) => r.isPlayer) + 1;
    if (playerPos < 1 || playerPos > 3) return;

    this.podiumCeremonyMode = playerPos === 1 ? 'victory' : 'podium';
    this.podiumElapsed = 0;
    this.coolDownTracksideSampleIdx = -999;
    this.camInitialized = false;
    this.audio.playPodiumFanfare(playerPos === 1);
    this.pushRadio(
      'engineer',
      'RACE ENGINEER',
      playerPos === 1
        ? `Checkered flag P1! Unbelievable drive for ${this.playerAgent.team.name}! Bring it home on the cool-down lap.`
        : `P${playerPos} podium finish! Brilliant drive today — bring the car home cleanly.`
    );

    const winners: PodiumWinnerInfo[] = [0, 1, 2]
      .filter((i) => sorted[i])
      .map((i) => ({
        position: (i + 1) as 1 | 2 | 3,
        teamColor: sorted[i].team.primaryColor,
        accentColor: sorted[i].team.accentColor,
        isPlayer: sorted[i].isPlayer,
      }));

    this.podiumRig.activate(winners, this.playerAgent.car.position, 0);
  }

  private updateCamera(dt: number) {
    const spectatingOtherInMpFinish =
      this.isMultiplayer &&
      this.racePhase === 'finished' &&
      this.spectateTargetId !== null &&
      this.spectateTargetId !== this.playerAgent.id;

    if (this.podiumCeremonyMode !== 'none' && !spectatingOtherInMpFinish) {
      const pCar = this.playerAgent.car;
      const cycleOrder: Array<'helicopter' | 'trackside' | 'rolling'> = [
        'helicopter',
        'trackside',
        'rolling',
      ];
      const activeShot: 'helicopter' | 'trackside' | 'rolling' =
        this.coolDownShotMode === 'auto'
          ? cycleOrder[Math.floor(this.podiumElapsed / 6.5) % cycleOrder.length]
          : this.coolDownShotMode;
      const shotChanged = activeShot !== this.activeCoolDownShot;
      this.activeCoolDownShot = activeShot;
      if (shotChanged) {
        this.camInitialized = false;
        if (activeShot === 'trackside') {
          this.coolDownTracksideSampleIdx = -999;
        }
      }

      const sinH = Math.sin(pCar.heading);
      const cosH = Math.cos(pCar.heading);
      _v1.set(-sinH, 0, -cosH); // forward
      _v2.set(cosH, 0, -sinH); // right

      let targetFov = 50;
      let camLerpRate = 4.2;

      if (activeShot === 'helicopter') {
        const orbitAngle = this.podiumElapsed * 0.24;
        const radius = 18.5;
        const height = 13.0 + Math.sin(this.podiumElapsed * 0.35) * 1.6;
        _camPos.set(
          pCar.position.x + Math.sin(orbitAngle) * radius,
          pCar.position.y + height,
          pCar.position.z + Math.cos(orbitAngle) * radius
        );
        _camTarget.copy(pCar.position).addScaledVector(_v1, 2.2);
        _camTarget.y += 0.6;
        targetFov = 46;
        camLerpRate = 4.5;
      } else if (activeShot === 'trackside') {
        const total = this.track.samples.length;
        const fwdDelta =
          this.coolDownTracksideSampleIdx >= 0
            ? (this.coolDownTracksideSampleIdx - pCar.lastSampleIdx + total) % total
            : 999;
        // Snap camera ahead to next apex / straight when car drives > 18 samples past it
        if (this.coolDownTracksideSampleIdx < 0 || (fwdDelta > 90 && fwdDelta < total - 18)) {
          const nextIdx = (pCar.lastSampleIdx + 42) % total;
          this.coolDownTracksideSampleIdx = nextIdx;
          const sp = this.track.samples[nextIdx];
          const sideSign = nextIdx % 2 === 0 ? 1 : -1;
          const latDist = Math.min(sp.wallDist - 1.2, sp.halfWidth + 5.8);
          this.coolDownTracksideAnchor
            .copy(sp.point)
            .addScaledVector(sp.right, sideSign * latDist);
          this.coolDownTracksideAnchor.y += 1.65;
          this.smoothCamPos.copy(this.coolDownTracksideAnchor);
          this.camInitialized = true;
        }
        _camPos.copy(this.coolDownTracksideAnchor);
        _camTarget.copy(pCar.position);
        _camTarget.y += 0.45;
        const camDist = _camPos.distanceTo(pCar.position);
        targetFov = THREE.MathUtils.clamp(44 - (camDist - 12) * 0.28, 30, 44);
        camLerpRate = 18;
      } else {
        // Low Rolling Hero Quarter Cam pacing beside the front/rear fenders
        const sideSign = Math.sin(this.podiumElapsed * 0.16) >= 0 ? 1 : -1;
        const backDist = 4.4 + Math.sin(this.podiumElapsed * 0.3) * 0.6;
        const sideDist = 2.95 * sideSign;
        _camPos
          .copy(pCar.position)
          .addScaledVector(_v1, -backDist)
          .addScaledVector(_v2, sideDist);
        _camPos.y = pCar.position.y + 1.02;
        _camTarget.copy(pCar.position).addScaledVector(_v1, 1.4);
        _camTarget.y += 0.48;
        targetFov = 54;
        camLerpRate = 7.5;
      }

      if (!this.camInitialized) {
        this.smoothCamPos.copy(_camPos);
        this.smoothCamLook.copy(_camTarget);
        this.camInitialized = true;
      } else {
        this.smoothCamPos.lerp(_camPos, 1 - Math.exp(-camLerpRate * dt));
        this.smoothCamLook.lerp(_camTarget, 1 - Math.exp(-8.5 * dt));
      }

      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, targetFov, 5, dt);
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamLook);
      if (Math.abs(this.camera.fov - this.currentCamFov) > 0.04) {
        this.camera.fov = this.currentCamFov;
        this.camera.updateProjectionMatrix();
      }
      this.racers.forEach((r) => {
        r.rig.helmetGroup.visible = true;
      });
      this.sunLight.position.set(
        pCar.position.x + 120,
        pCar.position.y + 180,
        pCar.position.z + 90
      );
      this.sunLight.target.position.copy(pCar.position);
      return;
    }

    const activeAgent =
      this.isSpectatingMode() && this.spectateTargetId
        ? (this.racers.find((r) => r.id === this.spectateTargetId) ?? this.playerAgent)
        : this.playerAgent;
    const pCar = activeAgent.car;
    // Read the interpolated visual rig pose so car and camera stay in smooth lockstep across refresh rates
    const visPos = activeAgent.rig.root.position;
    const visHeading = activeAgent.rig.root.rotation.y;
    const visPitch = activeAgent.rig.root.rotation.x;
    const visRoll = activeAgent.rig.root.rotation.z;
    const sinH = Math.sin(visHeading);
    const cosH = Math.cos(visHeading);
    const speedMs = pCar.velocity.length();
    const speedKmh = speedMs * 3.6;

    // Gentle, low-frequency surface vibration only (no harsh jitter or straight-line buzz)
    let shakeX = 0;
    let shakeY = 0;
    let shakeRoll = 0;
    if (!this.paused && !pCar.retired && this.cameraMode !== 'broadcast' && speedKmh > 28) {
      const spd01 = THREE.MathUtils.clamp(speedKmh / 310, 0, 1);
      const t = performance.now() * 0.001;
      if (pCar.inGravel) {
        const amp = 0.024 * spd01;
        shakeX = Math.sin(t * 21) * amp;
        shakeY = Math.cos(t * 24) * amp * 1.15;
        shakeRoll = Math.sin(t * 17) * 0.004 * spd01;
      } else if (pCar.offTrack) {
        const amp = 0.015 * spd01;
        shakeX = Math.sin(t * 19) * amp;
        shakeY = Math.cos(t * 22) * amp * 1.1;
        shakeRoll = Math.sin(t * 16) * 0.0028 * spd01;
      } else if (pCar.onCurb) {
        const amp = 0.009 * spd01;
        shakeX = Math.sin(t * 22) * amp * 0.6;
        shakeY = Math.cos(t * 25) * amp;
        shakeRoll = Math.sin(t * 19) * 0.0018 * spd01;
      }
    }

    const inPitTvCam =
      !this.paused &&
      activeAgent.isPlayer &&
      this.racePhase !== 'dnf' &&
      this.podiumCeremonyMode === 'none' &&
      (this.pitGuidedStage === 'box' || this.pitGuidedStage === 'ready_release');

    // Only hide driver helmet in cockpit view (keep curved halo hoop visible like onboard reference!)
    const hideHelmetFor = !inPitTvCam && this.cameraMode === 'cockpit' ? activeAgent : null;
    if (hideHelmetFor !== this.lastHiddenHelmetAgent) {
      if (this.lastHiddenHelmetAgent) {
        this.lastHiddenHelmetAgent.rig.helmetGroup.visible = true;
        this.lastHiddenHelmetAgent.rig.haloGroup.visible = true;
      }
      if (hideHelmetFor) {
        hideHelmetFor.rig.helmetGroup.visible = false;
        hideHelmetFor.rig.haloGroup.visible = true;
      }
      this.lastHiddenHelmetAgent = hideHelmetFor;
    }

    if (!this.onboardCamInitialized) {
      this.smoothOnboardPitch = visPitch;
      this.smoothOnboardRoll = visRoll;
      this.onboardCamInitialized = true;
    } else {
      this.smoothOnboardPitch = THREE.MathUtils.damp(this.smoothOnboardPitch, visPitch, 10, dt);
      this.smoothOnboardRoll = THREE.MathUtils.damp(this.smoothOnboardRoll, visRoll, 10, dt);
    }

    const cosPitch = Math.cos(this.smoothOnboardPitch);
    const sinPitch = Math.sin(this.smoothOnboardPitch);
    if (inPitTvCam) {
      const sp = this.track.samples[pCar.lastSampleIdx];
      const garageSide = Math.sign(sp.pitOffset) || 1;
      _camPos
        .copy(visPos)
        .addScaledVector(sp.tangent, -5.0)
        .addScaledVector(sp.right, -garageSide * 2.95);
      _camPos.y += 2.38;
      _camTarget
        .copy(visPos)
        .addScaledVector(sp.tangent, 1.1)
        .addScaledVector(sp.right, garageSide * 0.85);
      _camTarget.y += 1.05;

      if (!this.camInitialized) {
        this.smoothCamPos.copy(_camPos);
        this.smoothCamLook.copy(_camTarget);
        this.camInitialized = true;
      } else {
        this.smoothCamPos.x = THREE.MathUtils.damp(this.smoothCamPos.x, _camPos.x, 6.5, dt);
        this.smoothCamPos.y = THREE.MathUtils.damp(this.smoothCamPos.y, _camPos.y, 6.5, dt);
        this.smoothCamPos.z = THREE.MathUtils.damp(this.smoothCamPos.z, _camPos.z, 6.5, dt);
        this.smoothCamLook.x = THREE.MathUtils.damp(this.smoothCamLook.x, _camTarget.x, 7.5, dt);
        this.smoothCamLook.y = THREE.MathUtils.damp(this.smoothCamLook.y, _camTarget.y, 7.5, dt);
        this.smoothCamLook.z = THREE.MathUtils.damp(this.smoothCamLook.z, _camTarget.z, 7.5, dt);
      }
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 46, 5.5, dt);
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamLook);
    } else if (this.cameraMode === 'cockpit') {
      // Elevated onboard halo framing matching reference screenshot: curved halo hoop, mirrors, nose aerial, front tires & wheel display
      _v2.set(shakeX * 0.35, 1.04 + shakeY * 0.32, 0.11).applyEuler(activeAgent.rig.root.rotation);
      _camPos.copy(visPos).add(_v2);
      _v1.set(-sinH * cosPitch, sinPitch, -cosH * cosPitch);
      _camTarget.copy(_camPos).addScaledVector(_v1, 22);
      _camTarget.y -= 1.24;
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 72 + (speedKmh / 350) * 5, 5, dt);
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
      this.camera.rotateZ(this.smoothOnboardRoll * 0.42 + shakeRoll * 0.4);
    } else if (this.cameraMode === 'tcam') {
      _v1.set(-sinH * cosPitch, sinPitch, -cosH * cosPitch);
      _camPos.copy(visPos).add(_v2.set(sinH * 0.42 + shakeX * 0.5, 1.24 + shakeY * 0.55, cosH * 0.42));
      _camTarget.copy(visPos).addScaledVector(_v1, 24);
      _camTarget.y += 0.4;
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 65 + (speedKmh / 350) * 6, 5, dt);
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
      this.camera.rotateZ(this.smoothOnboardRoll * 0.42 + shakeRoll * 0.5);
    } else if (this.cameraMode === 'nose') {
      _v1.set(-sinH * cosPitch, sinPitch, -cosH * cosPitch);
      _camPos.copy(visPos).add(_v2.set(-sinH * 1.9 + shakeX * 0.4, 0.44 + shakeY * 0.45, -cosH * 1.9));
      _camTarget.copy(visPos).addScaledVector(_v1, 28);
      _camTarget.y += 0.25;
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 72 + (speedKmh / 350) * 5, 5, dt);
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
      this.camera.rotateZ(this.smoothOnboardRoll * 0.42 + shakeRoll * 0.5);
    } else if (this.cameraMode === 'broadcast') {
      if (Math.abs(pCar.lastSampleIdx - this.broadcastSampleIdx) > 48) {
        this.broadcastSampleIdx = pCar.lastSampleIdx;
        const sp = this.track.samples[(pCar.lastSampleIdx + 24) % this.track.samples.length];
        this.broadcastAnchor
          .copy(sp.point)
          .addScaledVector(sp.right, sp.halfWidth + 14)
          .add(_v2.set(0, 11, 0));
      }
      this.camera.position.lerp(this.broadcastAnchor, 1 - Math.exp(-4 * dt));
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 44, 5, dt);
      this.camera.lookAt(visPos.x, visPos.y + 0.6, visPos.z);
    } else {
      // Planted Chase Cam tracking heading tightly so car rides the apex instead of drifting visually
      _v1.set(-sinH * cosPitch, sinPitch * 0.55, -cosH * cosPitch);
      const horizSpeedSq = pCar.velocity.x * pCar.velocity.x + pCar.velocity.z * pCar.velocity.z;
      if (horizSpeedSq > 144) {
        _v2.set(pCar.velocity.x, 0, pCar.velocity.z).normalize();
        _v1.lerp(_v2, 0.1).normalize();
      }
      const trailDist = 5.15 + (speedKmh / 350) * 0.85;
      _camPos.copy(visPos).addScaledVector(_v1, -trailDist);
      _camPos.y += 2.02;

      _camTarget.copy(visPos).addScaledVector(_v1, 8.8);
      _camTarget.y += 0.78;

      if (!this.camInitialized) {
        this.smoothCamPos.copy(_camPos);
        this.smoothCamLook.copy(_camTarget);
        this.camInitialized = true;
      } else {
        this.smoothCamPos.x = THREE.MathUtils.damp(this.smoothCamPos.x, _camPos.x, 14, dt);
        this.smoothCamPos.y = THREE.MathUtils.damp(this.smoothCamPos.y, _camPos.y, 12, dt);
        this.smoothCamPos.z = THREE.MathUtils.damp(this.smoothCamPos.z, _camPos.z, 14, dt);

        this.smoothCamLook.x = THREE.MathUtils.damp(this.smoothCamLook.x, _camTarget.x, 16, dt);
        this.smoothCamLook.y = THREE.MathUtils.damp(this.smoothCamLook.y, _camTarget.y, 16, dt);
        this.smoothCamLook.z = THREE.MathUtils.damp(this.smoothCamLook.z, _camTarget.z, 16, dt);
      }

      const drsBoostFov = pCar.drsActive ? 1.4 : 0;
      this.currentCamFov = THREE.MathUtils.damp(
        this.currentCamFov,
        60 + (speedKmh / 350) * 7 + drsBoostFov,
        4.5,
        dt
      );
      this.currentCamRoll = THREE.MathUtils.damp(
        this.currentCamRoll,
        pCar.gForceLat * 0.007 + this.smoothOnboardRoll * 0.35,
        7,
        dt
      );

      this.camera.position.set(
        this.smoothCamPos.x + shakeX,
        this.smoothCamPos.y + shakeY,
        this.smoothCamPos.z
      );
      this.camera.lookAt(this.smoothCamLook);
      this.camera.rotateZ(this.currentCamRoll + shakeRoll);
    }

    if (Math.abs(this.camera.fov - this.currentCamFov) > 0.06) {
      this.camera.fov = this.currentCamFov;
      this.camera.updateProjectionMatrix();
    }

    // Texel-snapped directional shadow frustum (104m matches d=52) stops shadows shimmering across asphalt and bodywork
    const shadowMapSize = this.sunLight.shadow.mapSize.x || 512;
    const texelWorldSize = 104 / shadowMapSize;
    const snapX = Math.round(visPos.x / texelWorldSize) * texelWorldSize;
    const snapY = Math.round(visPos.y / texelWorldSize) * texelWorldSize;
    const snapZ = Math.round(visPos.z / texelWorldSize) * texelWorldSize;
    if (
      snapX !== this.lastShadowCenterX ||
      snapY !== this.lastShadowCenterY ||
      snapZ !== this.lastShadowCenterZ
    ) {
      this.lastShadowCenterX = snapX;
      this.lastShadowCenterY = snapY;
      this.lastShadowCenterZ = snapZ;
      this.shadowSnapMoved = true;
      this.sunLight.position.set(snapX + 120, snapY + 180, snapZ + 90);
      this.sunLight.target.position.set(snapX, snapY, snapZ);
    }
    if (this.skyDome?.mesh.visible) {
      this.skyDome.mesh.position.copy(this.camera.position);
    }
  }

  private buildRaceAnalyticsReport(sorted: RacerAgent[]): RaceAnalyticsReport {
    const winner = sorted[0] ?? this.playerAgent;
    const avgSpeed =
      this.playerSpeedSamples > 0 ? Math.round(this.playerSpeedAccum / this.playerSpeedSamples) : 0;
    const pCar = this.playerAgent.car;

    const stintsCopy = this.playerStints.map((st, idx) =>
      idx === this.playerStints.length - 1
        ? {
            ...st,
            endLap: Math.min(this.playerAgent.lap, this.config.laps),
            endWear: Number(pCar.tires.wear.toFixed(1)),
            peakTemp: Math.max(st.peakTemp, Math.round(pCar.tires.temp)),
          }
        : st
    );

    return {
      totalRaceTimeSec: this.playerAgent.finishTime ?? this.raceElapsed + this.penaltiesSec,
      topSpeedKmh: Math.round(this.playerTopSpeedKmh),
      avgSpeedKmh: avgSpeed,
      peakLatG: Number(this.playerPeakLatG.toFixed(2)),
      peakLongG: Number(this.playerPeakLongG.toFixed(2)),
      offTrackCount: this.playerOffTrackCount,
      lapHistory: [...this.playerLapAnalytics],
      winnerLapHistory: [...winner.lapHistory],
      winnerName: winner.name,
      winnerCode: winner.code,
      stints: stintsCopy,
      weatherTimeline: [...this.weatherTimeline],
    };
  }

  private emitTelemetry(polled: ReturnType<InputManager['poll']>) {
    const sorted = this.getSortedRacers();

    const pCar = this.playerAgent.car;
    const leader = sorted[0];
    const playerPosIdx = sorted.findIndex((r) => r.isPlayer);
    const totalLen = this.track.totalLength;

    const countdownLights =
      this.racePhase === 'countdown'
        ? this.isMultiplayer
          ? this.mpServerCountdownLights
          : Math.min(5, Math.floor(this.countdownTimer))
        : -1;

    const refreshHeavyArrays =
      !this.cachedStandings ||
      !this.cachedMinimapCars ||
      !this.cachedWeatherForecast ||
      this.heavyTelemetryAccumSec >= 0.3 ||
      this.racePhase === 'finished' ||
      this.racePhase === 'dnf' ||
      this.lastCachedWeatherPhase !== this.weatherPhase;
    if (refreshHeavyArrays) {
      this.heavyTelemetryAccumSec = 0;
      this.lastCachedWeatherPhase = this.weatherPhase;
    }

    const weatherForecast = refreshHeavyArrays
      ? (this.cachedWeatherForecast = this.getWeatherForecastWindows())
      : this.cachedWeatherForecast!;
    const nextWeatherPhase = this.isMultiplayer
      ? this.mpNextWeatherPhase
      : weatherForecast.length > 0
        ? weatherForecast[0].phase
        : null;
    const recommendedCompound = this.getRecommendedCompound(
      Math.max(0, this.config.laps - Math.min(this.playerAgent.lap, this.config.laps))
    );

    const pitMandatory =
      this.config.mode !== 'qualifying' &&
      this.config.mode !== 'test_drive' &&
      this.config.laps >= 3;

    const mappedStandings = refreshHeavyArrays
      ? (this.cachedStandings =
          this.isMultiplayer && this.mpStandings && this.mpStandings.length > 0
            ? this.mpStandings.map((ms) => {
                const agent = this.racers.find((r) => r.id === ms.id);
                return {
                  id: ms.id,
                  name: ms.isHuman ? `${ms.name}` : ms.name,
                  code: ms.code,
                  teamColor: ms.teamColor,
                  position: ms.position,
                  lap: Math.min(ms.lap, this.config.laps),
                  progress: ms.progress,
                  gapSec: ms.gapSec,
                  bestLap: ms.bestLap,
                  isPlayer: ms.id === this.playerAgent.id,
                  pitting: ms.pitting,
                  pitStops: ms.pitStops,
                  retired: ms.retired,
                  dnfReason: ms.dnfReason,
                  compound: agent?.car.tires.compound ?? 'medium',
                  drsActive: agent?.car.drsActive ?? false,
                  sectors: (agent?.sectorStates ?? ['none', 'none', 'none']) as [
                    SectorStatus,
                    SectorStatus,
                    SectorStatus,
                  ],
                };
              })
            : sorted.map((r, i) => ({
                id: r.id,
                name: r.name,
                code: r.code,
                teamColor: r.team.primaryColor,
                position: i + 1,
                lap: Math.min(r.lap, this.config.laps),
                progress: r.totalProgress,
                gapSec:
                  i === 0
                    ? 0
                    : r.finished && leader.finished
                      ? Math.max(0.08, (r.finishTime ?? 0) - (leader.finishTime ?? 0))
                      : Math.max(0.08, ((leader.totalProgress - r.totalProgress) * totalLen) / 58),
                bestLap: r.bestLapTime,
                isPlayer: r.isPlayer,
                isRival: r.isRival,
                pitting: r.pitting,
                pitStops: r.pitStops,
                retired: r.car.retired,
                dnfReason: r.car.dnfReason,
                compound: r.car.tires.compound,
                drsActive: r.car.drsActive,
                penaltiesSec: r.isPlayer ? Math.round(this.penaltiesSec) : Math.round(r.stewardPenaltiesSec),
                sectors: [...r.sectorStates] as [SectorStatus, SectorStatus, SectorStatus],
              })))
      : this.cachedStandings!;

    let qualifyingGrid: QualifyingGridEntry[] | undefined;
    let qualiStage: 'Q1' | 'Q2' | 'Q3' | undefined;
    let qualiCutlinePos: number | undefined;
    if (this.config.mode === 'qualifying') {
      const clampedLap = Math.min(Math.max(1, this.playerAgent.lap), Math.max(1, this.config.laps));
      qualiStage =
        this.config.laps >= 3
          ? clampedLap === 1
            ? 'Q1'
            : clampedLap === 2
              ? 'Q2'
              : 'Q3'
          : clampedLap === 1
            ? 'Q1'
            : 'Q3';
      const playerQualiEntry: QualifyingGridEntry = {
        id: 'player',
        name: this.playerAgent.name,
        code: this.playerAgent.code,
        teamId: this.playerAgent.team.id,
        teamName: this.playerAgent.team.name,
        teamColor: this.playerAgent.team.primaryColor,
        lapTimeSec: this.playerAgent.bestLapTime,
        position: 1,
        isPlayer: true,
      };
      const combined = [...this.qualiAiBenchmarks, playerQualiEntry].sort((a, b) => {
        if (a.lapTimeSec === null && b.lapTimeSec === null) return 0;
        if (a.lapTimeSec === null) return 1;
        if (b.lapTimeSec === null) return -1;
        return a.lapTimeSec - b.lapTimeSec;
      });
      const fieldSize = combined.length;
      const q1Cut = Math.max(2, Math.round(fieldSize * 0.75));
      const q2Cut = Math.max(2, Math.round(fieldSize * 0.5));
      qualiCutlinePos = qualiStage === 'Q1' ? q1Cut : qualiStage === 'Q2' ? q2Cut : 1;
      qualifyingGrid = combined.map((entry, idx) => {
        const pos = idx + 1;
        const eliminated =
          qualiStage === 'Q2'
            ? pos > q1Cut
            : qualiStage === 'Q3'
              ? pos > q2Cut
              : false;
        return {
          ...entry,
          position: pos,
          eliminated,
        };
      });
    }

    const playerStandingPos =
      this.config.mode === 'qualifying' && qualifyingGrid
        ? (qualifyingGrid.find((g) => g.isPlayer)?.position ?? 10)
        : (mappedStandings.find((s) => s.isPlayer)?.position ?? playerPosIdx + 1);

    // Detect clean race overtakes for Highlight Bookmarks
    if (
      !this.replayActive &&
      this.racePhase === 'racing' &&
      this.raceElapsed > 3.2 &&
      !this.playerAgent.pitting &&
      this.config.mode !== 'qualifying' &&
      this.config.mode !== 'test_drive'
    ) {
      if (
        this.prevPlayerRacePos > 0 &&
        playerStandingPos < this.prevPlayerRacePos &&
        this.raceElapsed - this.lastOvertakeBookmarkTime > 2.8
      ) {
        const passed = mappedStandings.find((s) => s.position === playerStandingPos + 1);
        if (passed && !passed.pitting && !passed.retired) {
          this.playerOvertakesCount += Math.min(2, this.prevPlayerRacePos - playerStandingPos);
          this.lastOvertakeBookmarkTime = this.raceElapsed;
          this.recordHighlight(
            `Overtake P${playerStandingPos} on ${passed.code}`,
            this.raceElapsed,
            'overtake'
          );
        }
      }
      this.prevPlayerRacePos = playerStandingPos;
    }

    const pSpeedKmh = Math.round(pCar.velocity.length() * 3.6);
    const pTireMetrics = computeTireWeatherGripMetrics(
      pCar.tires.compound,
      pCar.tires.wear,
      pCar.tires.temp,
      this.trackWetness,
      pSpeedKmh
    );
    const pOptTemp = TIRE_COMPOUND_SPECS[pCar.tires.compound].optimalTemp;
    const tireConditionWarning: TelemetrySnapshot['tireConditionWarning'] = pCar.retired
      ? null
      : pTireMetrics.isAquaplaning
        ? 'aquaplaning'
        : pTireMetrics.isOverheating
          ? 'overheating'
          : pCar.tires.temp < pOptTemp - 14
            ? 'cold'
            : null;
    const tireThermalState: TelemetrySnapshot['tireThermalState'] =
      pCar.tires.temp < pOptTemp - 14
        ? 'cold'
        : pCar.tires.temp < pOptTemp - 6
          ? 'warming'
          : pCar.tires.temp <= pOptTemp + 9
            ? 'optimal'
            : pCar.tires.temp <= pOptTemp + 17
              ? 'hot'
              : 'blister';
    const tireGripBonusPct = Math.round((pTireMetrics.tempPenalty - 1) * 100);

    let spectateTarget: SpectateTargetInfo | null = null;
    if (this.isSpectatingMode()) {
      const spIdx = sorted.findIndex((r) => r.id === this.spectateTargetId);
      const spAgent = (spIdx >= 0 ? sorted[spIdx] : null) ?? this.playerAgent;
      const spStanding = mappedStandings.find((s) => s.id === spAgent.id);
      spectateTarget = {
        id: spAgent.id,
        name: spAgent.name,
        code: spAgent.code,
        number: spAgent.number,
        teamName: spAgent.team.name,
        teamColor: spAgent.team.primaryColor,
        position: spStanding?.position ?? (spIdx >= 0 ? spIdx + 1 : playerStandingPos),
        lap: Math.min(spAgent.lap, this.config.laps),
        speedKmh: Math.round(spAgent.car.velocity.length() * 3.6),
        gear: spAgent.car.gear,
        compound: spAgent.car.tires.compound,
        retired: spAgent.car.retired,
        dnfReason: spAgent.car.dnfReason,
      };
    }

    let analytics: RaceAnalyticsReport | undefined;
    if (this.racePhase === 'finished') {
      if (!this.cachedEndAnalytics) {
        this.cachedEndAnalytics = this.buildRaceAnalyticsReport(sorted);
      }
      analytics = this.cachedEndAnalytics;
    } else if (this.racePhase === 'dnf') {
      if (!this.cachedEndAnalytics || this.cachedEndAnalyticsAge >= 1.0) {
        this.cachedEndAnalytics = this.buildRaceAnalyticsReport(sorted);
        this.cachedEndAnalyticsAge = 0;
      }
      analytics = this.cachedEndAnalytics;
    }

    const snap: TelemetrySnapshot = {
      speedKmh: pSpeedKmh,
      gear: pCar.gear,
      rpm: Math.round(pCar.rpm),
      maxRpm: 12600,
      throttle: polled.throttle,
      brake: polled.brake,
      steer: polled.steer,
      ersBattery: Math.round(pCar.ersBattery),
      ersActive: pCar.ersActive,
      drsAvailable: pCar.drsAvailable,
      drsActive: pCar.drsActive,
      pitLimiter: pCar.pitLimiter,
      pitRequested: this.pitRequested,
      inPitLane: pCar.inPitLane || this.pitGuidedStage !== 'none',
      pitServingTimer: this.pitServingTimer,
      pitTotalTime: this.pitTotalTime,
      pitStopHud: (() => {
        const boxProg =
          this.pitGuidedStage === 'ready_release'
            ? 1
            : this.pitGuidedStage === 'box'
              ? THREE.MathUtils.clamp(
                  1 - this.pitServingTimer / Math.max(0.1, this.pitTotalTime),
                  0,
                  1
                )
              : 0;
        const gantryState: 'off' | 'red' | 'amber' | 'green' =
          this.pitGuidedStage === 'ready_release' || this.pitGuidedStage === 'exit'
            ? 'green'
            : this.pitGuidedStage === 'box'
              ? boxProg >= 0.78
                ? 'amber'
                : 'red'
              : 'off';
        return {
          stage: this.pitGuidedStage,
          elapsedSec: Number(this.pitElapsedTimer.toFixed(2)),
          estimatedTotalSec: Number(this.pitTotalTime.toFixed(2)),
          repairQueued: this.repairInPit && this.pitBoxHasDamage,
          earlyHoldWarning: this.pitEarlyHoldTimer > 0,
          releaseWindowRemainingSec: Number(
            Math.max(0, this.pitReleaseGraceSec - this.pitReadyElapsed).toFixed(2)
          ),
          wheels: this.computePitWheelStatuses(boxProg, this.pitGuidedStage === 'ready_release'),
          gantryState,
          lastStopSummary:
            this.lastPitStopSummary && this.lastPitStopSummary.ageSec < 4.5
              ? { ...this.lastPitStopSummary }
              : null,
        };
      })(),
      nextPitCompound: this.nextPitCompound,
      repairInPit: this.repairInPit,
      pitMandatory,
      playerPitStops: this.playerAgent.pitStops,
      pitPenaltySec: this.pitPenaltySec,
      stewardPenaltySec: Math.round(this.stewardPenaltySec),
      stewardBanner: this.stewardBanner,
      incidentLog:
        !this.cachedIncidentLog || this.lastCachedIncidentLen !== this.incidentLog.length
          ? ((this.lastCachedIncidentLen = this.incidentLog.length),
            (this.cachedIncidentLog = [...this.incidentLog]))
          : this.cachedIncidentLog,
      qualifyingGrid,
      qualiStage,
      qualiCutlinePos,
      rivalDriverCode: this.config.rivalDriverCode ?? null,
      replayStatus: (() => {
        const bounds = this.getReplayBounds();
        return {
          active: this.replayActive,
          playing: this.replayPlaying,
          speed: this.replaySpeed,
          camMode: this.replayCamMode,
          cursorSec: Number(this.replayCursorSec.toFixed(2)),
          durationSec: Number(bounds.duration.toFixed(2)),
          replayRaceTimeSec: Number((bounds.minTime + this.replayCursorSec).toFixed(2)),
          highlights: this.replayHighlights.filter(
            (h) => h.timeSec >= bounds.minTime && h.timeSec <= bounds.maxTime
          ),
        } satisfies ReplayStatusSnapshot;
      })(),
      lap: Math.min(this.playerAgent.lap, this.config.laps),
      totalLaps: this.config.laps,
      position:
        this.isMultiplayer && this.mpStandings && this.mpStandings.length > 0
          ? (this.mpStandings.find((s) => s.id === this.playerAgent.id)?.position ??
            playerStandingPos)
          : playerStandingPos,
      totalCars: this.racers.length,
      currentLapTime: Math.max(0, this.raceElapsed - this.playerAgent.currentLapStartTime),
      lastLapTime: this.playerAgent.lastLapTime,
      bestLapTime: this.playerAgent.bestLapTime,
      fastestLapDriverId: this.fastestLapDriverId,
      fastestLapDriverCode: this.fastestLapDriverCode,
      fastestLapTime: this.fastestLapTime,
      sectorProgress: this.track.samples[pCar.lastSampleIdx].t,
      playerSectors: [...this.playerAgent.sectorTimes] as [number | null, number | null, number | null],
      playerSectorStates: [...this.playerAgent.sectorStates] as [
        SectorStatus,
        SectorStatus,
        SectorStatus,
      ],
      sessionBestSectors: [...this.sessionBestSectors] as [
        number | null,
        number | null,
        number | null,
      ],
      gapToLeader:
        playerStandingPos === 1
          ? 0
          : mappedStandings.find((s) => s.isPlayer)?.gapSec ??
            Math.max(0.1, ((leader.totalProgress - this.playerAgent.totalProgress) * totalLen) / 58),
      weatherPhase: this.weatherPhase,
      nextWeatherPhase,
      weatherCountdownSec: this.isMultiplayer
        ? this.mpWeatherCountdownSec
        : weatherForecast.length > 0
          ? weatherForecast[0].startsInSec
          : 0,
      weatherForecast,
      recommendedCompound,
      trackWetness: this.trackWetness,
      rainIntensity: this.rainIntensity,
      damage: { ...pCar.damage },
      tires: { ...pCar.tires },
      gForceLat: Number(pCar.gForceLat.toFixed(2)),
      gForceLong: Number(pCar.gForceLong.toFixed(2)),
      racePhase: this.racePhase,
      playerRetired: pCar.retired,
      dnfReason: pCar.dnfReason,
      podiumCeremonyMode: this.podiumCeremonyMode,
      coolDownShotMode: this.activeCoolDownShot,
      countdownLights,
      cameraMode: this.cameraMode,
      gamepadConnected: polled.gamepadConnected,
      gamepadName: polled.gamepadName,
      standings: mappedStandings,
      minimapCars: refreshHeavyArrays
        ? (this.cachedMinimapCars = sorted.map((r) => ({
            id: r.id,
            x: r.car.position.x,
            z: r.car.position.z,
            color: r.isPlayer ? '#E10600' : r.isHuman ? '#22D3EE' : r.team.primaryColor,
            isPlayer: r.isPlayer,
          })))
        : this.cachedMinimapCars!,
      penaltiesSec: Math.round(this.penaltiesSec),
      offTrackWarning: pCar.offTrack,
      inGravelWarning: pCar.inGravel,
      tireConditionWarning,
      tireThermalState,
      tireGripBonusPct,
      activeRadio: this.activeRadio,
      playerTeamShortName: this.playerAgent.team.shortName,
      playerTeamColor: this.playerAgent.team.primaryColor,
      spectateTarget,
      analytics,
      isMultiplayer: this.isMultiplayer,
      multiplayerPingMs: this.mpPingMs,
      waitingForFinishers: this.mpWaitingForFinishers,
      dnfSpectateReadyInSec:
        this.racePhase === 'dnf' ? Number(Math.max(0, this.dnfSpectateLockSec).toFixed(1)) : 0,
      hadPurpleSector: this.hadPurpleSector,
      maxSpeedKmhReached: Math.round(this.playerTopSpeedKmh),
      hadWetConditions: this.hadWetConditions,
      overtakesCount: this.playerOvertakesCount,
    };

    this.onTelemetry(snap);
  }

  private clearScheduledTimeout() {
    if (this.timeoutId) {
      window.clearTimeout(this.timeoutId);
      this.timeoutId = 0;
    }
  }

  private scheduleFallbackTimeout(cb: () => void, delayMs: number) {
    this.clearScheduledTimeout();
    this.timeoutId = window.setTimeout(() => {
      this.timeoutId = 0;
      if (!this.disposed) cb();
    }, delayMs);
  }

  private clearPendingGpuSync() {
    if (!this.pendingGpuSync) return;
    const sync = this.pendingGpuSync;
    this.pendingGpuSync = null;
    try {
      const gl = this.renderer.getContext() as Partial<WebGL2RenderingContext> | null;
      if (
        gl &&
        typeof gl.deleteSync === 'function' &&
        !(typeof gl.isContextLost === 'function' && gl.isContextLost())
      ) {
        gl.deleteSync(sync);
      }
    } catch {
      // Context may already be lost or disposed
    }
  }

  private afterDraw(cb: () => void) {
    if (this.disposed || this.contextLost) return;
    this.clearScheduledTimeout();
    this.clearPendingGpuSync();

    const gl = this.renderer.getContext() as Partial<WebGL2RenderingContext> | null;
    const canUseFence =
      Boolean(gl) &&
      typeof gl?.fenceSync === 'function' &&
      typeof gl?.getSyncParameter === 'function' &&
      typeof gl?.deleteSync === 'function' &&
      typeof gl?.flush === 'function' &&
      typeof gl?.SYNC_GPU_COMMANDS_COMPLETE === 'number' &&
      typeof gl?.SYNC_STATUS === 'number' &&
      typeof gl?.UNSIGNALED === 'number' &&
      !(typeof gl?.isContextLost === 'function' && gl.isContextLost());

    if (!canUseFence || !gl) {
      this.scheduleFallbackTimeout(cb, 80);
      return;
    }

    let sync: WebGLSync | null = null;
    try {
      sync = gl.fenceSync!(gl.SYNC_GPU_COMMANDS_COMPLETE!, 0);
      gl.flush!();
    } catch {
      this.scheduleFallbackTimeout(cb, 80);
      return;
    }
    if (!sync) {
      this.scheduleFallbackTimeout(cb, 80);
      return;
    }
    this.pendingGpuSync = sync;

    const poll = () => {
      this.timeoutId = 0;
      if (this.disposed || this.contextLost || this.pendingGpuSync !== sync) {
        if (this.pendingGpuSync === sync) this.clearPendingGpuSync();
        return;
      }
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        this.clearPendingGpuSync();
        return;
      }
      let state: number | null = null;
      try {
        state = gl.getSyncParameter!(sync!, gl.SYNC_STATUS!) as number;
      } catch {
        this.clearPendingGpuSync();
        this.scheduleFallbackTimeout(cb, 80);
        return;
      }
      if (state === gl.UNSIGNALED) {
        this.scheduleFallbackTimeout(poll, 5);
      } else {
        this.clearPendingGpuSync();
        this.scheduleFallbackTimeout(cb, 80);
      }
    };
    this.scheduleFallbackTimeout(poll, 5);
  }

  private tick = () => {
    this.rafId = 0;
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const dt = Math.min(0.04, Math.max(0.001, rawDt));

    // Adaptive Graphics Quality Governor (Auto mode only)
    const tabHidden = typeof document !== 'undefined' && document.hidden;
    if (
      this.assists.graphicsQuality === 'auto' &&
      !this.isSoftwareGl &&
      !this.paused &&
      !tabHidden &&
      !this.contextLost
    ) {
      this.perfCooldownSec = Math.max(0, this.perfCooldownSec - dt);
      const frameMs = rawDt * 1000;
      if (frameMs > 1 && frameMs < 140) {
        this.perfFrameAccumMs += frameMs;
        this.perfFrameCount += 1;
      }
      if (this.perfFrameAccumMs >= 650 && this.perfFrameCount >= 16) {
        const elapsedSampleSec = this.perfFrameAccumMs / 1000;
        const avgMs = this.perfFrameAccumMs / this.perfFrameCount;
        this.perfFrameAccumMs = 0;
        this.perfFrameCount = 0;
        if (avgMs > 26.0 && this.resolvedQuality === 2 && this.perfCooldownSec <= 0) {
          this.applyGraphicsTier(0);
          this.perfCooldownSec = 3.5;
          this.perfGoodSeconds = 0;
        } else if (avgMs > 19.2 && this.resolvedQuality > 0 && this.perfCooldownSec <= 0) {
          this.applyGraphicsTier((this.resolvedQuality - 1) as 0 | 1 | 2);
          this.perfCooldownSec = 3.0;
          this.perfGoodSeconds = 0;
        } else if (avgMs < 11.8 && this.resolvedQuality < 2 && this.perfCooldownSec <= 0) {
          this.perfGoodSeconds += elapsedSampleSec;
          if (this.perfGoodSeconds >= 15.0) {
            this.applyGraphicsTier((this.resolvedQuality + 1) as 0 | 1 | 2);
            this.perfCooldownSec = 12.0;
            this.perfGoodSeconds = 0;
          }
        } else if (avgMs >= 13.5) {
          this.perfGoodSeconds = 0;
        }
      }
    }

    if (!this.paused && this.racePhase === 'dnf') {
      if (this.dnfSpectateLockSec > 0) {
        this.dnfSpectateLockSec = Math.max(0, this.dnfSpectateLockSec - dt);
      }
      this.cachedEndAnalyticsAge += dt;
    }

    const playerSpeedMs = this.playerAgent ? this.playerAgent.car.velocity.length() : 0;
    const polled = this.inputManager.poll(this.assists, dt, playerSpeedMs);

    if (polled.replayToggle && !this.isMultiplayer && this.replayCount >= 2 && this.racePhase !== 'countdown') {
      if (this.replayActive) {
        this.exitReplay();
      } else {
        this.enterReplay();
      }
    }
    if (polled.pauseToggle) {
      if (this.replayActive) {
        this.exitReplay();
      } else {
        this.onPauseToggle();
      }
    }

    if (this.replayActive) {
      const bounds = this.getReplayBounds();
      if (this.replayPlaying && bounds.duration > 0) {
        this.replayCursorSec += dt * this.replaySpeed;
        if (this.replayCursorSec >= bounds.duration) {
          this.replayCursorSec = bounds.duration;
          this.replayPlaying = false;
        }
      }
      this.applyReplayPose(this.replayCursorSec, dt);
      this.audio.update(4000, 0, 0, 0, this.assists.audioVolume, true, false);
      this.telemetryThrottle += dt;
      this.heavyTelemetryAccumSec += dt;
      if (this.telemetryThrottle >= 0.085) {
        this.telemetryThrottle = 0;
        this.emitTelemetry(polled);
      }
      if (!this.contextLost && !tabHidden) {
        this.renderActiveFrame(dt, true);
      }
      if (this.isSoftwareGl && !this.contextLost && !tabHidden) {
        this.afterDraw(this.tick);
      } else {
        this.rafId = requestAnimationFrame(this.tick);
      }
      return;
    }

    if (polled.cameraCycle) {
      this.cycleCameraMode();
    }
    if (polled.leaderboardToggle) {
      this.onLeaderboardToggle();
    }
    if (polled.pitToggle && this.racePhase === 'racing') {
      if (this.pitRequested) {
        this.cancelPitStop();
      } else {
        this.requestPitStop();
      }
    }
    if (
      polled.pitReleasePress &&
      (this.pitGuidedStage === 'ready_release' || this.pitGuidedStage === 'box')
    ) {
      this.triggerPitRelease();
    } else if (
      polled.ersJustPressed &&
      this.racePhase === 'racing' &&
      this.playerAgent &&
      !this.playerAgent.car.retired &&
      this.playerAgent.car.ersBattery > 3
    ) {
      if (!this.assists.muted) {
        this.audio.playErsEngageChirp();
      }
    }
    if (polled.radioTrigger) {
      this.triggerDriverRadio();
    }
    if (this.racePhase !== 'finished' && this.racePhase !== 'dnf') {
      if (polled.selectTireCompound) {
        this.audio.playTireSelectChirp();
        this.setPitStrategy(polled.selectTireCompound, this.repairInPit);
      } else if (polled.cycleTireOffset !== 0) {
        const curIdx = TIRE_COMPOUND_CYCLE.indexOf(this.nextPitCompound);
        const nextIdx = (curIdx + polled.cycleTireOffset + TIRE_COMPOUND_CYCLE.length) % TIRE_COMPOUND_CYCLE.length;
        this.audio.playTireSelectChirp();
        this.setPitStrategy(TIRE_COMPOUND_CYCLE[nextIdx], this.repairInPit);
      }
    }

    // In multiplayer, keep simulation synced live even while pause menu is open (coast safely)
    const activeInputs =
      this.paused && this.isMultiplayer
        ? {
            ...polled,
            throttle: 0,
            brake: 0.25,
            steer: 0,
            shiftUp: false,
            shiftDown: false,
            drsToggle: false,
            ersHold: false,
          }
        : polled;

    if (!this.paused || this.isMultiplayer) {
      if (this.stewardBannerTimer > 0) {
        this.stewardBannerTimer -= dt;
        if (this.stewardBannerTimer <= 0) {
          this.stewardBanner = null;
        }
      }
      if (this.forcedOffGraceTimer > 0) {
        this.forcedOffGraceTimer = Math.max(0, this.forcedOffGraceTimer - dt);
      }
      if (this.aiDnfRadioCooldown > 0) {
        this.aiDnfRadioCooldown = Math.max(0, this.aiDnfRadioCooldown - dt);
      }
      if (this.aiPitRadioCooldown > 0) {
        this.aiPitRadioCooldown = Math.max(0, this.aiPitRadioCooldown - dt);
      }
      // Radio display & pending engineer reply countdown
      if (this.radioTimer > 0) {
        this.radioTimer -= dt;
        if (this.radioTimer <= 0) {
          this.activeRadio = null;
        }
      }
      if (this.pendingEngineerReplyTimer > 0) {
        this.pendingEngineerReplyTimer -= dt;
        if (this.pendingEngineerReplyTimer <= 0 && this.pendingEngineerReplyText) {
          this.pushRadio('engineer', 'RACE ENGINEER', this.pendingEngineerReplyText);
          this.pendingEngineerReplyText = '';
        }
      }

      // Starting Lights Sequence (local offline OR server-driven in multiplayer)
      if (this.racePhase === 'countdown') {
        if (!this.isMultiplayer) {
          this.countdownTimer += dt;
          const lightCount = Math.min(5, Math.floor(this.countdownTimer));
          if (lightCount > this.lastCountdownLight && lightCount <= 5) {
            this.lastCountdownLight = lightCount;
            this.audio.playStartBeep(false);
          }
          this.track.startLights.forEach((bulb, idx) => {
            const mat = bulb.material as THREE.MeshStandardMaterial;
            mat.emissiveIntensity = idx < lightCount ? 3.5 : 0;
          });

          if (this.countdownTimer >= 5.6) {
            this.racePhase = 'racing';
            this.audio.playStartBeep(true);
            this.track.startLights.forEach((bulb) => {
              (bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
            });
            if (!this.startRadioSent) {
              this.startRadioSent = true;
              this.pushRadio(
                'engineer',
                'RACE ENGINEER',
                'Lights out and away we go! Watch turn one traffic.'
              );
            }
          }
        }

        // Allow revving engine on grid with live audio feedback!
        this.playerAgent.car.rpm = THREE.MathUtils.damp(
          this.playerAgent.car.rpm,
          4200 + activeInputs.throttle * 7800,
          14,
          dt
        );
        const duckFactor =
          this.isMultiplayer && voiceMesh.isAnyoneSpeakingForDucking() ? 0.34 : 1.0;
        this.audio.update(
          this.playerAgent.car.rpm,
          this.paused ? 0 : activeInputs.throttle,
          0,
          this.rainIntensity,
          this.assists.audioVolume,
          this.assists.muted || this.paused,
          !this.paused,
          false,
          false,
          0,
          duckFactor
        );
      } else {
        const isPostFinishCoolDown =
          this.racePhase === 'finished' && (!this.isMultiplayer || this.mpFinishedAll);
        if (!this.isMultiplayer && !isPostFinishCoolDown) {
          this.raceElapsed += dt;
        }
        if (this.pitEarlyHoldTimer > 0) {
          this.pitEarlyHoldTimer = Math.max(0, this.pitEarlyHoldTimer - dt);
        }
        if (this.lastPitStopSummary) {
          this.lastPitStopSummary.ageSec += dt;
          if (this.lastPitStopSummary.ageSec >= 4.5) {
            this.lastPitStopSummary = null;
          }
        }

        // Refresh cached assist objects only on init (updated in updateAssists, zero per-frame copying)
        if (!this.touchAssistCache || !this.aiAssistCache) {
          this.syncAssistCaches();
        }

        // Fixed 120Hz physics accumulator with visual interpolation & anti-spiral cap
        if (activeInputs.shiftUp) this.pendingShiftUp = true;
        if (activeInputs.shiftDown) this.pendingShiftDown = true;
        if (activeInputs.drsToggle) this.pendingDrsToggle = true;

        const subDt = RaceEngine.FIXED_PHYSICS_DT;
        this.physicsAccumSec = Math.min(0.06, this.physicsAccumSec + dt);
        const rawSubSteps = Math.floor(this.physicsAccumSec / subDt);
        const subSteps = Math.min(6, rawSubSteps);
        this.physicsAccumSec -= subSteps * subDt;
        if (rawSubSteps > 6) {
          this.physicsAccumSec = Math.min(this.physicsAccumSec, subDt * 0.5);
        }
        const interpAlpha = THREE.MathUtils.clamp(this.physicsAccumSec / subDt, 0, 1);

        // Compute slipstream & AI steering/strategy once per rendered frame instead of per substep
        let playerSlipstream = 0;
        let playerAudioThrottle = activeInputs.throttle;
        if (subSteps > 0) {
          if (!this.spectateOnly && this.racePhase !== 'dnf' && this.racePhase !== 'finished') {
            playerSlipstream = this.computeSlipstreamFactor(this.playerAgent);
          }
          if (!this.isMultiplayer) {
            for (const agent of this.racers) {
              if (agent.isPlayer) continue;
              agent.cachedAiInputs =
                agent.finished || isPostFinishCoolDown
                  ? this.computeCoolDownInputs(agent, dt)
                  : this.computeAiInputs(agent, dt);
            }
          }
        }

        for (let s = 0; s < subSteps; s++) {
          const stepShiftUp = s === 0 && this.pendingShiftUp;
          const stepShiftDown = s === 0 && this.pendingShiftDown;
          const stepDrsToggle = s === 0 && this.pendingDrsToggle;
          if (s === 0) {
            this.pendingShiftUp = false;
            this.pendingShiftDown = false;
            this.pendingDrsToggle = false;
          }

          for (const agent of this.racers) {
            // Remote cars (and local car during Watch Live spectateOnly) are driven by server snapshots
            if (this.isMultiplayer && (!agent.isPlayer || this.spectateOnly)) {
              continue;
            }

            // Capture pose immediately before this physics step for smooth visual interpolation
            agent.prevPosX = agent.car.position.x;
            agent.prevPosY = agent.car.position.y;
            agent.prevPosZ = agent.car.position.z;
            agent.prevHeading = agent.car.heading;
            agent.prevRoadPitch = agent.car.roadPitch;
            agent.prevRoadRoll = agent.car.roadRoll;
            agent.hasPrevPose = true;

            let pInputs: PhysicsInputs;
            let upgrades: UpgradeMultipliers;

            if (agent.isPlayer) {
              upgrades = this.upgrades;
              const pitInputs =
                this.racePhase === 'finished' || this.racePhase === 'dnf'
                  ? null
                  : this.handlePitLaneAutomation(subDt, activeInputs.throttle);

              if (this.racePhase === 'dnf') {
                pInputs = {
                  throttle: 0,
                  brake: 0,
                  steer: 0,
                  shiftUp: false,
                  shiftDown: false,
                  drsToggle: false,
                  ersHold: false,
                };
              } else if (this.racePhase === 'finished') {
                // Smooth celebratory rolling cool-down lap after checkered flag
                pInputs = this.computeCoolDownInputs(agent, subDt);
              } else if (pitInputs) {
                pInputs = pitInputs;
              } else {
                pInputs = {
                  throttle: activeInputs.throttle,
                  brake: activeInputs.brake,
                  steer: activeInputs.steer,
                  shiftUp: stepShiftUp,
                  shiftDown: stepShiftDown,
                  drsToggle: stepDrsToggle,
                  ersHold: activeInputs.ersHold,
                  slipstream: playerSlipstream,
                  usingGamepadSteer: activeInputs.usingGamepadSteer,
                  usingKeyboardInput: activeInputs.usingKeyboardInput,
                };
              }
              playerAudioThrottle = pInputs.throttle;
            } else {
              upgrades = RaceEngine.NEUTRAL_UPGRADES;
              pInputs =
                agent.cachedAiInputs ??
                (agent.finished || isPostFinishCoolDown
                  ? this.computeCoolDownInputs(agent, subDt)
                  : this.computeAiInputs(agent, subDt));
            }

            const events = stepVehiclePhysics(
              agent.car,
              pInputs,
              this.track,
              agent.team,
              upgrades,
              agent.isPlayer && !isPostFinishCoolDown
                ? this.forceTouchAutoGear
                  ? this.touchAssistCache!
                  : this.assists
                : this.aiAssistCache!,
              this.trackWetness,
              this.config.mode === 'qualifying' || this.config.mode === 'test_drive',
              agent.isPlayer
                ? this.pitGuidedStage !== 'none' || this.pitRequested
                : agent.pitStage !== 'none',
              subDt,
              agent.isPlayer ? (this.playerDerivedSetup ?? undefined) : undefined,
              agent.isPlayer ? this.playerDnfDisabled : false
            );

            if (events.retiredNow && !agent.finished && this.racePhase !== 'finished') {
              if (agent.isPlayer) {
                this.handlePlayerRetirement(agent.car.dnfReason);
              } else {
                this.handleAiRetirement(agent);
              }
            } else if (events.retiredNow && (agent.finished || this.racePhase === 'finished')) {
              // Ensure finished cars can never flip to retired/DNF
              agent.car.retired = false;
              agent.car.dnfReason = null;
            }

            if (events.bottomingSparks) {
              this.emitSparks(agent.car.position, agent.car.heading, agent.car.velocity, 3);
            }
            if (events.frontLockup && s === subSteps - 1) {
              this.emitTireSmoke(agent.car.position, agent.car.heading, true);
            }
            if (events.wheelspinSlip && s === subSteps - 1 && Math.random() < 0.7) {
              this.emitTireSmoke(agent.car.position, agent.car.heading, false);
            }
            if (events.wallImpactSpeed > 2.2) {
              this.emitSparks(
                events.impactWorldPos ?? agent.car.position,
                agent.car.heading,
                agent.car.velocity,
                8
              );
            }

            if (events.gearChanged && events.upshifted && activeInputs.throttle > 0.35) {
              agent.exhaustFlame = 1.0;
            }
            if (agent.car.inGravel && s === subSteps - 1 && agent.car.velocity.length() > 4.5) {
              this.emitGravelSpray(
                agent.car.position,
                agent.car.heading,
                agent.car.velocity,
                agent.car.velocity.length()
              );
            }
            if (events.puddleDepth > 0.14 && s === subSteps - 1) {
              const spdMs = agent.car.velocity.length();
              if (spdMs > 12) {
                this.emitSpray(agent.car.position, agent.car.heading, false);
                if (events.puddleDepth > 0.42) {
                  this.emitSpray(agent.car.position, agent.car.heading, false);
                }
                if (agent.isPlayer && this.raceElapsed - this.lastPuddleSplashAudioAt > 0.42) {
                  this.lastPuddleSplashAudioAt = this.raceElapsed;
                  this.audio.playPuddleSplash(Math.min(1, events.puddleDepth * (spdMs / 55)));
                }
              }
            }

            if (agent.isPlayer) {
              if (events.gearChanged) {
                this.audio.playGearShift(events.upshifted);
              }
              if (events.wallImpactSpeed > 3.5) {
                this.audio.playImpact(events.wallImpactSpeed);
                const strong = THREE.MathUtils.clamp(events.wallImpactSpeed / 16, 0.35, 1.0);
                const weak = THREE.MathUtils.clamp(events.wallImpactSpeed / 12, 0.4, 1.0);
                this.inputManager.triggerHaptics(this.assists, strong, weak, 180, true);
                if (events.impactWorldPos) {
                  this.spawnDebris(
                    events.impactWorldPos,
                    Math.min(14, Math.floor(events.wallImpactSpeed * 0.7))
                  );
                }
              }
              if (s === subSteps - 1 && !agent.car.retired && this.racePhase === 'racing') {
                const speedMs = agent.car.velocity.length();
                if (speedMs > 8) {
                  let hStrong = 0;
                  let hWeak = 0;
                  if (agent.car.inGravel) {
                    hStrong = Math.max(hStrong, 0.72);
                    hWeak = Math.max(hWeak, 0.6);
                  } else if (agent.car.offTrack) {
                    hStrong = Math.max(hStrong, 0.45);
                    hWeak = Math.max(hWeak, 0.35);
                  } else if (agent.car.onCurb) {
                    hStrong = Math.max(hStrong, 0.18);
                    hWeak = Math.max(hWeak, 0.42);
                  }
                  if (events.lateralSlipRatio > 0.18) {
                    hWeak = Math.max(
                      hWeak,
                      THREE.MathUtils.clamp(events.lateralSlipRatio * 0.8, 0.15, 0.55)
                    );
                  }
                  if (events.frontLockup || (activeInputs.brake > 0.78 && !this.assists.abs && this.trackWetness > 0.3)) {
                    hStrong = Math.max(hStrong, 0.28 + events.frontLockupFactor * 0.25);
                    hWeak = Math.max(hWeak, 0.42);
                  }
                  if (events.bottomingSparks) {
                    hWeak = Math.max(hWeak, 0.28);
                  }
                  if (hStrong > 0.02 || hWeak > 0.02) {
                    this.inputManager.triggerHaptics(this.assists, hStrong, hWeak, 70, false);
                  }
                }
              }

              // First serious impact warning (limp-mode protection before second-hit DNF)
              if (
                !agent.car.retired &&
                agent.car.severeImpactCount === 1 &&
                !this.limpModeAlertSent
              ) {
                this.limpModeAlertSent = true;
                this.pushRadio(
                  'engineer',
                  'RACE ENGINEER',
                  this.playerDnfDisabled
                    ? `Heavy impact! Car damaged — Friends Non-DNF is active, box at ${this.playerAgent.team.shortName} bay for repairs!`
                    : `Heavy impact! Limp mode active — another big hit will force a DNF. Box at ${this.playerAgent.team.shortName} bay!`
                );
              }

              // Collect player telemetry analytics peaks & stint tracking
              if (
                s === subSteps - 1 &&
                !agent.car.retired &&
                (this.racePhase === 'racing' || this.racePhase === 'pitting')
              ) {
                const spdKmh = agent.car.velocity.length() * 3.6;
                this.playerSpeedAccum += spdKmh;
                this.playerSpeedSamples += 1;
                if (spdKmh > this.playerTopSpeedKmh) this.playerTopSpeedKmh = spdKmh;
                if (spdKmh > this.playerCurrentLapTopSpeedKmh) {
                  this.playerCurrentLapTopSpeedKmh = spdKmh;
                }
                const absLatG = Math.abs(agent.car.gForceLat);
                const absLongG = Math.abs(agent.car.gForceLong);
                if (absLatG > this.playerPeakLatG) this.playerPeakLatG = absLatG;
                if (absLongG > this.playerPeakLongG) this.playerPeakLongG = absLongG;

                if (agent.car.offTrack && !this.wasPlayerOffTrack && spdKmh > 65) {
                  this.playerOffTrackCount += 1;
                }
                this.wasPlayerOffTrack = agent.car.offTrack;

                const curStint = this.playerStints[this.playerStints.length - 1];
                if (curStint) {
                  curStint.endLap = Math.max(curStint.endLap, this.playerAgent.lap);
                  curStint.endWear = Number(agent.car.tires.wear.toFixed(1));
                  curStint.peakTemp = Math.max(curStint.peakTemp, Math.round(agent.car.tires.temp));
                }
              }

              // FIA Track Limits Warning & Penalty System (paused after being forced off by AI contact)
              const playerCurSample =
                this.track.samples[agent.car.lastSampleIdx] ?? this.track.samples[0];
              const isHighSpeedCut =
                agent.car.velocity.length() > 32 && playerCurSample.curvature > 0.03;
              if (
                !agent.car.retired &&
                agent.car.offTrack &&
                this.forcedOffGraceTimer <= 0 &&
                agent.car.velocity.length() > 28 &&
                this.racePhase === 'racing' &&
                this.config.mode !== 'test_drive'
              ) {
                this.offTrackAccum += isHighSpeedCut ? subDt * 1.15 : subDt * 0.65;
                if (this.offTrackAccum > 2.15) {
                  this.offTrackAccum = 0;
                  this.trackLimitsWarnings += 1;
                  if (this.trackLimitsWarnings < 3) {
                    this.pushStewardBanner(
                      `TRACK LIMITS WARNING (${this.trackLimitsWarnings}/3)`,
                      'Stay inside white track boundary lines — 3rd strike incurs +5s',
                      0,
                      'warning'
                    );
                  } else {
                    this.trackLimitsWarnings = 0;
                    this.stewardPenaltySec += 5;
                    this.penaltiesSec += 5;
                    this.pushStewardBanner(
                      '+5s TIME PENALTY',
                      'Repeated track limits violations (3/3)',
                      5,
                      'penalty',
                      '+5s Track limits (3/3)'
                    );
                  }
                }
              } else {
                this.offTrackAccum = Math.max(0, this.offTrackAccum - subDt * 0.65);
              }

              if (s === subSteps - 1) {
                this.lastPlayerLateralSlip = events.lateralSlipRatio;
              }
            } else if (events.wallImpactSpeed > 3.6 && events.impactWorldPos) {
              this.spawnDebris(
                events.impactWorldPos,
                Math.min(12, Math.floor(events.wallImpactSpeed * 0.65))
              );
            }
          }

          this.resolveCarCollisions();
        }

        // Update audio once per rendered frame instead of once per physics substep
        const duckFactor =
          this.isMultiplayer && voiceMesh.isAnyoneSpeakingForDucking() ? 0.34 : 1.0;
        const spectateAudioAgent =
          this.isSpectatingMode() && this.spectateTargetId
            ? (this.racers.find((r) => r.id === this.spectateTargetId) ?? this.playerAgent)
            : this.playerAgent;
        const audioCar = spectateAudioAgent.car;
        const audioActive = !audioCar.retired && !this.paused;
        const audioThrottle = audioCar.retired
          ? 0
          : spectateAudioAgent.isPlayer
            ? playerAudioThrottle
            : THREE.MathUtils.clamp(audioCar.velocity.length() / 80, 0.15, 0.9);
        this.audio.update(
          audioCar.rpm,
          this.paused ? 0 : audioThrottle,
          spectateAudioAgent.isPlayer ? this.lastPlayerLateralSlip : 0,
          this.rainIntensity,
          this.assists.audioVolume,
          this.assists.muted || !audioActive,
          audioActive,
          audioCar.onCurb,
          audioCar.offTrack,
          audioCar.velocity.length(),
          duckFactor
        );

        // Emit damage smoke & wet tire spray once per rendered frame for locally simulated cars
        for (const agent of this.racers) {
          if (this.isMultiplayer && (!agent.isPlayer || this.spectateOnly)) continue;
          const hasHeavyDamage =
            agent.car.damage.powerUnit < 68 ||
            agent.car.damage.floor < 55 ||
            agent.car.damage.suspension < 55;
          if ((agent.car.retired || hasHeavyDamage) && Math.random() < (agent.car.retired ? 0.42 : 0.28)) {
            this.emitDamageSmoke(agent.car.position, agent.car.heading, 1);
          }
          if (
            this.trackWetness > 0.22 &&
            agent.car.velocity.length() > 25 &&
            Math.random() < 0.45
          ) {
            this.emitSpray(agent.car.position, agent.car.heading, false);
          }
        }

        // Smooth buffered snapshot interpolation + spline-guided prediction fallback for remote cars
        if (this.isMultiplayer) {
          if (this.mpCollisionGraceTimer > 0) {
            this.mpCollisionGraceTimer = Math.max(0, this.mpCollisionGraceTimer - dt);
          }
        }
        if (this.isMultiplayer && this.mpServerClockOffsetMs !== null) {
          const interpDelayMs = THREE.MathUtils.clamp(
            Math.max(
              95,
              this.mpSnapIntervalAvgMs * 2.25 + this.mpSnapJitterMs * 1.4 + this.mpPingMs * 0.15
            ),
            95,
            190
          );
          const renderTimeMs = performance.now() - this.mpServerClockOffsetMs - interpDelayMs;

          for (const agent of this.racers) {
            if (agent.isPlayer || !agent.predPos || !agent.predVel || !agent.visualOffset) continue;

            const age = (agent.rxPacketAge ?? 0) + dt;
            agent.rxPacketAge = age;

            const predPos = agent.predPos;
            const predVel = agent.predVel;
            const visOff = agent.visualOffset;

            const buf = agent.rxBuffer;
            let interpolatedFromBuffer = false;
            if (buf && buf.length >= 2) {
              let drainCap = 0;
              while (buf.length >= 2 && buf[1].timeMs <= renderTimeMs && drainCap++ < 32) {
                buf.shift();
              }
              if (buf.length >= 2 && buf[0].timeMs <= renderTimeMs && buf[1].timeMs >= renderTimeMs) {
                const s0 = buf[0];
                const s1 = buf[1];
                const spanMs = Math.max(1, s1.timeMs - s0.timeMs);
                const t = THREE.MathUtils.clamp((renderTimeMs - s0.timeMs) / spanMs, 0, 1);
                const dtSpan = Math.min(0.12, spanMs / 1000);
                const chordX = s1.x - s0.x;
                const chordZ = s1.z - s0.z;
                const chordDistSq = chordX * chordX + chordZ * chordZ;

                if (chordDistSq < 256) {
                  let ix: number;
                  let iz: number;
                  if (chordDistSq < 0.0225) {
                    // Near-zero displacement: pure linear blend prevents any velocity-tangent overshoot
                    ix = THREE.MathUtils.lerp(s0.x, s1.x, t);
                    iz = THREE.MathUtils.lerp(s0.z, s1.z, t);
                  } else {
                    // Tangent-clamped cubic Hermite interpolation (guarantees monotonic no-overshoot motion)
                    const chordDist = Math.sqrt(chordDistSq);
                    const maxTan = chordDist * 1.35;
                    let m0x = s0.vx * dtSpan;
                    let m0z = s0.vz * dtSpan;
                    const m0Len = Math.hypot(m0x, m0z);
                    if (m0Len > maxTan) {
                      const k0 = maxTan / m0Len;
                      m0x *= k0;
                      m0z *= k0;
                    }
                    let m1x = s1.vx * dtSpan;
                    let m1z = s1.vz * dtSpan;
                    const m1Len = Math.hypot(m1x, m1z);
                    if (m1Len > maxTan) {
                      const k1 = maxTan / m1Len;
                      m1x *= k1;
                      m1z *= k1;
                    }
                    // Suppress opposing tangents (prevents backward loops during jitter)
                    if (m0x * chordX + m0z * chordZ < 0) {
                      m0x = chordX;
                      m0z = chordZ;
                    }
                    if (m1x * chordX + m1z * chordZ < 0) {
                      m1x = chordX;
                      m1z = chordZ;
                    }

                    const t2 = t * t;
                    const t3 = t2 * t;
                    const h00 = 2 * t3 - 3 * t2 + 1;
                    const h10 = t3 - 2 * t2 + t;
                    const h01 = -2 * t3 + 3 * t2;
                    const h11 = t3 - t2;

                    ix = h00 * s0.x + h10 * m0x + h01 * s1.x + h11 * m1x;
                    iz = h00 * s0.z + h10 * m0z + h01 * s1.z + h11 * m1z;
                  }
                  const iy = THREE.MathUtils.lerp(s0.y, s1.y, t);

                  predPos.set(ix, iy, iz);
                  predVel.set(
                    THREE.MathUtils.lerp(s0.vx, s1.vx, t),
                    0,
                    THREE.MathUtils.lerp(s0.vz, s1.vz, t)
                  );
                  const hd = wrapAngleRad(s1.heading - s0.heading);
                  agent.predHeading = s0.heading + hd * t;
                  agent.targetSteer = THREE.MathUtils.lerp(s0.steerAngle, s1.steerAngle, t);

                  if (agent.wasExtrapolating) {
                    visOff.subVectors(agent.car.position, predPos);
                    if (visOff.lengthSq() > 64) {
                      visOff.setLength(8);
                    }
                    agent.wasExtrapolating = false;
                  } else {
                    visOff.multiplyScalar(Math.exp(-16 * dt));
                  }

                  const closest = this.track.findClosestSample(ix, iy, iz, agent.rxSampleHint);
                  agent.rxSampleHint = closest.sample.index;
                  const rFwdSlope =
                    -Math.sin(agent.car.heading) * closest.sample.tangent.x * closest.sample.tangent.y -
                    Math.cos(agent.car.heading) * closest.sample.tangent.z * closest.sample.tangent.y;
                  agent.car.roadPitch = THREE.MathUtils.damp(
                    agent.car.roadPitch,
                    THREE.MathUtils.clamp(rFwdSlope, -0.4, 0.4),
                    14,
                    dt
                  );
                  agent.car.roadRoll = THREE.MathUtils.damp(
                    agent.car.roadRoll,
                    THREE.MathUtils.clamp(closest.sample.bankAngle, -0.4, 0.4),
                    14,
                    dt
                  );
                  interpolatedFromBuffer = true;
                }
              }
            }

            if (!interpolatedFromBuffer) {
              if (!agent.wasExtrapolating && agent.hasRemotePacket) {
                // Transition cleanly from last rendered position without jumping to future rxP
                predPos.copy(agent.car.position);
                if (agent.rxVel) predVel.copy(agent.rxVel);
                agent.predHeading = agent.car.heading;
                visOff.set(0, 0, 0);
                agent.wasExtrapolating = true;
              }
              const predSpd = Math.hypot(predVel.x, predVel.z);

              if (age < 0.45 && predSpd > 0.4) {
                // Follow local track curvature softly so cars corner cleanly during brief packet jitter
                const closest = this.track.findClosestSample(
                  predPos.x,
                  predPos.y,
                  predPos.z,
                  agent.rxSampleHint
                );
                agent.rxSampleHint = closest.sample.index;

                const tDirX = closest.sample.tangent.x;
                const tDirZ = closest.sample.tangent.z;
                const velDotTrack = predVel.x * tDirX + predVel.z * tDirZ;
                if (velDotTrack > predSpd * 0.45) {
                  const trackYaw = Math.atan2(-tDirX, -tDirZ);
                  const yawErr = wrapAngleRad(trackYaw - (agent.predHeading ?? agent.car.heading));
                  const steerYawRate =
                    -(agent.targetSteer ?? 0) * Math.min(1.6, predSpd * 0.032) + yawErr * 2.2;
                  const dYaw = THREE.MathUtils.clamp(steerYawRate, -2.6, 2.6) * dt;
                  agent.predHeading = (agent.predHeading ?? agent.car.heading) + dYaw;

                  const cosD = Math.cos(dYaw);
                  const sinD = Math.sin(dYaw);
                  const nvx = predVel.x * cosD + predVel.z * sinD;
                  const nvz = -predVel.x * sinD + predVel.z * cosD;
                  predVel.x = nvx;
                  predVel.z = nvz;
                }

                predPos.x += predVel.x * dt;
                predPos.z += predVel.z * dt;
                predPos.y = THREE.MathUtils.damp(
                  predPos.y,
                  closest.centerY + closest.lateralOffset * closest.rightY,
                  22,
                  dt
                );
                const rFwdSlope =
                  -Math.sin(agent.car.heading) * closest.sample.tangent.x * closest.sample.tangent.y -
                  Math.cos(agent.car.heading) * closest.sample.tangent.z * closest.sample.tangent.y;
                agent.car.roadPitch = THREE.MathUtils.damp(
                  agent.car.roadPitch,
                  THREE.MathUtils.clamp(rFwdSlope, -0.4, 0.4),
                  12,
                  dt
                );
                agent.car.roadRoll = THREE.MathUtils.damp(
                  agent.car.roadRoll,
                  THREE.MathUtils.clamp(closest.sample.bankAngle, -0.4, 0.4),
                  12,
                  dt
                );
              } else if (age >= 0.45) {
                const coast = Math.exp(-3.5 * dt);
                predVel.multiplyScalar(coast);
                predPos.x += predVel.x * dt;
                predPos.z += predVel.z * dt;
              }

              // Decay visual residual smoothly for jitter-free frame-to-frame motion
              const decay = Math.exp(-12.5 * dt);
              visOff.multiplyScalar(decay);
            }

            agent.car.position.copy(predPos).add(visOff);
            agent.car.velocity.lerp(predVel, 1 - Math.exp(-16 * dt));

            // Estimate carbon brake glow & suspension pitch/roll for remote cars
            const curSpd = agent.car.velocity.length();
            const decelRate = (agent.lastSpeedMs - curSpd) / Math.max(0.01, dt);
            agent.lastSpeedMs = curSpd;
            const remoteBrakeGen = decelRate > 6 ? THREE.MathUtils.clamp((decelRate - 6) / 28, 0, 1.1) : 0;
            agent.car.brakeHeat = THREE.MathUtils.clamp(
              agent.car.brakeHeat + (remoteBrakeGen * 2.2 - agent.car.brakeHeat * 0.6) * dt,
              0,
              1
            );
            agent.car.suspensionPitch = THREE.MathUtils.damp(
              agent.car.suspensionPitch,
              THREE.MathUtils.clamp(-decelRate * 0.0012, -0.025, 0.025),
              12,
              dt
            );
            agent.car.suspensionRoll = THREE.MathUtils.damp(
              agent.car.suspensionRoll,
              THREE.MathUtils.clamp((agent.targetSteer ?? 0) * (curSpd / 75) * 0.032, -0.035, 0.035),
              10,
              dt
            );

            const hDiff = wrapAngleRad((agent.predHeading ?? agent.targetHeading ?? agent.car.heading) - agent.car.heading);
            agent.car.heading += hDiff * (1 - Math.exp(-18 * dt));
            agent.car.steerAngle = THREE.MathUtils.damp(
              agent.car.steerAngle,
              agent.targetSteer ?? 0,
              16,
              dt
            );
            agent.car.wheelSpinAccum = curSpd;

            const remoteHeavyDamage =
              agent.car.damage.powerUnit < 68 ||
              agent.car.damage.floor < 55 ||
              agent.car.damage.suspension < 55;
            if ((agent.car.retired || remoteHeavyDamage) && Math.random() < (agent.car.retired ? 0.38 : 0.25)) {
              this.emitDamageSmoke(agent.car.position, agent.car.heading, 1);
            }
            if (
              this.trackWetness > 0.22 &&
              curSpd > 25 &&
              Math.random() < 0.45
            ) {
              this.emitSpray(agent.car.position, agent.car.heading, false);
            }
          }
        }

        // Update Lap Progress & Rig Visuals (including Pit Jack lift + wheel detachment + Brake Glow + DRS)
        for (const agent of this.racers) {
          this.updateLapProgress(agent);
          const isLocallySimulated = !this.isMultiplayer || (agent.isPlayer && !this.spectateOnly);
          if (
            isLocallySimulated &&
            agent.hasPrevPose &&
            agent.prevPosX !== undefined &&
            agent.prevPosY !== undefined &&
            agent.prevPosZ !== undefined &&
            agent.prevHeading !== undefined &&
            agent.prevRoadPitch !== undefined &&
            agent.prevRoadRoll !== undefined
          ) {
            const hd = wrapAngleRad(agent.car.heading - agent.prevHeading);
            agent.rig.root.position.set(
              agent.prevPosX + (agent.car.position.x - agent.prevPosX) * interpAlpha,
              agent.prevPosY + (agent.car.position.y - agent.prevPosY) * interpAlpha,
              agent.prevPosZ + (agent.car.position.z - agent.prevPosZ) * interpAlpha
            );
            agent.rig.root.rotation.order = 'YXZ';
            agent.rig.root.rotation.set(
              agent.prevRoadPitch + (agent.car.roadPitch - agent.prevRoadPitch) * interpAlpha,
              agent.prevHeading + hd * interpAlpha,
              agent.prevRoadRoll + (agent.car.roadRoll - agent.prevRoadRoll) * interpAlpha,
              'YXZ'
            );
          } else {
            agent.rig.root.position.copy(agent.car.position);
            agent.rig.root.rotation.order = 'YXZ';
            agent.rig.root.rotation.set(
              agent.car.roadPitch,
              agent.car.heading,
              agent.car.roadRoll,
              'YXZ'
            );
          }
          const rHeading = agent.rig.root.rotation.y;
          const rFwdX = -Math.sin(rHeading);
          const rFwdZ = -Math.cos(rHeading);
          const signedFwdMs = agent.car.velocity.x * rFwdX + agent.car.velocity.z * rFwdZ;
          const frontSpinDelta = (signedFwdMs / 0.363) * dt;
          const rearSpinDelta = (signedFwdMs / 0.385) * dt;
          agent.rig.setSteerAndSpin(
            agent.car.steerAngle,
            frontSpinDelta,
            agent.car.suspensionRoll,
            agent.car.suspensionPitch,
            agent.car.frontLockupFactor,
            rearSpinDelta
          );
          agent.rig.setDrsOpen(agent.car.drsActive, dt);
          agent.rig.setBrakeGlow(agent.car.brakeHeat);
          if (this.resolvedQuality === 2) {
            agent.rig.setTireWearVisuals?.(agent.car.tires.wear / 100, this.trackWetness);
          }
          if (agent.exhaustFlame && agent.exhaustFlame > 0) {
            agent.exhaustFlame = Math.max(0, agent.exhaustFlame - dt * 6.5);
          }
          agent.rig.setExhaustFlame(agent.exhaustFlame ?? 0);
          this.checkAndSpawnDetachedParts(agent);
          agent.rig.applyDamageVisuals(agent.car.damage, this.raceElapsed);

          const inBox = agent.isPlayer ? this.pitGuidedStage === 'box' : agent.pitStage === 'box';
          const boxProg = inBox
            ? agent.isPlayer
              ? THREE.MathUtils.clamp(1 - this.pitServingTimer / Math.max(0.1, this.pitTotalTime), 0, 1)
              : THREE.MathUtils.clamp(1 - agent.pitBoxTimer / Math.max(0.1, agent.pitTotalBoxDuration), 0, 1)
            : 0;
          agent.rig.setPitServiceState(inBox, boxProg, dt);

          // Calm breathing rain/ERS rear light (no harsh binary strobing)
          const rainGlow =
            this.trackWetness > 0.25 || agent.car.ersActive
              ? 0.9 + 0.35 * Math.sin(this.raceElapsed * 3.2)
              : 0.15;
          agent.rig.rainLightMat.emissiveIntensity = rainGlow;
        }
      }

      this.updateWeather(dt);
      this.updateCamera(dt);

      // Animate Spectators & Scenery throttled by active graphics tier
      const crowdExcitement =
        this.podiumCeremonyMode !== 'none' ? 1.0 : this.racePhase === 'countdown' ? 0.6 : 0.25;
      const sceneryTime =
        this.racePhase === 'countdown' ? this.countdownTimer : this.raceElapsed + this.podiumElapsed;
      const hasYellowFlag = this.racers.some((r) => r.car.retired);

      if (this.resolvedQuality > 0) {
        this.spectatorAccum += dt;
        const spectatorInterval = this.resolvedQuality === 2 ? 0.075 : 0.12;
        if (this.spectatorAccum >= spectatorInterval) {
          this.spectatorAccum = 0;
          this.track.updateSpectators(sceneryTime, crowdExcitement);
        }
      }

      this.sceneryAccum += dt;
      const sceneryInterval = this.resolvedQuality === 2 ? 0 : this.resolvedQuality === 1 ? 0.04 : 0.08;
      if (this.sceneryAccum >= sceneryInterval) {
        this.sceneryAccum = 0;
        this.track.updateScenery(sceneryTime, this.racePhase, hasYellowFlag);
      }

      if (this.podiumCeremonyMode !== 'none') {
        this.podiumElapsed += dt;
        this.podiumRig.update(dt, this.podiumElapsed, this.playerAgent.car.position);
      }

      this.track.pitChevronMats.forEach((mat, idx) => {
        const wave = 0.5 + 0.5 * Math.sin(this.raceElapsed * 2.8 - idx * 0.9);
        mat.emissiveIntensity = 0.8 + wave * 0.65;
      });

      // Single-pass pit box state lookup + gated crew animation (idle crews sleep)
      this.pitServicingByTeam.clear();
      this.pitActiveTeams.clear();
      for (const r of this.racers) {
        const inBox = r.isPlayer ? this.pitGuidedStage === 'box' : r.pitStage === 'box';
        if (inBox) {
          this.pitServicingByTeam.set(r.team.id, r);
          continue;
        }
        const isReady = r.isPlayer && this.pitGuidedStage === 'ready_release';
        const isExit = r.isPlayer ? this.pitGuidedStage === 'exit' : r.pitStage === 'exit';
        if (isReady) {
          this.pitActiveTeams.add(r.team.id);
        } else if (isExit) {
          const teamBox = this.track.pitBoxes[r.team.id];
          if (teamBox && this.wrappedSampleDist(teamBox.sampleIndex, r.car.lastSampleIdx) <= 18) {
            this.pitActiveTeams.add(r.team.id);
          }
        }
      }

      for (const teamId in this.track.pitBoxes) {
        const box = this.track.pitBoxes[teamId];
        const servicingAgent = this.pitServicingByTeam.get(teamId);
        const isReadyOrExiting = this.pitActiveTeams.has(teamId);
        const wasActive = this.pitLastActiveTeams.has(teamId);

        if (servicingAgent) {
          const prog = THREE.MathUtils.clamp(
            servicingAgent.isPlayer
              ? 1 - this.pitServingTimer / Math.max(0.1, this.pitTotalTime)
              : 1 - servicingAgent.pitBoxTimer / Math.max(0.1, servicingAgent.pitTotalBoxDuration),
            0,
            1
          );
          box.crew.updateAnimation(
            true,
            prog,
            this.raceElapsed,
            servicingAgent.pitInitialCompound,
            servicingAgent.pitTargetCompound
          );
          box.gantryLights.red.emissiveIntensity = prog < 0.78 ? 1.85 : 0.08;
          box.gantryLights.amber.emissiveIntensity = prog >= 0.78 ? 1.85 : 0.08;
          box.gantryLights.green.emissiveIntensity = 0.08;
          if (!wasActive) this.pitLastActiveTeams.add(teamId);
        } else if (isReadyOrExiting) {
          if (wasActive) {
            box.crew.updateAnimation(false, 0, this.raceElapsed);
          }
          box.gantryLights.red.emissiveIntensity = 0.08;
          box.gantryLights.amber.emissiveIntensity = 0.08;
          box.gantryLights.green.emissiveIntensity = 1.95;
          if (!wasActive) this.pitLastActiveTeams.add(teamId);
        } else if (wasActive) {
          box.crew.updateAnimation(false, 0, this.raceElapsed);
          box.gantryLights.red.emissiveIntensity = 0.08;
          box.gantryLights.amber.emissiveIntensity = 0.08;
          box.gantryLights.green.emissiveIntensity = 0.08;
          this.pitLastActiveTeams.delete(teamId);
        }
      }

      // Automated Race Engineer Radio Alerts throttled to 2 Hz (avoids per-frame forecast scans)
      this.weatherAlertAccum += dt;
      if (this.racePhase === 'racing' && this.radioTimer <= 0 && this.weatherAlertAccum >= 0.5) {
        this.weatherAlertAccum = 0;
        const pCar = this.playerAgent.car;
        const onSlicks =
          pCar.tires.compound === 'soft' ||
          pCar.tires.compound === 'medium' ||
          pCar.tires.compound === 'hard';
        const onGroovedWet = pCar.tires.compound === 'inter' || pCar.tires.compound === 'wet';
        const pMetrics = computeTireWeatherGripMetrics(
          pCar.tires.compound,
          pCar.tires.wear,
          pCar.tires.temp,
          this.trackWetness,
          pCar.velocity.length() * 3.6
        );
        const pitMandatory =
          this.config.mode !== 'qualifying' &&
          this.config.mode !== 'test_drive' &&
          this.config.laps >= 3;
        const lapsRemaining = Math.max(0, this.config.laps - this.playerAgent.lap);
        const forecastList = this.getWeatherForecastWindows();
        const nextFront = forecastList[0];

        const alertCross = this.simulateWeatherCrossovers(60);
        const rainAlertKey = nextFront
          ? `${this.isMultiplayer ? 'mp' : this.weatherPlanIdx}_${nextFront.phase}_${Math.floor(nextFront.startsInSec / 10)}`
          : '';

        if (
          nextFront &&
          nextFront.phase === 'heavy_rain' &&
          nextFront.startsInSec <= 26 &&
          this.lastWeatherAlertKey !== rainAlertKey &&
          pCar.tires.compound !== 'wet' &&
          lapsRemaining >= 1
        ) {
          this.lastWeatherAlertKey = rainAlertKey;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Weather radar: heavy rain arriving in ~${nextFront.startsInSec}s (Lap ${nextFront.estimatedLap}). ${onGroovedWet ? 'Switch from Inters to Full Wets.' : 'Prepare pit call for Full Wets.'}`
          );
        } else if (
          nextFront &&
          nextFront.phase === 'light_rain' &&
          nextFront.startsInSec <= 26 &&
          this.lastWeatherAlertKey !== rainAlertKey &&
          onSlicks &&
          lapsRemaining >= 1
        ) {
          this.lastWeatherAlertKey = rainAlertKey;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Weather radar: light rain arriving in ~${nextFront.startsInSec}s (Lap ${nextFront.estimatedLap}). Prepare pit call for Intermediates.`
          );
        } else if (
          onGroovedWet &&
          alertCross.dryEtaSec !== null &&
          alertCross.dryEtaSec <= 18 &&
          (this.weatherPhase === 'clear' || this.weatherPhase === 'overcast') &&
          (!nextFront || nextFront.phase === 'clear' || nextFront.phase === 'overcast') &&
          !this.dryingRadioSent &&
          lapsRemaining >= 1
        ) {
          this.dryingRadioSent = true;
          const dryLap = this.estimateArrivalLap(alertCross.dryEtaSec);
          const recSlick = TIRE_COMPOUND_SPECS[this.getRecommendedCompound(lapsRemaining)].label;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Track dries to slick crossover in ~${alertCross.dryEtaSec}s (Lap ${dryLap}). Box for ${recSlick}s when ready.`
          );
        } else if (
          onGroovedWet &&
          this.trackWetness < 0.22 &&
          (this.weatherPhase === 'clear' || this.weatherPhase === 'overcast') &&
          (!nextFront || nextFront.phase === 'clear' || nextFront.phase === 'overcast') &&
          !this.dryingRadioSent &&
          lapsRemaining >= 1
        ) {
          this.dryingRadioSent = true;
          const recSlick = TIRE_COMPOUND_SPECS[this.getRecommendedCompound(lapsRemaining)].label;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Dry line is established and radar stays clear. Box for ${recSlick}s now.`
          );
        } else if (this.rainIntensity > 0.20 && onSlicks && !this.rainRadioSent) {
          this.rainRadioSent = true;
          const recWet =
            alertCross.wetEtaSec !== null && alertCross.wetEtaSec <= 14 ? 'Full Wet' : 'Intermediate';
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Rain is hitting the surface now — slicks are losing grip. Box for ${recWet} tires.`
          );
        } else if (onGroovedWet && pMetrics.isOverheating && !this.overheatRadioSent) {
          this.overheatRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Your ${TIRE_COMPOUND_SPECS[pCar.tires.compound].label}s are running hot on the drying track! Consider boxing for slicks.`
          );
        } else if (
          (pCar.damage.frontWingLeft < 60 ||
            pCar.damage.frontWingRight < 60 ||
            pCar.damage.floor < 65) &&
          !this.damageRadioSent
        ) {
          this.damageRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Aero damage detected. Box at ${this.playerAgent.team.shortName} bay for nose repair.`
          );
        } else if (pCar.tires.wear > 72 && !this.wearRadioSent) {
          this.wearRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Rear tires are fading. ${this.playerAgent.team.shortName} pit window is open.`
          );
        } else if (
          pitMandatory &&
          this.playerAgent.pitStops === 0 &&
          this.playerAgent.lap >= 2 &&
          !this.mandatoryPitRadioSent
        ) {
          this.mandatoryPitRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Mandatory pit stop required. Your ${this.playerAgent.team.shortName} crew is ready.`
          );
        }
      }
    } else {
      this.audio.update(4000, 0, 0, 0, this.assists.audioVolume, true, false);
    }

    if (
      !this.isMultiplayer &&
      !this.paused &&
      (this.racePhase === 'racing' || this.racePhase === 'pitting')
    ) {
      this.replaySampleAccum += dt;
      if (this.replaySampleAccum >= REPLAY_STEP_SEC) {
        this.replaySampleAccum -= REPLAY_STEP_SEC;
        this.recordReplayFrame();
      }
      if (!this.rivalRadioSent && this.config.rivalDriverCode && this.raceElapsed > 18 && this.radioTimer <= 0) {
        const rivalAgent = this.racers.find((r) => r.isRival && !r.car.retired);
        if (rivalAgent && Math.abs(rivalAgent.totalProgress - this.playerAgent.totalProgress) < 0.032) {
          this.rivalRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            `Championship rival ${rivalAgent.code} is right in your gearbox — keep the pace up and race clean!`
          );
        }
      }
    }

    if (this.isMultiplayer) {
      this.mpTelemetrySendAccum += dt;
      if (this.mpTelemetrySendAccum >= 0.032) {
        this.mpTelemetrySendAccum = 0;
        this.sendMultiplayerTelemetryNow();
      }
    }

    this.telemetryThrottle += dt;
    this.heavyTelemetryAccumSec += dt;
    if (!this.paused && this.telemetryThrottle >= 0.1) {
      this.telemetryThrottle = 0;
      this.emitTelemetry(activeInputs);
    }

    if (!this.contextLost && !tabHidden) {
      if (this.resolvedQuality > 0 && !this.isSoftwareGl && this.shadowSnapMoved) {
        const mod =
          this.trafficTrimLevel === 2
            ? 10
            : this.trafficTrimLevel === 1
              ? 8
              : this.resolvedQuality === 1
                ? 6
                : 4;
        this.shadowFrameParity = (this.shadowFrameParity + 1) % mod;
        if (this.shadowFrameParity === 0) {
          this.renderer.shadowMap.needsUpdate = true;
          this.shadowSnapMoved = false;
        }
      }
      this.renderActiveFrame(dt, false);
    }

    if (this.isSoftwareGl && !this.contextLost && !tabHidden) {
      this.afterDraw(this.tick);
    } else {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  public dispose() {
    this.disposed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.clearScheduledTimeout();
    this.clearPendingGpuSync();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    window.removeEventListener('resize', this.handleResize);
    this.resizeObserver?.disconnect();
    window.removeEventListener('pointerdown', this.unlockAudio);
    window.removeEventListener('keydown', this.unlockAudio);
    this.inputManager.detach();
    this.audio.dispose();

    this.racers.forEach((r) => r.rig.dispose());
    this.racers.length = 0;
    this.nameTagTextures.forEach((t) => t.dispose());
    this.nameTagTextures.length = 0;
    this.nameTagMaterials.forEach((m) => m.dispose());
    this.nameTagMaterials.length = 0;
    this.podiumRig.dispose();
    this.track.dispose();
    this.textures.dispose();
    this.rainPoints.geometry.dispose();
    (this.rainPoints.material as THREE.Material).dispose();
    this.rainTexture?.dispose();
    this.sprayPoints.geometry.dispose();
    (this.sprayPoints.material as THREE.Material).dispose();
    this.sprayTexture?.dispose();
    this.sparkPoints.geometry.dispose();
    (this.sparkPoints.material as THREE.Material).dispose();
    this.sparkTexture?.dispose();
    this.damageSmokePoints.geometry.dispose();
    (this.damageSmokePoints.material as THREE.Material).dispose();
    this.smokeTexture?.dispose();
    this.gravelDustPoints.geometry.dispose();
    (this.gravelDustPoints.material as THREE.Material).dispose();
    this.gravelDustTexture?.dispose();
    this.gravelPebblePoints.geometry.dispose();
    (this.gravelPebblePoints.material as THREE.Material).dispose();
    this.debrisGeo?.dispose();
    this.debrisMat?.dispose();
    this.debrisPool.length = 0;
    for (const p of this.detachedAeroPieces) {
      this.scene.remove(p.obj);
    }
    this.detachedAeroPieces.length = 0;
    this.playerLapAnalytics.length = 0;
    this.playerStints.length = 0;
    this.weatherTimeline.length = 0;
    this.weatherPlan.length = 0;
    this.replayBuffer.length = 0;
    this.replaySavedLivePoses.length = 0;
    this.replayHighlights.length = 0;
    this.qualiAiBenchmarks.length = 0;
    this.incidentLog.length = 0;
    this.stewardPairCooldowns.clear();
    this.skyDome?.dispose();
    this.envSkyDome?.dispose();
    this.dynamicEnvTex?.dispose();
    this.dynamicEnvTex = null;
    this.studioEnvTex?.dispose();
    this.studioEnvTex = null;
    this.envPmrem?.dispose();
    this.scene.environment = null;
    for (let i = 0; i < this.nightPoolLights.length; i++) {
      this.scene.remove(this.nightPoolLights[i]);
    }
    this.nightPoolLights.length = 0;
    this.detachedPiecePool.length = 0;
    this.composer?.dispose();
    this.composer = null;
    this.postPass = null;
    this.planarReflTarget?.dispose();
    this.planarReflTarget = null;
    this.planarCam = null;
    this.renderer.renderLists?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

function IDLE_RPM_HOVER(t: number): number {
  return 4200 + Math.sin(t * 24) * 140;
}
