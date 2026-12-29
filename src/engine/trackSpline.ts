import * as THREE from 'three';
import type { CircuitDefinition, CircuitPoint } from '../types/game.ts';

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
  gravelLeft: boolean;
  gravelRight: boolean;
  inPitZone: boolean;
  pitOffset: number;
  halfWidth: number;
  wallDist: number;
  wallDistLeft: number;
  wallDistRight: number;
  bankAngle: number;
}

export interface CornerZone {
  id: number;
  entryIdx: number;
  apexIdx: number;
  exitIdx: number;
  turnDir: 1 | -1; // +1 = right turn, -1 = left turn
  peakCurvature: number;
  totalAngle: number;
  straightRunMeters: number;
  isHeavyBraking: boolean;
}

// Shared Real F1 two-zone pit-lane layout constants (relative to fast lane centerline = sample.pitOffset)
export const PIT_FAST_LANE_HALF_WIDTH = 3.0;
export const PIT_DIVIDER_OFFSET = 3.0;
export const PIT_BAY_OFFSET = 6.2;
export const PIT_APRON_OUTER = 9.4;
export const PIT_GARAGE_OFFSET = 13.6;
export const PIT_BARRIER_EXTRA = 10.2;

export interface TrackSplineData {
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
  corners: CornerZone[];
  totalLength: number;
  halfWidth: number;
  wallDist: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  findClosestSample: (
    x: number,
    y: number,
    z: number,
    hintIdx?: number
  ) => {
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
}

export function isTInWrappedRange(t: number, startT: number, endT: number): boolean {
  if (startT <= endT) {
    return t >= startT && t <= endT;
  }
  return t >= startT || t <= endT;
}

export function wrappedProgress(t: number, startT: number, endT: number): number {
  const span = startT <= endT ? endT - startT : 1 - startT + endT;
  const dist = startT <= endT ? t - startT : t >= startT ? t - startT : 1 - startT + t;
  return THREE.MathUtils.clamp(dist / Math.max(0.0001, span), 0, 1);
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Pure 2D/3D centripetal Catmull-Rom sampler for crisp, untangled SVG track maps
 * that match the 3D road centerline 1-to-1.
 */
export function sampleSmoothCircuit2D(
  points: CircuitPoint[],
  sampleCount = 220
): Array<{ x: number; z: number }> {
  if (points.length < 3) {
    return points.map((p) => ({ x: p.x, z: p.z }));
  }
  const vecs = points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  const curve = new THREE.CatmullRomCurve3(vecs, true, 'centripetal');
  const spaced = curve.getSpacedPoints(sampleCount);
  // Omit duplicate closing vertex since SVG closes with Z
  return spaced.slice(0, sampleCount).map((v) => ({ x: v.x, z: v.z }));
}

export function detectTrackCorners(
  samples: TrackSample[],
  totalLength: number
): CornerZone[] {
  const n = samples.length;
  if (n < 16) return [];

  const stepMeters = totalLength / n;
  // Lightly smooth signedCurvature so tiny discretization jitter doesn't split corners
  const smoothCurv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    smoothCurv[i] =
      (samples[(i - 2 + n) % n].signedCurvature +
        2 * samples[(i - 1 + n) % n].signedCurvature +
        3 * samples[i].signedCurvature +
        2 * samples[(i + 1) % n].signedCurvature +
        samples[(i + 2) % n].signedCurvature) /
      9;
  }

  // Start scanning from a straightest index so we never split an active corner at i = 0
  let startAnchor = 0;
  let minAbs = Infinity;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(smoothCurv[i]);
    if (a < minAbs) {
      minAbs = a;
      startAnchor = i;
    }
  }

  const ENTER_THRESH = 0.032;
  const EXIT_THRESH = 0.022;
  const rawZones: Array<{
    entryIdx: number;
    apexIdx: number;
    exitIdx: number;
    turnDir: 1 | -1;
    peakCurvature: number;
    totalAngle: number;
  }> = [];

  let inCorner = false;
  let curDir: 1 | -1 = 1;
  let entryOffset = 0;
  let apexIdx = startAnchor;
  let peakCurv = 0;
  let angleSum = 0;

