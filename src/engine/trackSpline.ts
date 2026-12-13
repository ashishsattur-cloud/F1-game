import * as THREE from 'three';
import type { CircuitDefinition } from '../types/game.ts';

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

export interface TrackSplineData {
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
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
  };
  getPitLaneCenter: (sample: TrackSample, target: THREE.Vector3) => THREE.Vector3;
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

export function buildTrackSpline(circuit: CircuitDefinition): TrackSplineData {
  const controlVecs = circuit.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  const curve = new THREE.CatmullRomCurve3(controlVecs, true, 'catmullrom', 0.45);
  const totalLength = curve.getLength();
  const sampleCount = 720;
  const spacedPoints = curve.getSpacedPoints(sampleCount);

  const worldUp = new THREE.Vector3(0, 1, 0);
  const samples: TrackSample[] = [];
  const halfWidth = circuit.trackWidth * 0.5;
  const wallDist = circuit.barrierStyle === 'street_wall' ? halfWidth + 1.85 : halfWidth + 4.65;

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

  // Precompute smoothed outside -> apex -> outside racing line offset
  const maxLineOffset = Math.max(1.2, halfWidth - 1.55);
  let rawLine = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const sCur = samples[i];
    const absCur = Math.abs(sCur.signedCurvature);
    let target = 0;

    if (absCur > 0.028) {
      const apexWeight = THREE.MathUtils.clamp((absCur - 0.025) / 0.11, 0, 1);
      target = Math.sign(sCur.signedCurvature) * maxLineOffset * apexWeight;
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
    curve,
    samples,
    totalLength,
    halfWidth,
    wallDist,
    bounds: { minX, maxX, minZ, maxZ },
    findClosestSample,
    getPitLaneCenter,
  };
}
