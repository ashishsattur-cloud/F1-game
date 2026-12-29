import * as THREE from 'three';
import { CircuitId } from '../types/game';
import { TrackSample } from './trackSpline';

export type AerialVisitorType = 'blimp' | 'prop_plane' | 'blimp_and_plane' | 'none';
export type AmbientLifeType =
  | 'gulls'
  | 'woodland_birds'
  | 'sakura'
  | 'hawks'
  | 'tropical_birds'
  | 'sea_birds'
  | 'none';

export interface CircuitLifeProfile {
  flagColors: [number, number, number];
  aerialType: AerialVisitorType;
  ambientType: AmbientLifeType;
  fireworksMode: 'ambient_night' | 'finish_only';
  mistEnabled: boolean;
  boatKind: 'dhow' | 'cruise' | 'tender' | 'speedboat' | 'none';
  blimpAccent: number;
  skylineBeacons: boolean;
}

export const CIRCUIT_LIFE_PROFILES: Record<CircuitId, CircuitLifeProfile> = {
  jeddah: {
    flagColors: [0x1c7a48, 0xc8c5be, 0x228b54],
    aerialType: 'blimp',
    ambientType: 'sea_birds',
    fireworksMode: 'ambient_night',
    mistEnabled: false,
    boatKind: 'dhow',
    blimpAccent: 0x22c55e,
    skylineBeacons: true,
  },
  marina_bay: {
    flagColors: [0xb83834, 0xc8c5be, 0x2b7a9e],
    aerialType: 'blimp',
    ambientType: 'sea_birds',
    fireworksMode: 'ambient_night',
    mistEnabled: false,
    boatKind: 'cruise',
    blimpAccent: 0x38bdf8,
    skylineBeacons: true,
  },
  monaco: {
    flagColors: [0xb53c38, 0xc8c5be, 0x2c5c8a],
    aerialType: 'none',
    ambientType: 'gulls',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'tender',
    blimpAccent: 0xb53c38,
    skylineBeacons: false,
  },
  miami: {
    flagColors: [0x1e8ca4, 0xc86472, 0xc8c5be],
    aerialType: 'blimp',
    ambientType: 'gulls',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'speedboat',
    blimpAccent: 0x22a6b3,
    skylineBeacons: false,
  },
  austin: {
    flagColors: [0xb53c38, 0xc8c5be, 0x2b5088],
    aerialType: 'blimp',
    ambientType: 'hawks',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'none',
    blimpAccent: 0xd97706,
    skylineBeacons: false,
  },
  spa: {
    flagColors: [0x2a2d34, 0xc29e2a, 0xb53c38],
    aerialType: 'none',
    ambientType: 'woodland_birds',
    fireworksMode: 'finish_only',
    mistEnabled: true,
    boatKind: 'none',
    blimpAccent: 0xc29e2a,
    skylineBeacons: false,
  },
  silverstone: {
    flagColors: [0x2b4e86, 0xc8c5be, 0xb53c38],
    aerialType: 'blimp_and_plane',
    ambientType: 'woodland_birds',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'none',
    blimpAccent: 0x2b4e86,
    skylineBeacons: false,
  },
  suzuka: {
    flagColors: [0xc8c5be, 0xb83834, 0xc8a4a8],
    aerialType: 'none',
    ambientType: 'sakura',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'none',
    blimpAccent: 0xb83834,
    skylineBeacons: false,
  },
  monza: {
    flagColors: [0x2c7848, 0xc8c5be, 0xb53c38],
    aerialType: 'none',
    ambientType: 'woodland_birds',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'none',
    blimpAccent: 0x2c7848,
    skylineBeacons: false,
  },
  interlagos: {
    flagColors: [0x2c7848, 0xc2a22a, 0x2a5496],
    aerialType: 'blimp',
    ambientType: 'tropical_birds',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'none',
    blimpAccent: 0xc2a22a,
    skylineBeacons: true,
  },
  baku: {
    flagColors: [0x2878a8, 0xb53c38, 0x2e8554],
    aerialType: 'none',
    ambientType: 'sea_birds',
    fireworksMode: 'finish_only',
    mistEnabled: false,
    boatKind: 'none',
    blimpAccent: 0x2878a8,
    skylineBeacons: true,
  },
};

