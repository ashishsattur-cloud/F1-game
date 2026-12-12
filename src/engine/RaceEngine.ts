import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AssistSettings,
  CameraMode,
  DamageState,
  RaceLaunchConfig,
  RadioTransmission,
  TeamSpecs,
  TelemetrySnapshot,
  TireCompound,
  WeatherPhase,
} from '../types/game';
import { CIRCUITS, TEAMS, TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';
import { createProceduralTextures, TextureBundle } from './textures';
import { buildF1CarModel, F1CarRig } from './carModel';
import { buildCircuit, BuiltTrack } from './trackBuilder';
import { buildPodiumCeremonyRig, PodiumCeremonyRig, PodiumWinnerInfo } from './podiumCeremony';
import {
  CarDynamicState,
  createInitialCarState,
  PhysicsInputs,
  stepVehiclePhysics,
  UpgradeMultipliers,
} from './physics';
import { InputManager } from './input';
import { ProceduralF1Audio } from './audio';

interface RacerAgent {
  id: string;
  name: string;
  code: string;
  team: TeamSpecs;
  skill: number;
  isPlayer: boolean;
  car: CarDynamicState;
  rig: F1CarRig;
  lap: number;
  totalProgress: number; // lap + sample.t
  lastT: number;
  currentLapStartTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  finished: boolean;
  finishTime: number | null;
  aiLaneOffset: number;
  aiTargetLaneOffset: number;
  pitting: boolean;
  pitStops: number;
  pitStage: 'none' | 'entry' | 'box' | 'exit';
  pitBoxTimer: number;
  aiPitTargetLap: number;
}

interface DebrisParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

const CAMERA_MODES: CameraMode[] = ['chase', 'tcam', 'cockpit', 'nose', 'broadcast'];
const WEATHER_CYCLE: WeatherPhase[] = ['clear', 'overcast', 'light_rain', 'heavy_rain', 'overcast', 'clear'];
const TIRE_COMPOUND_CYCLE: TireCompound[] = ['soft', 'medium', 'hard', 'inter', 'wet'];

// Pre-allocated scratch vectors for zero-GC render loop
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _skyColorA = new THREE.Color();
const _skyColorB = new THREE.Color();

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

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fog: THREE.FogExp2;
  private textures: TextureBundle;
  private track: BuiltTrack;
  private podiumRig: PodiumCeremonyRig;

  private racers: RacerAgent[] = [];
  private playerAgent!: RacerAgent;
  private inputManager = new InputManager();
  private audio = new ProceduralF1Audio();

  private cameraMode: CameraMode = 'chase';
  private paused = false;
  private disposed = false;
  private frameId = 0;
  private lastFrameMs = 0;

  // Countdown & Race clock
  private racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' = 'countdown';
  private podiumCeremonyMode: 'none' | 'victory' | 'podium' = 'none';
  private podiumElapsed = 0;
  private countdownTimer = 0;
  private lastCountdownLight = 0;
  private raceElapsed = 0;

  // Pit Stop state
  private pitRequested = false;
  private nextPitCompound: TireCompound = 'medium';
  private repairInPit = true;
  private pitServingTimer = 0;
  private pitTotalTime = 2.8;
  private pitGuidedStage: 'none' | 'entry' | 'box' | 'exit' = 'none';
  private pitPenaltySec = 0;

  // Weather state
  private weatherPhase: WeatherPhase = 'clear';
  private weatherCycleIdx = 0;
  private weatherTimer = 35;
  private rainIntensity = 0;
  private trackWetness = 0;
  private rainPoints!: THREE.Points;
  private rainPositions!: Float32Array;
  private sprayPoints!: THREE.Points;
  private sprayPositions!: Float32Array;
  private sprayVelocities: Float32Array = new Float32Array(240 * 3);
  private sprayCursor = 0;
  private debrisPool: DebrisParticle[] = [];
  private debrisGroup = new THREE.Group();

  // Penalties & Camera smoothness
  private penaltiesSec = 0;
  private offTrackAccum = 0;
  private currentCamFov = 64;
  private currentCamRoll = 0;
  private smoothCamPos = new THREE.Vector3();
  private smoothCamLook = new THREE.Vector3();
  private camInitialized = false;
  private telemetryThrottle = 0;
  private broadcastAnchor = new THREE.Vector3();
  private broadcastSampleIdx = -999;

  // Driver-Crew Team Radio Queue
  private activeRadio: RadioTransmission | null = null;
  private radioTimer = 0;
  private radioSeq = 0;
  private startRadioSent = false;
  private rainRadioSent = false;
  private wearRadioSent = false;
  private damageRadioSent = false;
  private mandatoryPitRadioSent = false;
  private pendingEngineerReplyTimer = 0;
  private pendingEngineerReplyText = '';

  constructor(
    container: HTMLElement,
    config: RaceLaunchConfig,
    upgrades: UpgradeMultipliers,
    assists: AssistSettings,
    onTelemetry: (snap: TelemetrySnapshot) => void,
    onPauseToggle: () => void
  ) {
    this.container = container;
    this.config = config;
    this.upgrades = upgrades;
    this.assists = { ...assists };
    this.onTelemetry = onTelemetry;
    this.onPauseToggle = onPauseToggle;

    this.isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const circuitDef = CIRCUITS[config.circuitId];
    this.scene.background = new THREE.Color(circuitDef.skyColorClear);
    this.fog = new THREE.FogExp2(circuitDef.skyColorClear, 0.0012);
    this.scene.fog = this.fog;

    // Studio environment map for PBR car paint & metallic surfaces
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      64,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      2600
    );

    // Warm/Cool Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(0xa5d8ff, 0x3b4252, 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.85);
    this.sunLight.position.set(160, 260, 120);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.camera.near = 20;
      this.sunLight.shadow.camera.far = 650;
      const d = 140;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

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

    // Spawn 10-Car Grid
    this.spawnGrid();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.inputManager.attach();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('pointerdown', this.unlockAudio);
    window.addEventListener('keydown', this.unlockAudio);

    this.lastFrameMs = performance.now();
    this.tick();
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
  };

  private initWeatherAndParticles() {
    if (this.config.weatherPreset === 'dynamic') {
      this.weatherPhase = 'clear';
      this.weatherCycleIdx = 0;
      this.weatherTimer = 28;
    } else {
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

    // Rain particle streaks
    const rainCount = 900;
    this.rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 65;
      this.rainPositions[i * 3 + 1] = Math.random() * 26;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 65;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({
      color: 0xcbd5e1,
      size: 0.22,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainPoints = new THREE.Points(rainGeo, rainMat);
    this.rainPoints.frustumCulled = false;
    this.scene.add(this.rainPoints);

    // Tire spray & sparks points
    const sprayCount = 240;
    this.sprayPositions = new Float32Array(sprayCount * 3);
    for (let i = 0; i < sprayCount * 3; i++) this.sprayPositions[i] = -9999;
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    const sprayMat = new THREE.PointsMaterial({
      color: 0xdbeafe,
      size: 0.48,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.scene.add(this.sprayPoints);
  }

  private spawnGrid() {
    const playerTeam = TEAMS.find((t) => t.id === this.config.teamId) ?? TEAMS[0];
    const gridDrivers: Array<{
      id: string;
      name: string;
      code: string;
      team: TeamSpecs;
      skill: number;
      isPlayer: boolean;
    }> = [];

    if (this.config.mode === 'qualifying') {
      gridDrivers.push({
        id: 'player',
        name: 'YOU',
        code: 'YOU',
        team: playerTeam,
        skill: 1.0,
        isPlayer: true,
      });
    } else {
      // Build 10-car field across the 5 constructors (replacing 2nd driver of player's team)
      const aiPool: typeof gridDrivers = [];
      TEAMS.forEach((team) => {
        team.drivers.forEach((drv, idx) => {
          if (team.id === playerTeam.id && idx === 1) return;
          aiPool.push({
            id: `${team.id}_${drv.code}`,
            name: drv.name,
            code: drv.code,
            team,
            skill: drv.skill,
            isPlayer: false,
          });
        });
      });

      const playerSlot = THREE.MathUtils.clamp(this.config.gridStartPosition - 1, 0, 9);
      for (let slot = 0; slot < 10; slot++) {
        if (slot === playerSlot) {
          gridDrivers.push({
            id: 'player',
            name: 'YOU',
            code: 'YOU',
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
    const isQuali = this.config.mode === 'qualifying';
    this.nextPitCompound = this.config.startingCompound;

    gridDrivers.forEach((entry, idx) => {
      // Staggered 2-wide F1 starting grid behind start/finish line
      const rowOffsetSamples = isQuali ? -28 : -(idx * 3 + 4);
      const sampleIdx = (rowOffsetSamples + totalSamples * 4) % totalSamples;
      const sample = this.track.samples[sampleIdx];
      const sideOffset = isQuali ? 0 : idx % 2 === 0 ? -2.6 : 2.6;

      const startPos = sample.point.clone().addScaledVector(sample.right, sideOffset);
      const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);

      const compound: TireCompound = entry.isPlayer
        ? this.config.startingCompound
        : this.weatherPhase === 'heavy_rain'
          ? 'wet'
          : this.weatherPhase === 'light_rain'
            ? 'inter'
            : idx % 3 === 0
              ? 'soft'
              : 'medium';

      const car = createInitialCarState(entry.id, startPos, heading, compound, sampleIdx);
      const rig = buildF1CarModel(entry.team, this.textures, compound);
      rig.root.position.copy(startPos);
      rig.root.rotation.y = heading;
      this.scene.add(rig.root);

      const agent: RacerAgent = {
        id: entry.id,
        name: entry.name,
        code: entry.code,
        team: entry.team,
        skill: entry.skill,
        isPlayer: entry.isPlayer,
        car,
        rig,
        lap: 1,
        totalProgress: sample.t - 1, // behind start line before crossing lap 1 start
        lastT: sample.t,
        currentLapStartTime: 0,
        lastLapTime: null,
        bestLapTime: null,
        finished: false,
        finishTime: null,
        aiLaneOffset: sideOffset,
        aiTargetLaneOffset: (Math.random() - 0.5) * 3.0,
        pitting: false,
        pitStops: 0,
        pitStage: 'none',
        pitBoxTimer: 0,
        aiPitTargetLap:
          this.config.laps >= 3
            ? 2 + (idx % Math.max(1, this.config.laps - 2))
            : 999,
      };
      this.racers.push(agent);
      if (entry.isPlayer) {
        this.playerAgent = agent;
      }
    });

    // Highlight player's constructor pit bay stop frame in gold
    const playerBox = this.track.pitBoxes[playerTeam.id];
    if (playerBox) {
      playerBox.stopFrameMat.color.setHex(0xfacc15);
    }

    if (isQuali) {
      // Flying start for Qualifying hotlap!
      this.racePhase = 'racing';
      this.countdownTimer = 99;
      const pSample = this.track.samples[this.playerAgent.car.lastSampleIdx];
      this.playerAgent.car.velocity.copy(pSample.tangent).multiplyScalar(62); // ~223 km/h flying approach
      this.playerAgent.car.gear = 6;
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
    if (!this.playerAgent || this.racePhase === 'finished') return;
    const pCar = this.playerAgent.car;
    const tireLife = Math.max(0, Math.round(100 - pCar.tires.wear));
    const wetPct = Math.round(this.trackWetness * 100);
    const pitMandatory = this.config.mode !== 'qualifying' && this.config.laps >= 3;
    const pitNote =
      pitMandatory && this.playerAgent.pitStops === 0
        ? `Mandatory stop open at ${this.playerAgent.team.shortName} bay.`
        : `Next tire set ${TIRE_COMPOUND_SPECS[this.nextPitCompound].label} ready.`;

    this.pushRadio('driver', 'DRIVER · YOU', 'Radio check. Give me tire, weather, and pit status.');
    this.pendingEngineerReplyText = `Copy! ${TIRE_COMPOUND_SPECS[pCar.tires.compound].short} tires at ${tireLife}%, track ${wetPct}% wet. ${pitNote}`;
    this.pendingEngineerReplyTimer = 1.9;
  }

  public setCameraMode(mode: CameraMode) {
    this.cameraMode = mode;
  }

  public cycleCameraMode(): CameraMode {
    const idx = CAMERA_MODES.indexOf(this.cameraMode);
    this.cameraMode = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
    return this.cameraMode;
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
  }

  public updateAssists(next: AssistSettings) {
    this.assists = { ...next };
    this.track.racingLineMesh.visible = next.racingLine;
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
        'DRIVER · YOU',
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

  private spawnDebris(worldPos: THREE.Vector3, count: number, colorHex = 0x161920) {
    const geo = new THREE.BoxGeometry(0.18, 0.04, 0.24);
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.7 });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(worldPos);
      mesh.position.y += 0.25;
      this.debrisGroup.add(mesh);
      this.debrisPool.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 14,
          4 + Math.random() * 8,
          (Math.random() - 0.5) * 14
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18
        ),
        life: 1.6 + Math.random() * 0.8,
      });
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
  }

  private updateWeather(dt: number) {
    if (this.config.weatherPreset === 'dynamic' && this.racePhase !== 'countdown') {
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        this.weatherCycleIdx = (this.weatherCycleIdx + 1) % WEATHER_CYCLE.length;
        this.weatherPhase = WEATHER_CYCLE[this.weatherCycleIdx];
        this.weatherTimer = 24 + Math.random() * 14;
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
            ? Math.max(0.05, this.trackWetness * 0.98)
            : 0;

    this.rainIntensity = THREE.MathUtils.damp(this.rainIntensity, targetRain, 0.35, dt);
    this.trackWetness = THREE.MathUtils.damp(
      this.trackWetness,
      targetWet,
      targetWet > this.trackWetness ? 0.18 : 0.06,
      dt
    );

    // Update sky, fog, lighting, and wet track specular reflection
    const circuitDef = CIRCUITS[this.config.circuitId];
    _skyColorA.set(circuitDef.skyColorClear);
    _skyColorB.set(circuitDef.skyColorRain);
    const overcastMix =
      this.weatherPhase === 'clear' ? 0 : this.weatherPhase === 'overcast' ? 0.65 : 1.0;
    _skyColorA.lerp(_skyColorB, Math.max(overcastMix, this.rainIntensity));

    (this.scene.background as THREE.Color).copy(_skyColorA);
    this.fog.color.copy(_skyColorA);
    this.fog.density = THREE.MathUtils.lerp(0.0011, 0.0038, Math.max(overcastMix * 0.5, this.rainIntensity));

    this.sunLight.intensity = THREE.MathUtils.lerp(1.9, 0.62, Math.max(overcastMix * 0.7, this.rainIntensity));
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.74, 0.46, this.rainIntensity);

    // Wet asphalt becomes reflective & darker!
    this.track.asphaltMaterial.roughness = THREE.MathUtils.lerp(0.84, 0.16, this.trackWetness);
    this.track.asphaltMaterial.metalness = THREE.MathUtils.lerp(0.08, 0.35, this.trackWetness);

    // Animate Rain streaks around active camera
    const rainMat = this.rainPoints.material as THREE.PointsMaterial;
    rainMat.opacity = this.rainIntensity * 0.65;
    if (this.rainIntensity > 0.03) {
      const cx = this.camera.position.x;
      const cy = this.camera.position.y;
      const cz = this.camera.position.z;
      for (let i = 0; i < this.rainPositions.length; i += 3) {
        this.rainPositions[i + 1] -= (26 + this.rainIntensity * 14) * dt;
        if (this.rainPositions[i + 1] < cy - 8) {
          this.rainPositions[i] = cx + (Math.random() - 0.5) * 65;
          this.rainPositions[i + 1] = cy + 16 + Math.random() * 12;
          this.rainPositions[i + 2] = cz + (Math.random() - 0.5) * 65;
        }
      }
      this.rainPoints.geometry.attributes.position.needsUpdate = true;
    }

    // Update spray particles
    for (let i = 0; i < 240; i++) {
      const idx = i * 3;
      if (this.sprayPositions[idx + 1] > -100) {
        this.sprayPositions[idx] += this.sprayVelocities[idx] * dt;
        this.sprayPositions[idx + 1] += this.sprayVelocities[idx + 1] * dt;
        this.sprayPositions[idx + 2] += this.sprayVelocities[idx + 2] * dt;
        this.sprayVelocities[idx + 1] -= 5.5 * dt;
        if (this.sprayPositions[idx + 1] < -1) {
          this.sprayPositions[idx + 1] = -9999;
        }
      }
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;

    // Update carbon-fiber debris particles
    for (let i = this.debrisPool.length - 1; i >= 0; i--) {
      const d = this.debrisPool[i];
      d.life -= dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.vel.y -= 16 * dt;
      d.mesh.rotation.x += d.rotVel.x * dt;
      d.mesh.rotation.y += d.rotVel.y * dt;
      if (d.life <= 0) {
        this.debrisGroup.remove(d.mesh);
        this.debrisPool.splice(i, 1);
      }
    }
  }

  private computeAiInputs(agent: RacerAgent, dt: number): PhysicsInputs {
    const car = agent.car;
    const samples = this.track.samples;
    const total = samples.length;
    const curIdx = car.lastSampleIdx;
    const curSample = samples[curIdx];
    const pitMandatory = this.config.mode !== 'qualifying' && this.config.laps >= 3;

    // Trigger compulsory or weather pit stop when AI enters pit entry zone
    const needsWetTires =
      this.trackWetness > 0.45 &&
      car.tires.compound !== 'inter' &&
      car.tires.compound !== 'wet';
    const shouldPit =
      (pitMandatory && agent.pitStops === 0 && agent.lap >= agent.aiPitTargetLap) ||
      (needsWetTires && agent.lap < this.config.laps);

    if (
      agent.pitStage === 'none' &&
      shouldPit &&
      curSample.inPitZone &&
      Math.abs(curSample.pitOffset) > 1.3
    ) {
      agent.pitStage = 'entry';
      agent.pitting = true;
    }

    // Handle AI pit-lane traversal & box service
    if (agent.pitStage === 'box') {
      car.velocity.multiplyScalar(0.84);
      car.rpm = IDLE_RPM_HOVER(this.raceElapsed);
      agent.pitBoxTimer -= dt;
      if (agent.pitBoxTimer <= 0) {
        const nextComp: TireCompound =
          this.trackWetness > 0.65
            ? 'wet'
            : this.trackWetness > 0.3
              ? 'inter'
              : car.tires.compound === 'soft'
                ? 'medium'
                : 'hard';
        car.tires.compound = nextComp;
        car.tires.wear = 0;
        car.tires.temp = 82;
        agent.rig.setTireCompound(nextComp);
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
      };
    }

    if (agent.pitStage === 'entry' || agent.pitStage === 'exit') {
      const lookSample = samples[(curIdx + 6) % total];
      this.track.getPitLaneCenter(lookSample, _v2);
      _v1.subVectors(_v2, car.position);
      const targetHeading = Math.atan2(-_v1.x, -_v1.z);
      let angleDiff = targetHeading - car.heading;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      const steer = THREE.MathUtils.clamp(-angleDiff * 2.5, -1, 1);

      const myBoxIdx = this.getTeamBoxIndex(agent.team.id);
      const distToBox = this.wrappedSampleDist(curIdx, myBoxIdx);
      if (agent.pitStage === 'entry' && distToBox <= 2) {
        agent.pitStage = 'box';
        agent.pitBoxTimer = 2.4;
      } else if (agent.pitStage === 'exit' && !curSample.inPitZone) {
        agent.pitStage = 'none';
        agent.pitting = false;
      }

      const speedKmh = car.velocity.length() * 3.6;
      return {
        throttle: speedKmh < 78 ? 0.55 : 0.1,
        brake: speedKmh > 82 ? 0.4 : 0,
        steer,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
      };
    }

    // Standard AI racing line & cornering
    const steerSample = samples[(curIdx + 10) % total];
    const brakeSampleA = samples[(curIdx + 20) % total];
    const brakeSampleB = samples[(curIdx + 36) % total];

    let desiredLane = agent.aiTargetLaneOffset;
    for (const other of this.racers) {
      if (other === agent) continue;
      const distSq = car.position.distanceToSquared(other.car.position);
      if (distSq < 100) {
        _v1.subVectors(other.car.position, car.position);
        const relLat = _v1.dot(steerSample.right);
        desiredLane = relLat > 0 ? -this.track.halfWidth * 0.45 : this.track.halfWidth * 0.45;
      }
    }
    agent.aiLaneOffset = THREE.MathUtils.damp(agent.aiLaneOffset, desiredLane, 2.5, dt);

    _v2.copy(steerSample.point).addScaledVector(steerSample.right, agent.aiLaneOffset);
    _v1.subVectors(_v2, car.position);
    const targetHeading = Math.atan2(-_v1.x, -_v1.z);

    let angleDiff = targetHeading - car.heading;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

    const steer = THREE.MathUtils.clamp(-angleDiff * 2.1, -1, 1);

    const maxCurv = Math.max(
      steerSample.curvature,
      brakeSampleA.curvature * 1.05,
      brakeSampleB.curvature * 0.9
    );

    const wetCaution = 1 - this.trackWetness * 0.24;
    const cornerTargetMs =
      maxCurv > 0.22
        ? 28
        : maxCurv > 0.14
          ? 42
          : maxCurv > 0.08
            ? 60
            : maxCurv > 0.04
              ? 78
              : 96;

    const targetSpeedMs = cornerTargetMs * agent.skill * wetCaution;
    const speedMs = car.velocity.length();

    let throttle = 0;
    let brake = 0;
    if (speedMs < targetSpeedMs - 2) {
      throttle = THREE.MathUtils.clamp((targetSpeedMs - speedMs) * 0.12 + 0.55, 0.35, 1);
    } else if (speedMs > targetSpeedMs + 3.5) {
      brake = THREE.MathUtils.clamp((speedMs - targetSpeedMs) * 0.09, 0.15, 0.95);
    } else {
      throttle = 0.45;
    }

    return {
      throttle,
      brake,
      steer,
      shiftUp: false,
      shiftDown: false,
      drsToggle: car.drsAvailable && !car.drsActive && throttle > 0.85,
      ersHold: speedMs > 45 && maxCurv < 0.05 && car.ersBattery > 40,
    };
  }

  private resolveCarCollisions() {
    for (let i = 0; i < this.racers.length; i++) {
      for (let j = i + 1; j < this.racers.length; j++) {
        const a = this.racers[i].car;
        const b = this.racers[j].car;
        if (a.inPitLane || b.inPitLane) continue;
        _v1.subVectors(b.position, a.position);
        _v1.y = 0;
        const dist = _v1.length();
        const minDist = 2.55;
        if (dist > 0.01 && dist < minDist) {
          _v1.divideScalar(dist);
          const overlap = minDist - dist;
          a.position.addScaledVector(_v1, -overlap * 0.5);
          b.position.addScaledVector(_v1, overlap * 0.5);

          _v2.subVectors(b.velocity, a.velocity);
          const relVn = _v2.dot(_v1);
          if (relVn < 0) {
            const impulse = -0.85 * relVn;
            a.velocity.addScaledVector(_v1, -impulse);
            b.velocity.addScaledVector(_v1, impulse);

            if (Math.abs(relVn) > 4.5 && (this.racers[i].isPlayer || this.racers[j].isPlayer)) {
              const dmg = THREE.MathUtils.clamp(Math.abs(relVn) * 1.4, 2, 18);
              const playerCar = this.playerAgent.car;
              playerCar.damage.frontWingLeft = Math.max(0, playerCar.damage.frontWingLeft - dmg * 0.6);
              playerCar.damage.frontWingRight = Math.max(0, playerCar.damage.frontWingRight - dmg * 0.6);
              playerCar.damage.suspension = Math.max(15, playerCar.damage.suspension - dmg * 0.35);
              this.audio.playImpact(Math.abs(relVn));
              _v3.copy(a.position).lerp(b.position, 0.5);
              this.spawnDebris(_v3, 6, 0x1e293b);
            }
          }
        }
      }
    }
  }

  private handlePitLaneAutomation(dt: number): PhysicsInputs | null {
    const pCar = this.playerAgent.car;
    const samples = this.track.samples;
    const total = samples.length;
    const curSample = samples[pCar.lastSampleIdx];

    if (this.pitGuidedStage === 'none') {
      if (this.pitRequested && curSample.inPitZone && Math.abs(curSample.pitOffset) > 1.5) {
        this.pitGuidedStage = 'entry';
        this.playerAgent.pitting = true;
      } else {
        return null;
      }
    }

    if (this.pitGuidedStage === 'box') {
      pCar.velocity.multiplyScalar(0.85);
      pCar.rpm = IDLE_RPM_HOVER(this.raceElapsed);
      this.racePhase = 'pitting';
      this.pitServingTimer -= dt;
      if (this.pitServingTimer <= 0) {
        // Apply new tire compound & repairs!
        pCar.tires.compound = this.nextPitCompound;
        pCar.tires.wear = 0;
        pCar.tires.temp = 82;
        this.playerAgent.rig.setTireCompound(this.nextPitCompound);
        if (this.repairInPit) {
          pCar.damage.frontWingLeft = 100;
          pCar.damage.frontWingRight = 100;
          pCar.damage.rearWing = 100;
          pCar.damage.floor = 100;
          pCar.damage.suspension = 100;
          pCar.damage.powerUnit = 100;
        }
        this.pitGuidedStage = 'exit';
        this.pitRequested = false;
        this.playerAgent.pitStops += 1;
        this.racePhase = 'racing';
        this.pushRadio(
          'crew',
          `${this.playerAgent.team.shortName} PIT CREW`,
          `Clean stop on ${TIRE_COMPOUND_SPECS[this.nextPitCompound].label}s! Green light, go go go!`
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

    // Steer cleanly along pit lane center
    const lookSample = samples[(pCar.lastSampleIdx + 6) % total];
    this.track.getPitLaneCenter(lookSample, _v2);
    _v1.subVectors(_v2, pCar.position);
    const targetHeading = Math.atan2(-_v1.x, -_v1.z);
    let angleDiff = targetHeading - pCar.heading;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
    const steer = THREE.MathUtils.clamp(-angleDiff * 2.6, -1, 1);

    const playerBoxIdx = this.getTeamBoxIndex(this.playerAgent.team.id);
    const distToBox = this.wrappedSampleDist(pCar.lastSampleIdx, playerBoxIdx);
    if (this.pitGuidedStage === 'entry' && distToBox <= 2) {
      this.pitGuidedStage = 'box';
      const hasDamage =
        pCar.damage.frontWingLeft < 95 ||
        pCar.damage.frontWingRight < 95 ||
        pCar.damage.rearWing < 95 ||
        pCar.damage.floor < 95 ||
        pCar.damage.suspension < 95;
      this.pitTotalTime = this.repairInPit && hasDamage ? 4.6 : 2.5;
      this.pitServingTimer = this.pitTotalTime;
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

    if (this.pitGuidedStage === 'exit' && !curSample.inPitZone) {
      this.pitGuidedStage = 'none';
      this.playerAgent.pitting = false;
      return null;
    }

    const speedKmh = pCar.velocity.length() * 3.6;
    return {
      throttle: speedKmh < 78 ? 0.55 : 0.1,
      brake: speedKmh > 82 ? 0.4 : 0,
      steer,
      shiftUp: false,
      shiftDown: false,
      drsToggle: false,
      ersHold: false,
    };
  }

  private updateLapProgress(agent: RacerAgent) {
    const t = this.track.samples[agent.car.lastSampleIdx].t;
    const deltaT = t - agent.lastT;
    if (deltaT < -0.5) {
      // Crossed Finish Line forward!
      if (agent.totalProgress > 0.4) {
        const lapTime = this.raceElapsed - agent.currentLapStartTime;
        if (lapTime > 12) {
          agent.lastLapTime = lapTime;
          if (agent.bestLapTime === null || lapTime < agent.bestLapTime) {
            agent.bestLapTime = lapTime;
          }
        }
        agent.currentLapStartTime = this.raceElapsed;
        if (agent.lap >= this.config.laps && !agent.finished) {
          agent.finished = true;
          const pitMandatory = this.config.mode !== 'qualifying' && this.config.laps >= 3;
          let extraPen = 0;
          if (agent.isPlayer) {
            if (pitMandatory && agent.pitStops === 0) {
              this.pitPenaltySec = 20;
              this.penaltiesSec += 20;
            }
            extraPen = this.penaltiesSec;
            this.racePhase = 'finished';
          }
          agent.finishTime = this.raceElapsed + extraPen;

          if (agent.isPlayer && this.config.mode !== 'qualifying') {
            this.triggerPodiumCeremonyIfEarned();
          }
        } else {
          agent.lap += 1;
        }
      }
    } else if (deltaT > 0.5) {
      // Crossed backwards
    }
    agent.lastT = t;
    agent.totalProgress = (agent.lap - 1) + t;
  }

  private triggerPodiumCeremonyIfEarned() {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });
    const playerPos = sorted.findIndex((r) => r.isPlayer) + 1;
    if (playerPos < 1 || playerPos > 3) return;

    this.podiumCeremonyMode = playerPos === 1 ? 'victory' : 'podium';
    this.podiumElapsed = 0;
    this.audio.playPodiumFanfare(playerPos === 1);
    this.pushRadio(
      'engineer',
      'RACE ENGINEER',
      playerPos === 1
        ? `Checkered flag P1! Unbelievable drive for ${this.playerAgent.team.name}!`
        : `P${playerPos} podium finish! Brilliant drive today.`
    );

    const circuitDef = CIRCUITS[this.config.circuitId];
    const pitSide = circuitDef.pitLaneRange.side;
    const anchorSample = this.track.samples[Math.floor(this.track.samples.length * 0.965)];
    // Place podium on main grandstand side facing across start-finish straight
    const stageSide = -pitSide;
    const stageOffset = Math.min(this.track.wallDist - 1.4, this.track.halfWidth + 1.5);
    const anchorPos = anchorSample.point
      .clone()
      .addScaledVector(anchorSample.right, stageSide * stageOffset);
    // Local +Z faces toward track center (+pitSide * right)
    const faceDir = anchorSample.right.clone().multiplyScalar(pitSide);
    const anchorYaw = Math.atan2(faceDir.x, faceDir.z);

    const winners: PodiumWinnerInfo[] = [0, 1, 2].map((i) => ({
      position: (i + 1) as 1 | 2 | 3,
      teamColor: sorted[i].team.primaryColor,
      accentColor: sorted[i].team.accentColor,
      isPlayer: sorted[i].isPlayer,
    }));

    this.podiumRig.activate(winners, anchorPos, anchorYaw);

    // Park Top-3 cars in Parc Fermé formation facing the podium stage
    const parkOffsets = [
      { lat: 0, fwd: 0 },
      { lat: -3.2, fwd: -2.4 },
      { lat: 3.2, fwd: 2.4 },
    ];
    for (let i = 0; i < 3 && i < sorted.length; i++) {
      const r = sorted[i];
      const off = parkOffsets[i];
      const carPos = anchorSample.point
        .clone()
        .addScaledVector(anchorSample.right, stageSide * (this.track.halfWidth - 3.6 + off.lat * 0.15))
        .addScaledVector(anchorSample.tangent, off.fwd);
      r.car.position.copy(carPos);
      r.car.velocity.set(0, 0, 0);
      r.car.heading = Math.atan2(faceDir.x, faceDir.z);
      r.rig.root.position.copy(r.car.position);
      r.rig.root.rotation.y = r.car.heading;
    }
  }

  private updateCamera(dt: number) {
    if (this.podiumCeremonyMode !== 'none') {
      this.podiumRig.getCameraPose(this.podiumElapsed, _camPos, _camTarget);
      this.smoothCamPos.lerp(_camPos, 1 - Math.exp(-3.2 * dt));
      this.smoothCamLook.lerp(_camTarget, 1 - Math.exp(-4.5 * dt));
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 52, 4, dt);
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamLook);
      this.camera.fov = this.currentCamFov;
      this.camera.updateProjectionMatrix();
      this.playerAgent.rig.helmetGroup.visible = true;
      return;
    }

    const pCar = this.playerAgent.car;
    const sinH = Math.sin(pCar.heading);
    const cosH = Math.cos(pCar.heading);
    const speedKmh = pCar.velocity.length() * 3.6;

    // Hide helmet in Cockpit cam so view isn't occluded
    this.playerAgent.rig.helmetGroup.visible = this.cameraMode !== 'cockpit';
    if (this.cameraMode === 'cockpit') {
      _v1.set(-sinH, 0, -cosH); // fwd
      _camPos.copy(pCar.position).add(new THREE.Vector3(sinH * -0.02, 0.71, cosH * -0.02));
      _camTarget.copy(_camPos).addScaledVector(_v1, 22);
      _camTarget.y -= 0.8;
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 74 + speedKmh * 0.03, 8, dt);
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
    } else if (this.cameraMode === 'tcam') {
      _v1.set(-sinH, 0, -cosH);
      _camPos.copy(pCar.position).add(new THREE.Vector3(sinH * 0.42, 1.24, cosH * 0.42));
      _camTarget.copy(pCar.position).addScaledVector(_v1, 24);
      _camTarget.y += 0.4;
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 70 + speedKmh * 0.035, 8, dt);
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
    } else if (this.cameraMode === 'nose') {
      _v1.set(-sinH, 0, -cosH);
      _camPos.copy(pCar.position).add(new THREE.Vector3(-sinH * 1.9, 0.44, -cosH * 1.9));
      _camTarget.copy(pCar.position).addScaledVector(_v1, 28);
      _camTarget.y += 0.25;
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 78 + speedKmh * 0.03, 8, dt);
      this.camera.position.copy(_camPos);
      this.camera.lookAt(_camTarget);
    } else if (this.cameraMode === 'broadcast') {
      if (Math.abs(pCar.lastSampleIdx - this.broadcastSampleIdx) > 48) {
        this.broadcastSampleIdx = pCar.lastSampleIdx;
        const sp = this.track.samples[(pCar.lastSampleIdx + 24) % this.track.samples.length];
        this.broadcastAnchor
          .copy(sp.point)
          .addScaledVector(sp.right, this.track.halfWidth + 14)
          .add(new THREE.Vector3(0, 11, 0));
      }
      this.camera.position.lerp(this.broadcastAnchor, 1 - Math.exp(-4 * dt));
      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 44, 6, dt);
      this.camera.lookAt(pCar.position.x, pCar.position.y + 0.6, pCar.position.z);
    } else {
      // Chase Cam with smooth exponential damping, speed FOV widening, and subtle turn banking
      _v1.set(-sinH, 0, -cosH);
      const trailDist = 6.2 + (speedKmh / 350) * 1.2;
      _camPos.copy(pCar.position).addScaledVector(_v1, -trailDist);
      _camPos.y += 2.35;

      _camTarget.copy(pCar.position).addScaledVector(_v1, 9.5);
      _camTarget.y += 0.85;

      if (!this.camInitialized) {
        this.smoothCamPos.copy(_camPos);
        this.smoothCamLook.copy(_camTarget);
        this.camInitialized = true;
      } else {
        this.smoothCamPos.x = THREE.MathUtils.damp(this.smoothCamPos.x, _camPos.x, 12, dt);
        this.smoothCamPos.y = THREE.MathUtils.damp(this.smoothCamPos.y, _camPos.y, 10, dt);
        this.smoothCamPos.z = THREE.MathUtils.damp(this.smoothCamPos.z, _camPos.z, 12, dt);

        this.smoothCamLook.x = THREE.MathUtils.damp(this.smoothCamLook.x, _camTarget.x, 15, dt);
        this.smoothCamLook.y = THREE.MathUtils.damp(this.smoothCamLook.y, _camTarget.y, 15, dt);
        this.smoothCamLook.z = THREE.MathUtils.damp(this.smoothCamLook.z, _camTarget.z, 15, dt);
      }

      this.currentCamFov = THREE.MathUtils.damp(this.currentCamFov, 62 + (speedKmh / 350) * 16, 6, dt);
      this.currentCamRoll = THREE.MathUtils.damp(this.currentCamRoll, pCar.gForceLat * 0.016, 8, dt);

      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamLook);
      this.camera.rotateZ(this.currentCamRoll);
    }

    this.camera.fov = this.currentCamFov;
    this.camera.updateProjectionMatrix();

    // Keep Directional sun shadow frustum centered near player car
    this.sunLight.position.set(
      pCar.position.x + 120,
      pCar.position.y + 180,
      pCar.position.z + 90
    );
    this.sunLight.target.position.copy(pCar.position);
  }

  private emitTelemetry(polled: ReturnType<InputManager['poll']>) {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });

    const pCar = this.playerAgent.car;
    const leader = sorted[0];
    const playerPosIdx = sorted.findIndex((r) => r.isPlayer);
    const totalLen = this.track.totalLength;

    const countdownLights =
      this.racePhase === 'countdown'
        ? Math.min(5, Math.floor(this.countdownTimer))
        : -1;

    const nextWeatherPhase =
      this.config.weatherPreset === 'dynamic'
        ? WEATHER_CYCLE[(this.weatherCycleIdx + 1) % WEATHER_CYCLE.length]
        : null;

    const pitMandatory = this.config.mode !== 'qualifying' && this.config.laps >= 3;

    const snap: TelemetrySnapshot = {
      speedKmh: Math.round(pCar.velocity.length() * 3.6),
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
      nextPitCompound: this.nextPitCompound,
      repairInPit: this.repairInPit,
      pitMandatory,
      playerPitStops: this.playerAgent.pitStops,
      pitPenaltySec: this.pitPenaltySec,
      lap: Math.min(this.playerAgent.lap, this.config.laps),
      totalLaps: this.config.laps,
      position: playerPosIdx + 1,
      totalCars: this.racers.length,
      currentLapTime: Math.max(0, this.raceElapsed - this.playerAgent.currentLapStartTime),
      lastLapTime: this.playerAgent.lastLapTime,
      bestLapTime: this.playerAgent.bestLapTime,
      sectorProgress: this.track.samples[pCar.lastSampleIdx].t,
      gapToLeader:
        playerPosIdx === 0
          ? 0
          : Math.max(0.1, ((leader.totalProgress - this.playerAgent.totalProgress) * totalLen) / 58),
      weatherPhase: this.weatherPhase,
      nextWeatherPhase,
      weatherCountdownSec: Math.max(0, Math.ceil(this.weatherTimer)),
      trackWetness: this.trackWetness,
      rainIntensity: this.rainIntensity,
      damage: { ...pCar.damage },
      tires: { ...pCar.tires },
      gForceLat: Number(pCar.gForceLat.toFixed(2)),
      gForceLong: Number(pCar.gForceLong.toFixed(2)),
      racePhase: this.racePhase,
      podiumCeremonyMode: this.podiumCeremonyMode,
      countdownLights,
      cameraMode: this.cameraMode,
      gamepadConnected: polled.gamepadConnected,
      gamepadName: polled.gamepadName,
      standings: sorted.map((r, i) => ({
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
        pitting: r.pitting,
        pitStops: r.pitStops,
        retired: false,
      })),
      minimapCars: sorted.map((r) => ({
        id: r.id,
        x: r.car.position.x,
        z: r.car.position.z,
        color: r.isPlayer ? '#E10600' : r.team.primaryColor,
        isPlayer: r.isPlayer,
      })),
      penaltiesSec: Math.round(this.penaltiesSec),
      offTrackWarning: pCar.offTrack,
      activeRadio: this.activeRadio,
      playerTeamShortName: this.playerAgent.team.shortName,
      playerTeamColor: this.playerAgent.team.primaryColor,
    };

    this.onTelemetry(snap);
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    const polled = this.inputManager.poll(this.assists, dt);

    if (polled.pauseToggle) {
      this.onPauseToggle();
    }
    if (polled.cameraCycle) {
      this.cycleCameraMode();
    }
    if (polled.pitToggle && this.racePhase === 'racing') {
      if (this.pitRequested) {
        this.cancelPitStop();
      } else {
        this.requestPitStop();
      }
    }
    if (polled.radioTrigger) {
      this.triggerDriverRadio();
    }
    if (this.racePhase !== 'finished') {
      if (polled.selectTireCompound) {
        this.audio.playTireSelectChirp();
        this.requestPitStop(polled.selectTireCompound);
      } else if (polled.cycleTireOffset !== 0) {
        const curIdx = TIRE_COMPOUND_CYCLE.indexOf(this.nextPitCompound);
        const nextIdx = (curIdx + polled.cycleTireOffset + TIRE_COMPOUND_CYCLE.length) % TIRE_COMPOUND_CYCLE.length;
        this.audio.playTireSelectChirp();
        this.requestPitStop(TIRE_COMPOUND_CYCLE[nextIdx]);
      }
    }

    if (!this.paused) {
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

      // Starting Lights Sequence
      if (this.racePhase === 'countdown') {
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

        // Allow revving engine on grid!
        this.playerAgent.car.rpm = THREE.MathUtils.damp(
          this.playerAgent.car.rpm,
          4200 + polled.throttle * 7800,
          14,
          dt
        );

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
      } else {
        this.raceElapsed += dt;

        // Sub-stepped 120Hz physics
        const subSteps = 2;
        const subDt = dt / subSteps;

        for (let s = 0; s < subSteps; s++) {
          for (const agent of this.racers) {
            let pInputs: PhysicsInputs;
            let upgrades: UpgradeMultipliers;

            if (agent.isPlayer) {
              upgrades = this.upgrades;
              const pitInputs =
                this.racePhase === 'finished' ? null : this.handlePitLaneAutomation(subDt);

              if (this.racePhase === 'finished') {
                // Auto-coast after checkered flag
                pInputs = {
                  throttle: 0.25,
                  brake: 0,
                  steer: 0,
                  shiftUp: false,
                  shiftDown: false,
                  drsToggle: false,
                  ersHold: false,
                };
              } else if (pitInputs) {
                pInputs = pitInputs;
              } else {
                pInputs = {
                  throttle: polled.throttle,
                  brake: polled.brake,
                  steer: polled.steer,
                  shiftUp: s === 0 && polled.shiftUp,
                  shiftDown: s === 0 && polled.shiftDown,
                  drsToggle: s === 0 && polled.drsToggle,
                  ersHold: polled.ersHold,
                };
              }
            } else {
              upgrades = { aero: 1, power: 1, chassis: 1, tireWear: 1 };
              pInputs = this.computeAiInputs(agent, subDt);
            }

            const events = stepVehiclePhysics(
              agent.car,
              pInputs,
              this.track,
              agent.team,
              upgrades,
              agent.isPlayer
                ? this.assists
                : { ...this.assists, abs: true, tractionControl: true, autoGearbox: true },
              this.trackWetness,
              this.config.mode === 'qualifying',
              agent.isPlayer
                ? this.pitRequested || this.pitGuidedStage !== 'none'
                : agent.pitStage !== 'none',
              subDt
            );

            if (agent.isPlayer) {
              if (events.gearChanged) {
                this.audio.playGearShift(events.upshifted);
              }
              if (events.wallImpactSpeed > 3.5) {
                this.audio.playImpact(events.wallImpactSpeed);
                if (events.impactWorldPos) {
                  this.spawnDebris(
                    events.impactWorldPos,
                    Math.min(14, Math.floor(events.wallImpactSpeed * 0.7))
                  );
                }
              }
              if (events.bottomingSparks) {
                this.emitSpray(agent.car.position, agent.car.heading, true);
              }

              // Track limits penalty accumulator
              if (agent.car.offTrack && agent.car.velocity.length() > 28) {
                this.offTrackAccum += subDt;
                if (this.offTrackAccum > 2.2) {
                  this.penaltiesSec += 2;
                  this.offTrackAccum = 0;
                }
              } else {
                this.offTrackAccum = Math.max(0, this.offTrackAccum - subDt * 0.5);
              }

              // Audio continuous update
              this.audio.update(
                agent.car.rpm,
                pInputs.throttle,
                events.lateralSlipRatio,
                this.rainIntensity,
                this.assists.audioVolume,
                this.assists.muted,
                true
              );
            }

            // Wet tire spray behind cars
            if (this.trackWetness > 0.22 && agent.car.velocity.length() > 25 && Math.random() < 0.45) {
              this.emitSpray(agent.car.position, agent.car.heading, false);
            }
          }

          this.resolveCarCollisions();
        }

        // Update Lap Progress & Rig Visuals
        for (const agent of this.racers) {
          this.updateLapProgress(agent);
          agent.rig.root.position.copy(agent.car.position);
          agent.rig.root.rotation.y = agent.car.heading;
          agent.rig.setSteerAndSpin(
            agent.car.steerAngle,
            agent.car.wheelSpinAccum,
            agent.car.suspensionRoll,
            agent.car.suspensionPitch
          );
          agent.rig.setDrsOpen(agent.car.drsActive, dt);
          agent.rig.applyDamageVisuals(agent.car.damage, this.raceElapsed);

          // Rain/ERS rear light flash in wet or ERS harvest
          const blink = this.trackWetness > 0.25 || agent.car.ersActive ? (Math.sin(this.raceElapsed * 14) > 0 ? 2.4 : 0.2) : 0.15;
          agent.rig.rainLightMat.emissiveIntensity = blink;
        }
      }

      this.updateWeather(dt);
      this.updateCamera(dt);

      // Animate Spectators, Pit-Entry Chevron Lights, 3D Pit Crew & Podium Ceremony
      const crowdExcitement =
        this.podiumCeremonyMode !== 'none' ? 1.0 : this.racePhase === 'countdown' ? 0.6 : 0.25;
      this.track.updateSpectators(this.raceElapsed, crowdExcitement);

      if (this.podiumCeremonyMode !== 'none') {
        this.podiumElapsed += dt;
        this.podiumRig.update(dt, this.podiumElapsed);
      }

      this.track.pitChevronMats.forEach((mat, idx) => {
        const wave = Math.sin(this.raceElapsed * 8 - idx * 1.4);
        mat.emissiveIntensity = wave > 0 ? 2.6 : 0.7;
      });

      // Animate all 5 team pit crews independently when their constructor's car enters their pit box
      Object.values(this.track.pitBoxes).forEach((box) => {
        const servicingAgent = this.racers.find(
          (r) =>
            r.team.id === box.teamId &&
            (r.isPlayer ? this.pitGuidedStage === 'box' : r.pitStage === 'box')
        );
        if (servicingAgent) {
          const prog = servicingAgent.isPlayer
            ? 1 - this.pitServingTimer / Math.max(0.1, this.pitTotalTime)
            : 1 - servicingAgent.pitBoxTimer / 2.4;
          box.crew.updateAnimation(true, prog, this.raceElapsed);
        } else {
          box.crew.updateAnimation(false, 0, this.raceElapsed);
        }
      });

      // Automated Race Engineer Radio Alerts (weather, tire cliff, wing damage, mandatory pit)
      if (this.racePhase === 'racing' && this.radioTimer <= 0) {
        const pCar = this.playerAgent.car;
        const onSlicks =
          pCar.tires.compound === 'soft' ||
          pCar.tires.compound === 'medium' ||
          pCar.tires.compound === 'hard';
        const pitMandatory = this.config.mode !== 'qualifying' && this.config.laps >= 3;

        if (this.rainIntensity > 0.25 && onSlicks && !this.rainRadioSent) {
          this.rainRadioSent = true;
          this.pushRadio(
            'engineer',
            'RACE ENGINEER',
            'Rain arriving on track! Consider Intermediate or Wet tires.'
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

    this.telemetryThrottle += dt;
    if (this.telemetryThrottle >= 0.05) {
      this.telemetryThrottle = 0;
      this.emitTelemetry(polled);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointerdown', this.unlockAudio);
    window.removeEventListener('keydown', this.unlockAudio);
    this.inputManager.detach();
    this.audio.dispose();

    this.racers.forEach((r) => r.rig.dispose());
    this.podiumRig.dispose();
    this.track.dispose();
    this.textures.dispose();
    this.rainPoints.geometry.dispose();
    (this.rainPoints.material as THREE.Material).dispose();
    this.sprayPoints.geometry.dispose();
    (this.sprayPoints.material as THREE.Material).dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

function IDLE_RPM_HOVER(t: number): number {
  return 4200 + Math.sin(t * 24) * 140;
}