  for (let off = 0; off <= n; off++) {
    const idx = (startAnchor + off) % n;
    const sc = smoothCurv[idx];
    const absC = Math.abs(sc);
    const dir: 1 | -1 = sc >= 0 ? 1 : -1;

    if (!inCorner) {
      if (absC >= ENTER_THRESH) {
        inCorner = true;
        curDir = dir;
        entryOffset = off;
        apexIdx = idx;
        peakCurv = absC;
        angleSum = absC * 0.2;
      }
    } else {
      const flippedSign = absC >= ENTER_THRESH && dir !== curDir;
      const exited = absC < EXIT_THRESH;
      if (flippedSign || exited || off === n) {
        const spanSamples = Math.max(1, off - entryOffset);
        if (peakCurv >= 0.042 && spanSamples >= 3) {
          rawZones.push({
            entryIdx: (startAnchor + entryOffset) % n,
            apexIdx,
            exitIdx: (startAnchor + off - 1 + n) % n,
            turnDir: curDir,
            peakCurvature: peakCurv,
            totalAngle: angleSum,
          });
        }
        inCorner = false;
        if (flippedSign && off < n) {
          inCorner = true;
          curDir = dir;
          entryOffset = off;
          apexIdx = idx;
          peakCurv = absC;
          angleSum = absC * 0.2;
        }
      } else {
        if (absC > peakCurv) {
          peakCurv = absC;
          apexIdx = idx;
        }
        angleSum += absC * 0.2;
      }
    }
  }

  // Merge neighboring same-direction double-apex curves separated by < 18m
  const merged: typeof rawZones = [];
  for (const z of rawZones) {
    const prev = merged[merged.length - 1];
    if (prev && prev.turnDir === z.turnDir) {
      const gapSamples = (z.entryIdx - prev.exitIdx + n) % n;
      if (gapSamples * stepMeters < 18) {
        prev.exitIdx = z.exitIdx;
        if (z.peakCurvature > prev.peakCurvature) {
          prev.peakCurvature = z.peakCurvature;
          prev.apexIdx = z.apexIdx;
        }
        prev.totalAngle += z.totalAngle;
        continue;
      }
    }
    merged.push({ ...z });
  }

  // Measure preceding relatively straight approach distance before each corner entry
  return merged.map((z, idx) => {
    let straightSamples = 0;
    for (let back = 1; back <= 220; back++) {
      const bIdx = (z.entryIdx - back + n) % n;
      // Allow mild flat-out sweeping kinks (< 0.068) to count as part of approach speed build
      if (Math.abs(smoothCurv[bIdx]) >= 0.068) break;
      straightSamples++;
    }
    const straightRunMeters = straightSamples * stepMeters;
    const isHeavyBraking =
      (straightRunMeters >= 68 && z.peakCurvature >= 0.048) ||
      (straightRunMeters >= 45 && z.peakCurvature >= 0.072);

    return {
      id: idx + 1,
      entryIdx: z.entryIdx,
      apexIdx: z.apexIdx,
      exitIdx: z.exitIdx,
      turnDir: z.turnDir,
      peakCurvature: z.peakCurvature,
      totalAngle: z.totalAngle,
      straightRunMeters,
      isHeavyBraking,
    };
  });
}