export interface WorldLifeContext {
  circuitId: CircuitId;
  isNightRace: boolean;
  group: THREE.Group;
  samples: TrackSample[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  pitSide: -1 | 1;
  wallDist: number;
  groundFloorY: number;
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  trackMat: <T extends THREE.Material>(m: T) => T;
  isScenerySpotClear: (
    px: number,
    pz: number,
    footprintR: number,
    wallPad?: number,
    pitPad?: number,
    checkStands?: boolean
  ) => boolean;
  findSafeLandmarkSpot: (tx: number, tz: number, footprintR: number) => { x: number; z: number };
  inProtectedCorridor: (tVal: number) => boolean;
  registerTierScenery: (mesh: THREE.InstancedMesh, maxCount: number) => void;
  staticInstancedMeshes: THREE.InstancedMesh[];
}

export interface WorldLifeController {
  update: (timeSec: number, racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' | 'dnf') => void;
}

interface FireworkShell {
  originX: number;
  originZ: number;
  peakY: number;
  cycleLen: number;
  phase: number;
  color: THREE.Color;
  sparks: THREE.InstancedMesh;
  rocket: THREE.Mesh;
  sparkDirs: THREE.Vector3[];
}

export function buildWorldLife(ctx: WorldLifeContext): WorldLifeController {
  const {
    circuitId,
    isNightRace,
    group,
    samples,
    bounds,
    pitSide,
    wallDist,
    groundFloorY,
    trackGeo,
    trackMat,
    isScenerySpotClear,
    findSafeLandmarkSpot,
    inProtectedCorridor,
    registerTierScenery,
    staticInstancedMeshes,
  } = ctx;

  const profile = CIRCUIT_LIFE_PROFILES[circuitId];
  const sampleCount = samples.length;
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const spanX = Math.max(120, (bounds.maxX - bounds.minX) * 0.48);
  const spanZ = Math.max(120, (bounds.maxZ - bounds.minZ) * 0.48);
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  // Shared GPU time uniform for flags, flame shimmer, and beacons
  const uTime = { value: 0 };

  // ============================================================================
  // 1. GPU-WAVING COUNTRY FLAG BANKS ALONG STRAIGHTS & CORNERS
  // ============================================================================
  const flagCount = 68;
  const poleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.1, 7.6, 5));
  const poleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x7c8694, roughness: 0.65, metalness: 0.25 })
  );
  const bannerGeo = trackGeo(new THREE.PlaneGeometry(3.6, 2.0, 6, 2));
  bannerGeo.translate(1.8, 0, 0);

  const flagMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.0,
      side: THREE.DoubleSide,
    })
  );
  flagMat.customProgramCacheKey = () => 'apex_waving_flag_v1';
  flagMat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFlagTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float _fx = clamp(position.x / 3.6, 0.0, 1.0);
        float _phase = instanceMatrix[3][0] * 0.07 + instanceMatrix[3][2] * 0.09;
        transformed.z += sin(uFlagTime * 3.8 + _fx * 4.8 + _phase) * (0.34 * _fx);
        transformed.y += cos(uFlagTime * 2.9 + _fx * 3.5 + _phase) * (0.09 * _fx);`
      );
  };

  const poles = new THREE.InstancedMesh(poleGeo, poleMat, flagCount);
  const flags = new THREE.InstancedMesh(bannerGeo, flagMat, flagCount);
  let fPlaced = 0;
  const step = Math.max(4, Math.floor(sampleCount / flagCount));
  for (let i = 0; i < sampleCount && fPlaced < flagCount; i += step) {
    const s = samples[i];
    if (inProtectedCorridor(s.t)) continue;
    const side = fPlaced % 2 === 0 ? 1 : -1;
    const sideWall = side < 0 ? s.wallDistLeft : s.wallDistRight;
    const px = s.point.x + s.right.x * side * (sideWall + 3.8);
    const pz = s.point.z + s.right.z * side * (sideWall + 3.8);
    if (!isScenerySpotClear(px, pz, 1.2, 2.2, 16.0, false)) continue;
    const yaw = Math.atan2(-s.tangent.x, -s.tangent.z) + (fPlaced % 3 === 0 ? 0.25 : -0.15);
    dummy.position.set(px, s.point.y + 3.6, pz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poles.setMatrixAt(fPlaced, dummy.matrix);

    dummy.position.set(px, s.point.y + 6.3, pz);
    dummy.updateMatrix();
    flags.setMatrixAt(fPlaced, dummy.matrix);
    tmpColor.setHex(profile.flagColors[fPlaced % profile.flagColors.length]);
    flags.setColorAt(fPlaced, tmpColor);
    fPlaced++;
  }
  poles.count = fPlaced;
  flags.count = fPlaced;
  poles.computeBoundingSphere();
  flags.computeBoundingSphere();
  staticInstancedMeshes.push(poles, flags);
  registerTierScenery(poles, fPlaced);
  registerTierScenery(flags, fPlaced);
  group.add(poles, flags);

  // ============================================================================
  // 2. OVERHEAD DRIFTING BLIMP & SILVERSTONE VINTAGE FLYOVER AIRCRAFT
  // ============================================================================
  let blimpGroup: THREE.Group | null = null;
  if (profile.aerialType === 'blimp' || profile.aerialType === 'blimp_and_plane') {
    blimpGroup = new THREE.Group();
    const hullMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc2c6cc, roughness: 0.68, metalness: 0.08 })
    );
    const bandMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: profile.blimpAccent,
        emissive: new THREE.Color(profile.blimpAccent),
        emissiveIntensity: isNightRace ? 0.95 : 0.22,
        roughness: 0.55,
      })
    );
    const gondolaMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x333c4a, roughness: 0.7 })
    );
    const envelope = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(4.5, 18, 12)), hullMat);
    envelope.scale.set(1.0, 0.92, 2.75);
    blimpGroup.add(envelope);

    const stripe = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(4.35, 0.42, 8, 22)), bandMat);
    stripe.rotation.y = Math.PI / 2;
    blimpGroup.add(stripe);

    const finGeo = trackGeo(new THREE.BoxGeometry(0.28, 3.4, 4.6));
    for (let k = 0; k < 4; k++) {
      const fin = new THREE.Mesh(finGeo, bandMat);
      const ang = (k * Math.PI) / 2;
      fin.position.set(Math.sin(ang) * 3.1, Math.cos(ang) * 3.1, 8.8);
      fin.rotation.z = -ang;
      blimpGroup.add(fin);
    }
    const gondola = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 1.4, 4.2)), gondolaMat);
    gondola.position.set(0, -4.5, -0.5);
    blimpGroup.add(gondola);
    blimpGroup.scale.setScalar(1.35);
    group.add(blimpGroup);
  }

  let planeGroup: THREE.Group | null = null;
  let planeProp: THREE.Mesh | null = null;
  if (profile.aerialType === 'prop_plane' || profile.aerialType === 'blimp_and_plane') {
    planeGroup = new THREE.Group();
    const bodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6c7a6e, roughness: 0.62, metalness: 0.18 })
    );
    const wingMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.66, metalness: 0.14 })
    );
    const noseMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb53c38, roughness: 0.55 })
    );
    const fuse = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.55, 0.35, 7.6, 8)), bodyMat);
    fuse.rotation.x = Math.PI / 2;
    planeGroup.add(fuse);

    const wings = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10.5, 0.18, 1.55)), wingMat);
    wings.position.set(0, 0.15, -0.8);
    planeGroup.add(wings);

    const tail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.4, 0.14, 0.9)), wingMat);
    tail.position.set(0, 0.2, 3.2);
    planeGroup.add(tail);

    const vFin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 1.4, 1.0)), noseMat);
    vFin.position.set(0, 0.85, 3.2);
    planeGroup.add(vFin);

    planeProp = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 0.16, 0.08)), noseMat);
    planeProp.position.set(0, 0, -3.95);
    planeGroup.add(planeProp);
    planeGroup.scale.setScalar(1.3);
    group.add(planeGroup);
  }

  // ============================================================================
  // 3. GLIDING WATERCRAFT (JEDDAH DHOWS, MARINA CRUISE, MONACO TENDERS, MIAMI BOATS)
  // ============================================================================
  const animatedBoats: Array<{
    group: THREE.Group;
    baseX: number;
    baseZ: number;
    baseY: number;
    radiusX: number;
    radiusZ: number;
    speed: number;
    phase: number;
  }> = [];

  if (profile.boatKind !== 'none') {
    const boatCount = profile.boatKind === 'speedboat' ? 3 : 4;
    const boatHullMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: profile.boatKind === 'dhow' ? 0x7c5a3e : 0xc8c5be,
        roughness: 0.68,
        metalness: 0.08,
      })
    );
    const boatTrimMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: profile.boatKind === 'cruise' ? 0x2a6c94 : profile.boatKind === 'speedboat' ? 0x22a6b3 : 0xb53c38,
        roughness: 0.62,
      })
    );
    const navLightMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6d4a8,
        emissive: new THREE.Color(isNightRace ? 0xe6c88a : 0x555555),
        emissiveIntensity: isNightRace ? 1.15 : 0.0,
      })
    );

    const anchorBaseX =
      circuitId === 'jeddah'
        ? bounds.minX - 110
        : circuitId === 'marina_bay'
          ? bounds.maxX + 85
          : circuitId === 'miami'
            ? -292
            : 235;
    const anchorBaseZ =
      circuitId === 'jeddah'
        ? cz
        : circuitId === 'marina_bay'
          ? cz + 40
          : circuitId === 'miami'
            ? -135
            : 345;

    for (let b = 0; b < boatCount; b++) {
      const bg = new THREE.Group();
      const bScale = profile.boatKind === 'cruise' ? 1.15 : profile.boatKind === 'speedboat' ? 0.65 : 0.85;
      const hull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.2, 1.3, 11.5)), boatHullMat);
      hull.position.y = 0.5;
      bg.add(hull);
      const cabin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.3, 1.1, 5.2)), boatTrimMat);
      cabin.position.set(0, 1.5, -0.8);
      bg.add(cabin);
      if (profile.boatKind === 'dhow') {
        const sail = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.6, 7.2, 3)), trackMat(new THREE.MeshStandardMaterial({ color: 0xc8c2b4, roughness: 0.88 })));
        sail.position.set(0, 4.4, 0.5);
        sail.scale.set(0.35, 1.0, 1.25);
        bg.add(sail);
      }
      if (isNightRace) {
        const lamp = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.32, 6, 6)), navLightMat);
        lamp.position.set(0, 2.3, -2.6);
        bg.add(lamp);
      }
      bg.scale.setScalar(bScale);
      const bx = anchorBaseX + (b - 1.5) * 28;
      const bz = anchorBaseZ + (b % 2 === 0 ? -24 : 24);
      const safe =
        profile.boatKind === 'dhow'
          ? { x: bx, z: bz }
          : findSafeLandmarkSpot(bx, bz, profile.boatKind === 'speedboat' ? 12 : 24);
      bg.position.set(safe.x, -0.1, safe.z);
      group.add(bg);
      animatedBoats.push({
        group: bg,
        baseX: safe.x,
        baseZ: safe.z,
        baseY: -0.12,
        radiusX: profile.boatKind === 'speedboat' ? 8 : 22 + b * 5,
        radiusZ: profile.boatKind === 'speedboat' ? 6 : 16 + b * 4,
        speed: profile.boatKind === 'speedboat' ? 0.35 + b * 0.08 : 0.14 + b * 0.03,
        phase: b * 1.9,
      });
    }
  }

  // ============================================================================
  // 4. SOARING BIRDS, SUZUKA SAKURA PETALS & SPA VALLEY MIST WISPS
  // ============================================================================
  let ambientMesh: THREE.InstancedMesh | null = null;
  let ambientData: Array<{ cx: number; cz: number; cy: number; rad: number; spd: number; phase: number }> = [];
  if (profile.ambientType === 'sakura') {
    const petalCount = 180;
    const petalGeo = trackGeo(new THREE.PlaneGeometry(0.65, 0.42));
    const petalMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xe6b4c0, transparent: true, opacity: 0.78, side: THREE.DoubleSide })
    );
    ambientMesh = new THREE.InstancedMesh(petalGeo, petalMat, petalCount);
    for (let i = 0; i < petalCount; i++) {
      const s = samples[(i * Math.max(1, Math.floor(sampleCount / petalCount))) % sampleCount];
      ambientData.push({
        cx: s.point.x + (Math.random() - 0.5) * 32,
        cz: s.point.z + (Math.random() - 0.5) * 32,
        cy: s.point.y + 4 + Math.random() * 14,
        rad: 6 + Math.random() * 14,
        spd: 0.45 + Math.random() * 0.65,
        phase: Math.random() * Math.PI * 2,
      });
    }
    registerTierScenery(ambientMesh, petalCount);
    group.add(ambientMesh);
  } else if (profile.ambientType !== 'none') {
    const birdCount = 42;
    const birdGeo = trackGeo(new THREE.ConeGeometry(0.45, 2.2, 3));
    birdGeo.rotateZ(Math.PI / 2);
    birdGeo.scale(1.0, 0.22, 0.55);
    const birdColor =
      profile.ambientType === 'tropical_birds'
        ? 0xd4a438
        : profile.ambientType === 'hawks'
          ? 0x6b5642
          : profile.ambientType === 'woodland_birds'
            ? 0x4b5563
            : 0xc8c5be;
    const birdMat = trackMat(
      new THREE.MeshBasicMaterial({ color: birdColor, side: THREE.DoubleSide })
    );
    ambientMesh = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
    for (let i = 0; i < birdCount; i++) {
      ambientData.push({
        cx: cx + (Math.random() - 0.5) * spanX * 1.4,
        cz: cz + (Math.random() - 0.5) * spanZ * 1.4,
        cy: 22 + Math.random() * 28,
        rad: 26 + Math.random() * 54,
        spd: 0.2 + Math.random() * 0.16,
        phase: Math.random() * Math.PI * 2,
      });
    }
    registerTierScenery(ambientMesh, birdCount);
    group.add(ambientMesh);
  }

  let mistMesh: THREE.InstancedMesh | null = null;
  const mistSeeds: Array<{ x: number; y: number; z: number; sx: number; phase: number }> = [];
  if (profile.mistEnabled) {
    const mistCount = 24;
    const mistGeo = trackGeo(new THREE.PlaneGeometry(58, 22));
    const mistMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xaab6c2,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    mistMesh = new THREE.InstancedMesh(mistGeo, mistMat, mistCount);
    let mPlaced = 0;
    for (let att = 0; att < mistCount * 10 && mPlaced < mistCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = s.wallDist + 48 + Math.random() * 90;
      const mx = s.point.x + s.right.x * side * dist;
      const mz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(mx, mz, 22, 18, 24, false)) continue;
      mistSeeds.push({
        x: mx,
        y: s.point.y + 8 + Math.random() * 14,
        z: mz,
        sx: 0.9 + Math.random() * 0.85,
        phase: Math.random() * Math.PI * 2,
      });
      mPlaced++;
    }
    mistMesh.count = mPlaced;
    registerTierScenery(mistMesh, mPlaced);
    group.add(mistMesh);
  }

  // ============================================================================
  // 5. SOFT MUTED EVENT FIREWORKS (NIGHT AMBIENT + FINISH CELEBRATION ON ALL TRACKS)
  // ============================================================================
  const fireworkShells: FireworkShell[] = [];
  const fwPalette = [0xd4a45a, 0x7cb8d8, 0xc87a84, 0x7cc49b, 0xc8c2b2];
  const shellCount = profile.fireworksMode === 'ambient_night' ? 5 : 4;
  const sparkCount = 22;
  const sparkGeo = trackGeo(new THREE.SphereGeometry(0.45, 4, 4));
  const rocketGeo = trackGeo(new THREE.SphereGeometry(0.55, 5, 5));

  for (let s = 0; s < shellCount; s++) {
    const ang = (s / shellCount) * Math.PI * 2 + 0.4;
    const spot = findSafeLandmarkSpot(
      cx + Math.cos(ang) * (spanX + 95),
      cz + Math.sin(ang) * (spanZ + 95),
      18
    );
    const colHex = fwPalette[s % fwPalette.length];
    const sparkMat = trackMat(
      new THREE.MeshBasicMaterial({ color: colHex, transparent: true, opacity: 0.0, depthWrite: false })
    );
    const sparks = new THREE.InstancedMesh(sparkGeo, sparkMat, sparkCount);
    const rocket = new THREE.Mesh(rocketGeo, sparkMat);
    const dirs: THREE.Vector3[] = [];
    for (let k = 0; k < sparkCount; k++) {
      const phi = Math.acos(1 - (2 * (k + 0.5)) / sparkCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * k;
      dirs.push(
        new THREE.Vector3(
          Math.sin(phi) * Math.cos(theta),
          Math.cos(phi) * 0.85,
          Math.sin(phi) * Math.sin(theta)
        )
      );
    }
    sparks.visible = false;
    rocket.visible = false;
    group.add(sparks, rocket);
    fireworkShells.push({
      originX: spot.x,
      originZ: spot.z,
      peakY: 58 + (s % 3) * 14,
      cycleLen: 6.5 + (s % 3) * 1.4,
      phase: s * 1.75,
      color: new THREE.Color(colHex),
      sparks,
      rocket,
      sparkDirs: dirs,
    });
  }

  // ============================================================================
  // 6. BLINKING SKYLINE AVIATION BEACONS (JEDDAH, MARINA BAY, INTERLAGOS, BAKU)
  // ============================================================================
  let beaconMat: THREE.MeshBasicMaterial | null = null;
  if (profile.skylineBeacons) {
    const beaconCount = 26;
    const beaconGeo = trackGeo(new THREE.SphereGeometry(0.9, 6, 6));
    beaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xc94a44 }));
    const beacons = new THREE.InstancedMesh(beaconGeo, beaconMat, beaconCount);
    let bPlaced = 0;
    for (let i = 0; i < beaconCount * 6 && bPlaced < beaconCount; i++) {
      const ang = (i / (beaconCount * 0.8)) * Math.PI * 2;
      const distX = spanX + 125 + (i % 5) * 32;
      const distZ = spanZ + 125 + (i % 4) * 36;
      const bx = cx + Math.cos(ang) * distX;
      const bz = cz + Math.sin(ang) * distZ;
      if (!isScenerySpotClear(bx, bz, 8, 22, 24, false)) continue;
      dummy.position.set(bx, 48 + (i % 5) * 16, bz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beacons.setMatrixAt(bPlaced, dummy.matrix);
      bPlaced++;
    }
    beacons.count = bPlaced;
    beacons.computeBoundingSphere();
    staticInstancedMeshes.push(beacons);
    registerTierScenery(beacons, bPlaced);
    group.add(beacons);
  }

  // ============================================================================
  // 7. EXTRA UNIQUE ICONIC COUNTRY LANDMARKS (EVERY SINGLE CIRCUIT!)
  // ============================================================================
  let flameTowerMat: THREE.MeshStandardMaterial | null = null;

  if (circuitId === 'baku') {
    // Iconic trio of curved Flame Towers overlooking the medieval castle & skyline
    const fSpot = findSafeLandmarkSpot(bounds.minX - 115, cz - 35, 36);
    const groupTowers = new THREE.Group();
    groupTowers.position.set(fSpot.x, groundFloorY, fSpot.z);
    flameTowerMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4c63,
        emissive: new THREE.Color(0xc46b32),
        emissiveIntensity: 0.72,
        roughness: 0.45,
        metalness: 0.28,
      })
    );
    [
      { dx: -18, dz: 6, h: 72, r: 0.14 },
      { dx: 0, dz: -8, h: 86, r: 0 },
      { dx: 20, dz: 4, h: 66, r: -0.14 },
    ].forEach((ft) => {
      const tower = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(9.5, ft.h, 8)), flameTowerMat!);
      tower.position.set(ft.dx, ft.h * 0.5, ft.dz);
      tower.scale.set(1.0, 1.0, 0.58);
      tower.rotation.z = ft.r;
      groupTowers.add(tower);
    });
    group.add(groupTowers);
  } else if (circuitId === 'marina_bay') {
    // Iconic twin Esplanade "Durian" theater domes glowing softly on the waterfront
    const espSpot = findSafeLandmarkSpot(bounds.maxX + 60, cz - 65, 32);
    const domeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8f9aa6,
        emissive: new THREE.Color(0x3a647a),
        emissiveIntensity: 0.45,
        roughness: 0.55,
        metalness: 0.28,
      })
    );
    [-16, 16].forEach((dx) => {
      const dome = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(15, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)),
        domeMat
      );
      dome.scale.set(1.0, 0.72, 1.35);
      dome.position.set(espSpot.x + dx, groundFloorY, espSpot.z);
      group.add(dome);
    });
  } else if (circuitId === 'monaco') {
    // Terraced Mediterranean Riviera hillside villas & Casino facade
    const cSpot = findSafeLandmarkSpot(cx - 55, bounds.minZ - 75, 40);
    const villaWalls = [0xc8b89e, 0xc29e88, 0xc6beae, 0xb8967c];
    const roofMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x9c553e, roughness: 0.85 }));
    for (let v = 0; v < 12; v++) {
      const vx = cSpot.x + (v % 4) * 19 - 28;
      const vz = cSpot.z - Math.floor(v / 4) * 20;
      const vh = 8 + (v % 3) * 3.5;
      const wall = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(14, vh, 12)),
        trackMat(new THREE.MeshStandardMaterial({ color: villaWalls[v % villaWalls.length], roughness: 0.82 }))
      );
      wall.position.set(vx, groundFloorY + vh * 0.5 + Math.floor(v / 4) * 4.5, vz);
      group.add(wall);
      const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(10.5, 3.6, 4)), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.position.set(vx, groundFloorY + vh + 1.8 + Math.floor(v / 4) * 4.5, vz);
      group.add(roof);
    }
    const casinoBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(36, 14, 18)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xcbc2b0, roughness: 0.78 }))
    );
    casinoBase.position.set(cSpot.x, groundFloorY + 7, cSpot.z + 24);
    const casinoDome = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(7.2, 12, 8)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x5c8576, roughness: 0.65 }))
    );
    casinoDome.position.set(cSpot.x, groundFloorY + 15.5, cSpot.z + 24);
    group.add(casinoBase, casinoDome);
  } else if (circuitId === 'miami') {
    // Vibrant Art Deco coral/teal beach club cabanas & palm avenue accent
    const bcSpot = findSafeLandmarkSpot(bounds.maxX + 65, cz + 35, 34);
    const decoPalette = [0x2a949e, 0xc47280, 0xc8c0b4, 0x3b8ab5];
    for (let d = 0; d < 8; d++) {
      const box = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(10, 6 + (d % 3) * 3, 12)),
        trackMat(new THREE.MeshStandardMaterial({ color: decoPalette[d % decoPalette.length], roughness: 0.74 }))
      );
      box.position.set(bcSpot.x + (d % 4) * 14 - 21, groundFloorY + (6 + (d % 3) * 3) * 0.5, bcSpot.z + Math.floor(d / 4) * 18);
      group.add(box);
    }
  } else if (circuitId === 'austin') {
    // Texas ranch-modern paddock amphitheater pavilions with muted red/slate roofs
    const aSpot = findSafeLandmarkSpot(cx + 95, bounds.maxZ + 65, 38);
    const barnWall = trackMat(new THREE.MeshStandardMaterial({ color: 0xb6a48e, roughness: 0.86 }));
    const barnRoof = trackMat(new THREE.MeshStandardMaterial({ color: 0x8f3a34, roughness: 0.76 }));
    for (let k = 0; k < 5; k++) {
      const b = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(18, 7.5, 11)), barnWall);
      b.position.set(aSpot.x + (k - 2) * 24, groundFloorY + 3.75, aSpot.z);
      const r = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(13, 3.8, 4)), barnRoof);
      r.rotation.y = Math.PI / 4;
      r.scale.set(1.25, 1, 0.85);
      r.position.set(aSpot.x + (k - 2) * 24, groundFloorY + 9.4, aSpot.z);
      group.add(b, r);
    }
  } else if (circuitId === 'spa') {
    // Ardennes stone & slate chalet village tucked beside the pine valley
    const spSpot = findSafeLandmarkSpot(bounds.maxX + 58, cz - 20, 42);
    const stoneWall = trackMat(new THREE.MeshStandardMaterial({ color: 0xa4a098, roughness: 0.9 }));
    const slateRoof = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.82 }));
    for (let k = 0; k < 10; k++) {
      const ch = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11, 7 + (k % 2) * 3, 9)), stoneWall);
      const x = spSpot.x + (k % 5) * 16 - 32;
      const z = spSpot.z + Math.floor(k / 5) * 18;
      ch.position.set(x, groundFloorY + (7 + (k % 2) * 3) * 0.5, z);
      const rf = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(8.5, 5.2, 4)), slateRoof);
      rf.rotation.y = Math.PI / 4;
      rf.position.set(x, groundFloorY + 7 + (k % 2) * 3 + 2.4, z);
      group.add(ch, rf);
    }
  } else if (circuitId === 'silverstone') {
    // Twin curved vintage RAF airfield hangars + brick heritage control tower
    const hSpot = findSafeLandmarkSpot(bounds.maxX + 62, cz - 35, 36);
    const hangarMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7e8792, roughness: 0.78, metalness: 0.18 }));
    const brickMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x8f5646, roughness: 0.88 }));
    [-16, 16].forEach((dx) => {
      const arch = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(11, 11, 26, 14, 1, false, 0, Math.PI)),
        hangarMat
      );
      arch.rotation.z = Math.PI / 2;
      arch.rotation.y = Math.PI / 2;
      arch.position.set(hSpot.x + dx, groundFloorY, hSpot.z);
      group.add(arch);
    });
    const tower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9, 20, 9)), brickMat);
    tower.position.set(hSpot.x, groundFloorY + 10, hSpot.z + 24);
    group.add(tower);
  } else if (circuitId === 'suzuka') {
    // Blooming pink cherry-blossom trees & crimson Japanese torii entrance plaza
    const blossomCount = 58;
    const crownGeo = trackGeo(new THREE.DodecahedronGeometry(3.8, 0));
    const crownMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xdcaab6, roughness: 0.92 }));
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.45, 0.65, 5.2, 6));
    const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c4636, roughness: 0.94 }));
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, blossomCount);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, blossomCount);
    let cPlaced = 0;
    for (let att = 0; att < blossomCount * 14 && cPlaced < blossomCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t) || s.inPitZone) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = s.wallDist + 14 + Math.random() * 54;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, 6.5, 9, 26, true)) continue;
      const sc = 0.8 + Math.random() * 0.5;
      dummy.position.set(px, s.point.y + 2.4 * sc, pz);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(cPlaced, dummy.matrix);
      dummy.position.set(px, s.point.y + 5.6 * sc, pz);
      dummy.scale.set(sc * 1.15, sc * 0.82, sc * 1.15);
      dummy.updateMatrix();
      crowns.setMatrixAt(cPlaced, dummy.matrix);
      cPlaced++;
    }
    crowns.count = cPlaced;
    trunks.count = cPlaced;
    crowns.computeBoundingSphere();
    trunks.computeBoundingSphere();
    staticInstancedMeshes.push(crowns, trunks);
    registerTierScenery(crowns, cPlaced);
    registerTierScenery(trunks, cPlaced);
    group.add(crowns, trunks);

    // Traditional crimson torii paddock gate placed well outside the main straight & figure-8 crossing
    const tSpot = findSafeLandmarkSpot(bounds.minX - 58, (bounds.minZ + bounds.maxZ) * 0.5 - 40, 26);
    const toriiMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xb23630, roughness: 0.72 }));
    [-6, 6].forEach((dx) => {
      const col = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.65, 0.8, 12, 8)), toriiMat);
      col.position.set(tSpot.x + dx, groundFloorY + 6, tSpot.z);
      group.add(col);
    });
    const beamTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(17.5, 1.3, 1.6)), toriiMat);
    beamTop.position.set(tSpot.x, groundFloorY + 12.2, tSpot.z);
    const beamMid = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.5, 0.85, 1.1)), toriiMat);
    beamMid.position.set(tSpot.x, groundFloorY + 9.4, tSpot.z);
    group.add(beamTop, beamMid);
  } else if (circuitId === 'monza') {
    // Classic Italian neoclassical Royal Park pavilion & tall umbrella-pine avenue
    const mSpot = findSafeLandmarkSpot(cx - 80, bounds.maxZ + 62, 34);
    const villaMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc8bfa8, roughness: 0.84 }));
    const terraMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x9c553e, roughness: 0.88 }));
    const villa = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(34, 11, 16)), villaMat);
    villa.position.set(mSpot.x, groundFloorY + 5.5, mSpot.z);
    const vRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(21, 5.2, 4)), terraMat);
    vRoof.rotation.y = Math.PI / 4;
    vRoof.scale.set(1.3, 1, 0.72);
    vRoof.position.set(mSpot.x, groundFloorY + 13.5, mSpot.z);
    group.add(villa, vRoof);
    for (let p = 0; p < 8; p++) {
      const col = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.6, 0.65, 9, 8)), villaMat);
      col.position.set(mSpot.x + (p - 3.5) * 4.2, groundFloorY + 4.5, mSpot.z + 8.6);
      group.add(col);
    }
  } else if (circuitId === 'interlagos') {
    // Vibrant São Paulo hillside neighborhood terraces + distant high-rise ridge
    const fSpot = findSafeLandmarkSpot(bounds.maxX + 75, cz + 25, 42);
    const casaColors = [0xc26e44, 0xc29c3a, 0x3a7c96, 0xb8524c, 0x4b8a64, 0xb8aca0];
    for (let c = 0; c < 18; c++) {
      const h = 6 + (c % 4) * 3.2;
      const w = 8 + (c % 3) * 3;
      const house = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w, h, 8)),
        trackMat(new THREE.MeshStandardMaterial({ color: casaColors[c % casaColors.length], roughness: 0.86 }))
      );
      house.position.set(
        fSpot.x + (c % 6) * 12 - 30,
        groundFloorY + h * 0.5 + Math.floor(c / 6) * 4.5,
        fSpot.z + Math.floor(c / 6) * 12
      );
      group.add(house);
    }
    const towerMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x626e7e, roughness: 0.78 }));
    for (let t = 0; t < 10; t++) {
      const th = 38 + (t % 5) * 14;
      const tw = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(16, th, 14)), towerMat);
      const tPos = findSafeLandmarkSpot(cx + (t - 4.5) * 42, bounds.minZ - 140, 14);
      tw.position.set(tPos.x, groundFloorY + th * 0.5, tPos.z);
      group.add(tw);
    }
  }

  // ============================================================================
  // PER-FRAME LIVING-WORLD UPDATE (ZERO REACT RE-RENDERS)
  // ============================================================================
  let lastWorldTick = -1;
  const update = (
    timeSec: number,
    racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' | 'dnf'
  ) => {
    uTime.value = timeSec;
    if (lastWorldTick >= 0 && Math.abs(timeSec - lastWorldTick) < 0.032) {
      return;
    }
    lastWorldTick = timeSec;

    if (blimpGroup) {
      const bAng = timeSec * 0.032 + 1.2;
      const bx = cx + Math.cos(bAng) * (spanX * 0.82);
      const bz = cz + Math.sin(bAng) * (spanZ * 0.82);
      const vx = -Math.sin(bAng) * spanX * 0.82;
      const vz = Math.cos(bAng) * spanZ * 0.82;
      blimpGroup.position.set(bx, 68 + Math.sin(timeSec * 0.35) * 2.5, bz);
      blimpGroup.rotation.set(0, Math.atan2(-vx, -vz), Math.sin(timeSec * 0.4) * 0.025);
    }

    if (planeGroup) {
      const pAng = -timeSec * 0.14;
      const px = cx + Math.cos(pAng) * (spanX * 1.15);
      const pz = cz + Math.sin(pAng) * (spanZ * 1.15);
      const vx = Math.sin(pAng) * spanX * 1.15;
      const vz = -Math.cos(pAng) * spanZ * 1.15;
      planeGroup.position.set(px, 56 + Math.sin(timeSec * 0.6) * 4.0, pz);
      planeGroup.rotation.set(0, Math.atan2(-vx, -vz), 0.18);
      if (planeProp) planeProp.rotation.z = timeSec * 42;
    }

    for (let i = 0; i < animatedBoats.length; i++) {
      const b = animatedBoats[i];
      const ang = timeSec * b.speed + b.phase;
      const nx = b.baseX + Math.cos(ang) * b.radiusX;
      const nz = b.baseZ + Math.sin(ang) * b.radiusZ;
      const vx = -Math.sin(ang) * b.radiusX;
      const vz = Math.cos(ang) * b.radiusZ;
      b.group.position.set(nx, b.baseY + Math.sin(timeSec * 1.2 + b.phase) * 0.14, nz);
      b.group.rotation.set(0, Math.atan2(-vx, -vz), Math.sin(timeSec * 0.9 + b.phase) * 0.02);
    }

    if (ambientMesh) {
      const activeCount = ambientMesh.count;
      if (profile.ambientType === 'sakura') {
        for (let i = 0; i < activeCount; i++) {
          const d = ambientData[i];
          const fall = ((timeSec * d.spd + d.phase * 3) % 14);
          const x = d.cx + Math.sin(timeSec * 0.9 + d.phase) * 4.5;
          const z = d.cz + Math.cos(timeSec * 0.7 + d.phase) * 4.5;
          const y = d.cy - fall;
          dummy.position.set(x, y, z);
          dummy.rotation.set(timeSec * 1.4 + d.phase, timeSec * 0.9, d.phase);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          ambientMesh.setMatrixAt(i, dummy.matrix);
        }
      } else {
        for (let i = 0; i < activeCount; i++) {
          const d = ambientData[i];
          const ang = timeSec * d.spd + d.phase;
          const x = d.cx + Math.cos(ang) * d.rad;
          const z = d.cz + Math.sin(ang) * d.rad;
          const y = d.cy + Math.sin(timeSec * 0.8 + d.phase) * 2.2;
          const vx = -Math.sin(ang) * d.rad;
          const vz = Math.cos(ang) * d.rad;
          const flap = 0.7 + 0.55 * Math.sin(timeSec * 7.5 + d.phase * 3);
          dummy.position.set(x, y, z);
          dummy.rotation.set(0, Math.atan2(-vx, -vz), 0);
          dummy.scale.set(1, flap, 1);
          dummy.updateMatrix();
          ambientMesh.setMatrixAt(i, dummy.matrix);
        }
      }
      ambientMesh.instanceMatrix.needsUpdate = true;
    }

    if (mistMesh) {
      const mCount = mistMesh.count;
      for (let i = 0; i < mCount; i++) {
        const m = mistSeeds[i];
        dummy.position.set(m.x + Math.sin(timeSec * 0.08 + m.phase) * 18, m.y, m.z);
        dummy.rotation.set(0, m.phase, 0);
        dummy.scale.set(m.sx, 1, 1);
        dummy.updateMatrix();
        mistMesh.setMatrixAt(i, dummy.matrix);
      }
      mistMesh.instanceMatrix.needsUpdate = true;
    }

    if (beaconMat) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.2);
      beaconMat.color.setRGB(0.6 + 0.25 * pulse, 0.22 + 0.05 * pulse, 0.2 + 0.04 * pulse);
    }

    if (flameTowerMat) {
      const fl = 0.5 + 0.5 * Math.sin(timeSec * 0.9);
      flameTowerMat.emissive.setRGB(
        0.55 + 0.28 * fl,
        0.26 + 0.16 * (1 - fl),
        0.18 + 0.35 * (1 - fl)
      );
      flameTowerMat.emissiveIntensity = 0.58 + 0.22 * fl;
    }

    const showFireworks =
      profile.fireworksMode === 'ambient_night' || racePhase === 'finished';
    for (let i = 0; i < fireworkShells.length; i++) {
      const fw = fireworkShells[i];
      if (!showFireworks) {
        fw.sparks.visible = false;
        fw.rocket.visible = false;
        continue;
      }
      const localT = (timeSec + fw.phase) % fw.cycleLen;
      const mat = fw.sparks.material as THREE.MeshBasicMaterial;
      if (localT < 1.3) {
        const rise = localT / 1.3;
        fw.rocket.visible = true;
        fw.sparks.visible = false;
        fw.rocket.position.set(fw.originX, groundFloorY + rise * fw.peakY, fw.originZ);
        mat.opacity = 0.72;
      } else if (localT < 3.6) {
        const burst = (localT - 1.3) / 2.3;
        fw.rocket.visible = false;
        fw.sparks.visible = true;
        const radius = burst * 28;
        const gravity = burst * burst * 12;
        const fade = Math.max(0, (1 - burst) * 0.78);
        mat.opacity = fade;
        for (let k = 0; k < fw.sparkDirs.length; k++) {
          const dir = fw.sparkDirs[k];
          dummy.position.set(
            fw.originX + dir.x * radius,
            groundFloorY + fw.peakY + dir.y * radius - gravity,
            fw.originZ + dir.z * radius
          );
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(Math.max(0.15, 1 - burst * 0.7));
          dummy.updateMatrix();
          fw.sparks.setMatrixAt(k, dummy.matrix);
        }
        fw.sparks.instanceMatrix.needsUpdate = true;
      } else {
        fw.rocket.visible = false;
        fw.sparks.visible = false;
      }
    }
  };

  return { update };
}
