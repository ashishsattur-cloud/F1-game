import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CircuitDefinition } from '../types/game';
import { TEAMS } from '../data/teamsAndCircuits';
import { TextureBundle } from './textures';
import { buildPitCrewRig, PitCrewRig } from './pitCrew';
import { attachAsphaltPuddleShader, createVolumetricBeamMaterial } from './shaders';
import { buildWorldLife } from './worldLife';
import {
  buildTrackSpline,
  CornerZone,
  isTInWrappedRange,
  PIT_APRON_OUTER,
  PIT_BARRIER_EXTRA,
  PIT_BAY_OFFSET,
  PIT_DIVIDER_OFFSET,
  PIT_GARAGE_OFFSET,
  TrackSample,
  wrappedProgress,
} from './trackSpline';

export type { CornerZone, TrackSample };

export interface TeamPitBox {
  teamId: string;
  shortName: string;
  sampleIndex: number;
  pos: THREE.Vector3;
  heading: number;
  color: string;
  crew: PitCrewRig;
  stopFrameMat: THREE.MeshBasicMaterial;
  gantryLights: {
    red: THREE.MeshStandardMaterial;
    amber: THREE.MeshStandardMaterial;
    green: THREE.MeshStandardMaterial;
  };
}

export interface BuiltTrack {
  group: THREE.Group;
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
  corners: CornerZone[];
  totalLength: number;
  halfWidth: number;
  wallDist: number;
  asphaltMaterial: THREE.MeshStandardMaterial;
  roadMesh: THREE.Mesh;
  racingLineMesh: THREE.Mesh;
  startLights: THREE.Mesh[];
  pitChevronMats: THREE.MeshStandardMaterial[];
  pitBoxes: Record<string, TeamPitBox>;
  pitBoxSampleIndex: number;
  pitEntrySampleIndex: number;
  pitExitSampleIndex: number;
  minimapPath: Array<{ x: number; z: number }>;
  pitMinimapPath: Array<{ x: number; z: number }>;
  pitEntryPoint: { x: number; z: number };
  pitExitPoint: { x: number; z: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  findClosestSample: (x: number, y: number, z: number, hintIdx?: number) => {
    sample: TrackSample;
    lateralOffset: number;
    distSq: number;
    centerY: number;
    rightY: number;
    tangentY: number;
  };
  getPitLaneCenter: (sample: TrackSample, target: THREE.Vector3) => THREE.Vector3;
  getPitLanePoint: (
    sample: TrackSample,
    lateralFromFastLane: number,
    target: THREE.Vector3
  ) => THREE.Vector3;
  updateSpectators: (timeSec: number, excitement: number) => void;
  updateScenery: (
    timeSec: number,
    racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' | 'dnf',
    hasYellowFlag: boolean
  ) => void;
  setAsphaltQualityTier: (tier: 0 | 1 | 2) => void;
  updateAsphaltWeather: (
    wetness: number,
    rainIntensity: number,
    timeSec: number,
    skyHorizon?: THREE.Color,
    skyZenith?: THREE.Color,
    sunDir?: THREE.Vector3
  ) => void;
  setPlanarReflection: (
    tex: THREE.Texture | null,
    mix: number,
    widthPx?: number,
    heightPx?: number
  ) => void;
  setPlanarCaptureHidden: (hidden: boolean) => void;
  setVolumetricQualityTier: (tier: 0 | 1 | 2) => void;
  setSceneryQualityTier: (tier: 0 | 1 | 2) => void;
  dispose: () => void;
}

export function buildCircuit(circuit: CircuitDefinition, textures: TextureBundle): BuiltTrack {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const extraTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const circuitMood: 'day' | 'golden' | 'night' =
    circuit.timeOfDay ?? (circuit.isNightRace ? 'night' : 'day');
  const volumetricTimeUniforms: Array<{ value: number }> = [];
  const volumetricMidObjects: THREE.Object3D[] = [];
  const volumetricHighObjects: THREE.Object3D[] = [];
  const tierScaledScenery: Array<{ mesh: THREE.InstancedMesh; maxCount: number }> = [];
  const registerTierScenery = (mesh: THREE.InstancedMesh, maxCount: number) => {
    tierScaledScenery.push({ mesh, maxCount });
  };
  const setVolumetricQualityTier = (tier: 0 | 1 | 2) => {
    for (let i = 0; i < volumetricMidObjects.length; i++) {
      volumetricMidObjects[i].visible = tier >= 1;
    }
    for (let i = 0; i < volumetricHighObjects.length; i++) {
      volumetricHighObjects[i].visible = tier === 2;
    }
  };
  const setSceneryQualityTier = (tier: 0 | 1 | 2) => {
    const ratio = tier === 2 ? 1.0 : tier === 1 ? 0.65 : 0.4;
    for (let i = 0; i < tierScaledScenery.length; i++) {
      const entry = tierScaledScenery[i];
      entry.mesh.count = entry.maxCount > 0 ? Math.max(1, Math.round(entry.maxCount * ratio)) : 0;
    }
  };

  const spline = buildTrackSpline(circuit);
  const {
    curve,
    samples,
    corners,
    totalLength,
    halfWidth,
    wallDist,
    bounds,
    findClosestSample,
    getPitLaneCenter,
    getPitLanePoint,
  } = spline;
  const sampleCount = samples.length;
  const { minX, maxX, minZ, maxZ } = bounds;

  // Smooth pit barrier extra offset helper so pit entry/exit walls never spike (synced with physics.ts)
  const getPitBarrierExtra = (s: TrackSample, side: -1 | 1): number => {
    if (!s.inPitZone || Math.sign(s.pitOffset) !== side) return 0;
    const absOff = Math.abs(s.pitOffset);
    if (absOff < 0.08) return 0;
    return absOff + PIT_BARRIER_EXTRA * Math.min(1, absOff / 3.5);
  };
  const getWallDistSide = (s: TrackSample, side: -1 | 1): number =>
    side < 0 ? s.wallDistLeft : s.wallDistRight;

  // Build Continuous Ribbon Helper with UPWARD (+Y) Winding and Hairpin Anti-Bowtie Clamping
  const buildRibbon = (
    offsetLeftFn: (s: TrackSample) => number,
    offsetRightFn: (s: TrackSample) => number,
    yOffset: number,
    uvScaleV: number,
    filterFn?: (s: TrackSample) => boolean
  ) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vertIdx = 0;
    let prevIdx = -2;
    let prevP1L = new THREE.Vector3();
    let prevP1R = new THREE.Vector3();

    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      if (filterFn && !filterFn(s0) && !filterFn(s1)) continue;

      const l0 = offsetLeftFn(s0);
      const r0 = offsetRightFn(s0);
      const l1 = offsetLeftFn(s1);
      const r1 = offsetRightFn(s1);

      const contiguous = prevIdx === i - 1;
      const p0L = contiguous
        ? prevP1L.clone()
        : s0.point.clone().addScaledVector(s0.right, l0).addScaledVector(s0.normal, yOffset);
      const p0R = contiguous
        ? prevP1R.clone()
        : s0.point.clone().addScaledVector(s0.right, r0).addScaledVector(s0.normal, yOffset);

      const p1L = s1.point.clone().addScaledVector(s1.right, l1).addScaledVector(s1.normal, yOffset);
      const p1R = s1.point.clone().addScaledVector(s1.right, r1).addScaledVector(s1.normal, yOffset);

      // Prevent inner-edge vertices on sharp hairpins from crossing backward & flipping triangles
      const minFwd = 0.05;
      const fwdL = (p1L.x - p0L.x) * s0.tangent.x + (p1L.z - p0L.z) * s0.tangent.z;
      if (fwdL < minFwd) {
        const push = minFwd - fwdL;
        p1L.x += s0.tangent.x * push;
        p1L.z += s0.tangent.z * push;
      }
      const fwdR = (p1R.x - p0R.x) * s0.tangent.x + (p1R.z - p0R.z) * s0.tangent.z;
      if (fwdR < minFwd) {
        const push = minFwd - fwdR;
        p1R.x += s0.tangent.x * push;
        p1R.z += s0.tangent.z * push;
      }

      prevIdx = i;
      prevP1L.copy(p1L);
      prevP1R.copy(p1R);

      const v0 = (i / sampleCount) * totalLength * uvScaleV;
      const v1 = ((i + 1) / sampleCount) * totalLength * uvScaleV;

      positions.push(
        p0L.x, p0L.y, p0L.z,
        p0R.x, p0R.y, p0R.z,
        p1L.x, p1L.y, p1L.z,
        p1R.x, p1R.y, p1R.z
      );
      for (let k = 0; k < 4; k++) {
        normals.push(0, 1, 0);
      }
      uvs.push(0, v0, 1, v0, 0, v1, 1, v1);

      // Upward +Y winding: (p0L, p0R, p1L) & (p0R, p1R, p1L)
      indices.push(vertIdx, vertIdx + 1, vertIdx + 2, vertIdx + 1, vertIdx + 3, vertIdx + 2);
      vertIdx += 4;
    }

    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  // 1. Main Asphalt Ribbon — 3 tier-gated materials so Low stays 100% shader-free & ultra-fast
  const asphaltTex = textures.asphalt.clone();
  asphaltTex.needsUpdate = true;
  const asphaltNormalTex = textures.asphaltNormal.clone();
  asphaltNormalTex.needsUpdate = true;
  const asphaltRoughTex = textures.asphaltRoughness.clone();
  asphaltRoughTex.needsUpdate = true;

  const isNightAsph = Boolean(circuit.isNightRace);
  const nightAsphaltEmissive = isNightAsph ? new THREE.Color(0x16253b) : new THREE.Color(0x000000);
  const asphaltTintHex = isNightAsph ? 0x9aa2b0 : 0xdad7cf;