export function buildTrackSpline(circuit: CircuitDefinition): TrackSplineData {
  const controlVecs = circuit.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  // Centripetal Catmull-Rom mathematically prevents self-loops & cusps on tight hairpins/chicanes
  const curve = new THREE.CatmullRomCurve3(controlVecs, true, 'centripetal');
  const totalLength = curve.getLength();
  const sampleCount = 720;
  const spacedPoints = curve.getSpacedPoints(sampleCount);

  const worldUp = new THREE.Vector3(0, 1, 0);
  const samples: TrackSample[] = [];
  const halfWidth = circuit.trackWidth * 0.5;
  const wallDist = circuit.barrierStyle === 'street_wall' ? halfWidth + 1.85 : halfWidth + 4.65;
  const ctrlCount = circuit.points.length;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const tParam = curve.getUtoTmapping(t, 0);
    const segFloat = ((tParam % 1) + 1) % 1 * ctrlCount;
    const segIdx = Math.floor(segFloat) % ctrlCount;
    const segFrac = segFloat - Math.floor(segFloat);

    const pt0 = circuit.points[(segIdx - 1 + ctrlCount) % ctrlCount];
    const pt1 = circuit.points[segIdx];
    const pt2 = circuit.points[(segIdx + 1) % ctrlCount];
    const pt3 = circuit.points[(segIdx + 2) % ctrlCount];

    const interpWidth = catmullRom1D(
      pt0.width ?? circuit.trackWidth,
      pt1.width ?? circuit.trackWidth,
      pt2.width ?? circuit.trackWidth,
      pt3.width ?? circuit.trackWidth,
      segFrac
    );
    const localHalfWidth = THREE.MathUtils.clamp(interpWidth, 8.6, 22.0) * 0.5;
    const localWallDist =
      circuit.barrierStyle === 'street_wall' ? localHalfWidth + 1.85 : localHalfWidth + 4.65;

    const interpBankDeg = THREE.MathUtils.clamp(
      catmullRom1D(pt0.banking ?? 0, pt1.banking ?? 0, pt2.banking ?? 0, pt3.banking ?? 0, segFrac),
      -16,
      16
    );
    const bankAngle = THREE.MathUtils.degToRad(interpBankDeg);

    const p = spacedPoints[i];
    const prev = spacedPoints[(i - 2 + sampleCount) % sampleCount];
    const next = spacedPoints[(i + 2) % sampleCount];

    const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
    const flatRight = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
    const baseNormal = new THREE.Vector3().crossVectors(flatRight, tangent).normalize();
    const right =
      Math.abs(bankAngle) > 1e-4
        ? new THREE.Vector3()
            .copy(flatRight)
            .multiplyScalar(Math.cos(bankAngle))
            .addScaledVector(baseNormal, Math.sin(bankAngle))
            .normalize()
        : flatRight;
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
    const turnDot = tNextH.x * flatRight.x + tNextH.y * flatRight.z;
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
      const enterEase = THREE.MathUtils.smoothstep(pProg, 0, 0.28);
      const exitEase = 1 - THREE.MathUtils.smoothstep(pProg, 0.72, 1.0);
      const ramp = enterEase * exitEase;
      pitOffset = circuit.pitLaneRange.side * (localHalfWidth + 10.6) * ramp;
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
      gravelLeft: false,
      gravelRight: false,
      inPitZone,
      pitOffset,
      halfWidth: localHalfWidth,
      wallDist: localWallDist,
      wallDistLeft: localWallDist,
      wallDistRight: localWallDist,
      bankAngle,
    });
  }

  // Detect all corners & auto-augment crisp FIA apex/exit curbs (without overwriting pit lane apron)
  const corners = detectTrackCorners(samples, totalLength);
  for (const c of corners) {
    const span = (c.exitIdx - c.entryIdx + sampleCount) % sampleCount;
    // Inside apex curb spans full turn + small lead-in/lead-out
    for (let k = -3; k <= span + 3; k++) {
      const sp = samples[(c.entryIdx + k + sampleCount) % sampleCount];
      if (c.turnDir > 0) {
        if (!(sp.inPitZone && sp.pitOffset > 0.4)) sp.hasRightCurb = true;
      } else {
        if (!(sp.inPitZone && sp.pitOffset < -0.4)) sp.hasLeftCurb = true;
      }
    }
    // Outside exit curb on medium/tight turns gives clear corner exit reference
    if (c.peakCurvature >= 0.05) {
      const apexSpan = (c.apexIdx - c.entryIdx + sampleCount) % sampleCount;
      for (let k = apexSpan; k <= span + 6; k++) {
        const sp = samples[(c.entryIdx + k + sampleCount) % sampleCount];
        if (c.turnDir > 0) {
          if (!(sp.inPitZone && sp.pitOffset < -0.4)) sp.hasLeftCurb = true;
        } else {
          if (!(sp.inPitZone && sp.pitOffset > 0.4)) sp.hasRightCurb = true;
        }
      }
    }
    // Outside gravel traps on medium/heavy braking corners (skip pit-lane side so bays stay clear)
    if (c.peakCurvature >= 0.044 || c.isHeavyBraking) {
      const apexSpan = (c.apexIdx - c.entryIdx + sampleCount) % sampleCount;
      const startK = Math.max(-2, Math.floor(apexSpan * 0.2));
      const endK = span + (c.isHeavyBraking ? 18 : 12);
      const outsideIsLeft = c.turnDir > 0;
      for (let k = startK; k <= endK; k++) {
        const sp = samples[(c.entryIdx + k + sampleCount) % sampleCount];
        if (outsideIsLeft) {
          if (!(sp.inPitZone && sp.pitOffset < -0.3)) sp.gravelLeft = true;
        } else {
          if (!(sp.inPitZone && sp.pitOffset > 0.3)) sp.gravelRight = true;
        }
      }
      // On non-city steep/tight hairpins, also carve a wide curved infield gravel pocket inside the apex
      if (circuit.barrierStyle !== 'street_wall' && c.peakCurvature >= 0.082) {
        const inStart = Math.max(0, Math.floor(apexSpan * 0.15));
        const inEnd = Math.min(span + 2, apexSpan + Math.max(6, Math.floor((span - apexSpan) * 0.9)));
        for (let k = inStart; k <= inEnd; k++) {
          const sp = samples[(c.entryIdx + k + sampleCount) % sampleCount];
          if (outsideIsLeft) {
            if (!(sp.inPitZone && sp.pitOffset > 0.3)) sp.gravelRight = true;
          } else {
            if (!(sp.inPitZone && sp.pitOffset < -0.3)) sp.gravelLeft = true;
          }
        }
      }
    }
  }

  // Expand per-side gravel traps & outer fence line around steep corners on non-city circuits
  // (smoothly tapered + mathematically clamped against all non-adjacent track segments)
  if (circuit.barrierStyle !== 'street_wall') {
    const extraLeft = new Float32Array(sampleCount);
    const extraRight = new Float32Array(sampleCount);

    for (const c of corners) {
      if (c.peakCurvature < 0.044 && !c.isHeavyBraking) continue;
      const span = (c.exitIdx - c.entryIdx + sampleCount) % sampleCount;
      const apexSpan = (c.apexIdx - c.entryIdx + sampleCount) % sampleCount;
      const outsideIsLeft = c.turnDir > 0;
      const startK = Math.max(-4, Math.floor(apexSpan * 0.1));
      const endK = span + (c.isHeavyBraking ? 20 : 14);
      const totalK = Math.max(1, endK - startK);
      const outerBoost = THREE.MathUtils.clamp(
        7.5 + c.peakCurvature * 95 + (c.isHeavyBraking ? 6.5 : 0),
        8.5,
        22.0
      );

      for (let k = startK; k <= endK; k++) {
        const idx = (c.entryIdx + k + sampleCount) % sampleCount;
        const sp = samples[idx];
        const u = (k - startK) / totalK;
        const bell = Math.pow(Math.sin(Math.PI * THREE.MathUtils.clamp(u, 0, 1)), 0.78);
        const addW = outerBoost * bell;
        if (outsideIsLeft) {
          if (!(sp.inPitZone && sp.pitOffset < -0.25)) {
            extraLeft[idx] = Math.max(extraLeft[idx], addW);
          }
        } else {
          if (!(sp.inPitZone && sp.pitOffset > 0.25)) {
            extraRight[idx] = Math.max(extraRight[idx], addW);
          }
        }
      }

      if (c.peakCurvature >= 0.082) {
        const inStart = Math.max(-2, Math.floor(apexSpan * 0.1));
        const inEnd = Math.min(span + 4, apexSpan + Math.max(8, Math.floor((span - apexSpan) * 0.95)));
        const inTotal = Math.max(1, inEnd - inStart);
        const innerBoost = THREE.MathUtils.clamp(4.0 + c.peakCurvature * 40, 4.5, 11.5);
        for (let k = inStart; k <= inEnd; k++) {
          const idx = (c.entryIdx + k + sampleCount) % sampleCount;
          const sp = samples[idx];
          const u = (k - inStart) / inTotal;
          const bell = Math.pow(Math.sin(Math.PI * THREE.MathUtils.clamp(u, 0, 1)), 0.82);
          const addW = innerBoost * bell;
          if (outsideIsLeft) {
            if (!(sp.inPitZone && sp.pitOffset > 0.25)) {
              extraRight[idx] = Math.max(extraRight[idx], addW);
            }
          } else {
            if (!(sp.inPitZone && sp.pitOffset < -0.25)) {
              extraLeft[idx] = Math.max(extraLeft[idx], addW);
            }
          }
        }
      }
    }

    // 3 smooth neighbor passes so gravel trap edges & fences sweep organically
    const smoothBuf = new Float32Array(sampleCount);
    const smoothArray = (arr: Float32Array) => {
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < sampleCount; i++) {
          const p2 = arr[(i - 2 + sampleCount) % sampleCount];
          const p1 = arr[(i - 1 + sampleCount) % sampleCount];
          const c0 = arr[i];
          const n1 = arr[(i + 1) % sampleCount];
          const n2 = arr[(i + 2) % sampleCount];
          smoothBuf[i] = (p2 + 2 * p1 + 3 * c0 + 2 * n1 + n2) / 9;
        }
        arr.set(smoothBuf);
      }
    };
    smoothArray(extraLeft);
    smoothArray(extraRight);

    // Clamp every expanded sample strictly clear of all non-adjacent track segments so gravel/fences never overlap
    const clampSideExtra = (idx: number, side: -1 | 1, rawExtra: number): number => {
      if (rawExtra <= 0.1) return 0;
      const s = samples[idx];
      if (s.inPitZone && Math.sign(s.pitOffset) === side && Math.abs(s.pitOffset) > 0.2) return 0;
      const baseD = s.wallDist;
      const maxSteps = Math.ceil(rawExtra / 1.5);
      let allowed = rawExtra;
      for (let step = maxSteps; step >= 1; step--) {
        const testExtra = Math.min(rawExtra, step * 1.5);
        const px = s.point.x + s.right.x * side * (baseD + testExtra);
        const pz = s.point.z + s.right.z * side * (baseD + testExtra);
        let clear = true;
        for (let j = 0; j < sampleCount; j++) {
          const wd = Math.min(Math.abs(j - idx), sampleCount - Math.abs(j - idx));
          if (wd <= 36) continue;
          const sj = samples[j];
          const minGap = sj.halfWidth + 5.8 + (sj.inPitZone ? Math.abs(sj.pitOffset) + 4.5 : 0);
          const dx = sj.point.x - px;
          const dz = sj.point.z - pz;
          if (dx * dx + dz * dz < minGap * minGap) {
            clear = false;
            break;
          }
        }
        if (clear) {
          allowed = testExtra;
          break;
        }
        allowed = 0;
      }
      return allowed;
    };

    for (let i = 0; i < sampleCount; i++) {
      extraLeft[i] = clampSideExtra(i, -1, extraLeft[i]);
      extraRight[i] = clampSideExtra(i, 1, extraRight[i]);
    }
    smoothArray(extraLeft);
    smoothArray(extraRight);

    for (let i = 0; i < sampleCount; i++) {
      const s = samples[i];
      // Prevent pit sides from bulging back out after smoothing
      const eL = s.inPitZone && s.pitOffset < -0.25 ? 0 : Math.max(0, extraLeft[i]);
      const eR = s.inPitZone && s.pitOffset > 0.25 ? 0 : Math.max(0, extraRight[i]);
      s.wallDistLeft = s.wallDist + eL;
      s.wallDistRight = s.wallDist + eR;
      s.wallDist = Math.max(s.wallDistLeft, s.wallDistRight);
    }
  }

  // Precompute smoothed outside -> apex -> outside racing line offset scaled by per-sample track width
  let rawLine = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const sCur = samples[i];
    const localMaxOffset = Math.max(1.1, sCur.halfWidth - 1.55);
    const absCur = Math.abs(sCur.signedCurvature);
    let target = 0;

    if (absCur > 0.028) {
      const apexWeight = THREE.MathUtils.clamp((absCur - 0.025) / 0.11, 0, 1);
      target = Math.sign(sCur.signedCurvature) * localMaxOffset * apexWeight;
    } else {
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
        target = -aheadSign * localMaxOffset * entryWeight;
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
          target = -behindSign * localMaxOffset * exitWeight;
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
    const localMaxOffset = Math.max(1.1, samples[i].halfWidth - 1.55);
    samples[i].racingLineOffset = THREE.MathUtils.clamp(
      rawLine[i],
      -localMaxOffset,
      localMaxOffset
    );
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
    _deltaVec.set(x - sample.point.x, y - sample.point.y, z - sample.point.z);
    const lateralOffset = _deltaVec.dot(sample.right);
    const longOffset = _deltaVec.x * sample.tangent.x + _deltaVec.z * sample.tangent.z;
    const neighborIdx =
      longOffset >= 0
        ? (bestIdx + 1) % sampleCount
        : (bestIdx - 1 + sampleCount) % sampleCount;
    const neighbor = samples[neighborIdx];
    const segDx = neighbor.point.x - sample.point.x;
    const segDz = neighbor.point.z - sample.point.z;
    const segHorizLen = Math.hypot(segDx, segDz);
    const alpha =
      segHorizLen > 0.05
        ? THREE.MathUtils.clamp(Math.abs(longOffset) / segHorizLen, 0, 1)
        : 0;
    const centerY = THREE.MathUtils.lerp(sample.point.y, neighbor.point.y, alpha);
    const rightY = THREE.MathUtils.lerp(sample.right.y, neighbor.right.y, alpha);
    const tangentY = THREE.MathUtils.lerp(sample.tangent.y, neighbor.tangent.y, alpha);
    return { sample, lateralOffset, distSq: bestScore, centerY, rightY, tangentY };
  };

  const getPitLaneCenter = (sample: TrackSample, target: THREE.Vector3) => {
    return target.copy(sample.point).addScaledVector(sample.right, sample.pitOffset);
  };

  const getPitLanePoint = (
    sample: TrackSample,
    lateralFromFastLane: number,
    target: THREE.Vector3
  ) => {
    return target
      .copy(sample.point)
      .addScaledVector(sample.right, sample.pitOffset + lateralFromFastLane);
  };

  return {
    curve,
    samples,
    corners,
    totalLength,
    halfWidth,
    wallDist,
    bounds: { minX, maxX, minZ, maxZ },
    findClosestSample,
    getPitLaneCenter,
    getPitLanePoint,
  };
}
