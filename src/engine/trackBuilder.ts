import * as THREE from 'three';
import { CircuitDefinition } from '../types/game';
import { TEAMS } from '../data/teamsAndCircuits';
import { TextureBundle } from './textures';
import { buildPitCrewRig, PitCrewRig } from './pitCrew';

export interface TrackSample {
  t: number;
  index: number;
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  normal: THREE.Vector3;
  curvature: number;
  signedCurvature: number;
  racingLineOffset: number;
  inDrs: boolean;
  hasLeftCurb: boolean;
  hasRightCurb: boolean;
  inPitZone: boolean;
  pitOffset: number;
}

export interface TeamPitBox {
  teamId: string;
  shortName: string;
  sampleIndex: number;
  pos: THREE.Vector3;
  heading: number;
  color: string;
  crew: PitCrewRig;
  stopFrameMat: THREE.MeshBasicMaterial;
}

export interface BuiltTrack {
  group: THREE.Group;
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
  totalLength: number;
  halfWidth: number;
  wallDist: number;
  asphaltMaterial: THREE.MeshStandardMaterial;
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
  };
  getPitLaneCenter: (sample: TrackSample, target: THREE.Vector3) => THREE.Vector3;
  updateSpectators: (timeSec: number, excitement: number) => void;
  dispose: () => void;
}

function isTInWrappedRange(t: number, startT: number, endT: number): boolean {
  if (startT <= endT) {
    return t >= startT && t <= endT;
  }
  return t >= startT || t <= endT;
}

function wrappedProgress(t: number, startT: number, endT: number): number {
  const span = startT <= endT ? endT - startT : 1 - startT + endT;
  const dist = startT <= endT ? t - startT : t >= startT ? t - startT : 1 - startT + t;
  return THREE.MathUtils.clamp(dist / Math.max(0.0001, span), 0, 1);
}