  const asphaltLowMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      color: asphaltTintHex,
      emissive: nightAsphaltEmissive,
      emissiveIntensity: isNightAsph ? 0.24 : 0,
      roughness: 0.97,
      metalness: 0.0,
      envMapIntensity: 0.04,
      side: THREE.DoubleSide,
    })
  );
  const asphaltMedMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      normalMap: asphaltNormalTex,
      normalScale: new THREE.Vector2(0.32, 0.32),
      color: asphaltTintHex,
      emissive: nightAsphaltEmissive,
      emissiveIntensity: isNightAsph ? 0.24 : 0,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.05,
      side: THREE.DoubleSide,
    })
  );
  const asphaltHighMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      normalMap: asphaltNormalTex,
      normalScale: new THREE.Vector2(0.38, 0.38),
      color: asphaltTintHex,
      emissive: nightAsphaltEmissive,
      emissiveIntensity: isNightAsph ? 0.24 : 0,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.05,
      side: THREE.DoubleSide,
    })
  );
  const asphaltPuddleUniforms = attachAsphaltPuddleShader(asphaltHighMat);
  let activeAsphaltTier: 0 | 1 | 2 = 1;
  let asphaltMaterial: THREE.MeshStandardMaterial = asphaltMedMat;

  const roadMesh = new THREE.Mesh(
    buildRibbon((s) => -s.halfWidth, (s) => s.halfWidth, 0.02, 0.08),
    asphaltMedMat
  );
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const setAsphaltQualityTier = (tier: 0 | 1 | 2) => {
    activeAsphaltTier = tier;
    const nextMat = tier === 0 ? asphaltLowMat : tier === 1 ? asphaltMedMat : asphaltHighMat;
    if (roadMesh.material !== nextMat) {
      roadMesh.material = nextMat;
    }
    asphaltMaterial = nextMat;
    roadMesh.receiveShadow = tier > 0;
  };
  const updateAsphaltWeather = (
    wetness: number,
    rainIntensity: number,
    timeSec: number,
    skyHorizon?: THREE.Color,
    skyZenith?: THREE.Color,
    sunDir?: THREE.Vector3
  ) => {
    if (activeAsphaltTier === 2) {
      asphaltPuddleUniforms.uWetness.value = wetness;
      asphaltPuddleUniforms.uRainIntensity.value = rainIntensity;
      asphaltPuddleUniforms.uTime.value = timeSec;
      if (skyHorizon) asphaltPuddleUniforms.uSkyHorizon.value.copy(skyHorizon);
      if (skyZenith) asphaltPuddleUniforms.uSkyZenith.value.copy(skyZenith);
      if (sunDir) asphaltPuddleUniforms.uSunDir.value.copy(sunDir).normalize();
    }
  };

  const setPlanarReflection = (
    tex: THREE.Texture | null,
    mix: number,
    widthPx = 1280,
    heightPx = 720
  ) => {
    asphaltPuddleUniforms.tPlanarRefl.value = tex;
    asphaltPuddleUniforms.uPlanarMix.value = mix;
    asphaltPuddleUniforms.uPlanarResolution.value.set(
      Math.max(1, widthPx),
      Math.max(1, heightPx)
    );
  };

  // 2. Track Underside / Bridge Deck
  const deckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4252,
      roughness: 0.9,
      metalness: 0.1,
      side: THREE.DoubleSide,
    })
  );
  const deckGeo = buildRibbon((s) => -s.halfWidth - 0.6, (s) => s.halfWidth + 0.6, -0.46, 0.05);
  const deckMesh = new THREE.Mesh(deckGeo, deckMat);
  group.add(deckMesh);

  const setPlanarCaptureHidden = (hidden: boolean) => {
    roadMesh.visible = !hidden;
    deckMesh.visible = !hidden;
  };

  // 3. Runoff Aprons & Lush Grass Verges (layered real-world look on non-city circuits)
  const isCityStreet = circuit.barrierStyle === 'street_wall';
  const shoulderWidth = isCityStreet ? 1.85 : 1.85;
  const shoulderColor =
    circuit.barrierStyle === 'airfield_runoff'
      ? isNightAsph ? 0x1e5c4e : 0x2f5f4e
      : isCityStreet
        ? 0x313641
        : isNightAsph ? 0x2d7a5c : 0x3d684a;
  const shoulderMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: shoulderColor,
      roughness: 0.9,
      metalness: 0.04,
      side: THREE.DoubleSide,
    })
  );
  const leftShoulder = new THREE.Mesh(
    buildRibbon(
      (s) => -s.halfWidth - shoulderWidth,
      (s) => -s.halfWidth - 0.02,
      -0.015,
      0.08,
      (s) => !(s.inPitZone && s.pitOffset < -0.9)
    ),
    shoulderMat
  );
  leftShoulder.receiveShadow = true;
  const rightShoulder = new THREE.Mesh(
    buildRibbon(
      (s) => s.halfWidth + 0.02,
      (s) => s.halfWidth + shoulderWidth,
      -0.015,
      0.08,
      (s) => !(s.inPitZone && s.pitOffset > 0.9)
    ),
    shoulderMat
  );
  rightShoulder.receiveShadow = true;
  group.add(leftShoulder, rightShoulder);

  // Continuous lush grass verge bridging between green runoff strip and outer safety fence on non-city tracks
  if (!isCityStreet) {
    const vergeColor = new THREE.Color(circuit.groundColor)
      .lerp(new THREE.Color(isNightAsph ? 0x4c682f : 0x5d6e38), isNightAsph ? 0.55 : 0.62);
    const vergeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: vergeColor,
        roughness: 0.96,
        metalness: 0.01,
        side: THREE.DoubleSide,
      })
    );
    const leftVerge = new THREE.Mesh(
      buildRibbon(
        (s) => -(s.wallDistLeft + 0.65),
        (s) => -(s.halfWidth + shoulderWidth - 0.04),
        -0.04,
        0.06,
        (s) => !(s.inPitZone && s.pitOffset < -0.5)
      ),
      vergeMat
    );
    leftVerge.receiveShadow = true;
    const rightVerge = new THREE.Mesh(
      buildRibbon(
        (s) => s.halfWidth + shoulderWidth - 0.04,
        (s) => s.wallDistRight + 0.65,
        -0.04,
        0.06,
        (s) => !(s.inPitZone && s.pitOffset > 0.5)
      ),
      vergeMat
    );
    rightVerge.receiveShadow = true;
    group.add(leftVerge, rightVerge);
  }

  // 3b. Procedural Raked Wide Corner Gravel Traps (filling steep corners out to per-side wallDistLeft/Right)
  const gravelTex = textures.gravel.clone();
  gravelTex.needsUpdate = true;
  const gravelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: gravelTex,
      color: isCityStreet ? 0xb4a489 : 0xa8997e,
      roughness: 0.97,
      metalness: 0.0,
      envMapIntensity: 0.08,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const gravelLipMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x333942,
      roughness: 0.85,
      metalness: 0.15,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const gravelInnerOffset = isCityStreet ? 1.55 : shoulderWidth + 0.02;
  const leftGravelTrap = new THREE.Mesh(
    buildRibbon(
      (s) => -(s.wallDistLeft - 0.12),
      (s) => -(s.halfWidth + gravelInnerOffset),
      0.014,
      0.14,
      (s) => s.gravelLeft
    ),
    gravelMat
  );
  leftGravelTrap.receiveShadow = true;
  const rightGravelTrap = new THREE.Mesh(
    buildRibbon(
      (s) => s.halfWidth + gravelInnerOffset,
      (s) => s.wallDistRight - 0.12,
      0.014,
      0.14,
      (s) => s.gravelRight
    ),
    gravelMat
  );
  rightGravelTrap.receiveShadow = true;
  const leftGravelLip = new THREE.Mesh(
    buildRibbon(
      (s) => -(s.halfWidth + gravelInnerOffset + 0.12),
      (s) => -(s.halfWidth + gravelInnerOffset - 0.08),
      0.026,
      0.12,
      (s) => s.gravelLeft
    ),
    gravelLipMat
  );
  const rightGravelLip = new THREE.Mesh(
    buildRibbon(
      (s) => s.halfWidth + gravelInnerOffset - 0.08,
      (s) => s.halfWidth + gravelInnerOffset + 0.12,
      0.026,
      0.12,
      (s) => s.gravelRight
    ),
    gravelLipMat
  );
  group.add(leftGravelTrap, rightGravelTrap, leftGravelLip, rightGravelLip);

  // 4. FIA Country-Themed / Signature Apex & Exit Curbs
  const sig = circuit.signatureFeatures;
  let curbMap: THREE.Texture = textures.curb;
  if (sig?.curbColors && sig.curbColors.length >= 2) {
    const cCanvas = document.createElement('canvas');
    cCanvas.width = 128;
    cCanvas.height = 256;
    const cCtx = cCanvas.getContext('2d')!;
    const bandCount = sig.curbColors.length * 2;
    const bandH = cCanvas.height / bandCount;
    for (let b = 0; b < bandCount; b++) {
      cCtx.fillStyle = sig.curbColors[b % sig.curbColors.length];
      cCtx.fillRect(0, b * bandH, 128, bandH + 1);
    }
    const cTex = new THREE.CanvasTexture(cCanvas);
    cTex.wrapS = THREE.ClampToEdgeWrapping;
    cTex.wrapT = THREE.RepeatWrapping;
    cTex.colorSpace = THREE.SRGBColorSpace;
    extraTextures.push(cTex);
    curbMap = cTex;
  }

  const curbMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: curbMap,
      color: 0xd4d0c7,
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.15,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const leftCurbMesh = new THREE.Mesh(
    buildRibbon(
      (s) => -s.halfWidth - 1.38,
      (s) => -s.halfWidth + 0.42,
      0.062,
      0.38,
      (s) => s.hasLeftCurb
    ),
    curbMat
  );
  const rightCurbMesh = new THREE.Mesh(
    buildRibbon(
      (s) => s.halfWidth - 0.42,
      (s) => s.halfWidth + 1.38,
      0.062,
      0.38,
      (s) => s.hasRightCurb
    ),
    curbMat
  );
  leftCurbMesh.receiveShadow = true;
  rightCurbMesh.receiveShadow = true;
  group.add(leftCurbMesh, rightCurbMesh);

  // 4b. Signature Colored Runoff Apron Accents (Silverstone Union, Austin Stars, Miami Teal)
  if (sig?.runoffAccentPattern === 'silverstone_union') {
    const ukBlueMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d4ed8,
        roughness: 0.85,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const ukRedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        roughness: 0.85,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const ukFilter = (s: TrackSample) => s.curvature > 0.042 && !s.inPitZone;
    group.add(
      new THREE.Mesh(
        buildRibbon((s) => -s.halfWidth - 3.6, (s) => -s.halfWidth - 1.75, 0.004, 0.05, ukFilter),
        ukBlueMat
      ),
      new THREE.Mesh(
        buildRibbon((s) => s.halfWidth + 1.75, (s) => s.halfWidth + 3.6, 0.004, 0.05, ukFilter),
        ukRedMat
      )
    );
  } else if (sig?.runoffAccentPattern === 'austin_stars') {
    const cotaRedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        roughness: 0.82,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const cotaBlueMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d4ed8,
        roughness: 0.82,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const cotaFilter = (s: TrackSample) =>
      (isTInWrappedRange(s.t, 0.05, 0.16) || isTInWrappedRange(s.t, 0.78, 0.92)) && !s.inPitZone;
    group.add(
      new THREE.Mesh(
        buildRibbon((s) => -s.halfWidth - 3.9, (s) => -s.halfWidth - 2.1, 0.004, 0.05, cotaFilter),
        cotaRedMat
      ),
      new THREE.Mesh(
        buildRibbon((s) => s.halfWidth + 2.1, (s) => s.halfWidth + 3.9, 0.004, 0.05, cotaFilter),
        cotaBlueMat
      )
    );
  } else if (sig?.runoffAccentPattern === 'miami_teal') {
    const miamiTealMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        roughness: 0.82,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const miamiFilter = (s: TrackSample) => isTInWrappedRange(s.t, 0.2, 0.72) && !s.inPitZone;
    group.add(
      new THREE.Mesh(
        buildRibbon((s) => -s.halfWidth - 3.6, (s) => -s.halfWidth - 1.5, 0.004, 0.05, miamiFilter),
        miamiTealMat
      ),
      new THREE.Mesh(
        buildRibbon((s) => s.halfWidth + 1.5, (s) => s.halfWidth + 3.6, 0.004, 0.05, miamiFilter),
        miamiTealMat
      )
    );
  }

  // 5. Pit Lane Fast Lane + Offset Team Working Apron + Solid Deck
  const pitApronSide = circuit.pitLaneRange.side;
  const pitAsphaltMat = trackMat(asphaltMaterial.clone());
  pitAsphaltMat.polygonOffset = true;
  pitAsphaltMat.polygonOffsetFactor = -1;
  pitAsphaltMat.polygonOffsetUnits = -1;
  const pitSepFilter = (s: TrackSample) =>
    s.inPitZone && Math.abs(s.pitOffset) >= s.halfWidth + 5.4;
  // Blend outer asphalt edge smoothly into the wide working apron along the separated pit straight
  const pitOuterWidth = (s: TrackSample) => {
    const t = THREE.MathUtils.smoothstep(Math.abs(s.pitOffset), s.halfWidth + 2.0, s.halfWidth + 7.2);
    return THREE.MathUtils.lerp(5.2, PIT_APRON_OUTER, t);
  };
  const pitGeo = buildRibbon(
    (s) => (pitApronSide > 0 ? s.pitOffset - 5.2 : s.pitOffset - pitOuterWidth(s)),
    (s) => (pitApronSide > 0 ? s.pitOffset + pitOuterWidth(s) : s.pitOffset + 5.2),
    0.022,
    0.08,
    (s) => s.inPitZone && Math.abs(s.pitOffset) > 0.55
  );
  const pitMesh = new THREE.Mesh(pitGeo, pitAsphaltMat);
  pitMesh.receiveShadow = true;
  group.add(pitMesh);

  const pitDeckMesh = new THREE.Mesh(
    buildRibbon(
      (s) => (pitApronSide > 0 ? s.pitOffset - 5.5 : s.pitOffset - (pitOuterWidth(s) + 0.4)),
      (s) => (pitApronSide > 0 ? s.pitOffset + (pitOuterWidth(s) + 0.4) : s.pitOffset + 5.5),
      -0.44,
      0.05,
      (s) => s.inPitZone && Math.abs(s.pitOffset) > 0.55
    ),
    deckMat
  );
  group.add(pitDeckMesh);

  // Distinct warm-concrete working apron hosting offset team stop bays (clear of the fast lane!)
  const pitApronMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x454d58,
      roughness: 0.86,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  group.add(
    new THREE.Mesh(
      buildRibbon(
        (s) =>
          pitApronSide > 0
            ? s.pitOffset + PIT_DIVIDER_OFFSET + 0.14
            : s.pitOffset - PIT_APRON_OUTER,
        (s) =>
          pitApronSide > 0
            ? s.pitOffset + PIT_APRON_OUTER
            : s.pitOffset - (PIT_DIVIDER_OFFSET + 0.14),
        0.029,
        0.1,
        pitSepFilter
      ),
      pitApronMat
    )
  );

  // Painted white fast-lane divider line separating through-traffic from offset team bays
  const pitDividerLineMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xcbc8c1,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  group.add(
    new THREE.Mesh(
      buildRibbon(
        (s) => s.pitOffset + pitApronSide * (PIT_DIVIDER_OFFSET - 0.12),
        (s) => s.pitOffset + pitApronSide * (PIT_DIVIDER_OFFSET + 0.14),
        0.038,
        0.12,
        pitSepFilter
      ),
      pitDividerLineMat
    )
  );

  // Continuous F1 Concrete Pit Wall Divider separating main straight & pit lane (with open entry/exit)
  const pitWallBodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.72,
      metalness: 0.18,
    })
  );
  const pitWallCapMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xbec2c8,
      roughness: 0.78,
      metalness: 0.08,
    })
  );
  const pitWallFilter = (s: TrackSample) =>
    s.inPitZone && Math.abs(s.pitOffset) >= s.halfWidth + 7.2;
  const wallCenterFn = (s: TrackSample) =>
    pitApronSide * (s.halfWidth + 2.4);
  group.add(
    new THREE.Mesh(
      buildRibbon(
        (s) => wallCenterFn(s) - 0.35,
        (s) => wallCenterFn(s) + 0.35,
        1.15,
        0.08,
        pitWallFilter
      ),
      pitWallCapMat
    ),
    new THREE.Mesh(
      buildRibbon(
        (s) => wallCenterFn(s) - 0.42,
        (s) => wallCenterFn(s) + 0.42,
        0.58,
        0.08,
        pitWallFilter
      ),
      pitWallBodyMat
    )
  );
  // Concrete wall vertical side panels every 2 samples along separated section
  const wallPostGeo = trackGeo(new THREE.BoxGeometry(0.68, 1.15, 2.2));
  const fencePostGeo = trackGeo(new THREE.BoxGeometry(0.08, 1.45, 0.08));
  const fenceRailGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.08, 3.8));
  const fenceMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.75 })
  );
  const wallBlockMatrices: THREE.Matrix4[] = [];
  const fencePostMatrices: THREE.Matrix4[] = [];
  const fenceRailMatrices: THREE.Matrix4[] = [];
  const instDummy = new THREE.Object3D();
  for (let i = 0; i < sampleCount; i += 2) {
    const sp = samples[i];
    if (!pitWallFilter(sp)) continue;
    const wp = sp.point.clone().addScaledVector(sp.right, wallCenterFn(sp));
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    instDummy.position.set(wp.x, wp.y + 0.57, wp.z);
    instDummy.rotation.set(0, yaw, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    wallBlockMatrices.push(instDummy.matrix.clone());
    if (i % 4 === 0) {
      instDummy.position.set(wp.x, wp.y + 1.88, wp.z);
      instDummy.updateMatrix();
      fencePostMatrices.push(instDummy.matrix.clone());
      instDummy.position.set(wp.x, wp.y + 2.55, wp.z);
      instDummy.updateMatrix();
      fenceRailMatrices.push(instDummy.matrix.clone());
    }
  }
  const staticInstancedMeshes: THREE.InstancedMesh[] = [];
  const addStaticInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    castShadow = false,
    receiveShadow = false,
    colors?: THREE.Color[]
  ): THREE.InstancedMesh | null => {
    if (matrices.length === 0) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i]);
      if (colors && colors[i]) {
        mesh.setColorAt(i, colors[i]);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (colors && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    staticInstancedMeshes.push(mesh);
    group.add(mesh);
    return mesh;
  };
  addStaticInstanced(wallPostGeo, pitWallBodyMat, wallBlockMatrices, false, true);
  addStaticInstanced(fencePostGeo, fenceMat, fencePostMatrices);
  addStaticInstanced(fenceRailGeo, fenceMat, fenceRailMatrices);

  // Pit-Wall Command Stand / Timing Perch overlooking the start/finish & pit boxes
  const standSample = samples[Math.floor(circuit.pitLaneRange.boxT * sampleCount) % sampleCount];
  if (standSample && pitWallFilter(standSample)) {
    const standPos = standSample.point
      .clone()
      .addScaledVector(standSample.right, wallCenterFn(standSample));
    const standYaw = Math.atan2(-standSample.tangent.x, -standSample.tangent.z);
    const standGroup = new THREE.Group();
    standGroup.position.set(standPos.x, standPos.y + 1.15, standPos.z);
    standGroup.rotation.y = standYaw;
    const desk = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.4, 0.9, 9.6)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.5 }))
    );
    desk.position.y = 0.45;
    const canopy = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.8, 0.14, 10.2)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.65 }))
    );
    canopy.position.y = 2.45;
    const monitorStrip = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.12, 0.36, 8.6)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x22d3ee,
          emissive: new THREE.Color(0x0891b2),
          emissiveIntensity: 0.85,
          roughness: 0.2,
        })
      )
    );
    monitorStrip.position.set(pitApronSide * 0.58, 1.18, 0);
    standGroup.add(desk, canopy, monitorStrip);
    [-4.4, 0, 4.4].forEach((zPos) => {
      const p = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 1.55, 0.14)), fenceMat);
      p.position.set(0, 1.68, zPos);
      standGroup.add(p);
    });
    group.add(standGroup);
  }

  // Bright emerald pit-entry edge guide lines along divergence apron
  const pitGuideMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const pitGuideFilter = (s: TrackSample) =>
    s.inPitZone &&
    Math.abs(s.pitOffset) > 0.35 &&
    wrappedProgress(s.t, circuit.pitLaneRange.entryT, circuit.pitLaneRange.exitT) < 0.34;
  group.add(
    new THREE.Mesh(
      buildRibbon((s) => s.pitOffset - 5.2, (s) => s.pitOffset - 4.7, 0.036, 0.1, pitGuideFilter),
      pitGuideMat
    ),
    new THREE.Mesh(
      buildRibbon((s) => s.pitOffset + 4.7, (s) => s.pitOffset + 5.2, 0.036, 0.1, pitGuideFilter),
      pitGuideMat
    )
  );

  // Pit Box Indices & Bright Pit-Entry Arches
  const pitBoxSampleIndex = Math.floor(circuit.pitLaneRange.boxT * sampleCount) % sampleCount;
  const pitEntrySampleIndex = Math.floor(circuit.pitLaneRange.entryT * sampleCount) % sampleCount;
  const pitExitSampleIndex = Math.floor(circuit.pitLaneRange.exitT * sampleCount) % sampleCount;

  // Bright Glowing Pit-Entry Arches & Directional Chevron Lights
  const pitChevronMats: THREE.MeshStandardMaterial[] = [];
  const archSteelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.25 })
  );
  const speedLimitMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.9,
      roughness: 0.3,
    })
  );

  // 2 Bright Glowing Pit Entry Arches + 4 Pulsing Chevron Bollards placed ONLY after pit lane clears the main track
  const pitSeparatedSamples: TrackSample[] = [];
  for (let offset = 1; offset < 65; offset++) {
    const sIdx = (pitEntrySampleIndex + offset) % sampleCount;
    const sp = samples[sIdx];
    if (!sp.inPitZone) break;
    if (Math.abs(sp.pitOffset) >= sp.halfWidth + 4.2) {
      pitSeparatedSamples.push(sp);
    }
  }

  const pitBollardGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 1.9, 10));
  const pitArchLegGeo = trackGeo(new THREE.BoxGeometry(0.45, 4.6, 0.45));
  const pitArchBeamGeo = trackGeo(new THREE.BoxGeometry(8.2, 0.85, 0.5));
  const pitArchLedGeo = trackGeo(new THREE.BoxGeometry(7.6, 0.34, 0.56));
  const pitArchLegMatrices: THREE.Matrix4[] = [];
  const pitArchBeamMatrices: THREE.Matrix4[] = [];
  for (let a = 0; a < 4; a++) {
    const sp = pitSeparatedSamples[a * 3];
    if (!sp) break;
    const center = sp.point.clone().addScaledVector(sp.right, sp.pitOffset);
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    const chevMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: new THREE.Color(0x10b981),
        emissiveIntensity: 1.8,
        roughness: 0.2,
      })
    );
    pitChevronMats.push(chevMat);

    // Side glowing bollards (verify each bollard stays strictly outside main road edge)
    [-3.6, 3.6].forEach((sideX) => {
      if (Math.abs(sp.pitOffset + sideX) < sp.halfWidth + 0.55) return;
      const bollard = new THREE.Mesh(pitBollardGeo, chevMat);
      const bPos = center.clone().addScaledVector(sp.right, sideX);
      bollard.position.set(bPos.x, bPos.y + 0.95, bPos.z);
      group.add(bollard);
    });

    // Overhead Pit-Entry Illuminated Arches (legs & beams instanced; LED strip + volumetric haze curtain)
    if (a < 2) {
      const archDummy = new THREE.Object3D();
      const archWorld = new THREE.Vector3();
      const archUp = new THREE.Vector3(0, 1, 0);

      [-3.7, 3.7].forEach((px) => {
        if (Math.abs(sp.pitOffset + px) < sp.halfWidth + 0.55) return;
        archWorld.set(px, 2.3, 0).applyAxisAngle(archUp, yaw).add(center);
        archDummy.position.copy(archWorld);
        archDummy.rotation.set(0, yaw, 0);
        archDummy.scale.set(1, 1, 1);
        archDummy.updateMatrix();
        pitArchLegMatrices.push(archDummy.matrix.clone());
      });

      archDummy.position.set(center.x, center.y + 4.6, center.z);
      archDummy.rotation.set(0, yaw, 0);
      archDummy.scale.set(1, 1, 1);
      archDummy.updateMatrix();
      pitArchBeamMatrices.push(archDummy.matrix.clone());

      const ledStrip = new THREE.Mesh(
        pitArchLedGeo,
        a === 0 ? chevMat : speedLimitMat
      );
      ledStrip.position.set(center.x, center.y + 4.6, center.z);
      ledStrip.rotation.y = yaw;
      group.add(ledStrip);

      // Soft volumetric haze curtain dropping under each pit-entry arch
      const archHazeBeam = createVolumetricBeamMaterial(a === 0 ? 0xf59e0b : 0x38bdf8, 0.14, 1.5);
      trackMat(archHazeBeam.material);
      volumetricTimeUniforms.push(archHazeBeam.uniforms.uTime);
      const archHazeMesh = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(2.6, 4.1, 4.3, 10, 1, true)),
        archHazeBeam.material
      );
      archHazeMesh.position.set(center.x, center.y + 2.35, center.z);
      archHazeMesh.rotation.y = yaw;
      archHazeMesh.scale.set(1.25, 1, 0.42);
      volumetricMidObjects.push(archHazeMesh);
      group.add(archHazeMesh);
    }
  }
  addStaticInstanced(pitArchLegGeo, archSteelMat, pitArchLegMatrices);
  addStaticInstanced(pitArchBeamGeo, archSteelMat, pitArchBeamMatrices);

  // Helper to paint crisp Team ShortName pit sign boards
  const signTextures: THREE.CanvasTexture[] = [];
  const makeTeamSignTexture = (shortName: string, bgHex: string, accentHex: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, 256, 96);
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 256, 16);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 84, 256, 12);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(shortName, 128, 52);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    signTextures.push(tex);
    return tex;
  };

  // 5 Per-Team Garages, Painted Pit Boxes, Overhead Signs & Liveried Pit Crews
  const garageSide = circuit.pitLaneRange.side;
  const garageMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.65, metalness: 0.35 })
  );
  const garageDoorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x262e39, roughness: 0.62, metalness: 0.28 })
  );
  const pitBoxes: Record<string, TeamPitBox> = {};

  const pitGarageCanopyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.56, metalness: 0.35 })
  );
  const pitFasciaMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.72, metalness: 0.06 }));
  const pitHousingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x252d38, roughness: 0.5, metalness: 0.38 })
  );
  const garageBodyGeo = trackGeo(new THREE.BoxGeometry(7.2, 4.6, 10.8));
  const garageDoorGeo = trackGeo(new THREE.BoxGeometry(0.2, 2.9, 8.0));
  const garageCanopyGeo = trackGeo(new THREE.BoxGeometry(2.6, 0.24, 10.8));
  const garageFasciaGeo = trackGeo(new THREE.BoxGeometry(0.35, 0.8, 10.8));
  const boomPostGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.17, 4.6, 8));
  const boomCollarGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.38, 8));
  const boomGussetGeo = trackGeo(new THREE.BoxGeometry(2.15, 0.11, 0.11));
  const boomArmGeo = trackGeo(new THREE.BoxGeometry(3.9, 0.18, 0.22));
  const boomHoseGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 1.1, 6));
  const gantryHousingGeo = trackGeo(new THREE.BoxGeometry(1.94, 0.58, 0.36));
  const gantryVisorGeo = trackGeo(new THREE.BoxGeometry(1.98, 0.06, 0.42));

  const gBodyMats: THREE.Matrix4[] = [];
  const gDoorMats: THREE.Matrix4[] = [];
  const gCanopyMats: THREE.Matrix4[] = [];
  const gFasciaMats: THREE.Matrix4[] = [];
  const gFasciaCols: THREE.Color[] = [];
  const bPostMats: THREE.Matrix4[] = [];
  const bCollarMats: THREE.Matrix4[] = [];
  const bGussetMats: THREE.Matrix4[] = [];
  const bArmMats: THREE.Matrix4[] = [];
  const bHoseMats: THREE.Matrix4[] = [];
  const bHousingMats: THREE.Matrix4[] = [];
  const bVisorMats: THREE.Matrix4[] = [];
  const pitDummy = new THREE.Object3D();
  const pitLocal = new THREE.Vector3();
  const pitUp = new THREE.Vector3(0, 1, 0);
  const pushPitInst = (
    target: THREE.Matrix4[],
    origin: THREE.Vector3,
    yaw: number,
    lx: number,
    ly: number,
    lz: number,
    rx = 0,
    rz = 0
  ) => {
    pitLocal.set(lx, ly, lz).applyAxisAngle(pitUp, yaw).add(origin);
    pitDummy.position.copy(pitLocal);
    pitDummy.rotation.set(rx, yaw, rz, 'YXZ');
    pitDummy.scale.set(1, 1, 1);
    pitDummy.updateMatrix();
    target.push(pitDummy.matrix.clone());
  };

  // Collect all fully separated flat pit-lane samples so no team box/crew ever lands on a sloped entry/exit ramp
  const flatPitIndices: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const idx = (pitEntrySampleIndex + i) % sampleCount;
    const sp = samples[idx];
    if (!sp.inPitZone) {
      if (flatPitIndices.length > 0) break;
      continue;
    }
    if (Math.abs(sp.pitOffset) >= sp.halfWidth + 9.2) {
      flatPitIndices.push(idx);
    }
  }
  const usableStart = flatPitIndices.length > 6 ? 2 : 0;
  const usableEnd =
    flatPitIndices.length > 6 ? flatPitIndices.length - 3 : Math.max(0, flatPitIndices.length - 1);
  const usableSpan = Math.max(1, usableEnd - usableStart);
  const pitArcStep = totalLength / sampleCount;
  const targetPitStepSamples = Math.max(4, Math.ceil(13.0 / Math.max(0.5, pitArcStep)));
  const maxFitStep = Math.floor(usableSpan / Math.max(1, TEAMS.length - 1));
  const useTightSpacing = maxFitStep >= 3 && targetPitStepSamples <= usableSpan;
  const compactStep = useTightSpacing ? Math.min(targetPitStepSamples, maxFitStep) : 0;
  const compactSpan = compactStep * Math.max(1, TEAMS.length - 1);
  const compactStart = Math.max(
    usableStart,
    Math.min(
      usableEnd - compactSpan,
      Math.floor((usableStart + usableEnd - compactSpan) * 0.5)
    )
  );

  TEAMS.forEach((team, g) => {
    const gIdx =
      flatPitIndices.length > 0
        ? flatPitIndices[
            useTightSpacing
              ? compactStart + g * compactStep
              : usableStart + Math.round((g / Math.max(1, TEAMS.length - 1)) * usableSpan)
          ]
        : (pitBoxSampleIndex - 12 + g * 5 + sampleCount) % sampleCount;
    const gs = samples[gIdx];
    const yaw = Math.atan2(-gs.tangent.x, -gs.tangent.z);

    // 1. Constructor Garage Building (batched into InstancedMesh across all teams)
    const gPos = gs.point
      .clone()
      .addScaledVector(gs.right, gs.pitOffset + garageSide * PIT_GARAGE_OFFSET);
    pushPitInst(gBodyMats, gPos, yaw, 0, 2.3, 0);
    pushPitInst(gDoorMats, gPos, yaw, -garageSide * 3.62, 1.45, 0);
    pushPitInst(gCanopyMats, gPos, yaw, -garageSide * 4.8, 3.85, 0);
    pushPitInst(gFasciaMats, gPos, yaw, -garageSide * 3.6, 4.1, 0);
    gFasciaCols.push(new THREE.Color(team.primaryColor));

    // Unique per-team garage signboard facing pit lane
    const signTex = makeTeamSignTexture(team.shortName, team.primaryColor, team.accentColor);
    const signMat = trackMat(new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide }));
    const garageSign = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.4, 1.45)), signMat);
    pitLocal.set(-garageSide * 3.85, 3.1, 0).applyAxisAngle(pitUp, yaw).add(gPos);
    garageSign.position.copy(pitLocal);
    garageSign.rotation.y = yaw - garageSide * (Math.PI / 2);
    group.add(garageSign);

    // 2. Team-Colored Painted Pit Box seated cleanly on top of the raised Garage Working Apron
    const boxPos = gs.point
      .clone()
      .addScaledVector(gs.right, gs.pitOffset + garageSide * PIT_BAY_OFFSET);
    boxPos.y += 0.036;
    const pitBoxMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(5.0, 11.4)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.primaryColor),
          emissive: new THREE.Color(team.primaryColor),
          emissiveIntensity: 0.28,
          roughness: 0.56,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      )
    );
    pitBoxMesh.position.set(boxPos.x, boxPos.y + 0.012, boxPos.z);
    pitBoxMesh.rotation.x = -Math.PI / 2;
    pitBoxMesh.rotation.z = -yaw;
    group.add(pitBoxMesh);

    // Stop Diamond Frame
    const stopFrameMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(team.accentColor),
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    const pitFrameMesh = new THREE.Mesh(trackGeo(new THREE.RingGeometry(1.9, 2.2, 4)), stopFrameMat);
    pitFrameMesh.position.set(boxPos.x, boxPos.y + 0.052, boxPos.z);
    pitFrameMesh.rotation.x = -Math.PI / 2;
    pitFrameMesh.rotation.z = Math.PI / 4 - yaw;
    group.add(pitFrameMesh);

    // Overhead Pit Boom Sign & Live 3-Light Release Gantry (structural hardware instanced!)
    pushPitInst(bPostMats, boxPos, yaw, garageSide * 3.7, 2.3, 0);
    pushPitInst(bCollarMats, boxPos, yaw, garageSide * 3.7, 0.19, 0);
    pushPitInst(bGussetMats, boxPos, yaw, garageSide * 2.85, 3.85, 0, 0, garageSide * 0.56);
    pushPitInst(bArmMats, boxPos, yaw, garageSide * 1.9, 4.5, 0);
    pushPitInst(bHoseMats, boxPos, yaw, garageSide * 0.95, 3.92, 0.16);
    pushPitInst(bHousingMats, boxPos, yaw, 0, 3.35, -1.65);
    pushPitInst(bVisorMats, boxPos, yaw, 0, 3.66, -1.46, 0.22, 0);

    const boomGroup = new THREE.Group();
    boomGroup.position.copy(boxPos);
    boomGroup.rotation.y = yaw;
    const boomBoard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.6, 0.9, 0.14)), signMat);
    boomBoard.position.set(garageSide * 0.6, 4.05, 0);
    boomGroup.add(boomBoard);

    const makeLampMat = (hex: number) =>
      trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: new THREE.Color(hex),
          emissiveIntensity: 0.08,
          roughness: 0.2,
        })
      );
    const gantryLights = {
      red: makeLampMat(0xef4444),
      amber: makeLampMat(0xf59e0b),
      green: makeLampMat(0x10b981),
    };
    const lampGeo = trackGeo(new THREE.SphereGeometry(0.17, 12, 10));
    const redLamp = new THREE.Mesh(lampGeo, gantryLights.red);
    redLamp.position.set(-0.56, 3.35, -1.52);
    const amberLamp = new THREE.Mesh(lampGeo, gantryLights.amber);
    amberLamp.position.set(0, 3.35, -1.52);
    const greenLamp = new THREE.Mesh(lampGeo, gantryLights.green);
    greenLamp.position.set(0.56, 3.35, -1.52);
    boomGroup.add(redLamp, amberLamp, greenLamp);

    group.add(boomGroup);

    // 3. Animated 3D Pit Crew wearing this team's suit & helmet colors (boots flush above apron!)
    const crew = buildPitCrewRig(team.primaryColor, team.accentColor, textures.tireSidewalls);
    crew.group.position.set(boxPos.x, boxPos.y + 0.02, boxPos.z);
    crew.group.rotation.y = yaw;
    group.add(crew.group);

    pitBoxes[team.id] = {
      teamId: team.id,
      shortName: team.shortName,
      sampleIndex: gIdx,
      pos: boxPos,
      heading: yaw,
      color: team.primaryColor,
      crew,
      stopFrameMat,
      gantryLights,
    };
  });

  // Flush batched pit-lane garage & boom InstancedMeshes (~60+ draw calls -> 11)
  addStaticInstanced(garageBodyGeo, garageMat, gBodyMats, false, false);
  addStaticInstanced(garageDoorGeo, garageDoorMat, gDoorMats);
  addStaticInstanced(garageCanopyGeo, pitGarageCanopyMat, gCanopyMats);
  addStaticInstanced(garageFasciaGeo, pitFasciaMat, gFasciaMats, false, false, gFasciaCols);
  addStaticInstanced(boomPostGeo, archSteelMat, bPostMats);
  addStaticInstanced(boomCollarGeo, archSteelMat, bCollarMats);
  addStaticInstanced(boomGussetGeo, archSteelMat, bGussetMats);
  addStaticInstanced(boomArmGeo, archSteelMat, bArmMats);
  addStaticInstanced(boomHoseGeo, archSteelMat, bHoseMats);
  addStaticInstanced(gantryHousingGeo, pitHousingMat, bHousingMats);
  addStaticInstanced(gantryVisorGeo, archSteelMat, bVisorMats);

  // 6. Painted 10-Slot F1 Starting Grid Boxes (Matching spawnGrid slots!)
  const gridWhiteMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xd2cfc8,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const gridYellowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const slotSideBarGeo = trackGeo(new THREE.PlaneGeometry(0.14, 3.6));
  const slotFrontBarGeo = trackGeo(new THREE.PlaneGeometry(2.3, 0.16));
  const slotAxleBarGeo = trackGeo(new THREE.PlaneGeometry(2.3, 0.1));

  // Instance grid slot markings (30 white + 10 yellow -> 3 draw calls total)
  const gridFrontInst = new THREE.InstancedMesh(slotFrontBarGeo, gridWhiteMat, 10);
  const gridSideInst = new THREE.InstancedMesh(slotSideBarGeo, gridWhiteMat, 20);
  const gridAxleInst = new THREE.InstancedMesh(slotAxleBarGeo, gridYellowMat, 10);
  const gridDummy = new THREE.Object3D();
  const gridLocal = new THREE.Vector3();
  const gridUp = new THREE.Vector3(0, 1, 0);

  for (let slot = 0; slot < 10; slot++) {
    const rowOffsetSamples = -(slot * 3 + 4);
    const sIdx = (rowOffsetSamples + sampleCount * 4) % sampleCount;
    const sp = samples[sIdx];
    const sideOffset = slot % 2 === 0 ? -2.6 : 2.6;
    const slotCenter = sp.point.clone().addScaledVector(sp.right, sideOffset);
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    gridLocal.set(0, 0.04, -2.1).applyAxisAngle(gridUp, yaw).add(slotCenter);
    gridDummy.position.copy(gridLocal);
    gridDummy.rotation.set(-Math.PI / 2, 0, -yaw, 'YXZ');
    gridDummy.rotation.order = 'YXZ';
    gridDummy.rotation.set(-Math.PI / 2, yaw, 0);
    gridDummy.updateMatrix();
    gridFrontInst.setMatrixAt(slot, gridDummy.matrix);

    gridLocal.set(0, 0.04, -1.65).applyAxisAngle(gridUp, yaw).add(slotCenter);
    gridDummy.position.copy(gridLocal);
    gridDummy.updateMatrix();
    gridAxleInst.setMatrixAt(slot, gridDummy.matrix);

    [-1.1, 1.1].forEach((sx, sbi) => {
      gridLocal.set(sx, 0.04, -0.35).applyAxisAngle(gridUp, yaw).add(slotCenter);
      gridDummy.position.copy(gridLocal);
      gridDummy.updateMatrix();
      gridSideInst.setMatrixAt(slot * 2 + sbi, gridDummy.matrix);
    });
  }
  gridFrontInst.computeBoundingSphere();
  gridAxleInst.computeBoundingSphere();
  gridSideInst.computeBoundingSphere();
  group.add(gridFrontInst, gridAxleInst, gridSideInst);

  // 7. Dynamic Racing Line (fixed upward winding + DoubleSide)
  const rlPositions: number[] = [];
  const rlColors: number[] = [];
  const rlIndices: number[] = [];
  const cGreen = new THREE.Color(0x10b981);
  const cAmber = new THREE.Color(0xf59e0b);
  const cRed = new THREE.Color(0xef4444);
  const cTmp = new THREE.Color();

  for (let i = 0; i < sampleCount; i++) {
    const s0 = samples[i];
    const s1 = samples[(i + 1) % sampleCount];
    const aheadCurv = Math.max(
      samples[(i + 4) % sampleCount].curvature * 0.95,
      samples[(i + 10) % sampleCount].curvature,
      samples[(i + 18) % sampleCount].curvature * 0.88,
      s0.curvature * 0.8
    );
    const brakeIntensity = THREE.MathUtils.clamp((aheadCurv - 0.042) / 0.11, 0, 1);
    if (brakeIntensity < 0.45) {
      cTmp.copy(cGreen).lerp(cAmber, brakeIntensity / 0.45);
    } else {
      cTmp.copy(cAmber).lerp(cRed, (brakeIntensity - 0.45) / 0.55);
    }

    // Subtle chevron pulsing & slightly wider ribbon inside heavy braking zones for clear visual cue
    const halfLineW = 0.46 + brakeIntensity * 0.28;
    const isChevronBand = brakeIntensity > 0.3 && i % 3 === 0;
    const bandBoost = isChevronBand ? 1.18 : 0.92;
    const l0 = s0.point
      .clone()
      .addScaledVector(s0.right, s0.racingLineOffset - halfLineW)
      .addScaledVector(s0.normal, 0.052);
    const r0 = s0.point
      .clone()
      .addScaledVector(s0.right, s0.racingLineOffset + halfLineW)
      .addScaledVector(s0.normal, 0.052);
    const l1 = s1.point
      .clone()
      .addScaledVector(s1.right, s1.racingLineOffset - halfLineW)
      .addScaledVector(s1.normal, 0.052);
    const r1 = s1.point
      .clone()
      .addScaledVector(s1.right, s1.racingLineOffset + halfLineW)
      .addScaledVector(s1.normal, 0.052);

    const base = i * 4;
    rlPositions.push(l0.x, l0.y, l0.z, r0.x, r0.y, r0.z, l1.x, l1.y, l1.z, r1.x, r1.y, r1.z);
    for (let k = 0; k < 4; k++) {
      rlColors.push(
        Math.min(1, cTmp.r * bandBoost),
        Math.min(1, cTmp.g * bandBoost),
        Math.min(1, cTmp.b * bandBoost)
      );
    }
    rlIndices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const rlGeo = trackGeo(new THREE.BufferGeometry());
  rlGeo.setAttribute('position', new THREE.Float32BufferAttribute(rlPositions, 3));
  rlGeo.setAttribute('color', new THREE.Float32BufferAttribute(rlColors, 3));
  rlGeo.setIndex(rlIndices);
  const rlMat = trackMat(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const racingLineMesh = new THREE.Mesh(rlGeo, rlMat);
  racingLineMesh.renderOrder = 2;
  group.add(racingLineMesh);

  // 7b. Corner Braking Distance Boards (150m / 100m / 50m) & Apex Turn-In Chevron Markers
  const makeBoardTexture = (label: string, accent: string, isChevron = false): THREE.CanvasTexture => {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 128;
    const ctx = cv.getContext('2d')!;
    if (isChevron) {
      ctx.fillStyle = '#0B0D11';
      ctx.fillRect(0, 0, 256, 128);
      ctx.fillStyle = '#FACC15';
      for (let x = -40; x < 260; x += 68) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 38, 0);
        ctx.lineTo(x + 74, 64);
        ctx.lineTo(x + 38, 128);
        ctx.lineTo(x, 128);
        ctx.lineTo(x + 36, 64);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, 256, 128);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 256, 22);
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 82px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 128, 78);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    extraTextures.push(tex);
    return tex;
  };

  const boardTex150 = makeBoardTexture('150', '#16A34A');
  const boardTex100 = makeBoardTexture('100', '#F59E0B');
  const boardTex50 = makeBoardTexture('50', '#E10600');
  const chevronTex = makeBoardTexture('', '#FACC15', true);

  const boardMat150 = trackMat(new THREE.MeshBasicMaterial({ map: boardTex150, side: THREE.DoubleSide }));
  const boardMat100 = trackMat(new THREE.MeshBasicMaterial({ map: boardTex100, side: THREE.DoubleSide }));
  const boardMat50 = trackMat(new THREE.MeshBasicMaterial({ map: boardTex50, side: THREE.DoubleSide }));
  const chevronMat = trackMat(new THREE.MeshBasicMaterial({ map: chevronTex, side: THREE.DoubleSide }));
  const brakeBoardGeo = trackGeo(new THREE.PlaneGeometry(2.1, 1.05));
  const turnChevronGeo = trackGeo(new THREE.PlaneGeometry(2.6, 0.95));
  const brakePostMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.7, metalness: 0.4 }));
  const brakePostGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 1.5, 6));

  const board150Matrices: THREE.Matrix4[] = [];
  const board100Matrices: THREE.Matrix4[] = [];
  const board50Matrices: THREE.Matrix4[] = [];
  const chevronMatrices: THREE.Matrix4[] = [];
  const brakePostMatrices: THREE.Matrix4[] = [];

  const placeTracksideBoard = (
    sp: TrackSample,
    side: -1 | 1,
    mat: THREE.Material,
    _geo: THREE.BufferGeometry,
    heightY: number,
    flipChevron = false
  ) => {
    if (sp.inPitZone && Math.sign(sp.pitOffset) === side && Math.abs(sp.pitOffset) > 0.5) return;
    const lat = side * (sp.halfWidth + 2.3);
    const bx = sp.point.x + sp.right.x * lat;
    const bz = sp.point.z + sp.right.z * lat;
    const by = sp.point.y + sp.normal.y * 0.2;

    instDummy.position.set(bx, by + heightY, bz);
    instDummy.rotation.set(0, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.lookAt(bx - sp.tangent.x * 8, by + heightY, bz - sp.tangent.z * 8);
    if (flipChevron) instDummy.rotateZ(Math.PI);
    instDummy.updateMatrix();
    const panelMatrix = instDummy.matrix.clone();
    if (mat === boardMat150) {
      board150Matrices.push(panelMatrix);
    } else if (mat === boardMat100) {
      board100Matrices.push(panelMatrix);
    } else if (mat === boardMat50) {
      board50Matrices.push(panelMatrix);
    } else {
      chevronMatrices.push(panelMatrix);
    }

    instDummy.position.set(bx, by + 0.65, bz);
    instDummy.rotation.set(0, 0, 0);
    instDummy.updateMatrix();
    brakePostMatrices.push(instDummy.matrix.clone());
  };

  // Detect distinct braking corner peaks and step backward by real arc-length meters for 150/100/50 boards
  const stepDist = samples.length > 1 ? samples[0].point.distanceTo(samples[1].point) : 6;
  const placedCornerIndices: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const curv = samples[i].curvature;
    if (curv < 0.075) continue;
    const prevC = samples[(i - 1 + sampleCount) % sampleCount].curvature;
    const nextC = samples[(i + 1) % sampleCount].curvature;
    if (curv < prevC || curv < nextC) continue;
    const tooClose = placedCornerIndices.some((pi) => {
      const d = Math.abs(pi - i);
      return Math.min(d, sampleCount - d) < Math.max(14, Math.round(115 / Math.max(1, stepDist)));
    });
    if (tooClose) continue;
    placedCornerIndices.push(i);

    // Determine corner turn direction from tangent cross product to place boards on OUTSIDE of corner
    const tPrev = samples[(i - 3 + sampleCount) % sampleCount].tangent;
    const tNext = samples[(i + 3) % sampleCount].tangent;
    const crossY = tPrev.x * tNext.z - tPrev.z * tNext.x;
    const outsideSide: -1 | 1 = crossY >= 0 ? -1 : 1;
    const flipChevron = outsideSide < 0;

    // 3 chevron turn-in / apex boards spaced around the corner peak
    for (const off of [-3, 0, 3]) {
      const sp = samples[(i + off + sampleCount) % sampleCount];
      placeTracksideBoard(sp, outsideSide, chevronMat, turnChevronGeo, 1.35, flipChevron);
    }

    // 50m / 100m / 150m braking boards for medium-heavy braking zones
    const distances = curv > 0.11 ? [50, 100, 150] : [50, 100];
    for (const distM of distances) {
      const stepBack = Math.round(distM / Math.max(1, stepDist));
      const sp = samples[(i - stepBack + sampleCount) % sampleCount];
      const mat = distM === 150 ? boardMat150 : distM === 100 ? boardMat100 : boardMat50;
      placeTracksideBoard(sp, outsideSide, mat, brakeBoardGeo, 1.55, false);
    }
  }

  addStaticInstanced(brakeBoardGeo, boardMat150, board150Matrices);
  addStaticInstanced(brakeBoardGeo, boardMat100, board100Matrices);
  addStaticInstanced(brakeBoardGeo, boardMat50, board50Matrices);
  addStaticInstanced(turnChevronGeo, chevronMat, chevronMatrices);
  addStaticInstanced(brakePostGeo, brakePostMat, brakePostMatrices);

  // 8. Continuous Perimeter Barriers (Armco / Street Walls aligned to per-sample wallDist & banking)
  const buildBarrierWall = (side: -1 | 1, height: number) => {
    const positions: number[] = [];
    const indices: number[] = [];
    const colors: number[] = [];
    let v = 0;
    const cWall1 = new THREE.Color(
      circuit.barrierStyle === 'street_wall' ? 0x9aa6b4 : 0x7a8594
    );
    const cWall2 = new THREE.Color(
      circuit.barrierStyle === 'suzuka_tecpro' || circuit.barrierStyle === 'street_wall'
        ? 0xb52b25
        : 0x3f4a5a
    );

    let prevP1: THREE.Vector3 | null = null;
    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      const pitExtra0 = getPitBarrierExtra(s0, side);
      const pitExtra1 = getPitBarrierExtra(s1, side);

      const p0 = prevP1
        ? prevP1.clone()
        : s0.point.clone().addScaledVector(s0.right, side * (getWallDistSide(s0, side) + pitExtra0));
      const p1 = s1.point.clone().addScaledVector(s1.right, side * (getWallDistSide(s1, side) + pitExtra1));

      // Prevent inner barrier vertices on tight hairpins from crossing backward
      const fwd = (p1.x - p0.x) * s0.tangent.x + (p1.z - p0.z) * s0.tangent.z;
      if (fwd < 0.05) {
        const push = 0.05 - fwd;
        p1.x += s0.tangent.x * push;
        p1.z += s0.tangent.z * push;
      }
      prevP1 = p1;

      const p0B = p0.clone().addScaledVector(s0.normal, -0.14);
      const p0T = p0.clone().addScaledVector(s0.normal, height);
      const p1B = p1.clone().addScaledVector(s1.normal, -0.14);
      const p1T = p1.clone().addScaledVector(s1.normal, height);

      const col = Math.floor(i / 6) % 2 === 0 ? cWall1 : cWall2;
      positions.push(
        p0B.x, p0B.y, p0B.z,
        p0T.x, p0T.y, p0T.z,
        p1B.x, p1B.y, p1B.z,
        p1T.x, p1T.y, p1T.z
      );
      for (let k = 0; k < 4; k++) colors.push(col.r, col.g, col.b);
      indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      v += 4;
    }

    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const wallMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.52,
      metalness: 0.35,
      side: THREE.DoubleSide,
    })
  );
  const wallHeight = circuit.barrierStyle === 'street_wall' ? 1.45 : 1.08;
  const leftWall = new THREE.Mesh(buildBarrierWall(-1, wallHeight), wallMat);
  const rightWall = new THREE.Mesh(buildBarrierWall(1, wallHeight), wallMat);
  group.add(leftWall, rightWall);

  // Realistic Top Steel Guardrail + FIA Catchfence Stanchions & Mesh
  const railMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x9ea7b3, metalness: 0.32, roughness: 0.68, envMapIntensity: 0.22, side: THREE.DoubleSide })
  );
  const buildTopCapRibbon = (side: -1 | 1) => {
    const positions: number[] = [];
    const indices: number[] = [];
    let v = 0;
    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      const pitExtra0 = getPitBarrierExtra(s0, side);
      const pitExtra1 = getPitBarrierExtra(s1, side);

      const d0 = side * (getWallDistSide(s0, side) + pitExtra0);
      const d1 = side * (getWallDistSide(s1, side) + pitExtra1);
      const p0Inner = s0.point.clone().addScaledVector(s0.right, d0).addScaledVector(s0.normal, wallHeight);
      const p0Outer = s0.point.clone().addScaledVector(s0.right, d0 + side * 0.38).addScaledVector(s0.normal, wallHeight);
      const p1Inner = s1.point.clone().addScaledVector(s1.right, d1).addScaledVector(s1.normal, wallHeight);
      const p1Outer = s1.point.clone().addScaledVector(s1.right, d1 + side * 0.38).addScaledVector(s1.normal, wallHeight);

      positions.push(
        p0Inner.x, p0Inner.y, p0Inner.z,
        p0Outer.x, p0Outer.y, p0Outer.z,
        p1Inner.x, p1Inner.y, p1Inner.z,
        p1Outer.x, p1Outer.y, p1Outer.z
      );
      indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      v += 4;
    }
    const g = trackGeo(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  };
  group.add(
    new THREE.Mesh(buildTopCapRibbon(-1), railMat),
    new THREE.Mesh(buildTopCapRibbon(1), railMat)
  );

  // Catchfence Stanchion Posts + Translucent Wire Fence Band (skip inside covered tunnel/castle walls)
  const inSignatureCorridor = (tVal: number) =>
    (sig?.tunnelRange ? isTInWrappedRange(tVal, sig.tunnelRange.startT, sig.tunnelRange.endT) : false) ||
    (sig?.castleBottleneckRange
      ? isTInWrappedRange(tVal, sig.castleBottleneckRange.startT, sig.castleBottleneckRange.endT)
      : false);

  const postStep = circuit.barrierStyle === 'street_wall' ? 4 : 8;
  const maxPosts = Math.ceil((sampleCount / postStep) * 2) + 8;
  const postGeo = trackGeo(new THREE.BoxGeometry(0.14, 2.75, 0.14));
  const postMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.78, roughness: 0.32 })
  );
  const fencePosts = new THREE.InstancedMesh(postGeo, postMat, maxPosts);
  const postDummy = new THREE.Object3D();
  let postIdx = 0;

  for (let i = 0; i < sampleCount; i += postStep) {
    const sp = samples[i];
    if (inSignatureCorridor(sp.t)) continue;
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    for (const side of [-1, 1] as const) {
      if (postIdx >= maxPosts) break;
      const pitExtra = getPitBarrierExtra(sp, side);
      const pPos = sp.point
        .clone()
        .addScaledVector(sp.right, side * (getWallDistSide(sp, side) + pitExtra + 0.18));
      postDummy.position.set(pPos.x, pPos.y + wallHeight + 1.25, pPos.z);
      postDummy.rotation.set(0, yaw, 0);
      postDummy.updateMatrix();
      fencePosts.setMatrixAt(postIdx++, postDummy.matrix);
    }
  }
  fencePosts.count = postIdx;
  fencePosts.computeBoundingSphere();
  group.add(fencePosts);

  const wirePositions: number[] = [];
  const wireIndices: number[] = [];
  let wv = 0;
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      if (inSignatureCorridor(s0.t)) continue;
      const s1 = samples[(i + 1) % sampleCount];
      const includeWire =
        circuit.barrierStyle === 'street_wall' ||
        s0.inPitZone ||
        (side < 0 ? s0.gravelLeft : s0.gravelRight) ||
        s0.t > 0.88 ||
        s0.t < 0.12;
      if (!includeWire) continue;

      const pitExtra0 = getPitBarrierExtra(s0, side);
      const pitExtra1 = getPitBarrierExtra(s1, side);
      const p0 = s0.point
        .clone()
        .addScaledVector(s0.right, side * (getWallDistSide(s0, side) + pitExtra0 + 0.18));
      const p1 = s1.point
        .clone()
        .addScaledVector(s1.right, side * (getWallDistSide(s1, side) + pitExtra1 + 0.18));
      wirePositions.push(
        p0.x, p0.y + wallHeight + 0.05, p0.z,
        p0.x, p0.y + wallHeight + 2.45, p0.z,
        p1.x, p1.y + wallHeight + 0.05, p1.z,
        p1.x, p1.y + wallHeight + 2.45, p1.z
      );
      wireIndices.push(wv, wv + 1, wv + 2, wv + 1, wv + 3, wv + 2);
      wv += 4;
    }
  }
  if (wirePositions.length > 0) {
    const wireGeo = trackGeo(new THREE.BufferGeometry());
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wirePositions, 3));
    wireGeo.setIndex(wireIndices);
    const wireMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xcbd5e1,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    group.add(new THREE.Mesh(wireGeo, wireMat));
  }

  // 9. Start/Finish Line & 5-Red-Lights Starting Gantry
  const s0 = samples[0];
  const sfMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(circuit.trackWidth, 3.2)),
    trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.startFinish,
        roughness: 0.7,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    )
  );
  sfMesh.position.set(s0.point.x, s0.point.y + 0.042, s0.point.z);
  sfMesh.rotation.x = -Math.PI / 2;
  sfMesh.rotation.z = -Math.atan2(s0.tangent.x, -s0.tangent.z);
  group.add(sfMesh);

  const gantryGroup = new THREE.Group();
  gantryGroup.position.copy(s0.point);
  gantryGroup.rotation.y = Math.atan2(-s0.tangent.x, -s0.tangent.z);

  const gantrySteelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x28313d, metalness: 0.42, roughness: 0.48 })
  );
  const gantryGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      metalness: 0.92,
      roughness: 0.2,
      emissive: new THREE.Color(0x523e08),
      emissiveIntensity: 0.35,
    })
  );
  const gantryCrimsonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe10600,
      metalness: 0.4,
      roughness: 0.28,
      emissive: new THREE.Color(0x6e0300),
      emissiveIntensity: 0.45,
    })
  );
  // Twin-stanchion open steel truss pillars + diagonal cross-bracing
  const trussBarGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.12, 1.35));
  [-halfWidth - 1.5, halfWidth + 1.5].forEach((px) => {
    const pillar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 7.5, 0.46)), gantrySteelMat);
    pillar.position.set(px, 3.75, -0.45);
    pillar.castShadow = false;
    gantryGroup.add(pillar);

    const rearStanchion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 7.5, 0.38)), gantrySteelMat);
    rearStanchion.position.set(px, 3.75, 0.45);
    rearStanchion.castShadow = false;
    gantryGroup.add(rearStanchion);

    // Concrete plinth base footing
    const footing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 0.48, 1.6)), archSteelMat);
    footing.position.set(px, 0.24, 0);
    gantryGroup.add(footing);

    // Diagonal truss lacing between front/rear stanchions
    for (let t = 0; t < 4; t++) {
      const brace = new THREE.Mesh(trussBarGeo, gantrySteelMat);
      brace.position.set(px, 1.4 + t * 1.45, 0);
      brace.rotation.x = t % 2 === 0 ? 0.72 : -0.72;
      gantryGroup.add(brace);
    }

    const goldStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.54, 0.18, 1.35)), gantryGoldMat);
    goldStripe.position.set(px, 5.65, 0);
    gantryGroup.add(goldStripe);
  });

  // Overhead steel box-truss catwalk beam + safety handrail
  const catwalkDeck = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 4.1, 0.18, 1.28)),
    gantrySteelMat
  );
  catwalkDeck.position.set(0, 7.36, 0);
  const catwalkRail = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 4.1, 0.08, 0.08)),
    archSteelMat
  );
  catwalkRail.position.set(0, 8.15, 0.6);
  const catwalkRailRear = catwalkRail.clone();
  catwalkRailRear.position.z = -0.6;
  gantryGroup.add(catwalkDeck, catwalkRail, catwalkRailRear);

  const bannerBoard = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 3.8, 1.5, 0.45)),
    trackMat(new THREE.MeshStandardMaterial({ map: textures.pitGantry, roughness: 0.32, metalness: 0.3 }))
  );
  bannerBoard.position.set(0, 6.4, 0);
  gantryGroup.add(bannerBoard);

  const bannerGoldTrim = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 3.9, 0.09, 0.52)),
    gantryGoldMat
  );
  bannerGoldTrim.position.set(0, 7.18, 0);
  const bannerCrimsonTrim = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 3.9, 0.09, 0.52)),
    gantryCrimsonMat
  );
  bannerCrimsonTrim.position.set(0, 5.62, 0);
  gantryGroup.add(bannerGoldTrim, bannerCrimsonTrim);

  const startLights: THREE.Mesh[] = [];
  const lightGeo = trackGeo(new THREE.SphereGeometry(0.26, 12, 12));
  const hoodGeo = trackGeo(new THREE.BoxGeometry(0.84, 0.08, 0.34));
  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * 1.25;
    const housing = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.8, 0.9, 0.52)),
      gantrySteelMat
    );
    housing.position.set(lx, 5.1, 0);
    gantryGroup.add(housing);

    const hood = new THREE.Mesh(hoodGeo, archSteelMat);
    hood.position.set(lx, 5.56, 0.24);
    hood.rotation.x = 0.2;
    gantryGroup.add(hood);

    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a0808,
        emissive: new THREE.Color(0xff0000),
        emissiveIntensity: 0,
        roughness: 0.25,
      })
    );
    const bulb = new THREE.Mesh(lightGeo, bulbMat);
    bulb.position.set(lx, 5.1, 0.28);
    gantryGroup.add(bulb);
    startLights.push(bulb);
  }

  // Soft volumetric gantry light-haze curtain beneath start/finish gantry
  const gantryHazeColor =
    circuitMood === 'night' ? 0xdbeafe : circuitMood === 'golden' ? 0xfff7ea : 0xfff9ef;
  const gantryHazeCtrl = createVolumetricBeamMaterial(
    gantryHazeColor,
    circuitMood === 'night' ? 0.16 : 0.1,
    1.6
  );
  trackMat(gantryHazeCtrl.material);
  volumetricTimeUniforms.push(gantryHazeCtrl.uniforms.uTime);
  const gantryHazeMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(halfWidth * 0.72, halfWidth * 0.96, 6.2, 14, 1, true)),
    gantryHazeCtrl.material
  );
  gantryHazeMesh.position.set(0, 3.1, 0);
  gantryHazeMesh.scale.set(1.0, 1.0, 0.34);
  volumetricMidObjects.push(gantryHazeMesh);
  gantryGroup.add(gantryHazeMesh);

  // Angled volumetric sun-beam shafts sweeping through start/finish gantry (High tier only)
  const shaftColor =
    circuitMood === 'night' ? 0xcfe3ff : circuitMood === 'golden' ? 0xfff2dc : 0xfff6e0;
  const shaftCtrl = createVolumetricBeamMaterial(
    shaftColor,
    circuitMood === 'night' ? 0.13 : circuitMood === 'golden' ? 0.13 : 0.11,
    1.35
  );
  trackMat(shaftCtrl.material);
  volumetricTimeUniforms.push(shaftCtrl.uniforms.uTime);
  const shaftGeo = trackGeo(new THREE.PlaneGeometry(7.2, 24));
  [-halfWidth * 0.55, 0, halfWidth * 0.55].forEach((sx, si) => {
    const shaft = new THREE.Mesh(shaftGeo, shaftCtrl.material);
    shaft.position.set(sx, 10.5, -1.8 + si * 0.9);
    shaft.rotation.set(0.32, si * 0.12 - 0.1, circuitMood === 'golden' ? 0.62 : 0.38);
    volumetricHighObjects.push(shaft);
    gantryGroup.add(shaft);
  });

  group.add(gantryGroup);

  // 10. DRS Zone Boards
  const signPostGeo = trackGeo(new THREE.BoxGeometry(0.15, 2.2, 0.15));
  const boardGeo = trackGeo(new THREE.PlaneGeometry(1.8, 0.9));
  circuit.drsZones.forEach((zone) => {
    const idx = Math.floor(zone.startT * sampleCount) % sampleCount;
    const sp = samples[idx];
    const post = new THREE.Mesh(signPostGeo, gantrySteelMat);
    const boardPos = sp.point.clone().addScaledVector(sp.right, sp.halfWidth + 2.5);
    post.position.set(boardPos.x, boardPos.y + 1.1, boardPos.z);
    group.add(post);

    const board = new THREE.Mesh(
      boardGeo,
      trackMat(new THREE.MeshBasicMaterial({ map: textures.drsBoard, side: THREE.DoubleSide }))
    );
    board.position.set(boardPos.x, boardPos.y + 2.1, boardPos.z);
    board.rotation.y = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    group.add(board);
  });

  // 11. Multi-Grandstand Architecture + Instanced Spectators
  const wrappedSampleDist = (aIdx: number, bIdx: number) => {
    const d = Math.abs(aIdx - bIdx);
    return Math.min(d, sampleCount - d);
  };

  const isNearTrack = (
    x: number,
    z: number,
    minDist: number,
    minPitDist?: number,
    excludeSampleIdx?: number,
    excludeRadius = 0
  ) => {
    const extraMargin = minDist - halfWidth;
    const pitClear = minPitDist ?? Math.max(8.0, minDist - halfWidth + 4.8);
    const minPitSq = pitClear * pitClear;
    for (let i = 0; i < sampleCount; i++) {
      if (excludeSampleIdx !== undefined && wrappedSampleDist(i, excludeSampleIdx) <= excludeRadius) {
        continue;
      }
      const s = samples[i];
      const p = s.point;
      const dx = p.x - x;
      const dz = p.z - z;
      const localMin = Math.max(3.0, s.halfWidth + extraMargin, minDist);
      if (dx * dx + dz * dz < localMin * localMin) return true;
      if (s.inPitZone && Math.abs(s.pitOffset) > 0.45) {
        const px = p.x + s.right.x * s.pitOffset;
        const pz = p.z + s.right.z * s.pitOffset;
        const pdx = px - x;
        const pdz = pz - z;
        if (pdx * pdx + pdz * pdz < minPitSq) return true;
        const pSign = Math.sign(s.pitOffset);
        const bx = p.x + s.right.x * (s.pitOffset + pSign * PIT_BAY_OFFSET);
        const bz = p.z + s.right.z * (s.pitOffset + pSign * PIT_BAY_OFFSET);
        const bdx = bx - x;
        const bdz = bz - z;
        if (bdx * bdx + bdz * bdz < minPitSq) return true;
      }
    }
    return false;
  };

  // 10b. Illuminated Pit-Entry Approach Distance Boards & Tall Beacon Pylon (outside barriers)
  const makePitBoardTexture = (topText: string, bottomText: string, accentHex: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, 256, 160);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 240, 144);
    ctx.fillStyle = accentHex;
    ctx.fillRect(14, 14, 228, 48);
    ctx.fillStyle = '#05080d';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(topText, 128, 39);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 58px monospace';
    ctx.fillText(bottomText, 128, 110);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    signTextures.push(tex);
    return tex;
  };

  const pitBoardSpecs = [
    { offsetBack: 20, top: 'PIT LANE', bottom: '100m', accent: '#f59e0b' },
    { offsetBack: 11, top: 'PIT LANE', bottom: '50m', accent: '#34d399' },
    { offsetBack: 3, top: 'PIT ENTRY', bottom: 'BOX IN', accent: '#10b981' },
  ];

  const pitSide = circuit.pitLaneRange.side;

  pitBoardSpecs.forEach((spec) => {
    const sIdx = (pitEntrySampleIndex - spec.offsetBack + sampleCount * 2) % sampleCount;
    const sp = samples[sIdx];
    const localBoardLat = Math.max(sp.halfWidth + 2.35, sp.wallDist + 0.55);
    const bPos = sp.point.clone().addScaledVector(sp.right, pitSide * localBoardLat);
    if (isNearTrack(bPos.x, bPos.z, sp.halfWidth + 1.55)) return;

    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    const post = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.18, 2.8, 0.18)),
      gantrySteelMat
    );
    post.position.set(bPos.x, bPos.y + 1.4, bPos.z);
    group.add(post);

    const bTex = makePitBoardTexture(spec.top, spec.bottom, spec.accent);
    const bMat = trackMat(new THREE.MeshBasicMaterial({ map: bTex, side: THREE.DoubleSide }));
    const board = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.3, 1.45)), bMat);
    board.position.set(bPos.x, bPos.y + 2.6, bPos.z);
    board.rotation.y = yaw;
    group.add(board);
  });

  // 10c. 3D Corner Visibility: Braking Distance Boards (150m / 100m / 50m) & Outer Directional Chevrons
  const makeChevronTexture = (turnDir: 1 | -1) => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(0, 0, 256, 128);
    // Crisp dark FIA border
    ctx.strokeStyle = '#0B0D11';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 246, 118);

    // Draw 3 bold directional chevrons (>>> for right turn, <<< for left turn)
    ctx.fillStyle = '#0B0D11';
    for (let k = 0; k < 3; k++) {
      const cx = 56 + k * 72;
      ctx.beginPath();
      if (turnDir > 0) {
        // Pointing right: >
        ctx.moveTo(cx - 26, 20);
        ctx.lineTo(cx - 2, 20);
        ctx.lineTo(cx + 26, 64);
        ctx.lineTo(cx - 2, 108);
        ctx.lineTo(cx - 26, 108);
        ctx.lineTo(cx + 2, 64);
      } else {
        // Pointing left: <
        ctx.moveTo(cx + 26, 20);
        ctx.lineTo(cx + 2, 20);
        ctx.lineTo(cx - 26, 64);
        ctx.lineTo(cx + 2, 108);
        ctx.lineTo(cx + 26, 108);
        ctx.lineTo(cx - 2, 64);
      }
      ctx.closePath();
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    signTextures.push(tex);
    return tex;
  };

  const chevronRightTex = makeChevronTexture(1);
  const chevronLeftTex = makeChevronTexture(-1);

  const brakeBoardMat150 = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.brake150,
      emissiveMap: textures.brake150,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: circuit.isNightRace ? 0.55 : 0.14,
      roughness: 0.4,
      side: THREE.DoubleSide,
    })
  );
  const brakeBoardMat100 = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.brake100,
      emissiveMap: textures.brake100,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: circuit.isNightRace ? 0.55 : 0.14,
      roughness: 0.4,
      side: THREE.DoubleSide,
    })
  );
  const brakeBoardMat50 = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.brake50,
      emissiveMap: textures.brake50,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: circuit.isNightRace ? 0.65 : 0.18,
      roughness: 0.35,
      side: THREE.DoubleSide,
    })
  );
  const chevronRightMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: chevronRightTex,
      emissiveMap: chevronRightTex,
      emissive: new THREE.Color(0xfacc15),
      emissiveIntensity: circuit.isNightRace ? 0.65 : 0.18,
      roughness: 0.35,
      side: THREE.DoubleSide,
    })
  );
  const chevronLeftMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: chevronLeftTex,
      emissiveMap: chevronLeftTex,
      emissive: new THREE.Color(0xfacc15),
      emissiveIntensity: circuit.isNightRace ? 0.65 : 0.18,
      roughness: 0.35,
      side: THREE.DoubleSide,
    })
  );

  const cornerBoardGeo = trackGeo(new THREE.BoxGeometry(2.15, 1.12, 0.14));
  const cornerPostUnitGeo = trackGeo(new THREE.BoxGeometry(0.14, 1.0, 0.14));
  const chevronGeo = trackGeo(new THREE.BoxGeometry(2.65, 1.18, 0.14));
  const stepMeters = totalLength / sampleCount;

  // World distances corresponding to 150m / 100m / 50m visual braking rhythm (calibrated for 265-310 km/h)
  const brakingMarkers: Array<{ distWorld: number; idx: 0 | 1 | 2 }> = [
    { distWorld: 72, idx: 0 },
    { distWorld: 48, idx: 1 },
    { distWorld: 24, idx: 2 },
  ];

  const brakeTransforms: [THREE.Matrix4[], THREE.Matrix4[], THREE.Matrix4[]] = [[], [], []];
  const chevRightTransforms: THREE.Matrix4[] = [];
  const chevLeftTransforms: THREE.Matrix4[] = [];
  const postTransforms: THREE.Matrix4[] = [];
  const signDummy = new THREE.Object3D();
  const signPostOffset = new THREE.Vector3();
  const signUp = new THREE.Vector3(0, 1, 0);

  const pushPostMatrix = (baseX: number, baseY: number, baseZ: number, yaw: number, localX: number, height: number) => {
    signPostOffset.set(localX, height * 0.5, 0).applyAxisAngle(signUp, yaw);
    signDummy.position.set(baseX + signPostOffset.x, baseY + signPostOffset.y, baseZ + signPostOffset.z);
    signDummy.rotation.set(0, yaw, 0);
    signDummy.scale.set(1, height, 1);
    signDummy.updateMatrix();
    postTransforms.push(signDummy.matrix.clone());
  };

  corners.forEach((corner) => {
    const outsideSide = (-corner.turnDir) as -1 | 1;

    // A) 3D Braking Distance Boards (150 / 100 / 50) on heavy/medium braking approaches
    if (corner.isHeavyBraking || (corner.peakCurvature >= 0.068 && corner.straightRunMeters >= 38)) {
      brakingMarkers.forEach(({ distWorld, idx }) => {
        if (corner.straightRunMeters < distWorld * 0.92) return;
        const backSamples = Math.max(2, Math.round(distWorld / stepMeters));
        const bIdx = (corner.entryIdx - backSamples + sampleCount * 2) % sampleCount;
        const sp = samples[bIdx];
        const pitExtra = getPitBarrierExtra(sp, outsideSide);
        const lat = outsideSide * (getWallDistSide(sp, outsideSide) + pitExtra + 1.05);
        const pos = sp.point.clone().addScaledVector(sp.right, lat);

        if (sp.inPitZone && Math.sign(sp.pitOffset) === outsideSide && Math.abs(sp.pitOffset) > 0.5) {
          return;
        }
        if (inSignatureCorridor(sp.t)) return;
        if (isNearTrack(pos.x, pos.z, sp.halfWidth + 1.4, 7.0)) return;

        const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
        pushPostMatrix(pos.x, pos.y, pos.z, yaw, -0.75, 2.35);
        pushPostMatrix(pos.x, pos.y, pos.z, yaw, 0.75, 2.35);

        signDummy.position.set(pos.x, pos.y + 2.22, pos.z);
        signDummy.rotation.set(0, yaw, 0);
        signDummy.scale.set(1, 1, 1);
        signDummy.updateMatrix();
        brakeTransforms[idx].push(signDummy.matrix.clone());
      });
    }

    // B) Outer-Barrier Directional Corner Chevrons (>>> / <<<) on all significant corners
    if (corner.peakCurvature >= 0.048) {
      const spanSamples = (corner.exitIdx - corner.entryIdx + sampleCount) % sampleCount;
      const startOff = -2;
      const endOff = Math.max(4, Math.round(spanSamples * 0.88));
      const chevStep = Math.max(4, Math.floor((endOff - startOff) / 4));
      const chevTarget = corner.turnDir > 0 ? chevRightTransforms : chevLeftTransforms;

      for (let off = startOff; off <= endOff; off += chevStep) {
        const cIdx = (corner.entryIdx + off + sampleCount * 2) % sampleCount;
        const sp = samples[cIdx];
        if (inSignatureCorridor(sp.t)) continue;
        if (sp.inPitZone && Math.sign(sp.pitOffset) === outsideSide && Math.abs(sp.pitOffset) > 0.5) {
          continue;
        }
        const pitExtra = getPitBarrierExtra(sp, outsideSide);
        const pos = sp.point
          .clone()
          .addScaledVector(sp.right, outsideSide * (getWallDistSide(sp, outsideSide) + pitExtra + 0.45));
        if (isNearTrack(pos.x, pos.z, sp.halfWidth + 1.1, 6.2)) continue;

        const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
        const chevYaw = yaw - outsideSide * 0.95;

        pushPostMatrix(pos.x, pos.y + wallHeight, pos.z, chevYaw, -0.9, 0.9);
        pushPostMatrix(pos.x, pos.y + wallHeight, pos.z, chevYaw, 0.9, 0.9);

        signDummy.position.set(pos.x, pos.y + wallHeight + 0.78, pos.z);
        signDummy.rotation.set(0, chevYaw, 0);
        signDummy.scale.set(1, 1, 1);
        signDummy.updateMatrix();
        chevTarget.push(signDummy.matrix.clone());
      }
    }
  });

  const addInstancedMatrices = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[]
  ): THREE.InstancedMesh | null => {
    if (matrices.length === 0) return null;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    staticInstancedMeshes.push(inst);
    group.add(inst);
    return inst;
  };

  addInstancedMatrices(cornerPostUnitGeo, gantrySteelMat, postTransforms);
  addInstancedMatrices(cornerBoardGeo, brakeBoardMat150, brakeTransforms[0]);
  addInstancedMatrices(cornerBoardGeo, brakeBoardMat100, brakeTransforms[1]);
  addInstancedMatrices(cornerBoardGeo, brakeBoardMat50, brakeTransforms[2]);
  addInstancedMatrices(chevronGeo, chevronRightMat, chevRightTransforms);
  addInstancedMatrices(chevronGeo, chevronLeftMat, chevLeftTransforms);

  if (pitSeparatedSamples.length > 0) {
    const entryGateSample = pitSeparatedSamples[0];
    const beaconPos = entryGateSample.point
      .clone()
      .addScaledVector(entryGateSample.right, entryGateSample.pitOffset + pitSide * 4.4);
    if (!isNearTrack(beaconPos.x, beaconPos.z, halfWidth + 1.55)) {
      const mast = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 7.2, 10)),
        archSteelMat
      );
      mast.position.set(beaconPos.x, beaconPos.y + 3.6, beaconPos.z);
      group.add(mast);

      const beaconOrbMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: new THREE.Color(0x10b981),
          emissiveIntensity: 2.5,
          roughness: 0.15,
        })
      );
      pitChevronMats.push(beaconOrbMat);

      const beaconOrb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.62, 14, 14)), beaconOrbMat);
      beaconOrb.position.set(beaconPos.x, beaconPos.y + 7.45, beaconPos.z);
      group.add(beaconOrb);
    }
  }

  const standMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x323b48, roughness: 0.76, metalness: 0.16 })
  );
  const roofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb4b8be, roughness: 0.72, metalness: 0.16, envMapIntensity: 0.18 })
  );

  // Spectator InstancedMesh (up to 1,400 cheering fans, built once and animated on GPU)
  const specBodyGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.85, 0.42));
  const specHeadGeo = trackGeo(new THREE.SphereGeometry(0.2, 6, 6));
  const specUniforms = {
    uSpecTime: { value: 0 },
    uSpecExcitement: { value: 0 },
  };
  const attachSpecBob = (mat: THREE.MeshStandardMaterial) => {
    mat.customProgramCacheKey = () => 'apex_spectator_bob_v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSpecTime = specUniforms.uSpecTime;
      shader.uniforms.uSpecExcitement = specUniforms.uSpecExcitement;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aSpecPhase;
          uniform float uSpecTime;
          uniform float uSpecExcitement;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float _specSpd = 4.2 + uSpecExcitement * 6.5;
          float _specAmp = 0.07 + uSpecExcitement * 0.22;
          transformed.y += max(0.0, sin(uSpecTime * _specSpd + aSpecPhase)) * _specAmp;`
        );
    };
  };
  const specBodyMat = trackMat(new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  const specHeadMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.75 }));
  attachSpecBob(specBodyMat);
  attachSpecBob(specHeadMat);
  const maxSpecs = 1400;
  const specPhases = new Float32Array(maxSpecs);
  const specPhaseAttr = new THREE.InstancedBufferAttribute(specPhases, 1);
  const specHeadPhaseAttr = new THREE.InstancedBufferAttribute(specPhases, 1);
  specBodyGeo.setAttribute('aSpecPhase', specPhaseAttr);
  specHeadGeo.setAttribute('aSpecPhase', specHeadPhaseAttr);
  const specBodies = new THREE.InstancedMesh(specBodyGeo, specBodyMat, maxSpecs);
  const specHeads = new THREE.InstancedMesh(specHeadGeo, specHeadMat, maxSpecs);
  let specIdx = 0;
  const specDummy = new THREE.Object3D();

  const specPalette = [
    new THREE.Color(0xe10600),
    new THREE.Color(0x06b6d4),
    new THREE.Color(0xfacc15),
    new THREE.Color(0xff8000),
    new THREE.Color(0xcbc8c1),
    new THREE.Color(0x10b981),
    new THREE.Color(0x3b82f6),
  ];

  const worldUp = new THREE.Vector3(0, 1, 0);
  const grandstandSpecs = [
    { t: 0.96, side: -circuit.pitLaneRange.side as 1 | -1, length: 76, tiers: 6 },
    { t: 0.04, side: -circuit.pitLaneRange.side as 1 | -1, length: 58, tiers: 6 },
    { t: 0.12, side: 1 as const, length: 48, tiers: 5 },
    { t: 0.24, side: -1 as const, length: 46, tiers: 5 },
    { t: 0.36, side: 1 as const, length: 46, tiers: 5 },
    { t: 0.48, side: -1 as const, length: 48, tiers: 5 },
    { t: 0.62, side: 1 as const, length: 46, tiers: 5 },
    { t: 0.75, side: -1 as const, length: 48, tiers: 5 },
    { t: 0.86, side: 1 as const, length: 48, tiers: 5 },
  ];

  const placedStandBounds: Array<{ cx: number; cz: number; radius: number }> = [];

  const canPlaceGrandstand = (
    sp: TrackSample,
    side: 1 | -1,
    length: number,
    tiers: number
  ): { pos: THREE.Vector3; yaw: number } | null => {
    // Never place a straight grandstand across the tight inside apex of a corner, tunnel/castle corridor, or bridge span
    const inBridge = sig?.bridgeArchRanges?.some((br) => isTInWrappedRange(sp.t, br.startT, br.endT));
    if (inSignatureCorridor(sp.t) || inBridge || sp.signedCurvature * side > 0.028) return null;

    const dist = getWallDistSide(sp, side) + 5.2;
    const pos = sp.point.clone().addScaledVector(sp.right, side * dist);
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    // Dense 2D grid check across FULL bleacher tiers + overhanging roof canopy + inner lip
    const xInner = -side * 1.45;
    const xOuter = side * ((tiers - 1) * 2.15 + 2.2);
    const minXLocal = Math.min(xInner, xOuter);
    const maxXLocal = Math.max(xInner, xOuter);
    const halfZLocal = length * 0.5 + 1.2;

    const xSteps = Math.max(4, Math.ceil((maxXLocal - minXLocal) / 2.2));
    const zSteps = Math.max(10, Math.ceil((halfZLocal * 2) / 2.4));

    for (let xi = 0; xi <= xSteps; xi++) {
      const lx = minXLocal + ((maxXLocal - minXLocal) * xi) / xSteps;
      for (let zi = 0; zi <= zSteps; zi++) {
        const lz = -halfZLocal + ((halfZLocal * 2) * zi) / zSteps;
        const testPt = new THREE.Vector3(lx, 0, lz).applyAxisAngle(worldUp, yaw).add(pos);
        if (isNearTrack(testPt.x, testPt.z, Math.max(wallDist, sp.wallDist) + 2.8, 14.5)) {
          return null;
        }
      }
    }

    const midX = (minXLocal + maxXLocal) * 0.5;
    const centerWorld = new THREE.Vector3(midX, 0, 0).applyAxisAngle(worldUp, yaw).add(pos);
    const standRadius = Math.hypot((maxXLocal - minXLocal) * 0.5, halfZLocal) + 2.0;
    for (const prev of placedStandBounds) {
      const d = Math.hypot(centerWorld.x - prev.cx, centerWorld.z - prev.cz);
      if (d < standRadius + prev.radius - 10) {
        return null;
      }
    }

    placedStandBounds.push({ cx: centerWorld.x, cz: centerWorld.z, radius: standRadius });
    return { pos, yaw };
  };

  // Instanced background grandstand architectural batches (~130 draw calls -> 6)
  const unitBoxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const standGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.34,
      roughness: 0.12,
      metalness: 0.25,
    })
  );
  const standStepMatrices: THREE.Matrix4[] = [];
  const standRoofMatrices: THREE.Matrix4[] = [];
  const standFasciaMatrices: THREE.Matrix4[] = [];
  const standRibMatrices: THREE.Matrix4[] = [];
  const standColMatrices: THREE.Matrix4[] = [];
  const standGlassMatrices: THREE.Matrix4[] = [];
  const gsDummy = new THREE.Object3D();
  const gsLocal = new THREE.Vector3();
  const pushStandBox = (
    target: THREE.Matrix4[],
    origin: THREE.Vector3,
    yaw: number,
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    rz = 0
  ) => {
    gsLocal.set(lx, ly, lz).applyAxisAngle(worldUp, yaw).add(origin);
    gsDummy.position.copy(gsLocal);
    gsDummy.rotation.set(0, yaw, rz, 'YXZ');
    gsDummy.scale.set(sx, sy, sz);
    gsDummy.updateMatrix();
    target.push(gsDummy.matrix.clone());
  };

  grandstandSpecs.forEach((gs) => {
    const sp = samples[Math.floor(gs.t * sampleCount) % sampleCount];
    let chosenSide: 1 | -1 = gs.side;
    let placement = canPlaceGrandstand(sp, chosenSide, gs.length, gs.tiers);
    if (!placement) {
      chosenSide = (-gs.side) as 1 | -1;
      placement = canPlaceGrandstand(sp, chosenSide, gs.length, gs.tiers);
    }
    if (!placement) return;

    const { pos, yaw } = placement;

    for (let tier = 0; tier < gs.tiers; tier++) {
      const stepH = 1.2 + tier * 1.05;
      const stepX = chosenSide * (tier * 2.15);
      pushStandBox(standStepMatrices, pos, yaw, stepX, stepH * 0.5, 0, 2.2, stepH, gs.length);

      // Packed spectators across every bleacher tier
      const cols = Math.floor(gs.length / 1.55);
      for (let c = 0; c < cols; c++) {
        if (specIdx >= maxSpecs || Math.random() < 0.08) continue;
        const localZ = -gs.length * 0.47 + c * 1.55 + (Math.random() - 0.5) * 0.28;
        const localY = stepH + 0.45;
        const localPos = new THREE.Vector3(stepX, localY, localZ);
        localPos.applyAxisAngle(worldUp, yaw).add(pos);

        const scaleY = 0.92 + Math.random() * 0.2;
        const rotY = yaw + (chosenSide > 0 ? -Math.PI / 2 : Math.PI / 2);
        const phase = Math.random() * Math.PI * 2;
        specPhases[specIdx] = phase;

        specDummy.position.copy(localPos);
        specDummy.rotation.set(0, rotY, 0);
        specDummy.scale.set(1, scaleY, 1);
        specDummy.updateMatrix();
        specBodies.setMatrixAt(specIdx, specDummy.matrix);
        specBodies.setColorAt(
          specIdx,
          specPalette[Math.floor(Math.random() * specPalette.length)]
        );

        specDummy.position.y += 0.58;
        specDummy.scale.set(1, 1, 1);
        specDummy.updateMatrix();
        specHeads.setMatrixAt(specIdx, specDummy.matrix);
        specIdx++;
      }
    }

    // Hard-surface cantilevered grandstand canopy roof, fascia lip, structural ribs & rear stanchions
    const roofW = gs.tiers * 2.2 + 2.2;
    const roofY = 1.8 + gs.tiers * 1.05 + 1.4;
    const roofX = chosenSide * ((gs.tiers - 1) * 1.075);
    pushStandBox(
      standRoofMatrices,
      pos,
      yaw,
      roofX,
      roofY,
      0,
      roofW,
      0.32,
      gs.length + 1.8,
      chosenSide * 0.12
    );
    pushStandBox(
      standFasciaMatrices,
      pos,
      yaw,
      roofX - chosenSide * (roofW * 0.5 - 0.1),
      roofY - 0.42,
      0,
      0.28,
      0.55,
      gs.length + 2.0
    );

    const ribCount = Math.max(3, Math.floor(gs.length / 12) + 1);
    const colH = roofY + 0.6;
    const rearX = chosenSide * ((gs.tiers - 1) * 2.15 + 0.6);
    for (let r = 0; r < ribCount; r++) {
      const rz = -gs.length * 0.46 + (r / Math.max(1, ribCount - 1)) * (gs.length * 0.92);
      pushStandBox(
        standRibMatrices,
        pos,
        yaw,
        roofX,
        roofY + 0.24,
        rz,
        roofW + 0.6,
        0.48,
        0.42,
        chosenSide * 0.12
      );
      pushStandBox(standColMatrices, pos, yaw, rearX, colH * 0.5 - 0.2, rz, 0.55, colH, 0.55);
    }

    pushStandBox(standGlassMatrices, pos, yaw, -chosenSide * 0.6, 1.32, 0, 0.14, 1.05, gs.length + 0.4);
  });

  addStaticInstanced(unitBoxGeo, standMat, standStepMatrices);
  addStaticInstanced(unitBoxGeo, roofMat, standRoofMatrices);
  addStaticInstanced(unitBoxGeo, archSteelMat, standFasciaMatrices);
  addStaticInstanced(unitBoxGeo, archSteelMat, standRibMatrices);
  addStaticInstanced(unitBoxGeo, archSteelMat, standColMatrices);
  addStaticInstanced(unitBoxGeo, standGlassMat, standGlassMatrices);

  specPhaseAttr.needsUpdate = true;
  specHeadPhaseAttr.needsUpdate = true;
  specBodies.count = specIdx;
  specHeads.count = specIdx;
  specBodies.computeBoundingSphere();
  specHeads.computeBoundingSphere();
  specBodies.frustumCulled = false;
  specHeads.frustumCulled = false;
  if (specBodies.instanceColor) specBodies.instanceColor.needsUpdate = true;
  group.add(specBodies, specHeads);

  // Zero-CPU-loop GPU-driven spectator animation (2 scalar uniform writes only)
  const updateSpectators = (timeSec: number, excitement: number) => {
    specUniforms.uSpecTime.value = timeSec;
    specUniforms.uSpecExcitement.value = excitement;
  };

  // 12. Instanced Trackside Scenery (City Towers / Pine Trees with strict segment-level bounding-radius clearance)
  const inProtectedCorridor = (tVal: number) =>
    inSignatureCorridor(tVal) ||
    (sig?.bridgeArchRanges?.some((br) => isTInWrappedRange(tVal, br.startT, br.endT)) ?? false);

  const distToSegSqXZ = (
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number
  ) => {
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 1e-6) {
      const dx = px - ax;
      const dz = pz - az;
      return dx * dx + dz * dz;
    }
    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / abLenSq));
    const cx = ax + abx * t;
    const cz = az + abz * t;
    const dx = px - cx;
    const dz = pz - cz;
    return dx * dx + dz * dz;
  };

  // Strict segment-to-point clearance against EVERY road segment, outer wallDist, pit lane, pit garages, and main grandstands
  const isScenerySpotClear = (
    px: number,
    pz: number,
    footprintR: number,
    wallPad = 7.0,
    pitPad = 20.0,
    checkStands = true
  ) => {
    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      const clear = Math.max(s0.wallDist, s1.wallDist) + footprintR + wallPad;
      if (
        distToSegSqXZ(px, pz, s0.point.x, s0.point.z, s1.point.x, s1.point.z) <
        clear * clear
      ) {
        return false;
      }
      if (s0.inPitZone && Math.abs(s0.pitOffset) > 0.45) {
        const pitClear = footprintR + pitPad;
        const pitClearSq = pitClear * pitClear;
        const p0x = s0.point.x + s0.right.x * s0.pitOffset;
        const p0z = s0.point.z + s0.right.z * s0.pitOffset;
        const pdx = p0x - px;
        const pdz = p0z - pz;
        if (pdx * pdx + pdz * pdz < pitClearSq) return false;
        const pSign = Math.sign(s0.pitOffset);
        const bx = s0.point.x + s0.right.x * (s0.pitOffset + pSign * PIT_BAY_OFFSET) - px;
        const bz = s0.point.z + s0.right.z * (s0.pitOffset + pSign * PIT_BAY_OFFSET) - pz;
        if (bx * bx + bz * bz < pitClearSq) return false;
      }
    }
    if (checkStands) {
      for (let i = 0; i < placedStandBounds.length; i++) {
        const st = placedStandBounds[i];
        const stClear = st.radius + footprintR + 5.0;
        const dx = st.cx - px;
        const dz = st.cz - pz;
        if (dx * dx + dz * dz < stClear * stClear) return false;
      }
    }
    return true;
  };

  if (circuit.barrierStyle === 'street_wall') {
    let nightFacadeTex: THREE.CanvasTexture | null = null;
    if (circuit.isNightRace) {
      const fCanvas = document.createElement('canvas');
      fCanvas.width = 128;
      fCanvas.height = 256;
      const fCtx = fCanvas.getContext('2d')!;
      fCtx.fillStyle = '#0f172a';
      fCtx.fillRect(0, 0, 128, 256);
      for (let row = 8; row < 248; row += 14) {
        for (let col = 8; col < 120; col += 16) {
          if (Math.random() > 0.38) {
            fCtx.fillStyle =
              Math.random() > 0.25 ? '#e4cfa0' : Math.random() > 0.5 ? '#a8c8dc' : '#d6d3cc';
            fCtx.fillRect(col, row, 9, 7);
          } else {
            fCtx.fillStyle = '#252f3e';
            fCtx.fillRect(col, row, 9, 7);
          }
        }
      }
      nightFacadeTex = new THREE.CanvasTexture(fCanvas);
      nightFacadeTex.wrapS = THREE.RepeatWrapping;
      nightFacadeTex.wrapT = THREE.RepeatWrapping;
      nightFacadeTex.colorSpace = THREE.SRGBColorSpace;
      extraTextures.push(nightFacadeTex);
    }

    const buildingGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const buildingMat = trackMat(
      nightFacadeTex
        ? new THREE.MeshStandardMaterial({
            map: nightFacadeTex,
            emissiveMap: nightFacadeTex,
            emissive: new THREE.Color(0xe6d4ad),
            emissiveIntensity: 0.72,
            roughness: 0.62,
            metalness: 0.14,
          })
        : new THREE.MeshStandardMaterial({ color: 0xbcc0c6, roughness: 0.78, metalness: 0.08 })
    );
    const count = 190;
    const buildings = new THREE.InstancedMesh(buildingGeo, buildingMat, count);
    const dummy = new THREE.Object3D();
    const bColor = new THREE.Color();
    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < 4800) {
      attempts++;
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const w = 10 + Math.random() * 16;
      const h = 14 + Math.random() * 38;
      const d = 10 + Math.random() * 16;
      const halfDiag = 0.5 * Math.hypot(w, d);

      const dist = s.wallDist + halfDiag + 10 + Math.random() * 78;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, halfDiag, 8.5, 22.0, true)) continue;

      dummy.position.set(px, h * 0.5 - 0.6, pz);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      buildings.setMatrixAt(placed, dummy.matrix);
      bColor.setHSL(0.58, 0.1, circuit.isNightRace ? 0.85 : 0.44 + Math.random() * 0.24);
      buildings.setColorAt(placed, bColor);
      placed++;
    }
    buildings.count = placed;
    buildings.computeBoundingSphere();
    staticInstancedMeshes.push(buildings);
    registerTierScenery(buildings, placed);
    group.add(buildings);

    // Outer distant high-rise skyline ring so city horizons never feel flat or empty
    const skyTowerCount = 120;
    const skyTowers = new THREE.InstancedMesh(buildingGeo, buildingMat, skyTowerCount);
    let skyPlaced = 0;
    const trackCx = (minX + maxX) * 0.5;
    const trackCz = (minZ + maxZ) * 0.5;
    const baseRingR = Math.max(maxX - minX, maxZ - minZ) * 0.62 + 125;
    for (let i = 0; i < skyTowerCount; i++) {
      const ang = (i / skyTowerCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.05;
      const r = baseRingR + Math.random() * 170;
      const w = 18 + Math.random() * 28;
      const h = 42 + Math.random() * 78;
      const d = 18 + Math.random() * 28;
      const halfDiag = 0.5 * Math.hypot(w, d);
      const px = trackCx + Math.cos(ang) * r;
      const pz = trackCz + Math.sin(ang) * r;
      if (!isScenerySpotClear(px, pz, halfDiag, 24.0, 32.0, true)) continue;
      dummy.position.set(px, h * 0.5 - 1.5, pz);
      dummy.rotation.set(0, ang + Math.random() * 0.6, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      skyTowers.setMatrixAt(skyPlaced, dummy.matrix);
      bColor.setHSL(0.59, 0.12, circuit.isNightRace ? 0.72 : 0.56 + Math.random() * 0.18);
      skyTowers.setColorAt(skyPlaced, bColor);
      skyPlaced++;
    }
    skyTowers.count = skyPlaced;
    skyTowers.computeBoundingSphere();
    staticInstancedMeshes.push(skyTowers);
    registerTierScenery(skyTowers, skyPlaced);
    group.add(skyTowers);

    // Bright night stadium floodlight gantries + soft additive light cones + radial asphalt light pools
    if (circuit.isNightRace) {
      const poleMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.72, roughness: 0.28 })
      );
      const lampPanelMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd8d5ce,
          emissive: new THREE.Color(0xc8d8e8),
          emissiveIntensity: 2.0,
          roughness: 0.35,
        })
      );

      // Procedural soft radial light pool texture drawn onto asphalt beneath every floodlight
      const poolCanvas = document.createElement('canvas');
      poolCanvas.width = 128;
      poolCanvas.height = 128;
      const pCtx = poolCanvas.getContext('2d')!;
      const pGrad = pCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
      pGrad.addColorStop(0, 'rgba(232, 244, 255, 0.78)');
      pGrad.addColorStop(0.38, 'rgba(186, 224, 255, 0.40)');
      pGrad.addColorStop(0.75, 'rgba(147, 197, 253, 0.12)');
      pGrad.addColorStop(1, 'rgba(147, 197, 253, 0.0)');
      pCtx.fillStyle = pGrad;
      pCtx.fillRect(0, 0, 128, 128);
      const poolTex = new THREE.CanvasTexture(poolCanvas);
      poolTex.colorSpace = THREE.SRGBColorSpace;
      extraTextures.push(poolTex);

      const poolMat = trackMat(
        new THREE.MeshBasicMaterial({
          map: poolTex,
          color: 0xe6f2ff,
          transparent: true,
          opacity: 0.56,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      );

      const poleGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.24, 12.2, 6));
      const panelGeo = trackGeo(new THREE.BoxGeometry(0.55, 1.55, 4.2));
      const beamGeo = trackGeo(new THREE.ConeGeometry(7.2, 13.4, 10, 1, true));
      const poolGeo = trackGeo(new THREE.PlaneGeometry(25, 25));
      poolGeo.rotateX(-Math.PI / 2);

      const poleMatrices: THREE.Matrix4[] = [];
      const panelMatrices: THREE.Matrix4[] = [];
      const beamMatrices: THREE.Matrix4[] = [];
      const poolMatrices: THREE.Matrix4[] = [];
      const fDummy = new THREE.Object3D();
      const fLocal = new THREE.Vector3();
      const fUp = new THREE.Vector3(0, 1, 0);

      for (let i = 0; i < sampleCount; i += 16) {
        const sp = samples[i];
        const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
        const side: -1 | 1 = i % 32 === 0 ? 1 : -1;
        const pitExtra = getPitBarrierExtra(sp, side);
        const sigExtra = inSignatureCorridor(sp.t) ? 1.8 : 0;
        const fPos = sp.point
          .clone()
          .addScaledVector(sp.right, side * (sp.wallDist + pitExtra + sigExtra + 2.6));
        if (!inSignatureCorridor(sp.t) && isNearTrack(fPos.x, fPos.z, sp.wallDist + 1.0)) continue;

        fDummy.position.set(fPos.x, fPos.y + 6.1, fPos.z);
        fDummy.rotation.set(0, yaw, 0);
        fDummy.scale.set(1, 1, 1);
        fDummy.updateMatrix();
        poleMatrices.push(fDummy.matrix.clone());

        fLocal.set(-side * 0.65, 12.0, 0).applyAxisAngle(fUp, yaw).add(fPos);
        fDummy.position.copy(fLocal);
        fDummy.rotation.set(0, yaw, side * 0.42, 'YXZ');
        fDummy.updateMatrix();
        panelMatrices.push(fDummy.matrix.clone());

        // Translucent volumetric stadium light cone angled onto track surface
        fLocal.set(-side * 3.1, 6.2, 0).applyAxisAngle(fUp, yaw).add(fPos);
        fDummy.position.copy(fLocal);
        fDummy.rotation.set(0, yaw, -side * 0.36, 'YXZ');
        fDummy.updateMatrix();
        beamMatrices.push(fDummy.matrix.clone());

        // Soft additive radial light pool hugging the asphalt centerline
        fDummy.position.set(sp.point.x, sp.point.y + 0.09, sp.point.z);
        fDummy.rotation.set(0, yaw, 0);
        fDummy.scale.set(1.0, 1.0, 1.25);
        fDummy.updateMatrix();
        poolMatrices.push(fDummy.matrix.clone());
      }
      addInstancedMatrices(poleGeo, poleMat, poleMatrices);
      addInstancedMatrices(panelGeo, lampPanelMat, panelMatrices);
      // Soft Fresnel-faded volumetric stadium floodlight cones (High & Medium; hidden on Low)
      const beamCtrl = createVolumetricBeamMaterial(0xdbeafe, 0.22, 1.85);
      trackMat(beamCtrl.material);
      volumetricTimeUniforms.push(beamCtrl.uniforms.uTime);
      const beamInst = addInstancedMatrices(beamGeo, beamCtrl.material, beamMatrices);
      if (beamInst) volumetricMidObjects.push(beamInst);
      addInstancedMatrices(poolGeo, poolMat, poolMatrices);
    }
  } else {
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.4, 0.7, 4, 6));
    const canopyGeo = trackGeo(new THREE.ConeGeometry(3.8, 10, 7));
    const trunkMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x4b3621 }));
    const canopyMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));

    const treeCount = 460;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
    const dummy = new THREE.Object3D();
    const tColor = new THREE.Color();
    let placed = 0;
    let attempts = 0;
    while (placed < treeCount && attempts < 7200) {
      attempts++;
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const scale = 0.75 + Math.random() * 1.15;
      const canopyR = 3.8 * scale;

      const dist = s.wallDist + canopyR + 8.5 + Math.random() * 145;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, canopyR, 7.0, 20.0, true)) continue;

      dummy.position.set(px, 2 * scale - 0.6, pz);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(placed, dummy.matrix);

      dummy.position.set(px, 7.5 * scale - 0.6, pz);
      dummy.updateMatrix();
      canopies.setMatrixAt(placed, dummy.matrix);

      tColor.setHSL(0.28 + (Math.random() - 0.5) * 0.08, 0.36, 0.24 + Math.random() * 0.16);
      canopies.setColorAt(placed, tColor);
      placed++;
    }
    trunks.count = placed;
    canopies.count = placed;
    trunks.computeBoundingSphere();
    canopies.computeBoundingSphere();
    staticInstancedMeshes.push(trunks, canopies);
    registerTierScenery(trunks, placed);
    registerTierScenery(canopies, placed);
    group.add(trunks, canopies);

    // Distant rolling hills ridge ring around permanent circuits for deep layered horizons
    const hillGeo = trackGeo(new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const hillMat = trackMat(
      new THREE.MeshLambertMaterial({
        color: 0xffffff,
      })
    );
    const hillCount = 90;
    const hills = new THREE.InstancedMesh(hillGeo, hillMat, hillCount);
    const trackCx = (minX + maxX) * 0.5;
    const trackCz = (minZ + maxZ) * 0.5;
    const baseHillR = Math.max(maxX - minX, maxZ - minZ) * 0.62 + 165;
    let hPlaced = 0;
    for (let i = 0; i < hillCount; i++) {
      const ang = (i / hillCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
      const r = baseHillR + Math.random() * 210;
      const sx = 48 + Math.random() * 64;
      const sy = 22 + Math.random() * 44;
      const sz = 42 + Math.random() * 58;
      const hillR = Math.max(sx, sz);
      const px = trackCx + Math.cos(ang) * r;
      const pz = trackCz + Math.sin(ang) * r;
      if (!isScenerySpotClear(px, pz, hillR, 48.0, 55.0, true)) continue;
      dummy.position.set(px, -3.5, pz);
      dummy.rotation.set(0, ang + Math.random() * 1.2, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      hills.setMatrixAt(hPlaced, dummy.matrix);
      tColor.setHSL(0.28 + (Math.random() - 0.5) * 0.05, 0.2, 0.34 + Math.random() * 0.12);
      hills.setColorAt(hPlaced, tColor);
      hPlaced++;
    }
    hills.count = hPlaced;
    hills.computeBoundingSphere();
    staticInstancedMeshes.push(hills);
    registerTierScenery(hills, hPlaced);
    group.add(hills);
  }

  // 12b. Dense Shared Instanced Foliage, Hospitality Pavilions, Festival Tents, Extra Stands & Race-Day Props
  {
    const isStreet = circuit.barrierStyle === 'street_wall';
    const sDummy = new THREE.Object3D();
    const sColor = new THREE.Color();

    // Broadleaf deciduous trees (avenue greenery on street circuits & rich forest mix on permanent tracks)
    const broadCount = isStreet ? 240 : 420;
    const bTrunkGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.45, 3.6, 6));
    const bCrownGeo = trackGeo(new THREE.IcosahedronGeometry(3.4, 1));
    const bTrunkMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x52402b }));
    const bCrownMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const bTrunks = new THREE.InstancedMesh(bTrunkGeo, bTrunkMat, broadCount);
    const bCrowns = new THREE.InstancedMesh(bCrownGeo, bCrownMat, broadCount);
    let bPlaced = 0;
    for (let att = 0; att < broadCount * 16 && bPlaced < broadCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const sc = 0.65 + Math.random() * 0.95;
      const rad = 3.4 * sc * 1.15;
      const dist = s.wallDist + rad + (isStreet ? 8 + Math.random() * 52 : 9 + Math.random() * 130);
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, rad, 6.5, 20.0, true)) continue;
      sDummy.position.set(px, 1.8 * sc - 0.4, pz);
      sDummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      sDummy.scale.set(sc, sc, sc);
      sDummy.updateMatrix();
      bTrunks.setMatrixAt(bPlaced, sDummy.matrix);
      sDummy.position.set(px, 5.1 * sc - 0.4, pz);
      sDummy.scale.set(sc * 1.15, sc * 0.88, sc * 1.05);
      sDummy.updateMatrix();
      bCrowns.setMatrixAt(bPlaced, sDummy.matrix);
      sColor.setHSL(0.24 + (Math.random() - 0.5) * 0.08, 0.34, 0.28 + Math.random() * 0.16);
      bCrowns.setColorAt(bPlaced, sColor);
      bPlaced++;
    }
    bTrunks.count = bPlaced;
    bCrowns.count = bPlaced;
    bTrunks.computeBoundingSphere();
    bCrowns.computeBoundingSphere();
    staticInstancedMeshes.push(bTrunks, bCrowns);
    registerTierScenery(bTrunks, bPlaced);
    registerTierScenery(bCrowns, bPlaced);
    group.add(bTrunks, bCrowns);

    // Dense trackside low shrubs & hedges hugging outer verges for rich speed cues
    const shrubCount = isStreet ? 220 : 480;
    const shrubGeo = trackGeo(new THREE.DodecahedronGeometry(1.5, 0));
    const shrubMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubCount);
    let shPlaced = 0;
    for (let att = 0; att < shrubCount * 12 && shPlaced < shrubCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const sx = 0.9 + Math.random() * 1.4;
      const sy = 0.55 + Math.random() * 0.65;
      const sz = 0.9 + Math.random() * 1.6;
      const rad = Math.max(sx, sz) * 1.5;
      const dist = s.wallDist + rad + 4.5 + Math.random() * 34;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, rad, 4.2, 18.0, true)) continue;
      sDummy.position.set(px, sy * 0.55 - 0.15, pz);
      sDummy.rotation.set(0, Math.random() * Math.PI, 0);
      sDummy.scale.set(sx, sy, sz);
      sDummy.updateMatrix();
      shrubs.setMatrixAt(shPlaced, sDummy.matrix);
      sColor.setHSL(0.26 + (Math.random() - 0.5) * 0.08, 0.34, 0.25 + Math.random() * 0.14);
      shrubs.setColorAt(shPlaced, sColor);
      shPlaced++;
    }
    shrubs.count = shPlaced;
    shrubs.computeBoundingSphere();
    staticInstancedMeshes.push(shrubs);
    registerTierScenery(shrubs, shPlaced);
    group.add(shrubs);

    // Paddock & festival canopy tents (peaked pyramid roofs on white bases)
    const tentCount = 95;
    const tentBaseGeo = trackGeo(new THREE.BoxGeometry(5.6, 2.8, 5.6));
    const tentRoofGeo = trackGeo(new THREE.ConeGeometry(4.5, 2.1, 4));
    tentRoofGeo.rotateY(Math.PI / 4);
    const tentBaseMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc2c0ba, roughness: 0.8, metalness: 0.04 }));
    const tentRoofMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd4d2cc, roughness: 0.72, metalness: 0.06 }));
    const tentBases = new THREE.InstancedMesh(tentBaseGeo, tentBaseMat, tentCount);
    const tentRoofs = new THREE.InstancedMesh(tentRoofGeo, tentRoofMat, tentCount);
    const tentPalette = [0xc8c6c0, 0x2b7a9e, 0xb8403c, 0x2e8562, 0xb8842a, 0x334155];
    let tPlaced = 0;
    for (let att = 0; att < tentCount * 16 && tPlaced < tentCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const sc = 0.8 + Math.random() * 0.55;
      const tentR = 4.6 * sc;
      const dist = s.wallDist + tentR + 10 + Math.random() * 58;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, tentR, 8.0, 20.0, true)) continue;
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z) + (Math.random() - 0.5) * 0.35;
      sDummy.position.set(px, 1.4 * sc - 0.25, pz);
      sDummy.rotation.set(0, yaw, 0);
      sDummy.scale.set(sc, sc, sc);
      sDummy.updateMatrix();
      tentBases.setMatrixAt(tPlaced, sDummy.matrix);
      sDummy.position.set(px, 3.85 * sc - 0.25, pz);
      sDummy.updateMatrix();
      tentRoofs.setMatrixAt(tPlaced, sDummy.matrix);
      sColor.setHex(tentPalette[tPlaced % tentPalette.length]);
      tentRoofs.setColorAt(tPlaced, sColor);
      tPlaced++;
    }
    tentBases.count = tPlaced;
    tentRoofs.count = tPlaced;
    tentBases.computeBoundingSphere();
    tentRoofs.computeBoundingSphere();
    staticInstancedMeshes.push(tentBases, tentRoofs);
    registerTierScenery(tentBases, tPlaced);
    registerTierScenery(tentRoofs, tPlaced);
    group.add(tentBases, tentRoofs);

    // Modern VIP Hospitality Pavilions (modular concrete/glass two-story suites)
    const pavCount = 55;
    const pavBodyGeo = trackGeo(new THREE.BoxGeometry(16, 7.6, 8.5));
    const pavRoofGeo = trackGeo(new THREE.BoxGeometry(17.4, 0.9, 9.8));
    const pavBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xbcc0c6, roughness: 0.68, metalness: 0.12 })
    );
    const pavRoofMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x263142, roughness: 0.48, metalness: 0.36 })
    );
    const pavBodies = new THREE.InstancedMesh(pavBodyGeo, pavBodyMat, pavCount);
    const pavRoofs = new THREE.InstancedMesh(pavRoofGeo, pavRoofMat, pavCount);
    let pPlaced = 0;
    for (let att = 0; att < pavCount * 18 && pPlaced < pavCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const sc = 0.85 + Math.random() * 0.45;
      const pavR = 10.0 * sc;
      const dist = s.wallDist + pavR + 12 + Math.random() * 68;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, pavR, 9.0, 22.0, true)) continue;
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
      sDummy.position.set(px, 3.8 * sc - 0.35, pz);
      sDummy.rotation.set(0, yaw, 0);
      sDummy.scale.set(sc, sc, sc);
      sDummy.updateMatrix();
      pavBodies.setMatrixAt(pPlaced, sDummy.matrix);
      sDummy.position.set(px, 7.8 * sc - 0.35, pz);
      sDummy.updateMatrix();
      pavRoofs.setMatrixAt(pPlaced, sDummy.matrix);
      pPlaced++;
    }
    pavBodies.count = pPlaced;
    pavRoofs.count = pPlaced;
    pavBodies.computeBoundingSphere();
    pavRoofs.computeBoundingSphere();
    staticInstancedMeshes.push(pavBodies, pavRoofs);
    registerTierScenery(pavBodies, pPlaced);
    registerTierScenery(pavRoofs, pPlaced);
    group.add(pavBodies, pavRoofs);

    // Extra open-air bleacher grandstands scattered cleanly around corner outer banks
    const extraStandCount = 42;
    const bleacherShape = new THREE.Shape();
    bleacherShape.moveTo(0, 0);
    bleacherShape.lineTo(10, 0);
    bleacherShape.lineTo(10, 6.2);
    bleacherShape.lineTo(7.5, 6.2);
    bleacherShape.lineTo(7.5, 4.6);
    bleacherShape.lineTo(5.0, 4.6);
    bleacherShape.lineTo(5.0, 3.0);
    bleacherShape.lineTo(2.5, 3.0);
    bleacherShape.lineTo(2.5, 1.4);
    bleacherShape.lineTo(0, 1.4);
    bleacherShape.closePath();
    const bleacherGeo = trackGeo(
      new THREE.ExtrudeGeometry(bleacherShape, { depth: 22, bevelEnabled: false })
    );
    bleacherGeo.translate(-5, 0, -11);
    const bleacherMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xcfcac2, roughness: 0.78, metalness: 0.08 })
    );
    const extraStands = new THREE.InstancedMesh(bleacherGeo, bleacherMat, extraStandCount);
    const standHues = [0x7e8a9a, 0x5c6776, 0x3b6ca8, 0xb53c38, 0x9aa3ae];
    let esPlaced = 0;
    for (let att = 0; att < extraStandCount * 18 && esPlaced < extraStandCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const sySc = 0.95 + Math.random() * 0.25;
      const szSc = 0.95 + Math.random() * 0.35;
      const halfDiag = 0.5 * Math.hypot(10 * 0.95, 22 * szSc);
      const dist = s.wallDist + halfDiag + 10 + Math.random() * 44;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, halfDiag, 9.0, 22.0, true)) continue;
      const yaw = Math.atan2(-s.tangent.x, -s.tangent.z) + (side === 1 ? 0 : Math.PI);
      sDummy.position.set(px, s.point.y - 0.35, pz);
      sDummy.rotation.set(0, yaw, 0);
      sDummy.scale.set(0.95, sySc, szSc);
      sDummy.updateMatrix();
      extraStands.setMatrixAt(esPlaced, sDummy.matrix);
      sColor.setHex(standHues[esPlaced % standHues.length]);
      extraStands.setColorAt(esPlaced, sColor);
      esPlaced++;
    }
    extraStands.count = esPlaced;
    extraStands.computeBoundingSphere();
    staticInstancedMeshes.push(extraStands);
    registerTierScenery(extraStands, esPlaced);
    group.add(extraStands);

    // Trackside race-day props: marshal huts, parked broadcast/support trucks, TV towers
    const hutCount = 90;
    const hutGeo = trackGeo(new THREE.BoxGeometry(2.6, 2.5, 3.2));
    const hutMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc6c4be, roughness: 0.78 }));
    const huts = new THREE.InstancedMesh(hutGeo, hutMat, hutCount);
    let hutPlaced = 0;
    for (let i = 0; i < sampleCount && hutPlaced < hutCount; i += Math.max(4, Math.floor(sampleCount / hutCount))) {
      const s = samples[i];
      if (inProtectedCorridor(s.t)) continue;
      const side = hutPlaced % 2 === 0 ? 1 : -1;
      const px = s.point.x + s.right.x * side * (s.wallDist + 6.5);
      const pz = s.point.z + s.right.z * side * (s.wallDist + 6.5);
      if (!isScenerySpotClear(px, pz, 2.1, 4.0, 18.0, true)) continue;
      sDummy.position.set(px, s.point.y + 1.15, pz);
      sDummy.rotation.set(0, Math.atan2(-s.tangent.x, -s.tangent.z), 0);
      sDummy.scale.set(1, 1, 1);
      sDummy.updateMatrix();
      huts.setMatrixAt(hutPlaced, sDummy.matrix);
      hutPlaced++;
    }
    huts.count = hutPlaced;
    huts.computeBoundingSphere();
    staticInstancedMeshes.push(huts);
    registerTierScenery(huts, hutPlaced);
    group.add(huts);

    const truckCount = 52;
    const truckGeo = trackGeo(new THREE.BoxGeometry(2.6, 3.3, 8.8));
    const truckMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd0cec8, roughness: 0.72, metalness: 0.12 }));
    const trucks = new THREE.InstancedMesh(truckGeo, truckMat, truckCount);
    const truckPalette = [0xc8c6c0, 0x1e293b, 0xb53c38, 0x1d6894, 0x2c7848, 0xa86420];
    let trPlaced = 0;
    for (let att = 0; att < truckCount * 16 && trPlaced < truckCount; att++) {
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const truckR = 4.6;
      const dist = s.wallDist + truckR + 8.5 + Math.random() * 38;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, truckR, 7.5, 20.0, true)) continue;
      sDummy.position.set(px, s.point.y + 1.45, pz);
      sDummy.rotation.set(0, Math.atan2(-s.tangent.x, -s.tangent.z) + (Math.random() - 0.5) * 0.4, 0);
      sDummy.scale.set(1, 1, 1);
      sDummy.updateMatrix();
      trucks.setMatrixAt(trPlaced, sDummy.matrix);
      sColor.setHex(truckPalette[trPlaced % truckPalette.length]);
      trucks.setColorAt(trPlaced, sColor);
      trPlaced++;
    }
    trucks.count = trPlaced;
    trucks.computeBoundingSphere();
    staticInstancedMeshes.push(trucks);
    registerTierScenery(trucks, trPlaced);
    group.add(trucks);

    const towerCount = 36;
    const towerGeo = trackGeo(new THREE.BoxGeometry(1.1, 14.5, 1.1));
    const towerMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 }));
    const towers = new THREE.InstancedMesh(towerGeo, towerMat, towerCount);
    let twPlaced = 0;
    for (let i = 0; i < sampleCount && twPlaced < towerCount; i += Math.max(8, Math.floor(sampleCount / towerCount))) {
      const s = samples[i];
      if (inProtectedCorridor(s.t)) continue;
      const side = twPlaced % 2 === 0 ? -1 : 1;
      const px = s.point.x + s.right.x * side * (s.wallDist + 8.0);
      const pz = s.point.z + s.right.z * side * (s.wallDist + 8.0);
      if (!isScenerySpotClear(px, pz, 1.6, 5.2, 18.0, true)) continue;
      sDummy.position.set(px, s.point.y + 7.1, pz);
      sDummy.rotation.set(0, Math.atan2(-s.tangent.x, -s.tangent.z), 0);
      sDummy.scale.set(1, 1, 1);
      sDummy.updateMatrix();
      towers.setMatrixAt(twPlaced, sDummy.matrix);
      twPlaced++;
    }
    towers.count = twPlaced;
    towers.computeBoundingSphere();
    staticInstancedMeshes.push(towers);
    registerTierScenery(towers, twPlaced);
    group.add(towers);
  }


  // 13. Suzuka Crossover Bridge Support Piers (strictly clear of ALL crossing/adjacent roads)
  if (circuit.id === 'suzuka') {
    const pierMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85, metalness: 0.15 })
    );
    const isPierClearOfOtherTracks = (px: number, pz: number, bridgeIdx: number, clearanceExtra: number) => {
      for (let j = 0; j < sampleCount; j++) {
        // Ignore the bridge span's own local neighborhood; check every other road segment regardless of height
        if (wrappedSampleDist(j, bridgeIdx) <= 12) continue;
        const sj = samples[j];
        const dx = sj.point.x - px;
        const dz = sj.point.z - pz;
        const clr = sj.wallDist + clearanceExtra;
        if (dx * dx + dz * dz < clr * clr) return false;
        if (sj.inPitZone && Math.abs(sj.pitOffset) > 0.45) {
          const pdx = sj.point.x + sj.right.x * sj.pitOffset - px;
          const pdz = sj.point.z + sj.right.z * sj.pitOffset - pz;
          const pClr = 5.2 + clearanceExtra;
          if (pdx * pdx + pdz * pdz < pClr * pClr) return false;
          const pSign = Math.sign(sj.pitOffset);
          const bdx = sj.point.x + sj.right.x * (sj.pitOffset + pSign * PIT_BAY_OFFSET) - px;
          const bdz = sj.point.z + sj.right.z * (sj.pitOffset + pSign * PIT_BAY_OFFSET) - pz;
          const bClr = 7.4 + clearanceExtra;
          if (bdx * bdx + bdz * bdz < bClr * bClr) return false;
        }
      }
      return true;
    };
    const pierGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < sampleCount; i += 8) {
      const sp = samples[i];
      if (sp.point.y < 6.0) continue;
      const pierH = sp.point.y + 0.3;
      const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
      const pPosL = sp.point.clone().addScaledVector(sp.right, -(sp.halfWidth + 1.65));
      const pPosR = sp.point.clone().addScaledVector(sp.right, sp.halfWidth + 1.65);
      const leftClear = isPierClearOfOtherTracks(pPosL.x, pPosL.z, i, 3.6);
      const rightClear = isPierClearOfOtherTracks(pPosR.x, pPosR.z, i, 3.6);
      const centerClear =
        leftClear &&
        rightClear &&
        isPierClearOfOtherTracks(sp.point.x, sp.point.z, i, sp.halfWidth + 3.4);
      if (leftClear) {
        const pg = new THREE.BoxGeometry(1.25, pierH, 1.25);
        pg.rotateY(yaw);
        pg.translate(pPosL.x, -0.65 + pierH * 0.5, pPosL.z);
        pierGeos.push(pg);
      }
      if (rightClear) {
        const pg = new THREE.BoxGeometry(1.25, pierH, 1.25);
        pg.rotateY(yaw);
        pg.translate(pPosR.x, -0.65 + pierH * 0.5, pPosR.z);
        pierGeos.push(pg);
      }
      if (centerClear) {
        const bg = new THREE.BoxGeometry(sp.halfWidth * 2 + 2.8, 0.5, 0.95);
        bg.rotateY(yaw);
        bg.translate(sp.point.x, sp.point.y - 0.78, sp.point.z);
        pierGeos.push(bg);
      }
    }
    if (pierGeos.length > 0) {
      const mergedPiers = trackGeo(mergeGeometries(pierGeos, false));
      pierGeos.forEach((g) => g.dispose());
      group.add(new THREE.Mesh(mergedPiers, pierMat));
    }
  }

  // 13b. CIRCUIT SIGNATURE TRACK STRUCTURES (Monaco Tunnel, Baku Castle Bottleneck, Truss Bridges, Monza Oval, Miami Marina)
  const makeMergedBoxes = (
    boxes: THREE.BufferGeometry[],
    mat: THREE.Material,
    castShadow = false
  ) => {
    if (boxes.length === 0) return null;
    const merged = trackGeo(mergeGeometries(boxes, false));
    boxes.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    group.add(mesh);
    return mesh;
  };

  // A) Monaco Harbour Tunnel (curved enclosed roof + cliff wall + open harbor colonnade + ceiling light strips)
  if (sig?.tunnelRange) {
    const tStart = sig.tunnelRange.startT;
    const tEnd = sig.tunnelRange.endT;
    const wallPos: number[] = [];
    const wallIdx: number[] = [];
    const roofPos: number[] = [];
    const roofIdx: number[] = [];
    let wVert = 0;
    let rVert = 0;
    const roofH = 6.2;
    const pillarGeos: THREE.BufferGeometry[] = [];
    const lightTransforms: THREE.Matrix4[] = [];
    const tDummy = new THREE.Object3D();

    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      if (!isTInWrappedRange(s0.t, tStart, tEnd)) continue;

      const innerW0 = s0.wallDist + 0.18;
      const innerW1 = s1.wallDist + 0.18;

      // Landward solid retaining wall (+right side)
      const lw0B = s0.point.clone().addScaledVector(s0.right, innerW0).addScaledVector(s0.normal, -0.3);
      const lw0T = s0.point.clone().addScaledVector(s0.right, innerW0).addScaledVector(s0.normal, roofH);
      const lw1B = s1.point.clone().addScaledVector(s1.right, innerW1).addScaledVector(s1.normal, -0.3);
      const lw1T = s1.point.clone().addScaledVector(s1.right, innerW1).addScaledVector(s1.normal, roofH);
      wallPos.push(
        lw0B.x, lw0B.y, lw0B.z,
        lw0T.x, lw0T.y, lw0T.z,
        lw1B.x, lw1B.y, lw1B.z,
        lw1T.x, lw1T.y, lw1T.z
      );
      wallIdx.push(wVert, wVert + 1, wVert + 2, wVert + 1, wVert + 3, wVert + 2);
      wVert += 4;

      // Harbor-side low concrete parapet plinth (-right side)
      const hw0B = s0.point.clone().addScaledVector(s0.right, -innerW0).addScaledVector(s0.normal, -0.3);
      const hw0T = s0.point.clone().addScaledVector(s0.right, -innerW0).addScaledVector(s0.normal, 1.85);
      const hw1B = s1.point.clone().addScaledVector(s1.right, -innerW1).addScaledVector(s1.normal, -0.3);
      const hw1T = s1.point.clone().addScaledVector(s1.right, -innerW1).addScaledVector(s1.normal, 1.85);
      wallPos.push(
        hw0B.x, hw0B.y, hw0B.z,
        hw0T.x, hw0T.y, hw0T.z,
        hw1B.x, hw1B.y, hw1B.z,
        hw1T.x, hw1T.y, hw1T.z
      );
      wallIdx.push(wVert, wVert + 1, wVert + 2, wVert + 1, wVert + 3, wVert + 2);
      wVert += 4;

      // Overhead concrete tunnel roof slab (double-layered underside + upper roof cap)
      const rf0L = s0.point.clone().addScaledVector(s0.right, -innerW0 - 0.8).addScaledVector(s0.normal, roofH);
      const rf0R = s0.point.clone().addScaledVector(s0.right, innerW0 + 0.8).addScaledVector(s0.normal, roofH);
      const rf1L = s1.point.clone().addScaledVector(s1.right, -innerW1 - 0.8).addScaledVector(s1.normal, roofH);
      const rf1R = s1.point.clone().addScaledVector(s1.right, innerW1 + 0.8).addScaledVector(s1.normal, roofH);
      roofPos.push(
        rf0L.x, rf0L.y, rf0L.z,
        rf0R.x, rf0R.y, rf0R.z,
        rf1L.x, rf1L.y, rf1L.z,
        rf1R.x, rf1R.y, rf1R.z
      );
      roofIdx.push(rVert, rVert + 1, rVert + 2, rVert + 1, rVert + 3, rVert + 2);
      rVert += 4;

      const rf0LT = rf0L.clone().addScaledVector(s0.normal, 1.4);
      const rf0RT = rf0R.clone().addScaledVector(s0.normal, 1.4);
      const rf1LT = rf1L.clone().addScaledVector(s1.normal, 1.4);
      const rf1RT = rf1R.clone().addScaledVector(s1.normal, 1.4);
      roofPos.push(
        rf0LT.x, rf0LT.y, rf0LT.z,
        rf0RT.x, rf0RT.y, rf0RT.z,
        rf1LT.x, rf1LT.y, rf1LT.z,
        rf1RT.x, rf1RT.y, rf1RT.z
      );
      roofIdx.push(rVert, rVert + 1, rVert + 2, rVert + 1, rVert + 3, rVert + 2);
      rVert += 4;

      // Harbor colonnade support columns every 3 samples + overhead sodium ceiling lights every 2 samples
      const yaw = Math.atan2(-s0.tangent.x, -s0.tangent.z);
      if (i % 3 === 0) {
        const colPos = s0.point.clone().addScaledVector(s0.right, -(innerW0 + 0.15));
        const pGeo = new THREE.BoxGeometry(1.15, roofH + 0.4, 2.2);
        pGeo.rotateY(yaw);
        pGeo.translate(colPos.x, colPos.y + roofH * 0.5, colPos.z);
        pillarGeos.push(pGeo);
      }
      if (i % 2 === 0) {
        const lPos = s0.point.clone().addScaledVector(s0.normal, roofH - 0.15);
        tDummy.position.copy(lPos);
        tDummy.rotation.set(0, yaw, 0);
        tDummy.updateMatrix();
        lightTransforms.push(tDummy.matrix.clone());
      }
    }

    const tunnelConcreteMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b424c,
        roughness: 0.88,
        metalness: 0.08,
        side: THREE.DoubleSide,
      })
    );
    if (wallPos.length > 0) {
      const wGeo = trackGeo(new THREE.BufferGeometry());
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      wGeo.setIndex(wallIdx);
      wGeo.computeVertexNormals();
      group.add(new THREE.Mesh(wGeo, tunnelConcreteMat));
    }
    if (roofPos.length > 0) {
      const rGeo = trackGeo(new THREE.BufferGeometry());
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
      rGeo.setIndex(roofIdx);
      rGeo.computeVertexNormals();
      group.add(new THREE.Mesh(rGeo, tunnelConcreteMat));
    }
    makeMergedBoxes(pillarGeos, tunnelConcreteMat);

    const tunnelLightGeo = trackGeo(new THREE.BoxGeometry(4.6, 0.18, 1.4));
    const tunnelLightMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfef3c7,
        emissive: new THREE.Color(0xfbbf24),
        emissiveIntensity: 2.6,
        roughness: 0.2,
      })
    );
    addInstancedMatrices(tunnelLightGeo, tunnelLightMat, lightTransforms);
  }

  // B) Baku Old Town Medieval Castle Bottleneck (fortified sandstone walls + battlements + entrance/exit gatehouses)
  if (sig?.castleBottleneckRange) {
    const cStart = sig.castleBottleneckRange.startT;
    const cEnd = sig.castleBottleneckRange.endT;
    const wallPos: number[] = [];
    const wallIdx: number[] = [];
    let cv = 0;
    const merlonGeos: THREE.BufferGeometry[] = [];
    const wallH = 7.4;

    let firstSample: TrackSample | null = null;
    let lastSample: TrackSample | null = null;

    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      if (!isTInWrappedRange(s0.t, cStart, cEnd)) continue;
      if (!firstSample) firstSample = s0;
      lastSample = s0;

      for (const side of [-1, 1] as const) {
        const d0 = side * (s0.wallDist + 0.35);
        const d1 = side * (s1.wallDist + 0.35);
        const p0B = s0.point.clone().addScaledVector(s0.right, d0).addScaledVector(s0.normal, -0.4);
        const p0T = s0.point.clone().addScaledVector(s0.right, d0).addScaledVector(s0.normal, wallH);
        const p1B = s1.point.clone().addScaledVector(s1.right, d1).addScaledVector(s1.normal, -0.4);
        const p1T = s1.point.clone().addScaledVector(s1.right, d1).addScaledVector(s1.normal, wallH);
        wallPos.push(
          p0B.x, p0B.y, p0B.z,
          p0T.x, p0T.y, p0T.z,
          p1B.x, p1B.y, p1B.z,
          p1T.x, p1T.y, p1T.z
        );
        wallIdx.push(cv, cv + 1, cv + 2, cv + 1, cv + 3, cv + 2);
        cv += 4;

        // Battlement merlon teeth every 2 samples
        if (i % 2 === 0) {
          const yaw = Math.atan2(-s0.tangent.x, -s0.tangent.z);
          const mPos = s0.point.clone().addScaledVector(s0.right, d0 + side * 0.25);
          const mGeo = new THREE.BoxGeometry(1.1, 1.35, 2.0);
          mGeo.rotateY(yaw);
          mGeo.translate(mPos.x, mPos.y + wallH + 0.55, mPos.z);
          merlonGeos.push(mGeo);
        }
      }
    }

    // Add iconic fortress gatehouse portal arches at bottleneck entry and exit
    [firstSample, lastSample].forEach((portalSp) => {
      if (!portalSp) return;
      const yaw = Math.atan2(-portalSp.tangent.x, -portalSp.tangent.z);
      const span = (portalSp.wallDist + 1.2) * 2;
      for (const side of [-1, 1] as const) {
        const towerPos = portalSp.point.clone().addScaledVector(portalSp.right, side * (portalSp.wallDist + 1.4));
        const tGeo = new THREE.BoxGeometry(2.6, 10.2, 3.2);
        tGeo.rotateY(yaw);
        tGeo.translate(towerPos.x, towerPos.y + 4.9, towerPos.z);
        merlonGeos.push(tGeo);
      }
      const lintelGeo = new THREE.BoxGeometry(span + 1.8, 2.2, 2.8);
      lintelGeo.rotateY(yaw);
      lintelGeo.translate(portalSp.point.x, portalSp.point.y + 7.6, portalSp.point.z);
      merlonGeos.push(lintelGeo);
    });

    const castleStoneMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb79f79,
        roughness: 0.9,
        metalness: 0.04,
        side: THREE.DoubleSide,
      })
    );
    if (wallPos.length > 0) {
      const cwGeo = trackGeo(new THREE.BufferGeometry());
      cwGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      cwGeo.setIndex(wallIdx);
      cwGeo.computeVertexNormals();
      group.add(new THREE.Mesh(cwGeo, castleStoneMat));
    }
    makeMergedBoxes(merlonGeos, castleStoneMat);
  }

  // C) Iconic Steel Truss Bridges (Suzuka Crossover Overpass & Marina Bay Anderson Bridge)
  if (sig?.bridgeArchRanges && sig.bridgeArchRanges.length > 0) {
    sig.bridgeArchRanges.forEach((br) => {
      const trussMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(br.color),
          roughness: 0.36,
          metalness: 0.72,
        })
      );
      const steelGeos: THREE.BufferGeometry[] = [];
      const bridgeSamples: TrackSample[] = [];
      for (let i = 0; i < sampleCount; i++) {
        if (isTInWrappedRange(samples[i].t, br.startT, br.endT)) {
          bridgeSamples.push(samples[i]);
        }
      }
      if (bridgeSamples.length >= 4) {
        for (let k = 0; k < bridgeSamples.length; k += 2) {
          const sp = bridgeSamples[k];
          const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
          const span = (sp.wallDist + 0.65) * 2;
          // Side vertical steel truss columns & longitudinal upper chords (kept clear of other tracks)
          for (const side of [-1, 1] as const) {
            const legPos = sp.point.clone().addScaledVector(sp.right, side * (sp.wallDist + 0.75));
            if (isNearTrack(legPos.x, legPos.z, sp.wallDist + 1.0, 6.0, sp.index, 12)) continue;
            const post = new THREE.BoxGeometry(0.46, 6.2, 0.46);
            post.rotateY(yaw);
            post.translate(legPos.x, sp.point.y + 3.1, legPos.z);
            steelGeos.push(post);

            const sideGirder = new THREE.BoxGeometry(0.42, 0.55, 8.2);
            sideGirder.rotateY(yaw);
            sideGirder.translate(legPos.x, sp.point.y + 5.95, legPos.z);
            steelGeos.push(sideGirder);
          }
          // Overhead cross-arch portal tie beams every 4 samples
          if (k % 4 === 0) {
            const cross = new THREE.BoxGeometry(span + 0.6, 0.65, 0.62);
            cross.rotateY(yaw);
            cross.translate(sp.point.x, sp.point.y + 6.2, sp.point.z);
            steelGeos.push(cross);
          }
        }
      }
      makeMergedBoxes(steelGeos, trussMat);
    });
  }

  // D) Monza Historic 32° Banked Concrete Oval Relic (visible sweeping beside Rettifilo straight)
  if (sig?.monzaHistoricBanking) {
    const relicPts = [
      new THREE.Vector3(-64, 0.2, 48),
      new THREE.Vector3(-102, 0.2, -32),
      new THREE.Vector3(-96, 0.2, -118),
      new THREE.Vector3(-68, 0.2, -186),
    ];
    const relicCurve = new THREE.CatmullRomCurve3(relicPts, false, 'centripetal');
    const relicCount = 32;
    const relicPos: number[] = [];
    const relicIdx: number[] = [];
    let rv = 0;
    const bankRad = THREE.MathUtils.degToRad(32);

    for (let i = 0; i < relicCount; i++) {
      const p0 = relicCurve.getPoint(i / relicCount);
      const p1 = relicCurve.getPoint((i + 1) / relicCount);
      if (
        !isScenerySpotClear(p0.x, p0.z, 13.0, 6.0, 16.0, false) ||
        !isScenerySpotClear(p1.x, p1.z, 13.0, 6.0, 16.0, false)
      ) {
        continue;
      }
      const tan0 = relicCurve.getTangent(i / relicCount).normalize();
      const tan1 = relicCurve.getTangent((i + 1) / relicCount).normalize();
      const right0 = new THREE.Vector3().crossVectors(tan0, worldUp).normalize();
      const right1 = new THREE.Vector3().crossVectors(tan1, worldUp).normalize();

      // Banked outer edge rises steeply on the -right (west) side
      const inner0 = p0.clone().addScaledVector(right0, 6.2);
      const outer0 = p0
        .clone()
        .addScaledVector(right0, -Math.cos(bankRad) * 14.5)
        .add(new THREE.Vector3(0, Math.sin(bankRad) * 14.5, 0));
      const inner1 = p1.clone().addScaledVector(right1, 6.2);
      const outer1 = p1
        .clone()
        .addScaledVector(right1, -Math.cos(bankRad) * 14.5)
        .add(new THREE.Vector3(0, Math.sin(bankRad) * 14.5, 0));

      relicPos.push(
        inner0.x, inner0.y, inner0.z,
        outer0.x, outer0.y, outer0.z,
        inner1.x, inner1.y, inner1.z,
        outer1.x, outer1.y, outer1.z
      );
      relicIdx.push(rv, rv + 1, rv + 2, rv + 1, rv + 3, rv + 2);
      rv += 4;
    }

    if (relicPos.length > 0) {
      const ovalGeo = trackGeo(new THREE.BufferGeometry());
      ovalGeo.setAttribute('position', new THREE.Float32BufferAttribute(relicPos, 3));
      ovalGeo.setIndex(relicIdx);
      ovalGeo.computeVertexNormals();
      const ovalMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x7c7b74,
          roughness: 0.94,
          metalness: 0.04,
          side: THREE.DoubleSide,
        })
      );
      group.add(new THREE.Mesh(ovalGeo, ovalMat));
    }
  }

  // 14. Expansive Ground Terrain extending out to horizon fog (strictly below lowest circuit valley)
  let minTrackY = Infinity;
  for (let i = 0; i < sampleCount; i++) {
    if (samples[i].point.y < minTrackY) minTrackY = samples[i].point.y;
  }
  const groundFloorY = Math.min(-0.65, minTrackY - 2.2);

  const terrainColor = new THREE.Color(circuit.groundColor);
  if (!isNightAsph && !isCityStreet) {
    terrainColor.lerp(new THREE.Color(0x5c6a3c), 0.36);
  }
  const terrainMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(5500, 5500)),
    trackMat(
      new THREE.MeshStandardMaterial({
        color: terrainColor,
        roughness: 0.96,
        metalness: 0.02,
      })
    )
  );
  terrainMesh.rotation.x = -Math.PI / 2;
  terrainMesh.position.y = groundFloorY;
  group.add(terrainMesh);

  // 14b. Solid Sloped Earth/Grass Embankments grounding every elevated non-city road section
  //      (explicitly leaves bridgeArchRanges open underneath so crossover bridges stay authentic)
  {
    const bankColor = new THREE.Color(circuit.groundColor)
      .lerp(
        new THREE.Color(isCityStreet ? 0x475569 : isNightAsph ? 0x3b5228 : 0x4e5d32),
        isCityStreet ? 0.52 : 0.54
      );
    const bankMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: bankColor,
        roughness: 0.96,
        metalness: 0.02,
        side: THREE.DoubleSide,
      })
    );
    const buildEmbankmentSide = (side: -1 | 1) => {
      const pos: number[] = [];
      const idxArr: number[] = [];
      let v = 0;

      const calcToePt = (s: TrackSample, sIdx: number) => {
        const pitEx = getPitBarrierExtra(s, side);
        const topLat = getWallDistSide(s, side) + pitEx + (isCityStreet ? 0.2 : 0.45);
        const topPt = s.point
          .clone()
          .addScaledVector(s.right, side * topLat)
          .addScaledVector(s.normal, -0.06);
        const dropY = Math.max(0.2, topPt.y - (groundFloorY - 0.6));
        let outRun = isCityStreet ? Math.max(1.2, dropY * 0.55) : Math.max(8.5, dropY * 2.45);

        // Clamp outward embankment run gently so it never spills onto neighboring switchback tracks
        if (!isCityStreet && outRun > 1.5) {
          for (let j = 0; j < sampleCount; j += 2) {
            const wd = Math.min(Math.abs(j - sIdx), sampleCount - Math.abs(j - sIdx));
            if (wd <= 34) continue;
            const sj = samples[j];
            const tx = topPt.x + s.right.x * side * outRun;
            const tz = topPt.z + s.right.z * side * outRun;
            const dx = sj.point.x - tx;
            const dz = sj.point.z - tz;
            const minClr = sj.halfWidth + 4.8;
            if (dx * dx + dz * dz < minClr * minClr) {
              outRun = Math.max(1.2, Math.hypot(sj.point.x - topPt.x, sj.point.z - topPt.z) - minClr);
            }
          }
        }
        const toePt = new THREE.Vector3(
          topPt.x + s.right.x * side * outRun,
          groundFloorY - 0.55,
          topPt.z + s.right.z * side * outRun
        );
        return { topPt, toePt };
      };

      const isOverLowerTrack = (s: TrackSample, sIdx: number, pad = 28) => {
        for (let j = 0; j < sampleCount; j += 2) {
          const wd = Math.min(Math.abs(j - sIdx), sampleCount - Math.abs(j - sIdx));
          if (wd <= 26) continue;
          const sj = samples[j];
          if (s.point.y <= sj.point.y + 2.5) continue;
          const dx = sj.point.x - s.point.x;
          const dz = sj.point.z - s.point.z;
          const clr = sj.wallDist + pad;
          if (dx * dx + dz * dz < clr * clr) return true;
        }
        return false;
      };

      for (let i = 0; i < sampleCount; i++) {
        const s0 = samples[i];
        const s1 = samples[(i + 1) % sampleCount];
        const isBridge =
          sig?.bridgeArchRanges?.some((br) => isTInWrappedRange(s0.t, br.startT, br.endT)) ?? false;
        if (isBridge || isOverLowerTrack(s0, i, 26) || isOverLowerTrack(s1, (i + 1) % sampleCount, 26)) {
          continue;
        }

        const a = calcToePt(s0, i);
        const b = calcToePt(s1, (i + 1) % sampleCount);

        pos.push(
          a.topPt.x, a.topPt.y, a.topPt.z,
          a.toePt.x, a.toePt.y, a.toePt.z,
          b.topPt.x, b.topPt.y, b.topPt.z,
          b.toePt.x, b.toePt.y, b.toePt.z
        );
        if (side > 0) {
          idxArr.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
        } else {
          idxArr.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
        }
        v += 4;
      }

      if (pos.length === 0) return null;
      const geo = trackGeo(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idxArr);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, bankMat);
      mesh.receiveShadow = true;
      return mesh;
    };

    const leftBank = buildEmbankmentSide(-1);
    const rightBank = buildEmbankmentSide(1);
    if (leftBank) group.add(leftBank);
    if (rightBank) group.add(rightBank);

    // Solid bottom apron fill directly below non-bridge road sections so camera angles never see floating underside air
    if (!isCityStreet) {
      const subFill = new THREE.Mesh(
        buildRibbon(
          (s) => -(s.wallDistLeft + 0.55),
          (s) => s.wallDistRight + 0.55,
          -0.52,
          0.08,
          (s) => {
            if (sig?.bridgeArchRanges?.some((br) => isTInWrappedRange(s.t, br.startT, br.endT))) {
              return false;
            }
            for (let j = 0; j < sampleCount; j += 2) {
              const wd = Math.min(Math.abs(j - s.index), sampleCount - Math.abs(j - s.index));
              if (wd <= 26) continue;
              const sj = samples[j];
              if (s.point.y <= sj.point.y + 2.5) continue;
              const dx = sj.point.x - s.point.x;
              const dz = sj.point.z - s.point.z;
              const clr = sj.wallDist + 18;
              if (dx * dx + dz * dz < clr * clr) return false;
            }
            return true;
          }
        ),
        bankMat
      );
      group.add(subFill);
    }
  }

  if (circuit.id === 'monaco') {
    const waterMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(2400, 2400)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x0b4f6c,
          roughness: 0.16,
          metalness: 0.24,
        })
      )
    );
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(600, -0.5, 700);
    group.add(waterMesh);
  }

  // ============================================================================
  // 15. LIVING STARTING GRID (Pre-Race Mechanics, Tire Trolleys & TV Camera Jib)
  // ============================================================================
  const gridCrewsGroup = new THREE.Group();
  const darkOverallMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.12 })
  );
  const fanAccentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: new THREE.Color(0x0284c7), emissiveIntensity: 0.45, roughness: 0.4 })
  );
  const headsetMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.5 })
  );
  const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.75 }));
  const tireStandMat = trackMat(
    new THREE.MeshStandardMaterial({ map: textures.tireSidewalls.soft, roughness: 0.5 })
  );
  const tallyRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff2222,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 2.0,
      roughness: 0.2,
    })
  );

  const mechTorsoGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.78, 0.26));
  const mechLegsGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.72, 0.22));
  const mechHeadGeo = trackGeo(new THREE.SphereGeometry(0.16, 10, 10));
  const mechMuffsGeo = trackGeo(new THREE.BoxGeometry(0.38, 0.14, 0.14));
  const mechFanGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.48, 10));
  const mechPoleGeo = trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 1.75, 6));
  const mechCanopyGeo = trackGeo(new THREE.ConeGeometry(0.78, 0.28, 8));
  const trolleyFrameGeo = trackGeo(new THREE.BoxGeometry(0.75, 0.85, 1.15));
  const trolleySpareGeo = trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.36, 14));

  for (let slot = 0; slot < 6; slot++) {
    const rowOffsetSamples = -(slot * 3 + 4);
    const sIdx = (rowOffsetSamples + sampleCount * 4) % sampleCount;
    const sp = samples[sIdx];
    const sideOffset = slot % 2 === 0 ? -2.6 : 2.6;
    const outerSign = sideOffset > 0 ? 1 : -1;
    const crewPos = sp.point
      .clone()
      .addScaledVector(sp.right, sideOffset + outerSign * 1.48)
      .addScaledVector(sp.tangent, -0.7);
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    const mech = new THREE.Group();
    mech.position.set(crewPos.x, crewPos.y, crewPos.z);
    mech.rotation.y = yaw + outerSign * 1.1;

    const torso = new THREE.Mesh(mechTorsoGeo, darkOverallMat);
    torso.position.y = 1.05;
    mech.add(torso);

    const legs = new THREE.Mesh(mechLegsGeo, darkOverallMat);
    legs.position.y = 0.36;
    mech.add(legs);

    const head = new THREE.Mesh(mechHeadGeo, skinMat);
    head.position.y = 1.58;
    mech.add(head);

    const muffs = new THREE.Mesh(mechMuffsGeo, headsetMat);
    muffs.position.y = 1.58;
    mech.add(muffs);

    // Cooling blower / umbrella on alternating mechanics
    if (slot % 2 === 0) {
      const fanUnit = new THREE.Mesh(mechFanGeo, fanAccentMat);
      fanUnit.rotation.z = Math.PI / 2;
      fanUnit.position.set(-outerSign * 0.28, 1.08, 0.26);
      mech.add(fanUnit);
    } else {
      const pole = new THREE.Mesh(mechPoleGeo, archSteelMat);
      pole.position.set(0.22, 1.55, 0.15);
      mech.add(pole);
      const canopy = new THREE.Mesh(mechCanopyGeo, tallyRedMat);
      canopy.position.set(0.22, 2.42, 0.15);
      mech.add(canopy);
    }

    gridCrewsGroup.add(mech);

    // Rolling grid tire trolley beside P1 and P2
    if (slot < 2) {
      const trolleyPos = sp.point
        .clone()
        .addScaledVector(sp.right, sideOffset + outerSign * 2.35)
        .addScaledVector(sp.tangent, -2.1);
      const trolley = new THREE.Group();
      trolley.position.set(trolleyPos.x, trolleyPos.y, trolleyPos.z);
      trolley.rotation.y = yaw;
      const frame = new THREE.Mesh(trolleyFrameGeo, archSteelMat);
      frame.position.y = 0.55;
      trolley.add(frame);
      for (let t = 0; t < 2; t++) {
        const spare = new THREE.Mesh(trolleySpareGeo, tireStandMat);
        spare.rotation.z = Math.PI / 2;
        spare.position.set(0, 0.62, -0.26 + t * 0.52);
        trolley.add(spare);
      }
      gridCrewsGroup.add(trolley);
    }
  }

  // Overhead TV Camera Jib Boom cantilevered from side shoulder over P1/P2
  {
    const jibIdx = (sampleCount - 4) % sampleCount;
    const js = samples[jibIdx];
    const jibSide = -circuit.pitLaneRange.side as -1 | 1;
    const jibBase = js.point.clone().addScaledVector(js.right, jibSide * (halfWidth + 2.4));
    const jibYaw = Math.atan2(-js.tangent.x, -js.tangent.z);

    const jib = new THREE.Group();
    jib.position.set(jibBase.x, jibBase.y, jibBase.z);
    jib.rotation.y = jibYaw;

    const tripod = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.52, 2.6, 8)), archSteelMat);
    tripod.position.y = 1.3;
    jib.add(tripod);

    const boomArm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.2, 0.22, 0.24)), archSteelMat);
    boomArm.position.set(-jibSide * 3.1, 3.65, 0);
    boomArm.rotation.z = -jibSide * 0.18;
    jib.add(boomArm);

    const camHead = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.55, 0.42, 0.72)), roofMat);
    camHead.position.set(-jibSide * 6.2, 4.15, 0);
    jib.add(camHead);

    const tallyLamp = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.11, 8, 8)), tallyRedMat);
    tallyLamp.position.set(-jibSide * 6.2, 4.42, 0.28);
    jib.add(tallyLamp);

    gridCrewsGroup.add(jib);
  }
  group.add(gridCrewsGroup);

  // ============================================================================
  // 16. PIT WALL TELEMETRY STANDS & TRACKSIDE SPONSOR ARCH GANTRIES
  // ============================================================================
  const pitWallMonitorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 1.45,
      roughness: 0.25,
    })
  );
  const pitWallCanopyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.65 })
  );
  const pitStandSamples: number[] = [];
  for (let i = 0; i < sampleCount; i += 14) {
    const sp = samples[i];
    if (sp.inPitZone && Math.abs(sp.pitOffset) >= sp.halfWidth + 6.9) {
      pitStandSamples.push(i);
    }
  }
  for (let idx = 0; idx < pitStandSamples.length; idx += 2) {
    if (idx > 6) break;
    const sp = samples[pitStandSamples[idx]];
    const islandLat = circuit.pitLaneRange.side * (sp.halfWidth + 1.85);
    const pos = sp.point.clone().addScaledVector(sp.right, islandLat);
    if (isNearTrack(pos.x, pos.z, sp.halfWidth + 0.85, 3.6, sp.index, 14)) continue;
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    const stand = new THREE.Group();
    stand.position.set(pos.x, pos.y, pos.z);
    stand.rotation.y = yaw;

    const desk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 1.25, 5.2)), archSteelMat);
    desk.position.y = 0.65;
    stand.add(desk);

    const roof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.85, 0.16, 5.8)), pitWallCanopyMat);
    roof.position.y = 2.65;
    stand.add(roof);

    [-2.35, 2.35].forEach((pz) => {
      const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 2.65, 6)), archSteelMat);
      post.position.set(0, 1.32, pz);
      stand.add(post);
    });

    for (let m = -1; m <= 1; m++) {
      const screen = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.42, 0.95)), pitWallMonitorMat);
      screen.position.set(-circuit.pitLaneRange.side * 0.45, 1.52, m * 1.45);
      stand.add(screen);
    }
    group.add(stand);
  }

  // Trackside Apex Sponsor Arch Gantries (2-3 high-clearance overhead bridges on straights)
  const makeSponsorBannerTex = (headline: string, subline: string, accentHex: string) => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 512, 16);
    ctx.fillRect(0, 112, 512, 16);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(headline, 256, 54);
    ctx.fillStyle = accentHex;
    ctx.font = 'bold 22px monospace';
    ctx.fillText(subline, 256, 94);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    signTextures.push(tex);
    return tex;
  };

  const sponsorArchSpecs = [
    { t: 0.28, headline: 'APEX GRAND PRIX', subline: `${circuit.country.toUpperCase()} · HYBRID POWER`, accent: '#E10600' },
    { t: 0.56, headline: 'PIRELLI P-ZERO', subline: 'OFFICIAL TIRE PARTNER', accent: '#FACC15' },
    { t: 0.79, headline: 'MGU-H · DRS ZONE', subline: 'CARBON AERO TELEMETRY', accent: '#06B6D4' },
  ];

  sponsorArchSpecs.forEach((spec) => {
    const idx = Math.floor(spec.t * sampleCount) % sampleCount;
    const sp = samples[idx];
    const inBridge = sig?.bridgeArchRanges?.some((br) => isTInWrappedRange(sp.t, br.startT, br.endT));
    if (sp.curvature > 0.032 || sp.inPitZone || inSignatureCorridor(sp.t) || inBridge) return;

    const legLat = sp.wallDist + 1.15;
    const pL = sp.point.clone().addScaledVector(sp.right, -legLat);
    const pR = sp.point.clone().addScaledVector(sp.right, legLat);
    if (isNearTrack(pL.x, pL.z, sp.halfWidth + 1.1) || isNearTrack(pR.x, pR.z, sp.halfWidth + 1.1)) {
      return;
    }

    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    const spanWidth = legLat * 2;
    const arch = new THREE.Group();
    arch.position.copy(sp.point);
    arch.rotation.y = yaw;

    [-legLat, legLat].forEach((px) => {
      const leg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.6, 7.6, 0.6)), gantrySteelMat);
      leg.position.set(px, 3.8, 0);
      leg.castShadow = false;
      arch.add(leg);
    });

    const tex = makeSponsorBannerTex(spec.headline, spec.subline, spec.accent);
    const boardMat = trackMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 }));
    const truss = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(spanWidth + 1.2, 1.65, 0.55)), boardMat);
    truss.position.set(0, 7.1, 0);
    arch.add(truss);

    group.add(arch);
  });

  // ============================================================================
  // 17. CORNER MARSHAL POSTS + DYNAMIC DIGITAL LED FLAG PANELS
  // ============================================================================
  const marshalPanelMats: THREE.MeshStandardMaterial[] = [];
  const marshalPostMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.65 })
  );
  const marshalBaseMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75, metalness: 0.3 })
  );

  const marshalBoothGeo = trackGeo(new THREE.BoxGeometry(1.4, 1.6, 1.6));
  const marshalBodyGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.85, 0.32));
  const marshalHeadGeo = trackGeo(new THREE.SphereGeometry(0.16, 8, 8));
  const marshalPoleGeo = trackGeo(new THREE.CylinderGeometry(0.1, 0.12, 4.2, 8));
  const marshalHousingGeo = trackGeo(new THREE.BoxGeometry(1.3, 1.1, 0.24));
  const marshalLedGeo = trackGeo(new THREE.BoxGeometry(1.12, 0.92, 0.28));
  const mBoothMats: THREE.Matrix4[] = [];
  const mBodyMats: THREE.Matrix4[] = [];
  const mHeadMats: THREE.Matrix4[] = [];
  const mPoleMats: THREE.Matrix4[] = [];
  const mHousingMats: THREE.Matrix4[] = [];
  const mChildDummy = new THREE.Object3D();
  const mWorldMat = new THREE.Matrix4();

  for (let m = 0; m < 10; m++) {
    const tTarget = (0.08 + m * 0.092) % 1;
    const sp = samples[Math.floor(tTarget * sampleCount) % sampleCount];
    if (inSignatureCorridor(sp.t)) continue;
    const side: -1 | 1 = sp.signedCurvature >= 0 ? -1 : 1;
    const pitExtra = getPitBarrierExtra(sp, side);
    const mPos = sp.point.clone().addScaledVector(sp.right, side * (sp.wallDist + pitExtra + 1.9));
    if (isNearTrack(mPos.x, mPos.z, sp.wallDist + 0.85, 8.5)) continue;

    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    instDummy.position.set(mPos.x, mPos.y, mPos.z);
    instDummy.rotation.set(0, yaw, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    const baseMat = instDummy.matrix.clone();

    const pushLocal = (arr: THREE.Matrix4[], x: number, y: number, z: number) => {
      mChildDummy.position.set(x, y, z);
      mChildDummy.rotation.set(0, 0, 0);
      mChildDummy.scale.set(1, 1, 1);
      mChildDummy.updateMatrix();
      mWorldMat.multiplyMatrices(baseMat, mChildDummy.matrix);
      arr.push(mWorldMat.clone());
    };

    pushLocal(mBoothMats, 0, 0.8, 0);
    pushLocal(mBodyMats, 0, 1.95, -0.38);
    pushLocal(mHeadMats, 0, 2.52, -0.38);
    pushLocal(mBodyMats, 0, 1.95, 0.38);
    pushLocal(mHeadMats, 0, 2.52, 0.38);
    pushLocal(mPoleMats, -side * 0.35, 2.1, 0);
    pushLocal(mHousingMats, -side * 0.65, 3.85, 0);

    // Individual LED face per post so sector flags update independently
    const ledPanelMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: new THREE.Color(0x10b981),
        emissiveIntensity: 0.9,
        roughness: 0.2,
      })
    );
    marshalPanelMats.push(ledPanelMat);

    const ledFace = new THREE.Mesh(marshalLedGeo, ledPanelMat);
    mChildDummy.position.set(-side * 0.65, 3.85, 0);
    mChildDummy.rotation.set(0, 0, 0);
    mChildDummy.scale.set(1, 1, 1);
    mChildDummy.updateMatrix();
    mWorldMat.multiplyMatrices(baseMat, mChildDummy.matrix);
    ledFace.applyMatrix4(mWorldMat);
    ledFace.matrixAutoUpdate = false;
    ledFace.updateMatrix();
    group.add(ledFace);
  }

  addStaticInstanced(marshalBoothGeo, marshalBaseMat, mBoothMats);
  addStaticInstanced(marshalBodyGeo, marshalPostMat, mBodyMats);
  addStaticInstanced(marshalHeadGeo, roofMat, mHeadMats);
  addStaticInstanced(marshalPoleGeo, gantrySteelMat, mPoleMats);
  addStaticInstanced(marshalHousingGeo, gantrySteelMat, mHousingMats);

  // ============================================================================
  // 18. SCULPTED SURROUNDING TERRAIN BERMS & CIRCUIT-SPECIFIC ICONIC LANDMARKS
  // ============================================================================
  const animatedFerrisWheels: THREE.Group[] = [];
  const animatedYachts: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];

  // Rolling natural terrain mounds around non-street circuits (and outer valley ridges)
  if (circuit.barrierStyle !== 'street_wall') {
    const hillGeo = trackGeo(new THREE.ConeGeometry(1, 1, 7));
    const hillColor = new THREE.Color(circuit.groundColor).lerp(
      new THREE.Color(isNightAsph ? 0x1e291d : 0x38432e),
      0.38
    );
    const hillMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: hillColor,
        roughness: 0.96,
        metalness: 0.02,
      })
    );
    const hillCount = 34;
    const hills = new THREE.InstancedMesh(hillGeo, hillMat, hillCount);
    const hDummy = new THREE.Object3D();
    let hPlaced = 0;
    let hTries = 0;
    while (hPlaced < hillCount && hTries < 700) {
      hTries++;
      const s = samples[Math.floor(Math.random() * sampleCount)];
      if (inProtectedCorridor(s.t)) continue;
      const side = Math.random() > 0.5 ? 1 : -1;
      const rad = 32 + Math.random() * 58;
      const zStretch = 0.75 + Math.random() * 0.45;
      const hillR = rad * Math.max(1, zStretch);
      const height = 10 + Math.random() * 24;
      const dist = s.wallDist + hillR + 38 + Math.random() * 145;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (!isScenerySpotClear(px, pz, hillR, 28.0, 36.0, true)) continue;

      hDummy.position.set(px, height * 0.35 - 1.2, pz);
      hDummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      hDummy.scale.set(rad, height, rad * zStretch);
      hDummy.updateMatrix();
      hills.setMatrixAt(hPlaced++, hDummy.matrix);
    }
    hills.count = hPlaced;
    hills.computeBoundingSphere();
    group.add(hills);
  }

  // Helper to find a guaranteed-clear landmark placement along an outer candidate radial
  const findSafeLandmarkSpot = (
    prefX: number,
    prefZ: number,
    clearanceRadius: number
  ): { x: number; z: number } => {
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    if (isScenerySpotClear(prefX, prefZ, clearanceRadius, 8.0, 18.0, false)) {
      return { x: prefX, z: prefZ };
    }
    const dirX = prefX - cx || 1;
    const dirZ = prefZ - cz || 0;
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;
    for (let step = 1; step <= 18; step++) {
      const tx = prefX + nx * step * 24;
      const tz = prefZ + nz * step * 24;
      if (isScenerySpotClear(tx, tz, clearanceRadius, 8.0, 18.0, false)) {
        return { x: tx, z: tz };
      }
    }
    return { x: maxX + clearanceRadius + 40, z: cz };
  };

  // Shared Ferris Wheel builder for Marina Bay & Suzuka
  const buildFerrisWheelLandmark = (
    x: number,
    z: number,
    wheelRadius: number,
    rimHex: number,
    spokeHex: number,
    glowHex: number
  ) => {
    const landmark = new THREE.Group();
    landmark.position.set(x, -0.4, z);
    landmark.rotation.y = Math.PI * 0.22;

    const hubY = wheelRadius + 10;
    const legGeo = trackGeo(new THREE.CylinderGeometry(0.9, 1.6, hubY + 4, 8));
    [-1, 1].forEach((lz) => {
      [-1, 1].forEach((lx) => {
        const leg = new THREE.Mesh(legGeo, gantrySteelMat);
        leg.position.set(lx * 14, hubY * 0.5, lz * 5.2);
        leg.rotation.z = lx * 0.24;
        leg.rotation.x = lz * 0.08;
        landmark.add(leg);
      });
    });

    const wheelRotor = new THREE.Group();
    wheelRotor.position.set(0, hubY, 0);

    const rimMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: rimHex,
        emissive: new THREE.Color(glowHex),
        emissiveIntensity: circuit.isNightRace ? 1.45 : 0.35,
        roughness: 0.3,
        metalness: 0.5,
      })
    );
    const spokeMat = trackMat(
      new THREE.MeshStandardMaterial({ color: spokeHex, roughness: 0.4, metalness: 0.65 })
    );
    const podMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8c5be,
        emissive: new THREE.Color(glowHex),
        emissiveIntensity: circuit.isNightRace ? 1.15 : 0.12,
        roughness: 0.6,
      })
    );

    [-2.4, 2.4].forEach((rz) => {
      const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(wheelRadius, 0.72, 8, 42)), rimMat);
      rim.position.z = rz;
      wheelRotor.add(rim);
    });

    const spokeCount = 16;
    const podCount = 24;
    const spokeGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.18, wheelRadius * 2, 6));
    for (let s = 0; s < spokeCount; s++) {
      const spoke = new THREE.Mesh(spokeGeo, spokeMat);
      spoke.rotation.z = (s / spokeCount) * Math.PI;
      wheelRotor.add(spoke);
    }

    const podGeo = trackGeo(new THREE.BoxGeometry(2.8, 2.2, 4.2));
    for (let p = 0; p < podCount; p++) {
      const ang = (p / podCount) * Math.PI * 2;
      const pod = new THREE.Mesh(podGeo, podMat);
      pod.position.set(Math.cos(ang) * wheelRadius, Math.sin(ang) * wheelRadius, 0);
      pod.rotation.z = ang;
      wheelRotor.add(pod);
    }

    landmark.add(wheelRotor);
    animatedFerrisWheels.push(wheelRotor);
    group.add(landmark);
  };

  if (circuit.id === 'marina_bay') {
    const fwSpot = findSafeLandmarkSpot(maxX + 90, 20, 76);
    buildFerrisWheelLandmark(fwSpot.x, fwSpot.z, 44, 0x38bdf8, 0xcbd5e1, 0x22d3ee);

    // Iconic Marina Triple-Tower SkyPark Hotel across the bay
    const hotelSpot = findSafeLandmarkSpot(95, maxZ + 125, 72);
    const hotel = new THREE.Group();
    hotel.position.set(hotelSpot.x, -0.5, hotelSpot.z);
    hotel.rotation.y = -0.35;
    const towerMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: new THREE.Color(0xfef3c7),
        emissiveIntensity: 0.38,
        roughness: 0.32,
        metalness: 0.65,
      })
    );
    const skyDeckMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xbcc0c6,
        emissive: new THREE.Color(0x2a8ab5),
        emissiveIntensity: 0.45,
        roughness: 0.62,
      })
    );
    [-26, 0, 26].forEach((tx) => {
      const tMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(16, 78, 12)), towerMat);
      tMesh.position.set(tx, 39, 0);
      hotel.add(tMesh);
    });
    const skyBoat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(84, 5.2, 16)), skyDeckMat);
    skyBoat.position.set(4, 80, 0);
    hotel.add(skyBoat);
    group.add(hotel);
  } else if (circuit.id === 'suzuka') {
    const fwSpot = findSafeLandmarkSpot(minX - 88, -45, 64);
    buildFerrisWheelLandmark(fwSpot.x, fwSpot.z, 34, 0xc8c5be, 0xb8221c, 0xc43c50);
  } else if (circuit.id === 'monaco') {
    // Anchored Mediterranean Superyachts floating cleanly in Monaco harbor
    const yachtHullMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.58, metalness: 0.1, envMapIntensity: 0.2 })
    );
    const yachtGlassMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.85 })
    );
    const yachtDeckMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb47d4e, roughness: 0.72 })
    );

    const yachtAnchors = [
      { x: 185, z: 325, rot: -0.45, scale: 1.15 },
      { x: 295, z: 355, rot: 0.28, scale: 1.32 },
      { x: 395, z: 255, rot: -0.85, scale: 1.05 },
      { x: 115, z: 365, rot: 0.15, scale: 0.95 },
    ];
    yachtAnchors.forEach((ya, idx) => {
      const safe = findSafeLandmarkSpot(ya.x, ya.z, 30);
      const yacht = new THREE.Group();
      yacht.position.set(safe.x, -0.1, safe.z);
      yacht.rotation.y = ya.rot;
      yacht.scale.setScalar(ya.scale);

      const hull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.2, 2.4, 24)), yachtHullMat);
      hull.position.y = 0.9;
      yacht.add(hull);

      const bow = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(3.6, 8, 4)), yachtHullMat);
      bow.rotation.x = -Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.scale.set(1, 1, 0.34);
      bow.position.set(0, 1.0, -14.8);
      yacht.add(bow);

      const teakDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.6, 0.18, 22)), yachtDeckMat);
      teakDeck.position.y = 2.15;
      yacht.add(teakDeck);

      const cabin1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.6, 2.1, 13.5)), yachtHullMat);
      cabin1.position.set(0, 3.15, -1.2);
      yacht.add(cabin1);

      const bridgeGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.75, 0.85, 11.8)), yachtGlassMat);
      bridgeGlass.position.set(0, 3.35, -1.4);
      yacht.add(bridgeGlass);

      const topDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.2, 1.4, 7.6)), yachtHullMat);
      topDeck.position.set(0, 4.85, -0.5);
      yacht.add(topDeck);

      const radarMast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.25, 3.4, 6)), archSteelMat);
      radarMast.position.set(0, 7.0, -0.8);
      yacht.add(radarMast);

      group.add(yacht);
      animatedYachts.push({ group: yacht, baseY: -0.1, phase: idx * 1.6 });
    });
  } else if (circuit.id === 'silverstone') {
    // Iconic Sweeping Silverstone Wing Paddock Pavilion behind pit garages
    const wingSpot = findSafeLandmarkSpot(-28, -55, 28);
    const wing = new THREE.Group();
    wing.position.set(wingSpot.x, -0.4, wingSpot.z);
    const wingWallMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.75 })
    );
    const wingRoofMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb4b8be, roughness: 0.62, metalness: 0.28, envMapIntensity: 0.2 })
    );
    const wingBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(16, 7.8, 62)), wingWallMat);
    wingBody.position.y = 3.9;
    wing.add(wingBody);
    for (let w = -2; w <= 2; w++) {
      const roofWave = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(22, 0.75, 13)), wingRoofMat);
      roofWave.position.set(w % 2 === 0 ? -1.4 : 1.4, 8.2 + Math.abs(w) * 0.45, w * 12.2);
      roofWave.rotation.z = (w % 2 === 0 ? 1 : -1) * 0.14;
      wing.add(roofWave);
    }
    group.add(wing);
  } else if (circuit.id === 'austin') {
    // Iconic COTA Observation Spire Tower looming beside the +19 m Turn 1 uphill summit
    const spireSpot = findSafeLandmarkSpot(-55, -205, 24);
    const spire = new THREE.Group();
    spire.position.set(spireSpot.x, -0.4, spireSpot.z);
    const towerShaft = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(2.1, 4.2, 58, 12)),
      roofMat
    );
    towerShaft.position.y = 29;
    spire.add(towerShaft);
    const obsDeck = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(9.0, 5.4, 4.8, 16)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xe10600, roughness: 0.35, metalness: 0.4 }))
    );
    obsDeck.position.y = 54;
    spire.add(obsDeck);
    const spireNeedle = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.15, 0.8, 18, 8)),
      archSteelMat
    );
    spireNeedle.position.y = 65;
    spire.add(spireNeedle);
    group.add(spire);
  } else if (circuit.id === 'miami') {
    // Hard Rock Stadium oval canopy & signature turquoise Turn 6-8 inner Marina dock
    const stadiumSpot = findSafeLandmarkSpot(95, -55, 42);
    const stadium = new THREE.Group();
    stadium.position.set(stadiumSpot.x, -0.4, stadiumSpot.z);
    const bowlMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.68, metalness: 0.12 })
    );
    const canopyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.28, metalness: 0.35 })
    );
    const bowl = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(36, 30, 14, 24)), bowlMat);
    bowl.position.y = 7;
    bowl.scale.set(1.25, 1, 0.85);
    stadium.add(bowl);
    const roofRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(34, 4.2, 8, 28)), canopyMat);
    roofRing.rotation.x = Math.PI / 2;
    roofRing.scale.set(1.22, 0.82, 1);
    roofRing.position.y = 14.5;
    stadium.add(roofRing);
    group.add(stadium);

    if (sig?.miamiInnerMarina) {
      const marinaSpot = findSafeLandmarkSpot(-292, -135, 36);
      const waterMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.16, metalness: 0.2 })
      );
      const dockMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xb47d4e, roughness: 0.78 }));
      const yachtMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.58, metalness: 0.1, envMapIntensity: 0.2 })
      );

      const basin = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(34, 24)), waterMat);
      basin.rotation.x = -Math.PI / 2;
      basin.position.set(marinaSpot.x, -0.32, marinaSpot.z);
      group.add(basin);

      const dockGeos: THREE.BufferGeometry[] = [];
      const pier = new THREE.BoxGeometry(5.5, 0.4, 52);
      pier.translate(marinaSpot.x, -0.1, marinaSpot.z);
      dockGeos.push(pier);
      makeMergedBoxes(dockGeos, dockMat);

      const mYachtGeos: THREE.BufferGeometry[] = [];
      [
        { dx: -13, dz: -12, ry: 0.35 },
        { dx: 13, dz: -2, ry: -0.4 },
        { dx: -11, dz: 14, ry: 0.2 },
      ].forEach((yp) => {
        const hull = new THREE.BoxGeometry(5.8, 2.0, 18);
        hull.rotateY(yp.ry);
        hull.translate(marinaSpot.x + yp.dx, 0.7, marinaSpot.z + yp.dz);
        mYachtGeos.push(hull);

        const cab = new THREE.BoxGeometry(4.2, 1.8, 9.5);
        cab.rotateY(yp.ry);
        cab.translate(marinaSpot.x + yp.dx, 2.4, marinaSpot.z + yp.dz);
        mYachtGeos.push(cab);
      });
      makeMergedBoxes(mYachtGeos, yachtMat);
    }
  } else if (circuit.id === 'baku') {
    // Old Town Medieval Castle Fortress & Maiden Tower overlooking Castle Section
    const castleSpot = findSafeLandmarkSpot(-495, -20, 32);
    const castle = new THREE.Group();
    castle.position.set(castleSpot.x, -0.4, castleSpot.z);
    const stoneMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb09a78, roughness: 0.88, metalness: 0.05 })
    );
    const tower = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(7.2, 8.2, 26, 16)), stoneMat);
    tower.position.y = 13;
    castle.add(tower);
    const wall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10, 14, 46)), stoneMat);
    wall.position.set(-10, 7, 12);
    castle.add(wall);
    group.add(castle);
  } else if (circuit.id === 'jeddah') {
    // Red Sea Waterfront & Illuminated Corniche Beacon Tower
    const seaMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(2400, 2600)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x062c43,
          roughness: 0.14,
          metalness: 0.25,
        })
      )
    );
    seaMesh.rotation.x = -Math.PI / 2;
    seaMesh.position.set(-1255, -0.5, -220);
    group.add(seaMesh);

    const towerSpot = findSafeLandmarkSpot(-55, -240, 26);
    const spire = new THREE.Group();
    spire.position.set(towerSpot.x, -0.4, towerSpot.z);
    const core = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.2, 5.8, 48, 12)), gantrySteelMat);
    core.position.y = 24;
    spire.add(core);
    const crownMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: new THREE.Color(0x0ea5e9),
        emissiveIntensity: 1.6,
        roughness: 0.2,
      })
    );
    const crown = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(5.5, 3.6, 7.5, 12)), crownMat);
    crown.position.y = 48;
    spire.add(crown);
    group.add(spire);
  } else {
    // Circuit Race Control & Hospitality Timing Tower for Spa / Monza / Interlagos
    const towerSpot = findSafeLandmarkSpot(
      circuit.pitLaneRange.side * (wallDist + 32),
      -35,
      26
    );
    const tower = new THREE.Group();
    tower.position.set(towerSpot.x, -0.4, towerSpot.z);
    const core = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.5, 24, 9.5)), gantrySteelMat);
    core.position.y = 12;
    tower.add(core);
    const glassBox = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(12.5, 4.2, 12.5)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: new THREE.Color(0x0284c7),
          emissiveIntensity: 0.6,
          roughness: 0.2,
        })
      )
    );
    glassBox.position.y = 23.5;
    tower.add(glassBox);
    const cap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14, 1.1, 14)), tallyRedMat);
    cap.position.y = 26.2;
    tower.add(cap);
    group.add(tower);
  }

  // ============================================================================
  // 19. ANIMATED TV BROADCAST HELICOPTER
  // ============================================================================
  const heliGroup = new THREE.Group();
  const heliBodyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.58, metalness: 0.15, envMapIntensity: 0.2 })
  );
  const heliAccentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe10600, roughness: 0.35, metalness: 0.25 })
  );
  const heliGlassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.85 })
  );

  const fuselage = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.75, 1.55, 4.4)), heliBodyMat);
  heliGroup.add(fuselage);

  const canopy = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.92, 12, 10)), heliGlassMat);
  canopy.scale.set(0.95, 0.85, 1.35);
  canopy.position.set(0, 0.08, -1.9);
  heliGroup.add(canopy);

  const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.82, 0.36, 4.1)), heliAccentMat);
  stripe.position.set(0, -0.1, 0);
  heliGroup.add(stripe);

  const tailBoom = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.45, 4.8)), heliBodyMat);
  tailBoom.position.set(0, 0.25, 4.3);
  heliGroup.add(tailBoom);

  const tailFin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 1.45, 0.95)), heliAccentMat);
  tailFin.position.set(0, 0.85, 6.4);
  heliGroup.add(tailFin);

  [-0.92, 0.92].forEach((sx) => {
    const skid = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6)), archSteelMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(sx, -1.12, -0.2);
    heliGroup.add(skid);
  });

  const camGimbal = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.32, 10, 10)), heliGlassMat);
  camGimbal.position.set(0, -0.88, -2.05);
  heliGroup.add(camGimbal);

  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 1.05, 0);
  const rotorMast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.16, 0.55, 8)), archSteelMat);
  rotorMast.position.y = -0.15;
  mainRotor.add(rotorMast);
  for (let b = 0; b < 2; b++) {
    const blade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.8, 0.04, 0.28)), archSteelMat);
    blade.rotation.y = (b * Math.PI) / 2;
    mainRotor.add(blade);
  }
  heliGroup.add(mainRotor);

  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.24, 0.85, 6.45);
  const tBlade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.04, 1.65, 0.14)), archSteelMat);
  tailRotor.add(tBlade);
  heliGroup.add(tailRotor);

  const heliStrobeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff2222,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 2.0,
    })
  );
  const heliStrobe = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.14, 6, 6)), heliStrobeMat);
  heliStrobe.position.set(0, 1.62, 6.4);
  heliGroup.add(heliStrobe);

  heliGroup.scale.setScalar(1.35);
  group.add(heliGroup);

  const heliCenterX = (minX + maxX) * 0.5;
  const heliCenterZ = (minZ + maxZ) * 0.5;
  const heliRadX = Math.max(95, (maxX - minX) * 0.42);
  const heliRadZ = Math.max(95, (maxZ - minZ) * 0.42);

  // ============================================================================
  // 20. LIVING WORLD SYSTEM (Unique Landmarks, Flags, Blimp, Boats, Birds, Fireworks)
  // ============================================================================
  const worldLife = buildWorldLife({
    circuitId: circuit.id,
    isNightRace: Boolean(circuit.isNightRace),
    group,
    samples,
    bounds: { minX, maxX, minZ, maxZ },
    pitSide: circuit.pitLaneRange.side,
    wallDist,
    groundFloorY,
    trackGeo,
    trackMat,
    isScenerySpotClear,
    findSafeLandmarkSpot,
    inProtectedCorridor,
    registerTierScenery,
    staticInstancedMeshes,
  });

  const updateScenery = (
    timeSec: number,
    racePhase: 'countdown' | 'racing' | 'pitting' | 'finished' | 'dnf',
    hasYellowFlag: boolean
  ) => {
    gridCrewsGroup.visible = racePhase === 'countdown';
    for (let i = 0; i < volumetricTimeUniforms.length; i++) {
      volumetricTimeUniforms[i].value = timeSec;
    }

    // Update FIA corner marshal LED flag panels (calm, non-strobing cues)
    for (let i = 0; i < marshalPanelMats.length; i++) {
      const m = marshalPanelMats[i];
      if (hasYellowFlag) {
        m.color.setHex(0xfacc15);
        m.emissive.setHex(0xfacc15);
        m.emissiveIntensity = 1.05 + 0.55 * (0.5 + 0.5 * Math.sin(timeSec * 3.0 + i * 0.25));
      } else if (racePhase === 'countdown') {
        m.color.setHex(0xf59e0b);
        m.emissive.setHex(0xf59e0b);
        m.emissiveIntensity = 1.15;
      } else if (racePhase === 'finished') {
        m.color.setHex(0x10b981);
        m.emissive.setHex(0x10b981);
        m.emissiveIntensity = 1.15 + 0.35 * (0.5 + 0.5 * Math.sin(timeSec * 2.2 + i * 0.3));
      } else {
        m.color.setHex(0x10b981);
        m.emissive.setHex(0x10b981);
        m.emissiveIntensity = 0.78;
      }
    }

    // Orbit TV broadcast helicopter & spin rotors
    const orbitAng = timeSec * 0.085;
    const hx = heliCenterX + Math.cos(orbitAng) * heliRadX;
    const hz = heliCenterZ + Math.sin(orbitAng) * heliRadZ;
    const hy = 46 + Math.sin(timeSec * 0.48) * 3.8;
    const vx = -Math.sin(orbitAng) * heliRadX;
    const vz = Math.cos(orbitAng) * heliRadZ;
    heliGroup.position.set(hx, hy, hz);
    heliGroup.rotation.set(0.08, Math.atan2(-vx, -vz), -0.14);
    mainRotor.rotation.y = timeSec * 24;
    tailRotor.rotation.x = timeSec * 30;
    heliStrobeMat.emissiveIntensity = 0.35 + 0.75 * (0.5 + 0.5 * Math.sin(timeSec * 2.4));

    // Rotate Ferris wheels & gentle Monaco harbor swells
    for (let i = 0; i < animatedFerrisWheels.length; i++) {
      animatedFerrisWheels[i].rotation.z = timeSec * 0.065;
    }
    for (let i = 0; i < animatedYachts.length; i++) {
      const yItem = animatedYachts[i];
      yItem.group.position.y = yItem.baseY + Math.sin(timeSec * 1.1 + yItem.phase) * 0.14;
      yItem.group.rotation.z = Math.sin(timeSec * 0.85 + yItem.phase) * 0.018;
      yItem.group.rotation.x = Math.cos(timeSec * 0.72 + yItem.phase) * 0.012;
    }

    worldLife.update(timeSec, racePhase);
  };

  const minimapPath: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < sampleCount; i += 4) {
    minimapPath.push({ x: samples[i].point.x, z: samples[i].point.z });
  }

  const pitMinimapPath: Array<{ x: number; z: number }> = [];
  let pitEntryPoint = {
    x: samples[pitEntrySampleIndex].point.x,
    z: samples[pitEntrySampleIndex].point.z,
  };
  let pitExitPoint = {
    x: samples[pitExitSampleIndex].point.x,
    z: samples[pitExitSampleIndex].point.z,
  };
  let foundPitEntry = false;
  for (let offset = 0; offset < sampleCount; offset++) {
    const sp = samples[(pitEntrySampleIndex + offset) % sampleCount];
    if (!sp.inPitZone && offset > 4) break;
    if (Math.abs(sp.pitOffset) > 0.15) {
      const px = sp.point.x + sp.right.x * sp.pitOffset;
      const pz = sp.point.z + sp.right.z * sp.pitOffset;
      if (!foundPitEntry && Math.abs(sp.pitOffset) >= 1.5) {
        pitEntryPoint = { x: px, z: pz };
        foundPitEntry = true;
      }
      if (offset % 2 === 0) {
        pitMinimapPath.push({ x: px, z: pz });
      }
      pitExitPoint = { x: px, z: pz };
    }
  }

  return {
    group,
    curve,
    samples,
    corners,
    totalLength,
    halfWidth,
    wallDist,
    get asphaltMaterial() {
      return asphaltMaterial;
    },
    roadMesh,
    setPlanarReflection,
    setPlanarCaptureHidden,
    setVolumetricQualityTier,
    setSceneryQualityTier,
    racingLineMesh,
    startLights,
    pitChevronMats,
    pitBoxes,
    pitBoxSampleIndex,
    pitEntrySampleIndex,
    pitExitSampleIndex,
    minimapPath,
    pitMinimapPath,
    pitEntryPoint,
    pitExitPoint,
    bounds: { minX, maxX, minZ, maxZ },
    findClosestSample,
    getPitLaneCenter,
    getPitLanePoint,
    updateSpectators,
    updateScenery,
    setAsphaltQualityTier,
    updateAsphaltWeather,
    dispose: () => {
      asphaltTex.dispose();
      asphaltNormalTex.dispose();
      asphaltRoughTex.dispose();
      signTextures.forEach((t) => t.dispose());
      extraTextures.forEach((t) => t.dispose());
      Object.values(pitBoxes).forEach((b) => b.crew.dispose());
      staticInstancedMeshes.forEach((m) => m.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