export function buildCircuit(circuit: CircuitDefinition, textures: TextureBundle): BuiltTrack {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const controlVecs = circuit.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  const curve = new THREE.CatmullRomCurve3(controlVecs, true, 'catmullrom', 0.45);
  const totalLength = curve.getLength();
  const sampleCount = 720;
  const spacedPoints = curve.getSpacedPoints(sampleCount);

  const worldUp = new THREE.Vector3(0, 1, 0);
  const samples: TrackSample[] = [];
  const halfWidth = circuit.trackWidth * 0.5;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const p = spacedPoints[i];
    const prev = spacedPoints[(i - 2 + sampleCount) % sampleCount];
    const next = spacedPoints[(i + 2) % sampleCount];

    const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
    const normal = new THREE.Vector3().crossVectors(right, tangent).normalize();

    const tPrev = new THREE.Vector3()
      .subVectors(p, spacedPoints[(i - 5 + sampleCount) % sampleCount])
      .normalize();
    const tNext = new THREE.Vector3()
      .subVectors(spacedPoints[(i + 5) % sampleCount], p)
      .normalize();
    const tPrevH = new THREE.Vector2(tPrev.x, tPrev.z);
    if (tPrevH.lengthSq() > 1e-6) tPrevH.normalize();
    const tNextH = new THREE.Vector2(tNext.x, tNext.z);
    if (tNextH.lengthSq() > 1e-6) tNextH.normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(tPrevH.dot(tNextH), -1, 1));
    const turnDot = tNextH.x * right.x + tNextH.y * right.z;
    const signedCurvature = angle * (Math.abs(turnDot) < 0.004 ? 0 : Math.sign(turnDot));

    const inDrs = circuit.drsZones.some((z) => isTInWrappedRange(t, z.startT, z.endT));

    let hasLeftCurb = false;
    let hasRightCurb = false;
    for (const c of circuit.curbRanges) {
      if (isTInWrappedRange(t, c.startT, c.endT)) {
        if (c.side === 'left' || c.side === 'both') hasLeftCurb = true;
        if (c.side === 'right' || c.side === 'both') hasRightCurb = true;
      }
    }

    const inPitZone = isTInWrappedRange(t, circuit.pitLaneRange.entryT, circuit.pitLaneRange.exitT);
    let pitOffset = 0;
    if (inPitZone) {
      const pProg = wrappedProgress(t, circuit.pitLaneRange.entryT, circuit.pitLaneRange.exitT);
      const enterEase = THREE.MathUtils.smoothstep(pProg, 0, 0.24);
      const exitEase = 1 - THREE.MathUtils.smoothstep(pProg, 0.76, 1.0);
      const ramp = enterEase * exitEase;
      pitOffset = circuit.pitLaneRange.side * (halfWidth + 7.5) * ramp;
    }

    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;

    samples.push({
      t,
      index: i,
      point: p.clone(),
      tangent,
      right,
      normal,
      curvature: angle,
      signedCurvature,
      racingLineOffset: 0,
      inDrs,
      hasLeftCurb,
      hasRightCurb,
      inPitZone,
      pitOffset,
    });
  }

  // Precompute smoothed outside -> apex -> outside racing line offset for AI & visual racing line
  const maxLineOffset = Math.max(1.2, halfWidth - 1.55);
  let rawLine = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const sCur = samples[i];
    const absCur = Math.abs(sCur.signedCurvature);
    let target = 0;

    if (absCur > 0.028) {
      // Inside apex of current corner
      const apexWeight = THREE.MathUtils.clamp((absCur - 0.025) / 0.11, 0, 1);
      target = Math.sign(sCur.signedCurvature) * maxLineOffset * apexWeight;
    } else {
      // Outside entry setup for upcoming corner or outside exit track-out
      let bestAhead = 0;
      let aheadSign = 0;
      for (let step = 5; step <= 18; step++) {
        const sA = samples[(i + step) % sampleCount];
        const aCur = Math.abs(sA.signedCurvature);
        if (aCur > bestAhead) {
          bestAhead = aCur;
          aheadSign = Math.sign(sA.signedCurvature);
        }
      }
      if (bestAhead > 0.05) {
        const entryWeight = THREE.MathUtils.clamp((bestAhead - 0.045) / 0.14, 0, 0.85);
        target = -aheadSign * maxLineOffset * entryWeight;
      } else {
        let bestBehind = 0;
        let behindSign = 0;
        for (let step = 4; step <= 14; step++) {
          const sB = samples[(i - step + sampleCount) % sampleCount];
          const bCur = Math.abs(sB.signedCurvature);
          if (bCur > bestBehind) {
            bestBehind = bCur;
            behindSign = Math.sign(sB.signedCurvature);
          }
        }
        if (bestBehind > 0.06) {
          const exitWeight = THREE.MathUtils.clamp((bestBehind - 0.055) / 0.16, 0, 0.72);
          target = -behindSign * maxLineOffset * exitWeight;
        }
      }
    }
    rawLine[i] = target;
  }

  for (let pass = 0; pass < 6; pass++) {
    const nextLine = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const m2 = rawLine[(i - 2 + sampleCount) % sampleCount];
      const m1 = rawLine[(i - 1 + sampleCount) % sampleCount];
      const c0 = rawLine[i];
      const p1 = rawLine[(i + 1) % sampleCount];
      const p2 = rawLine[(i + 2) % sampleCount];
      nextLine[i] = (m2 + 2 * m1 + 4 * c0 + 2 * p1 + p2) / 10;
    }
    rawLine = nextLine;
  }

  for (let i = 0; i < sampleCount; i++) {
    samples[i].racingLineOffset = THREE.MathUtils.clamp(
      rawLine[i],
      -maxLineOffset,
      maxLineOffset
    );
  }

  // Smooth pit barrier extra offset helper so pit entry/exit walls never spike
  const getPitBarrierExtra = (s: TrackSample, side: -1 | 1): number => {
    if (!s.inPitZone || Math.sign(s.pitOffset) !== side) return 0;
    const absOff = Math.abs(s.pitOffset);
    if (absOff < 0.08) return 0;
    return absOff + 4.5 * Math.min(1, absOff / 4.0);
  };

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
      const p0L = contiguous ? prevP1L.clone() : s0.point.clone().addScaledVector(s0.right, l0);
      const p0R = contiguous ? prevP1R.clone() : s0.point.clone().addScaledVector(s0.right, r0);
      if (!contiguous) {
        p0L.y += yOffset;
        p0R.y += yOffset;
      }

      const p1L = s1.point.clone().addScaledVector(s1.right, l1);
      const p1R = s1.point.clone().addScaledVector(s1.right, r1);
      p1L.y += yOffset;
      p1R.y += yOffset;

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

  // 1. Main Asphalt Ribbon (upward normals + DoubleSide safety)
  const asphaltTex = textures.asphalt.clone();
  asphaltTex.needsUpdate = true;
  const asphaltMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.08,
      side: THREE.DoubleSide,
    })
  );
  const roadMesh = new THREE.Mesh(
    buildRibbon(() => -halfWidth, () => halfWidth, 0.02, 0.08),
    asphaltMaterial
  );
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // 2. Track Underside / Bridge Deck
  const deckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4252,
      roughness: 0.9,
      metalness: 0.1,
      side: THREE.DoubleSide,
    })
  );
  const deckGeo = buildRibbon(() => -halfWidth - 0.6, () => halfWidth + 0.6, -0.46, 0.05);
  const deckMesh = new THREE.Mesh(deckGeo, deckMat);
  group.add(deckMesh);

  // 3. Runoff / Gravel Shoulders (kept tight on street circuits so hairpins never clip adjacent roads)
  const shoulderWidth = circuit.barrierStyle === 'street_wall' ? 1.85 : 4.2;
  const shoulderColor =
    circuit.barrierStyle === 'airfield_runoff'
      ? 0x1e3a5f
      : circuit.barrierStyle === 'street_wall'
        ? 0x313641
        : 0x3f433c;
  const shoulderMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: shoulderColor,
      roughness: 0.94,
      metalness: 0.03,
      side: THREE.DoubleSide,
    })
  );
  const leftShoulder = new THREE.Mesh(
    buildRibbon(
      () => -halfWidth - shoulderWidth,
      () => -halfWidth - 0.02,
      -0.025,
      0.08,
      (s) => !(s.inPitZone && s.pitOffset < -0.9)
    ),
    shoulderMat
  );
  leftShoulder.receiveShadow = true;
  const rightShoulder = new THREE.Mesh(
    buildRibbon(
      () => halfWidth + 0.02,
      () => halfWidth + shoulderWidth,
      -0.025,
      0.08,
      (s) => !(s.inPitZone && s.pitOffset > 0.9)
    ),
    shoulderMat
  );
  rightShoulder.receiveShadow = true;
  group.add(leftShoulder, rightShoulder);

  // 4. FIA Red/White Curbs
  const curbMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.curb,
      roughness: 0.72,
      metalness: 0.05,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const leftCurbMesh = new THREE.Mesh(
    buildRibbon(
      () => -halfWidth - 1.15,
      () => -halfWidth + 0.35,
      0.045,
      0.35,
      (s) => s.hasLeftCurb
    ),
    curbMat
  );
  const rightCurbMesh = new THREE.Mesh(
    buildRibbon(
      () => halfWidth - 0.35,
      () => halfWidth + 1.15,
      0.045,
      0.35,
      (s) => s.hasRightCurb
    ),
    curbMat
  );
  leftCurbMesh.receiveShadow = true;
  rightCurbMesh.receiveShadow = true;
  group.add(leftCurbMesh, rightCurbMesh);

  // 5. Pit Lane Bypass Asphalt + Solid Deck
  const pitAsphaltMat = trackMat(asphaltMaterial.clone());
  pitAsphaltMat.polygonOffset = true;
  pitAsphaltMat.polygonOffsetFactor = -1;
  pitAsphaltMat.polygonOffsetUnits = -1;
  const pitGeo = buildRibbon(
    (s) => s.pitOffset - 3.8,
    (s) => s.pitOffset + 3.8,
    0.022,
    0.08,
    (s) => s.inPitZone && Math.abs(s.pitOffset) > 0.55
  );
  const pitMesh = new THREE.Mesh(pitGeo, pitAsphaltMat);
  pitMesh.receiveShadow = true;
  group.add(pitMesh);

  const pitDeckMesh = new THREE.Mesh(
    buildRibbon(
      (s) => s.pitOffset - 4.0,
      (s) => s.pitOffset + 4.0,
      -0.44,
      0.05,
      (s) => s.inPitZone && Math.abs(s.pitOffset) > 0.55
    ),
    deckMat
  );
  group.add(pitDeckMesh);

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
      buildRibbon((s) => s.pitOffset - 3.9, (s) => s.pitOffset - 3.45, 0.036, 0.1, pitGuideFilter),
      pitGuideMat
    ),
    new THREE.Mesh(
      buildRibbon((s) => s.pitOffset + 3.45, (s) => s.pitOffset + 3.9, 0.036, 0.1, pitGuideFilter),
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
    if (Math.abs(sp.pitOffset) >= halfWidth + 4.2) {
      pitSeparatedSamples.push(sp);
    }
  }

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
      if (Math.abs(sp.pitOffset + sideX) < halfWidth + 0.55) return;
      const bollard = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 1.9, 10)),
        chevMat
      );
      const bPos = center.clone().addScaledVector(sp.right, sideX);
      bollard.position.set(bPos.x, bPos.y + 0.95, bPos.z);
      group.add(bollard);
    });

    // Overhead Pit-Entry Illuminated Arches on first two separated gates
    if (a < 2) {
      const arch = new THREE.Group();
      arch.position.copy(center);
      arch.rotation.y = yaw;

      [-3.7, 3.7].forEach((px) => {
        if (Math.abs(sp.pitOffset + px) < halfWidth + 0.55) return;
        const leg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.45, 4.6, 0.45)), archSteelMat);
        leg.position.set(px, 2.3, 0);
        arch.add(leg);
      });

      const beam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.2, 0.85, 0.5)), archSteelMat);
      beam.position.set(0, 4.6, 0);
      arch.add(beam);

      const ledStrip = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(7.6, 0.34, 0.56)),
        a === 0 ? chevMat : speedLimitMat
      );
      ledStrip.position.set(0, 4.6, 0);
      arch.add(ledStrip);

      group.add(arch);
    }
  }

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
    new THREE.MeshStandardMaterial({ color: 0x0b0f17, roughness: 0.5, metalness: 0.5 })
  );
  const pitBoxes: Record<string, TeamPitBox> = {};

  TEAMS.forEach((team, g) => {
    const gIdx = (pitBoxSampleIndex - 12 + g * 6 + sampleCount) % sampleCount;
    const gs = samples[gIdx];
    const yaw = Math.atan2(-gs.tangent.x, -gs.tangent.z);

    // 1. Constructor Garage Building
    const gPos = gs.point.clone().addScaledVector(gs.right, gs.pitOffset + garageSide * 7.8);
    const gGroup = new THREE.Group();
    gGroup.position.set(gPos.x, gPos.y, gPos.z);
    gGroup.rotation.y = yaw;

    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.2, 4.4, 10.5)), garageMat);
    body.position.y = 2.2;
    body.castShadow = true;
    gGroup.add(body);

    const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 2.8, 7.6)), garageDoorMat);
    door.position.set(-garageSide * 3.62, 1.4, 0);
    gGroup.add(door);

    const fascia = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.35, 0.8, 10.6)),
      trackMat(new THREE.MeshStandardMaterial({ color: team.primaryColor, roughness: 0.35 }))
    );
    fascia.position.set(-garageSide * 3.6, 3.9, 0);
    gGroup.add(fascia);

    // Garage Team Signboard facing pit lane
    const signTex = makeTeamSignTexture(team.shortName, team.primaryColor, team.accentColor);
    const signMat = trackMat(new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide }));
    const garageSign = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.4, 1.45)), signMat);
    garageSign.position.set(-garageSide * 3.85, 3.0, 0);
    garageSign.rotation.y = -garageSide * (Math.PI / 2);
    gGroup.add(garageSign);

    group.add(gGroup);

    // 2. Team-Colored Painted Pit Box directly on Pit Lane
    const boxPos = gs.point.clone().addScaledVector(gs.right, gs.pitOffset);
    const pitBoxMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(4.4, 10.5)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.primaryColor),
          roughness: 0.5,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      )
    );
    pitBoxMesh.position.set(boxPos.x, boxPos.y + 0.044, boxPos.z);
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

    // Overhead Pit Boom Sign above each team's pit box
    const boomGroup = new THREE.Group();
    boomGroup.position.copy(boxPos);
    boomGroup.rotation.y = yaw;
    const boomPost = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.14, 4.3, 8)), archSteelMat);
    boomPost.position.set(garageSide * 3.85, 2.15, 0);
    boomGroup.add(boomPost);
    const boomArm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.16, 0.16)), archSteelMat);
    boomArm.position.set(garageSide * 2.0, 4.25, 0);
    boomGroup.add(boomArm);
    const boomBoard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.6, 0.9, 0.14)), signMat);
    boomBoard.position.set(garageSide * 0.6, 3.85, 0);
    boomGroup.add(boomBoard);
    group.add(boomGroup);

    // 3. Animated 3D Pit Crew wearing this team's suit & helmet colors
    const crew = buildPitCrewRig(team.primaryColor, team.accentColor);
    crew.group.position.set(boxPos.x, boxPos.y, boxPos.z);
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
    };
  });

  // 6. Painted 10-Slot F1 Starting Grid Boxes (Matching spawnGrid slots!)
  const gridWhiteMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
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

  for (let slot = 0; slot < 10; slot++) {
    const rowOffsetSamples = -(slot * 3 + 4);
    const sIdx = (rowOffsetSamples + sampleCount * 4) % sampleCount;
    const sp = samples[sIdx];
    const sideOffset = slot % 2 === 0 ? -2.6 : 2.6;
    const slotCenter = sp.point.clone().addScaledVector(sp.right, sideOffset);
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    const slotGroup = new THREE.Group();
    slotGroup.position.set(slotCenter.x, slotCenter.y + 0.04, slotCenter.z);
    slotGroup.rotation.y = yaw;

    const frontLine = new THREE.Mesh(slotFrontBarGeo, gridWhiteMat);
    frontLine.rotation.x = -Math.PI / 2;
    frontLine.position.set(0, 0, -2.1);
    slotGroup.add(frontLine);

    const axleLine = new THREE.Mesh(slotAxleBarGeo, gridYellowMat);
    axleLine.rotation.x = -Math.PI / 2;
    axleLine.position.set(0, 0, -1.65);
    slotGroup.add(axleLine);

    [-1.1, 1.1].forEach((sx) => {
      const sideLine = new THREE.Mesh(slotSideBarGeo, gridWhiteMat);
      sideLine.rotation.x = -Math.PI / 2;
      sideLine.position.set(sx, 0, -0.35);
      slotGroup.add(sideLine);
    });

    group.add(slotGroup);
  }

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
      samples[(i + 8) % sampleCount].curvature,
      samples[(i + 16) % sampleCount].curvature,
      s0.curvature
    );
    if (aheadCurv > 0.14) {
      cTmp.copy(cRed);
    } else if (aheadCurv > 0.065) {
      cTmp.copy(cAmber);
    } else {
      cTmp.copy(cGreen);
    }

    const l0 = s0.point.clone().addScaledVector(s0.right, s0.racingLineOffset - 0.5);
    const r0 = s0.point.clone().addScaledVector(s0.right, s0.racingLineOffset + 0.5);
    const l1 = s1.point.clone().addScaledVector(s1.right, s1.racingLineOffset - 0.5);
    const r1 = s1.point.clone().addScaledVector(s1.right, s1.racingLineOffset + 0.5);
    l0.y += 0.05;
    r0.y += 0.05;
    l1.y += 0.05;
    r1.y += 0.05;

    const base = i * 4;
    rlPositions.push(l0.x, l0.y, l0.z, r0.x, r0.y, r0.z, l1.x, l1.y, l1.z, r1.x, r1.y, r1.z);
    for (let k = 0; k < 4; k++) rlColors.push(cTmp.r, cTmp.g, cTmp.b);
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
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const racingLineMesh = new THREE.Mesh(rlGeo, rlMat);
  racingLineMesh.renderOrder = 2;
  group.add(racingLineMesh);

  // 8. Continuous Perimeter Barriers (Armco / Street Walls)
  const buildBarrierWall = (side: -1 | 1, height: number, distFromCenter: number) => {
    const positions: number[] = [];
    const indices: number[] = [];
    const colors: number[] = [];
    let v = 0;
    const cWall1 = new THREE.Color(
      circuit.barrierStyle === 'street_wall' ? 0xdbeafe : 0x94a3b8
    );
    const cWall2 = new THREE.Color(
      circuit.barrierStyle === 'suzuka_tecpro' || circuit.barrierStyle === 'street_wall'
        ? 0xe10600
        : 0x475569
    );

    for (let i = 0; i < sampleCount; i++) {
      const s0 = samples[i];
      const s1 = samples[(i + 1) % sampleCount];
      const pitExtra0 = getPitBarrierExtra(s0, side);
      const pitExtra1 = getPitBarrierExtra(s1, side);

      const p0 = s0.point.clone().addScaledVector(s0.right, side * (distFromCenter + pitExtra0));
      const p1 = s1.point.clone().addScaledVector(s1.right, side * (distFromCenter + pitExtra1));

      const col = Math.floor(i / 6) % 2 === 0 ? cWall1 : cWall2;
      positions.push(
        p0.x, p0.y - 0.1, p0.z,
        p0.x, p0.y + height, p0.z,
        p1.x, p1.y - 0.1, p1.z,
        p1.x, p1.y + height, p1.z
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
  const wallDist = circuit.barrierStyle === 'street_wall' ? halfWidth + 1.85 : halfWidth + 4.65;
  const leftWall = new THREE.Mesh(buildBarrierWall(-1, wallHeight, wallDist), wallMat);
  const rightWall = new THREE.Mesh(buildBarrierWall(1, wallHeight, wallDist), wallMat);
  leftWall.castShadow = true;
  rightWall.castShadow = true;
  group.add(leftWall, rightWall);

  // Realistic Top Steel Guardrail + FIA Catchfence Stanchions & Mesh
  const railMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8, roughness: 0.25, side: THREE.DoubleSide })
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

      const d0 = side * (wallDist + pitExtra0);
      const d1 = side * (wallDist + pitExtra1);
      const p0Inner = s0.point.clone().addScaledVector(s0.right, d0);
      const p0Outer = s0.point.clone().addScaledVector(s0.right, d0 + side * 0.38);
      const p1Inner = s1.point.clone().addScaledVector(s1.right, d1);
      const p1Outer = s1.point.clone().addScaledVector(s1.right, d1 + side * 0.38);

      positions.push(
        p0Inner.x, p0Inner.y + wallHeight, p0Inner.z,
        p0Outer.x, p0Outer.y + wallHeight, p0Outer.z,
        p1Inner.x, p1Inner.y + wallHeight, p1Inner.z,
        p1Outer.x, p1Outer.y + wallHeight, p1Outer.z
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

  // Catchfence Stanchion Posts + Translucent Wire Fence Band (on Street Circuits & Pit/Main Straight)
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
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
    for (const side of [-1, 1] as const) {
      if (postIdx >= maxPosts) break;
      const pitExtra = getPitBarrierExtra(sp, side);
      const pPos = sp.point
        .clone()
        .addScaledVector(sp.right, side * (wallDist + pitExtra + 0.18));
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
      const s1 = samples[(i + 1) % sampleCount];
      const includeWire =
        circuit.barrierStyle === 'street_wall' ||
        s0.inPitZone ||
        s0.t > 0.88 ||
        s0.t < 0.12;
      if (!includeWire) continue;

      const pitExtra0 = getPitBarrierExtra(s0, side);
      const pitExtra1 = getPitBarrierExtra(s1, side);
      const p0 = s0.point
        .clone()
        .addScaledVector(s0.right, side * (wallDist + pitExtra0 + 0.18));
      const p1 = s1.point
        .clone()
        .addScaledVector(s1.right, side * (wallDist + pitExtra1 + 0.18));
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
    new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.3 })
  );
  [-halfWidth - 1.5, halfWidth + 1.5].forEach((px) => {
    const pillar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.7, 7.2, 0.7)), gantrySteelMat);
    pillar.position.set(px, 3.6, 0);
    pillar.castShadow = true;
    gantryGroup.add(pillar);
  });

  const bannerBoard = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 3.8, 1.5, 0.45)),
    trackMat(new THREE.MeshStandardMaterial({ map: textures.pitGantry, roughness: 0.4 }))
  );
  bannerBoard.position.set(0, 6.4, 0);
  gantryGroup.add(bannerBoard);

  const startLights: THREE.Mesh[] = [];
  const lightGeo = trackGeo(new THREE.SphereGeometry(0.26, 12, 12));
  for (let i = 0; i < 5; i++) {
    const housing = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.8, 0.9, 0.5)),
      gantrySteelMat
    );
    housing.position.set((i - 2) * 1.25, 5.1, 0);
    gantryGroup.add(housing);

    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a0808,
        emissive: new THREE.Color(0xff0000),
        emissiveIntensity: 0,
        roughness: 0.25,
      })
    );
    const bulb = new THREE.Mesh(lightGeo, bulbMat);
    bulb.position.set((i - 2) * 1.25, 5.1, 0.28);
    gantryGroup.add(bulb);
    startLights.push(bulb);
  }
  group.add(gantryGroup);

  // 10. DRS Zone Boards
  const signPostGeo = trackGeo(new THREE.BoxGeometry(0.15, 2.2, 0.15));
  const boardGeo = trackGeo(new THREE.PlaneGeometry(1.8, 0.9));
  circuit.drsZones.forEach((zone) => {
    const idx = Math.floor(zone.startT * sampleCount) % sampleCount;
    const sp = samples[idx];
    const post = new THREE.Mesh(signPostGeo, gantrySteelMat);
    const boardPos = sp.point.clone().addScaledVector(sp.right, halfWidth + 2.5);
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
  const isNearTrack = (x: number, z: number, minDist: number) => {
    const minDistSq = minDist * minDist;
    const minPitSq = (minDist - halfWidth + 4.6) * (minDist - halfWidth + 4.6);
    for (let i = 0; i < sampleCount; i += 2) {
      const s = samples[i];
      const p = s.point;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < minDistSq) return true;
      if (s.inPitZone && Math.abs(s.pitOffset) > 0.5) {
        const px = p.x + s.right.x * s.pitOffset;
        const pz = p.z + s.right.z * s.pitOffset;
        const pdx = px - x;
        const pdz = pz - z;
        if (pdx * pdx + pdz * pdz < minPitSq) return true;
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
  const boardLateralDist = Math.max(halfWidth + 2.35, wallDist + 0.55);

  pitBoardSpecs.forEach((spec) => {
    const sIdx = (pitEntrySampleIndex - spec.offsetBack + sampleCount * 2) % sampleCount;
    const sp = samples[sIdx];
    const bPos = sp.point.clone().addScaledVector(sp.right, pitSide * boardLateralDist);
    if (isNearTrack(bPos.x, bPos.z, halfWidth + 1.55)) return;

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
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.28 })
  );
  const roofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.4 })
  );

  // Spectator InstancedMesh (up to 2,600 cheering fans across 9 grandstands)
  const specBodyGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.85, 0.42));
  const specHeadGeo = trackGeo(new THREE.SphereGeometry(0.2, 8, 8));
  const specBodyMat = trackMat(new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  const specHeadMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.75 }));
  const maxSpecs = 2600;
  const specBodies = new THREE.InstancedMesh(specBodyGeo, specBodyMat, maxSpecs);
  const specHeads = new THREE.InstancedMesh(specHeadGeo, specHeadMat, maxSpecs);
  let specIdx = 0;
  const specDummy = new THREE.Object3D();
  const specBaseData: Array<{
    x: number;
    y: number;
    z: number;
    rotY: number;
    scaleY: number;
    phase: number;
  }> = [];

  const specPalette = [
    new THREE.Color(0xe10600),
    new THREE.Color(0x06b6d4),
    new THREE.Color(0xfacc15),
    new THREE.Color(0xff8000),
    new THREE.Color(0xf8fafc),
    new THREE.Color(0x10b981),
    new THREE.Color(0x3b82f6),
  ];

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

  grandstandSpecs.forEach((gs) => {
    const sp = samples[Math.floor(gs.t * sampleCount) % sampleCount];
    // Anchor front edge strictly outside barriers and step all tiers outward away from track
    const dist = wallDist + 4.5;
    const pos = sp.point.clone().addScaledVector(sp.right, gs.side * dist);
    const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);

    // Check full grandstand footprint perimeter against ALL track & pit lane segments
    let encroachesTrack = false;
    const outerDepth = gs.side * (gs.tiers - 1) * 2.15;
    for (const zFrac of [-0.48, -0.24, 0, 0.24, 0.48]) {
      for (const localX of [0, outerDepth * 0.5, outerDepth]) {
        const testPt = new THREE.Vector3(localX, 0, zFrac * gs.length)
          .applyAxisAngle(worldUp, yaw)
          .add(pos);
        if (isNearTrack(testPt.x, testPt.z, wallDist + 1.8)) {
          encroachesTrack = true;
          break;
        }
      }
      if (encroachesTrack) break;
    }
    if (encroachesTrack) return;

    const standGroup = new THREE.Group();
    standGroup.position.copy(pos);
    standGroup.rotation.y = yaw;

    for (let tier = 0; tier < gs.tiers; tier++) {
      const step = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(2.2, 1.2 + tier * 1.05, gs.length)),
        standMat
      );
      const stepX = gs.side * (tier * 2.15);
      step.position.set(stepX, (1.2 + tier * 1.05) * 0.5, 0);
      step.castShadow = true;
      standGroup.add(step);

      // Dense packed spectators across every bleacher tier
      const cols = Math.floor(gs.length / 1.05);
      for (let c = 0; c < cols; c++) {
        if (specIdx >= maxSpecs || Math.random() < 0.07) continue;
        const localZ = -gs.length * 0.47 + c * 1.05 + (Math.random() - 0.5) * 0.22;
        const localY = 1.2 + tier * 1.05 + 0.45;
        const localPos = new THREE.Vector3(stepX, localY, localZ);
        localPos.applyAxisAngle(worldUp, yaw).add(pos);

        const scaleY = 0.92 + Math.random() * 0.2;
        const rotY = yaw + (gs.side > 0 ? -Math.PI / 2 : Math.PI / 2);
        const phase = Math.random() * Math.PI * 2;
        specBaseData.push({
          x: localPos.x,
          y: localPos.y,
          z: localPos.z,
          rotY,
          scaleY,
          phase,
        });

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

    // Overhanging Canopy Roof centered above the stepped tiers
    const roof = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(gs.tiers * 2.2 + 1.8, 0.35, gs.length + 1.5)),
      roofMat
    );
    roof.position.set(gs.side * ((gs.tiers - 1) * 1.075), 1.8 + gs.tiers * 1.05 + 1.4, 0);
    roof.rotation.z = gs.side * 0.12;
    standGroup.add(roof);

    group.add(standGroup);
  });

  specBodies.count = specIdx;
  specHeads.count = specIdx;
  specBodies.computeBoundingSphere();
  specHeads.computeBoundingSphere();
  specBodies.frustumCulled = false;
  specHeads.frustumCulled = false;
  if (specBodies.instanceColor) specBodies.instanceColor.needsUpdate = true;
  group.add(specBodies, specHeads);

  const updateSpectators = (timeSec: number, excitement: number) => {
    const bounceAmp = 0.07 + excitement * 0.22;
    const speed = 4.2 + excitement * 6.5;
    for (let i = 0; i < specIdx; i++) {
      const d = specBaseData[i];
      const jump = Math.max(0, Math.sin(timeSec * speed + d.phase)) * bounceAmp;
      specDummy.position.set(d.x, d.y + jump, d.z);
      specDummy.rotation.set(0, d.rotY, 0);
      specDummy.scale.set(1, d.scaleY, 1);
      specDummy.updateMatrix();
      specBodies.setMatrixAt(i, specDummy.matrix);

      specDummy.position.y = d.y + jump + 0.58;
      specDummy.scale.set(1, 1, 1);
      specDummy.updateMatrix();
      specHeads.setMatrixAt(i, specDummy.matrix);
    }
    specBodies.instanceMatrix.needsUpdate = true;
    specHeads.instanceMatrix.needsUpdate = true;
  };

  // 12. Instanced Trackside Scenery (City Towers / Pine Trees with strict bounding-radius clearance)
  const extraTextures: THREE.Texture[] = [];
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
              Math.random() > 0.25 ? '#fde68a' : Math.random() > 0.5 ? '#bae6fd' : '#f8fafc';
            fCtx.fillRect(col, row, 9, 7);
          } else {
            fCtx.fillStyle = '#1e293b';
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
            emissive: new THREE.Color(0xfef3c7),
            emissiveIntensity: 0.9,
            roughness: 0.48,
            metalness: 0.25,
          })
        : new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.72, metalness: 0.12 })
    );
    const count = 90;
    const buildings = new THREE.InstancedMesh(buildingGeo, buildingMat, count);
    const dummy = new THREE.Object3D();
    const bColor = new THREE.Color();
    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < 1800) {
      attempts++;
      const s = samples[Math.floor(Math.random() * sampleCount)];
      const side = Math.random() > 0.5 ? 1 : -1;
      const w = 10 + Math.random() * 14;
      const h = 14 + Math.random() * 34;
      const d = 10 + Math.random() * 14;
      const halfDiag = 0.5 * Math.hypot(w, d);

      const dist = wallDist + halfDiag + 10 + Math.random() * 55;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (isNearTrack(px, pz, wallDist + halfDiag + 5.5)) continue;

      dummy.position.set(px, h * 0.5 - 0.6, pz);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      buildings.setMatrixAt(placed, dummy.matrix);
      bColor.setHSL(0.58, 0.12, circuit.isNightRace ? 0.85 : 0.38 + Math.random() * 0.25);
      buildings.setColorAt(placed, bColor);
      placed++;
    }
    buildings.count = placed;
    buildings.computeBoundingSphere();
    group.add(buildings);

    // Night race floodlight gantries + illumination around Marina Bay
    if (circuit.isNightRace) {
      const poleMat = trackMat(
        new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.3 })
      );
      const lampPanelMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: new THREE.Color(0xe0f2fe),
          emissiveIntensity: 3.0,
          roughness: 0.15,
        })
      );
      const poleGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 11.5, 8));
      const panelGeo = trackGeo(new THREE.BoxGeometry(0.45, 1.35, 3.4));
      let lightPlaced = 0;

      for (let i = 0; i < sampleCount; i += 24) {
        const sp = samples[i];
        const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
        const side: -1 | 1 = i % 48 === 0 ? 1 : -1;
        const pitExtra = getPitBarrierExtra(sp, side);
        const fPos = sp.point.clone().addScaledVector(sp.right, side * (wallDist + pitExtra + 2.8));
        if (isNearTrack(fPos.x, fPos.z, wallDist + 1.2)) continue;

        const tower = new THREE.Group();
        tower.position.set(fPos.x, fPos.y, fPos.z);
        tower.rotation.y = yaw;

        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.y = 5.75;
        tower.add(pole);

        const panel = new THREE.Mesh(panelGeo, lampPanelMat);
        panel.position.set(-side * 0.6, 11.3, 0);
        panel.rotation.z = side * 0.38;
        tower.add(panel);
        group.add(tower);

        // Place 6 high-efficiency circuit floodlights evenly around the track
        if (lightPlaced < 6 && i % 120 === 0) {
          const flood = new THREE.PointLight(0xdbeafe, 85, 130, 1.35);
          flood.position.set(fPos.x, fPos.y + 11.0, fPos.z);
          group.add(flood);
          lightPlaced++;
        }
      }
    }
  } else {
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.4, 0.7, 4, 6));
    const canopyGeo = trackGeo(new THREE.ConeGeometry(3.8, 10, 7));
    const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x4b3621, roughness: 0.95 }));
    const canopyMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2d5a27, roughness: 0.88 }));

    const treeCount = 180;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
    const dummy = new THREE.Object3D();
    const tColor = new THREE.Color();
    let placed = 0;
    let attempts = 0;
    while (placed < treeCount && attempts < 2400) {
      attempts++;
      const s = samples[Math.floor(Math.random() * sampleCount)];
      const side = Math.random() > 0.5 ? 1 : -1;
      const scale = 0.75 + Math.random() * 0.85;
      const canopyR = 3.8 * scale;

      const dist = wallDist + canopyR + 8 + Math.random() * 110;
      const px = s.point.x + s.right.x * side * dist;
      const pz = s.point.z + s.right.z * side * dist;
      if (isNearTrack(px, pz, wallDist + canopyR + 5.0)) continue;

      dummy.position.set(px, 2 * scale - 0.6, pz);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(placed, dummy.matrix);

      dummy.position.set(px, 7.5 * scale - 0.6, pz);
      dummy.updateMatrix();
      canopies.setMatrixAt(placed, dummy.matrix);

      tColor.setHSL(0.28 + (Math.random() - 0.5) * 0.06, 0.42, 0.26 + Math.random() * 0.14);
      canopies.setColorAt(placed, tColor);
      placed++;
    }
    trunks.count = placed;
    canopies.count = placed;
    trunks.computeBoundingSphere();
    canopies.computeBoundingSphere();
    group.add(trunks, canopies);
  }

  // 13. Suzuka Crossover Bridge Support Piers (grounded to terrain, strictly clear of lower roads)
  if (circuit.id === 'suzuka') {
    const pierMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85, metalness: 0.15 })
    );
    const isNearLowTrack = (px: number, pz: number, overY: number) => {
      for (let j = 0; j < sampleCount; j += 2) {
        const sj = samples[j];
        if (overY - sj.point.y < 2.2) continue;
        const dx = sj.point.x - px;
        const dz = sj.point.z - pz;
        if (dx * dx + dz * dz < (wallDist + 1.5) * (wallDist + 1.5)) return true;
      }
      return false;
    };
    for (let i = 0; i < sampleCount; i += 6) {
      const sp = samples[i];
      if (sp.point.y < 4.5) continue;
      const pierH = sp.point.y + 0.2;
      const yaw = Math.atan2(-sp.tangent.x, -sp.tangent.z);
      for (const side of [-1, 1] as const) {
        const pPos = sp.point.clone().addScaledVector(sp.right, side * (halfWidth + 1.1));
        if (isNearLowTrack(pPos.x, pPos.z, sp.point.y)) continue;
        const pier = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.65, 0.85, pierH, 10)),
          pierMat
        );
        pier.position.set(pPos.x, -0.65 + pierH * 0.5, pPos.z);
        pier.castShadow = true;
        group.add(pier);
      }
      if (!isNearLowTrack(sp.point.x, sp.point.z, sp.point.y)) {
        const beam = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(circuit.trackWidth + 2.4, 0.55, 1.0)),
          pierMat
        );
        beam.position.set(sp.point.x, sp.point.y - 0.72, sp.point.z);
        beam.rotation.y = yaw;
        group.add(beam);
      }
    }
  }

  // 14. Expansive Ground Terrain extending out to horizon fog (kept cleanly below low road points)
  const terrainMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(5500, 5500)),
    trackMat(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(circuit.groundColor),
        roughness: 0.96,
        metalness: 0.02,
      })
    )
  );
  terrainMesh.rotation.x = -Math.PI / 2;
  terrainMesh.position.y = -0.65;
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  if (circuit.id === 'monaco') {
    const waterMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(2400, 2400)),
      trackMat(
        new THREE.MeshPhysicalMaterial({
          color: 0x0b4f6c,
          roughness: 0.16,
          metalness: 0.1,
          clearcoat: 0.9,
        })
      )
    );
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(600, -0.5, 700);
    group.add(waterMesh);
  }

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

  const _deltaVec = new THREE.Vector3();

  const findClosestSample = (x: number, y: number, z: number, hintIdx?: number) => {
    let bestIdx = 0;
    let bestScore = Infinity;

    if (hintIdx !== undefined) {
      const windowRadius = 42;
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (hintIdx + offset + sampleCount) % sampleCount;
        const p = samples[idx].point;
        const dx = x - p.x;
        const dy = y - p.y;
        const dz = z - p.z;
        const score = dx * dx + dz * dz + dy * dy * 4.0;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = idx;
        }
      }
      if (bestScore > 2500) {
        bestScore = Infinity;
        for (let i = 0; i < sampleCount; i++) {
          const p = samples[i].point;
          const dx = x - p.x;
          const dy = y - p.y;
          const dz = z - p.z;
          const score = dx * dx + dz * dz + dy * dy * 4.0;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < sampleCount; i++) {
        const p = samples[i].point;
        const dx = x - p.x;
        const dy = y - p.y;
        const dz = z - p.z;
        const score = dx * dx + dz * dz + dy * dy * 4.0;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }

    const sample = samples[bestIdx];
    _deltaVec.set(x - sample.point.x, 0, z - sample.point.z);
    const lateralOffset = _deltaVec.dot(sample.right);
    return { sample, lateralOffset, distSq: bestScore };
  };

  const getPitLaneCenter = (sample: TrackSample, target: THREE.Vector3) => {
    return target.copy(sample.point).addScaledVector(sample.right, sample.pitOffset);
  };

  return {
    group,
    curve,
    samples,
    totalLength,
    halfWidth,
    wallDist,
    asphaltMaterial,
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
    updateSpectators,
    dispose: () => {
      asphaltTex.dispose();
      signTextures.forEach((t) => t.dispose());
      extraTextures.forEach((t) => t.dispose());
      Object.values(pitBoxes).forEach((b) => b.crew.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
