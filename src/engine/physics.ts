import * as THREE from 'three';
import type {
  AssistSettings,
  DamageState,
  TeamSpecs,
  TireCompound,
  TireState,
} from '../types/game.ts';
import { TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits.ts';
import type { DerivedSetupPhysics } from '../data/teamAdminPresets.ts';
import { PIT_BARRIER_EXTRA, PIT_BAY_OFFSET, type TrackSplineData } from './trackSpline.ts';

export const GEAR_RATIOS = [3.25, 2.48, 1.96, 1.59, 1.32, 1.12, 0.97, 0.85]; // Gears 1..8
export const MAX_RPM = 12600;
export const IDLE_RPM = 4000;

export interface CarDynamicState {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  heading: number; // radians, 0 = -Z forward
  angularVel: number;
  massKg: number;
  gear: number; // -1..8
  rpm: number;
  shiftCooldown: number;
  steerAngle: number;
  ersBattery: number;
  ersActive: boolean;
  drsActive: boolean;
  drsAvailable: boolean;
  tires: TireState;
  damage: DamageState;
  wheelSpinAccum: number;
  suspensionPitch: number;
  suspensionRoll: number;
  roadPitch: number;
  roadRoll: number;
  gForceLat: number;
  gForceLong: number;
  lastSampleIdx: number;
  inPitLane: boolean;
  pitLimiter: boolean;
  onCurb: boolean;
  offTrack: boolean;
  inGravel: boolean;
  retired: boolean;
  dnfReason: string | null;
  severeImpactCount: number;
  impactCooldown: number;
  brakeHeat: number;
  frontLockupFactor: number;
  rearSlipFactor: number;
}

export interface PhysicsInputs {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  shiftUp: boolean;
  shiftDown: boolean;
  drsToggle: boolean;
  ersHold: boolean;
  slipstream?: number; // 0..1 aerodynamic tow strength
  usingGamepadSteer?: boolean;
  usingKeyboardInput?: boolean;
}

export interface PhysicsStepEvents {
  gearChanged: boolean;
  upshifted: boolean;
  wallImpactSpeed: number;
  impactWorldPos: THREE.Vector3 | null;
  bottomingSparks: boolean;
  lateralSlipRatio: number;
  retiredNow: boolean;
  frontLockup: boolean;
  frontLockupFactor: number;
  wheelspinSlip: boolean;
  puddleDepth: number; // 0..1 visible standing-water depth under wheels
  puddleSide: number; // -1 (left wetter) .. +1 (right wetter)
}

function fractJs(x: number): number {
  return x - Math.floor(x);
}

function apHashJs(px: number, pz: number): number {
  let x = fractJs(px * 127.1);
  let z = fractJs(pz * 311.7);
  const d = x * (x + 34.5) + z * (z + 34.5);
  x += d;
  z += d;
  return fractJs(x * z);
}

function apNoiseJs(px: number, pz: number): number {
  const ix = Math.floor(px);
  const iz = Math.floor(pz);
  let fx = px - ix;
  let fz = pz - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = apHashJs(ix, iz);
  const b = apHashJs(ix + 1, iz);
  const c = apHashJs(ix, iz + 1);
  const d = apHashJs(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

function smoothstepJs(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Shared deterministic puddle depth [0..1] matching the asphalt puddle shader 1:1.
 * Used identically on client and server physics without importing WebGL shaders.
 */
export function samplePuddleDepth(worldX: number, worldZ: number, trackWetness: number): number {
  if (trackWetness < 0.08) return 0;
  const wet = Math.max(0, Math.min(1, trackWetness));
  const macro =
    apNoiseJs(worldX * 0.055, worldZ * 0.055) * 0.65 +
    apNoiseJs(worldX * 0.14 + 5.2, worldZ * 0.14 + 1.7) * 0.35;
  const thresh = 0.88 - 0.56 * wet;
  return smoothstepJs(thresh, thresh + 0.18, macro) * smoothstepJs(0.08, 0.28, wet);
}

export interface UpgradeMultipliers {
  aero: number;
  power: number;
  chassis: number;
  tireWear: number;
}

export interface TireWeatherGripMetrics {
  baseCompoundGrip: number;
  aquaplaneFactor: number;
  aquaplaneGripMult: number;
  stormInterGripMult: number;
  wearPenalty: number;
  tempPenalty: number;
  overheatDeg: number;
  isAquaplaning: boolean;
  isOverheating: boolean;
  effectiveCompoundGrip: number;
}

export function computeTireWeatherGripMetrics(
  compound: TireCompound,
  wear: number,
  temp: number,
  trackWetness: number,
  speedKmh: number
): TireWeatherGripMetrics {
  const tireSpec = TIRE_COMPOUND_SPECS[compound];
  const isSlick = compound === 'soft' || compound === 'medium' || compound === 'hard';
  const isInter = compound === 'inter';

  const baseCompoundGrip = THREE.MathUtils.lerp(tireSpec.dryGrip, tireSpec.wetGrip, trackWetness);

  // Standing-water hydroplaning for slicks above 105 km/h on wet asphalt (>= 22% wetness)
  const standingWater = isSlick
    ? THREE.MathUtils.clamp((trackWetness - 0.22) / 0.78, 0, 1)
    : 0;
  const hydroplaneSpeed = THREE.MathUtils.clamp((speedKmh - 105) / 145, 0, 1);
  const aquaplaneFactor = standingWater * (0.28 + 0.72 * hydroplaneSpeed);
  const aquaplaneGripMult = 1 - aquaplaneFactor * 0.44;
  const isAquaplaning = isSlick && trackWetness >= 0.28 && speedKmh >= 105;

  // Intermediates lose efficiency in deep standing water during heavy storms (> 75% wetness)
  const stormOverflow = isInter
    ? THREE.MathUtils.clamp((trackWetness - 0.75) / 0.25, 0, 1)
    : 0;
  const stormInterGripMult = 1 - stormOverflow * 0.16;

  // Wear penalty (gradual until 72%, sharp cliff afterwards)
  const wearPenalty =
    wear < 72
      ? 1 - (wear / 100) * 0.15
      : Math.max(0.45, 0.89 - ((wear - 72) / 28) * 0.38);

  // Strong warm-rubber grip curve: cold bites poorly (0.80), sweet spot delivers +6% peak grip (1.06), overheating blisters
  const opt = tireSpec.optimalTemp;
  const coldDeg = Math.max(0, opt - 6 - temp);
  const overheatDeg = Math.max(0, temp - (opt + 9));
  let tempPenalty = 1.0;
  if (temp < opt - 6) {
    tempPenalty = THREE.MathUtils.clamp(1.0 - coldDeg * 0.01, 0.8, 1.0);
  } else if (temp <= opt + 9) {
    const windowPos = (temp - (opt - 6)) / 15; // 0..1 across optimal sweet spot
    tempPenalty = 1.0 + Math.sin(windowPos * Math.PI) * 0.06;
  } else {
    tempPenalty = THREE.MathUtils.clamp(1.0 - overheatDeg * 0.0085, 0.62, 1.0);
  }
  const isOverheating = overheatDeg >= 8;

  return {
    baseCompoundGrip,
    aquaplaneFactor,
    aquaplaneGripMult,
    stormInterGripMult,
    wearPenalty,
    tempPenalty,
    overheatDeg,
    isAquaplaning,
    isOverheating,
    effectiveCompoundGrip: baseCompoundGrip * aquaplaneGripMult * stormInterGripMult,
  };
}

export function createInitialCarState(
  id: string,
  pos: THREE.Vector3,
  heading: number,
  compound: TireCompound,
  sampleIdx: number,
  massKg = 798
): CarDynamicState {
  return {
    id,
    position: pos.clone(),
    velocity: new THREE.Vector3(),
    heading,
    angularVel: 0,
    massKg,
    gear: 1,
    rpm: IDLE_RPM,
    shiftCooldown: 0,
    steerAngle: 0,
    ersBattery: 100,
    ersActive: false,
    drsActive: false,
    drsAvailable: false,
    tires: {
      compound,
      wear: 0,
      temp: TIRE_COMPOUND_SPECS[compound].optimalTemp - 22,
    },
    damage: {
      frontWingLeft: 100,
      frontWingRight: 100,
      rearWing: 100,
      floor: 100,
      suspension: 100,
      powerUnit: 100,
    },
    wheelSpinAccum: 0,
    suspensionPitch: 0,
    suspensionRoll: 0,
    roadPitch: 0,
    roadRoll: 0,
    gForceLat: 0,
    gForceLong: 0,
    lastSampleIdx: sampleIdx,
    inPitLane: false,
    pitLimiter: false,
    onCurb: false,
    offTrack: false,
    inGravel: false,
    retired: false,
    dnfReason: null,
    severeImpactCount: 0,
    impactCooldown: 0,
    brakeHeat: 0,
    frontLockupFactor: 0,
    rearSlipFactor: 0,
  };
}

export function applyCollisionDamage(
  car: CarDynamicState,
  impactMag: number,
  localFront: number,
  localSide: number,
  disableDnf = false
): boolean {
  if (car.retired || impactMag <= 6.2) return false;

  if (impactMag > 9.4 && car.impactCooldown <= 0) {
    car.severeImpactCount += 1;
    car.impactCooldown = 1.6;
  }

  // ~32% tougher chassis, wings, floor, suspension, and power unit
  const dmgAmount = THREE.MathUtils.clamp((impactMag - 5.4) * 1.26, 1.0, 24);

  if (localFront < -0.25) {
    if (localSide <= 0.1) {
      car.damage.frontWingRight = Math.max(0, car.damage.frontWingRight - dmgAmount);
    }
    if (localSide >= -0.1) {
      car.damage.frontWingLeft = Math.max(0, car.damage.frontWingLeft - dmgAmount);
    }
    car.damage.suspension = Math.max(0, car.damage.suspension - dmgAmount * 0.42);
    car.damage.floor = Math.max(0, car.damage.floor - dmgAmount * 0.18);
  } else if (localFront > 0.35) {
    car.damage.rearWing = Math.max(0, car.damage.rearWing - dmgAmount * 0.78);
    car.damage.powerUnit = Math.max(0, car.damage.powerUnit - dmgAmount * 0.4);
    car.damage.suspension = Math.max(0, car.damage.suspension - dmgAmount * 0.2);
  } else {
    car.damage.floor = Math.max(0, car.damage.floor - dmgAmount * 0.44);
    car.damage.suspension = Math.max(0, car.damage.suspension - dmgAmount * 0.38);
    car.damage.powerUnit = Math.max(0, car.damage.powerUnit - dmgAmount * 0.2);
    if (localSide > 0) {
      car.damage.frontWingLeft = Math.max(0, car.damage.frontWingLeft - dmgAmount * 0.2);
    } else {
      car.damage.frontWingRight = Math.max(0, car.damage.frontWingRight - dmgAmount * 0.2);
    }
  }

  // Protect car through the first two severe crashes (recoverable limp-mode instead of early DNF)
  if (car.severeImpactCount <= 2) {
    car.damage.powerUnit = Math.max(26, car.damage.powerUnit);
    car.damage.suspension = Math.max(24, car.damage.suspension);
    car.damage.floor = Math.max(26, car.damage.floor);
    return false;
  }

  // Host Non-DNF mode: keep full damage, wear, and pace loss, but never trigger retirement
  if (disableDnf) {
    return false;
  }

  const avgHealth =
    (car.damage.frontWingLeft +
      car.damage.frontWingRight +
      car.damage.rearWing +
      car.damage.floor +
      car.damage.suspension +
      car.damage.powerUnit) /
    6;

  // Only retire on extreme repeat severe hits
  if (car.damage.powerUnit <= 4 && car.severeImpactCount >= 3) {
    car.retired = true;
    car.dnfReason = 'Power Unit Failure';
  } else if (car.damage.suspension <= 4 && car.severeImpactCount >= 3) {
    car.retired = true;
    car.dnfReason = 'Suspension Collapse';
  } else if (
    (avgHealth < 22 && car.severeImpactCount >= 3) ||
    (car.severeImpactCount >= 4 && impactMag > 13.5)
  ) {
    car.retired = true;
    car.dnfReason = 'Terminal Crash Damage';
  }

  if (car.retired) {
    car.ersActive = false;
    car.drsActive = false;
    car.drsAvailable = false;
    return true;
  }

  return false;
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _impactPos = new THREE.Vector3();

export function stepVehiclePhysics(
  car: CarDynamicState,
  inputs: PhysicsInputs,
  track: TrackSplineData,
  team: TeamSpecs,
  upgrades: UpgradeMultipliers,
  assists: AssistSettings,
  trackWetness: number,
  allowDrsAnywhere: boolean,
  pitModeActive: boolean,
  dt: number,
  setupPhysics?: DerivedSetupPhysics,
  disableDnf = false
): PhysicsStepEvents {
  const events: PhysicsStepEvents = {
    gearChanged: false,
    upshifted: false,
    wallImpactSpeed: 0,
    impactWorldPos: null,
    bottomingSparks: false,
    lateralSlipRatio: 0,
    retiredNow: false,
    frontLockup: false,
    frontLockupFactor: 0,
    wheelspinSlip: false,
    puddleDepth: 0,
    puddleSide: 0,
  };

  if (car.impactCooldown > 0) {
    car.impactCooldown = Math.max(0, car.impactCooldown - dt);
  }

  // Forward (-Z when heading = 0) and Right (+X when heading = 0)
  const sinH = Math.sin(car.heading);
  const cosH = Math.cos(car.heading);
  _fwd.set(-sinH, 0, -cosH);
  _right.set(cosH, 0, -sinH);

  const forwardSpeed = car.velocity.dot(_fwd); // m/s
  const lateralSpeed = car.velocity.dot(_right); // m/s
  const speedMs = Math.hypot(forwardSpeed, lateralSpeed);
  const speedKmh = speedMs * 3.6;

  // Locate car on spline
  const { sample, lateralOffset, centerY, rightY, tangentY } = track.findClosestSample(
    car.position.x,
    car.position.y,
    car.position.z,
    car.lastSampleIdx
  );
  car.lastSampleIdx = sample.index;

  // Check pit lane vs main track bounds (covers fast lane AND offset team stop bays on the garage side)
  const localHalfWidth = sample.halfWidth;
  const pitSideSign = Math.sign(sample.pitOffset);
  const relPitLat = (lateralOffset - sample.pitOffset) * pitSideSign;
  const inPitBypass =
    pitModeActive &&
    sample.inPitZone &&
    Math.abs(sample.pitOffset) >= 2.2 &&
    Math.sign(lateralOffset) === pitSideSign &&
    relPitLat > -5.2 &&
    relPitLat < PIT_BAY_OFFSET + 3.6 &&
    Math.abs(lateralOffset) > localHalfWidth - 0.6;

  car.inPitLane = inPitBypass;
  car.pitLimiter = inPitBypass;

  const absLat = Math.abs(lateralOffset);
  const runoffEdge = localHalfWidth + 1.85;
  car.onCurb = !inPitBypass && absLat >= localHalfWidth - 0.5 && absLat <= runoffEdge;
  car.offTrack = !inPitBypass && absLat > runoffEdge;
  const onLeftShoulder = lateralOffset < -runoffEdge;
  const onRightShoulder = lateralOffset > runoffEdge;
  car.inGravel =
    !inPitBypass &&
    ((onLeftShoulder && sample.gravelLeft) || (onRightShoulder && sample.gravelRight));

  // Snap Y smoothly to continuous interpolated track elevation + banking slope; settle slightly into gravel traps
  const targetY =
    centerY +
    lateralOffset * rightY +
    (car.onCurb ? 0.012 : car.inGravel ? -0.04 : 0);
  if (car.position.y < targetY - 0.025 || car.position.y > targetY + 0.045) {
    car.position.y = targetY;
  } else {
    car.position.y = THREE.MathUtils.damp(car.position.y, targetY, 64, dt);
  }

  // Align car attitude smoothly to interpolated road gradient & corner banking
  const fwdSlope =
    (_fwd.x * sample.tangent.x + _fwd.z * sample.tangent.z) * tangentY +
    (_fwd.x * sample.right.x + _fwd.z * sample.right.z) * rightY;
  const rightSlope =
    (_right.x * sample.tangent.x + _right.z * sample.tangent.z) * tangentY +
    (_right.x * sample.right.x + _right.z * sample.right.z) * rightY;
  const targetRoadPitch = THREE.MathUtils.clamp(
    Math.asin(THREE.MathUtils.clamp(fwdSlope, -0.45, 0.45)),
    -0.42,
    0.42
  );
  const targetRoadRoll = THREE.MathUtils.clamp(
    Math.asin(THREE.MathUtils.clamp(rightSlope, -0.45, 0.45)),
    -0.42,
    0.42
  );
  car.roadPitch = THREE.MathUtils.damp(car.roadPitch, targetRoadPitch, 10.5, dt);
  car.roadRoll = THREE.MathUtils.damp(car.roadRoll, targetRoadRoll, 10.5, dt);

  // Retired / DNF car lockout: engine dead, no propulsion or steering, coast smoothly to a halt
  if (car.retired) {
    car.ersActive = false;
    car.drsActive = false;
    car.drsAvailable = false;
    car.gear = 0;
    car.rpm = THREE.MathUtils.damp(car.rpm, 0, 5, dt);
    car.steerAngle = THREE.MathUtils.damp(car.steerAngle, 0, 5, dt);
    car.angularVel = THREE.MathUtils.damp(car.angularVel, 0, 4, dt);
    car.heading += car.angularVel * dt;

    const coastFwd = THREE.MathUtils.damp(forwardSpeed, 0, 1.5, dt);
    const coastLat = THREE.MathUtils.damp(lateralSpeed, 0, 8.0, dt);
    const rSin = Math.sin(car.heading);
    const rCos = Math.cos(car.heading);
    _fwd.set(-rSin, 0, -rCos);
    _right.set(rCos, 0, -rSin);
    car.velocity
      .copy(_fwd)
      .multiplyScalar(coastFwd)
      .addScaledVector(_right, coastLat);
    car.position.addScaledVector(car.velocity, dt);
    car.gForceLong = THREE.MathUtils.damp(car.gForceLong, 0, 8, dt);
    car.gForceLat = THREE.MathUtils.damp(car.gForceLat, 0, 8, dt);
    car.suspensionPitch = THREE.MathUtils.damp(car.suspensionPitch, 0, 8, dt);
    car.suspensionRoll = THREE.MathUtils.damp(car.suspensionRoll, 0, 8, dt);
    car.brakeHeat = THREE.MathUtils.damp(car.brakeHeat, 0, 1.2, dt);
    car.frontLockupFactor = 0;
    car.rearSlipFactor = 0;
    car.wheelSpinAccum = (coastFwd / 0.34) * dt;

    // Keep coasting DNF car safely inside circuit barriers and seated on road elevation
    const postRetiredSample = track.findClosestSample(
      car.position.x,
      car.position.y,
      car.position.z,
      car.lastSampleIdx
    );
    const retiredTargetY =
      postRetiredSample.centerY + postRetiredSample.lateralOffset * postRetiredSample.rightY;
    if (car.position.y < retiredTargetY) {
      car.position.y = retiredTargetY;
    } else {
      car.position.y = THREE.MathUtils.damp(car.position.y, retiredTargetY, 28, dt);
    }
    const rSign = Math.sign(postRetiredSample.lateralOffset) || 1;
    const rWallDist = rSign < 0 ? postRetiredSample.sample.wallDistLeft : postRetiredSample.sample.wallDistRight;
    const rMaxLat = rWallDist - 1.74;
    if (Math.abs(postRetiredSample.lateralOffset) > rMaxLat) {
      const pen = Math.abs(postRetiredSample.lateralOffset) - rMaxLat;
      car.position.addScaledVector(postRetiredSample.sample.right, -rSign * (pen + 0.08));
      const nX = postRetiredSample.sample.right.x * -rSign;
      const nZ = postRetiredSample.sample.right.z * -rSign;
      const tX = postRetiredSample.sample.tangent.x;
      const tZ = postRetiredSample.sample.tangent.z;
      const vn = car.velocity.x * nX + car.velocity.z * nZ;
      const vt = car.velocity.x * tX + car.velocity.z * tZ;
      if (vn < 0) {
        car.velocity.x = tX * vt * 0.85 + nX * 0.5;
        car.velocity.z = tZ * vt * 0.85 + nZ * 0.5;
      }
    }
    return events;
  }

  // Damage multipliers
  const fwAvg = (car.damage.frontWingLeft + car.damage.frontWingRight) * 0.5;
  const frontAeroFactor = 0.45 + 0.55 * (fwAvg / 100);
  const rearAeroFactor = 0.42 + 0.58 * (car.damage.rearWing / 100);
  const floorAeroFactor = 0.65 + 0.35 * (car.damage.floor / 100);
  const puHealthFactor = 0.68 + 0.32 * (car.damage.powerUnit / 100);
  const suspDamageRatio = 1 - car.damage.suspension / 100;

  // DRS logic
  car.drsAvailable =
    !car.inPitLane &&
    !car.offTrack &&
    car.damage.rearWing >= 55 &&
    speedKmh > 120 &&
    (allowDrsAnywhere || sample.inDrs);

  if (inputs.drsToggle && car.drsAvailable) {
    car.drsActive = !car.drsActive;
  }
  if (!car.drsAvailable || inputs.brake > 0.15) {
    car.drsActive = false;
  }

  // ERS Overtake logic (modulated by PU setup harvest/drain efficiency)
  const ersDrainMult = setupPhysics?.ersDrainMult ?? 1.0;
  const ersHarvestMult = setupPhysics?.ersHarvestMult ?? 1.0;
  if (inputs.ersHold && car.ersBattery > 1 && inputs.throttle > 0.35 && !car.pitLimiter) {
    car.ersActive = true;
    car.ersBattery = Math.max(0, car.ersBattery - dt * 16 * ersDrainMult);
  } else {
    car.ersActive = false;
    // MGU-K harvest under braking + mild coast recharge
    if (inputs.brake > 0.1 && speedKmh > 60) {
      car.ersBattery = Math.min(100, car.ersBattery + inputs.brake * dt * 11.5 * ersHarvestMult);
    } else {
      car.ersBattery = Math.min(100, car.ersBattery + dt * 1.4 * ersHarvestMult);
    }
  }

  // Shift cooldown
  if (car.shiftCooldown > 0) {
    car.shiftCooldown = Math.max(0, car.shiftCooldown - dt);
  }

  // Gearbox Logic (-1..8)
  const effectiveMaxRpm = MAX_RPM * (0.86 + 0.14 * puHealthFactor);
  const shiftPenaltyDelay = 0.04 + (1 - puHealthFactor) * 0.14;

  const tryShiftUp = () => {
    if (car.shiftCooldown > 0) return;
    if (car.gear < 8) {
      car.gear = car.gear === -1 ? 1 : car.gear + 1;
      car.shiftCooldown = shiftPenaltyDelay;
      events.gearChanged = true;
      events.upshifted = true;
    }
  };
  const tryShiftDown = () => {
    if (car.shiftCooldown > 0) return;
    if (car.gear > 1) {
      car.gear -= 1;
      car.shiftCooldown = shiftPenaltyDelay;
      events.gearChanged = true;
      events.upshifted = false;
    } else if (car.gear === 1 && speedKmh < 12) {
      car.gear = -1;
      car.shiftCooldown = shiftPenaltyDelay;
      events.gearChanged = true;
    }
  };

  if (inputs.shiftUp) tryShiftUp();
  if (inputs.shiftDown) tryShiftDown();

  if (assists.autoGearbox) {
    if (car.gear === -1 && inputs.throttle > 0.25 && forwardSpeed > -1.5) {
      car.gear = 1;
    } else if (car.gear === 1 && inputs.brake > 0.45 && speedKmh < 8) {
      car.gear = -1;
    }
    if (car.gear >= 1 && car.gear < 8 && car.rpm > effectiveMaxRpm * 0.945 && inputs.throttle > 0.35) {
      tryShiftUp();
    } else if (car.gear > 1 && car.rpm < 6400 && (inputs.brake > 0.1 || inputs.throttle < 0.2)) {
      tryShiftDown();
    }
  }

  // Calculate RPM from wheel speed & active gear ratio (custom Team Admin ratios if supplied)
  const activeRatios = setupPhysics?.gearRatios ?? GEAR_RATIOS;
  const gearRatio = car.gear === -1 ? -3.1 : car.gear === 0 ? 0 : activeRatios[car.gear - 1];
  const wheelRpmFactor = 148; // calibrates 7th @ ~265 km/h & 8th @ ~310 km/h near powerband
  const drivenRpm =
    car.gear === 0
      ? IDLE_RPM + inputs.throttle * 6800
      : Math.max(IDLE_RPM, Math.abs(forwardSpeed) * Math.abs(gearRatio) * wheelRpmFactor);

  car.rpm = THREE.MathUtils.damp(
    car.rpm,
    Math.min(effectiveMaxRpm, drivenRpm + inputs.throttle * 650),
    20,
    dt
  );

  // Tire Grip, Aquaplaning & Thermal Overheating Coupling
  const tireSpec = TIRE_COMPOUND_SPECS[car.tires.compound];
  const isSlickTire =
    car.tires.compound === 'soft' ||
    car.tires.compound === 'medium' ||
    car.tires.compound === 'hard';
  const isInterTire = car.tires.compound === 'inter';
  const isFullWetTire = car.tires.compound === 'wet';

  // Sample real visible world-space puddles beneath left and right front wheels
  let puddleLeft = 0;
  let puddleRight = 0;
  if (!car.inPitLane && !car.inGravel && trackWetness >= 0.08) {
    const frontX = car.position.x + _fwd.x * 1.15;
    const frontZ = car.position.z + _fwd.z * 1.15;
    puddleLeft = samplePuddleDepth(frontX - _right.x * 0.92, frontZ - _right.z * 0.92, trackWetness);
    puddleRight = samplePuddleDepth(frontX + _right.x * 0.92, frontZ + _right.z * 0.92, trackWetness);
  }
  const puddleDepth = Math.max(puddleLeft, puddleRight);
  const puddleDiff = puddleRight - puddleLeft; // + = right wheel deeper, tugs car right (-yaw)
  events.puddleDepth = puddleDepth;
  events.puddleSide = puddleDiff;

  const puddleTireSensitivity = isSlickTire ? 1.0 : isInterTire ? 0.45 : 0.24;
  const localWetness = THREE.MathUtils.clamp(trackWetness + puddleDepth * 0.45 * puddleTireSensitivity, 0, 1);

  const tireMetrics = computeTireWeatherGripMetrics(
    car.tires.compound,
    car.tires.wear,
    car.tires.temp,
    localWetness,
    speedKmh
  );
  const standingWater = isSlickTire
    ? THREE.MathUtils.clamp((localWetness - 0.22) / 0.78, 0, 1)
    : puddleDepth * 0.32 * puddleTireSensitivity;

  // Surface grip & suspension curb compliance
  const curbCompliance = setupPhysics?.curbComplianceMult ?? 1.0;
  const surfaceFactor = car.inGravel
    ? 0.46
    : car.offTrack
      ? 0.58
      : car.onCurb
        ? THREE.MathUtils.clamp(0.93 * curbCompliance, 0.84, 0.99)
        : 1.0;

  // Aero Downforce (scales with v^2), ground effect & banking normal-load boost
  const drsAeroMult = car.drsActive ? 0.78 : 1.0;
  const setupFrontAero = setupPhysics?.frontAeroMult ?? 1.0;
  const setupRearAero = setupPhysics?.rearAeroMult ?? 1.0;
  const setupGroundEffect = setupPhysics?.groundEffectMult ?? 1.0;
  const avgSetupAero = setupPhysics ? ((setupFrontAero + setupRearAero) * 0.5 * setupGroundEffect) : 1.0;
  const aeroRating = team.baseAero * upgrades.aero * frontAeroFactor * rearAeroFactor * floorAeroFactor * avgSetupAero;
  const downforceFactor = 1.0 + (speedMs * speedMs) * 0.00024 * aeroRating * drsAeroMult;
  const bankGripBoost = 1 + Math.abs(Math.sin(sample.bankAngle)) * 0.45;
  const camberGripMult = setupPhysics?.camberLateralGripMult ?? 1.0;

  const totalGrip =
    tireMetrics.effectiveCompoundGrip *
    tireMetrics.wearPenalty *
    tireMetrics.tempPenalty *
    surfaceFactor *
    downforceFactor *
    bankGripBoost *
    camberGripMult *
    team.baseChassis *
    upgrades.chassis;

  // Mass ratio & Dynamic Longitudinal Weight Transfer (798kg baseline + setup/ballast)
  const activeMass = setupPhysics?.carMassKg ?? car.massKg;
  const massRatio = THREE.MathUtils.clamp(activeMass / 798, 0.85, 1.25);
  const ballastBiasOffset = ((setupPhysics?.ballastFrontRatio ?? 0.46) - 0.46) * 1.9;
  const longLoad = THREE.MathUtils.clamp(-car.gForceLong * 0.16 * massRatio, -0.24, 0.28);
  const frontAxleLoad = THREE.MathUtils.clamp(1 + longLoad * 0.8 + ballastBiasOffset, 0.8, 1.26);
  const rearAxleLoad = THREE.MathUtils.clamp(1 - longLoad * 0.56 - ballastBiasOffset * 0.72, 0.8, 1.22);

  // Powertrain Propulsion Force (mass-weighted + diff on-throttle lock & TC-off sharp oversteer)
  const powerRating = team.basePower * upgrades.power * puHealthFactor * (setupPhysics?.powerPeakMult ?? 1.0);
  const ersMult = car.ersActive ? 1.12 : 1.0;
  const diffOnLock = setupPhysics?.diffOnLock ?? 0.72;
  const torqueBand =
    0.74 + 0.32 * Math.sin(THREE.MathUtils.clamp((car.rpm - 3500) / 9400, 0, 1) * Math.PI * 0.72);
  const revLimiterCut = car.rpm >= effectiveMaxRpm * 0.992 ? 0.25 : 1.0;

  let nextRearSlip = 0;
  let driveAccel = 0;
  if (car.gear === -1) {
    driveAccel = (-inputs.throttle * 14.5 * powerRating) / Math.pow(massRatio, 0.9);
  } else if (car.gear >= 1) {
    // Low gears deliver strong launch pull; higher gears taper smoothly like real power curve so 6th-8th pull to 265-310 km/h
    const diffExitTraction = 0.97 + diffOnLock * 0.045;
    const gearAccelScale = 19.5 * Math.pow(gearRatio / 2.2, 0.5) * torqueBand * revLimiterCut;
    driveAccel =
      (inputs.throttle * gearAccelScale * powerRating * ersMult * (0.96 + 0.04 * rearAxleLoad) * diffExitTraction) /
      Math.pow(massRatio, 0.92);

    const steerDir =
      Math.abs(car.steerAngle) > 0.03
        ? Math.sign(car.steerAngle)
        : Math.abs(lateralSpeed) > 0.65
          ? -Math.sign(lateralSpeed)
          : 0;

    // Smooth standing-water wheelspin (no chaotic high-frequency straight-line sign flipping!)
    if (standingWater > 0.14 && inputs.throttle > 0.58 && speedKmh < 205) {
      const tcMitigation = assists.tractionControl ? 0.38 : 1.0;
      const diffSlipScale = 0.85 + diffOnLock * 0.3;
      const aquaSlip = THREE.MathUtils.clamp(standingWater * inputs.throttle * tcMitigation, 0, 1);
      driveAccel *= 1 - standingWater * 0.26 * tcMitigation;
      if (steerDir !== 0) {
        car.angularVel += steerDir * aquaSlip * 1.15 * diffSlipScale * dt;
      }
      if (!assists.tractionControl && aquaSlip > 0.22) {
        events.wheelspinSlip = true;
        nextRearSlip = Math.max(nextRearSlip, aquaSlip);
      }
    }

    if (!assists.tractionControl && inputs.throttle > 0.64 && forwardSpeed > 4) {
      const gearTorqueFactor = car.gear <= 2 ? 1.24 : car.gear <= 4 ? 0.98 : 0.72;
      const steerLoad = Math.abs(car.steerAngle) * 3.8;
      const curbSlip = car.onCurb ? 0.88 : 1.0;
      const rearGripCap = totalGrip * rearAxleLoad * (1 - standingWater * 0.34) * curbSlip;
      const throttleDemand =
        inputs.throttle * gearTorqueFactor * (0.76 + steerLoad * 0.85) * (0.9 + diffOnLock * 0.25);
      const slipExcess = THREE.MathUtils.clamp((throttleDemand - rearGripCap * 0.92) / 0.55, 0, 1);
      if (slipExcess > 0.06) {
        driveAccel *= 1 - slipExcess * 0.34;
        car.angularVel += steerDir * slipExcess * (1.85 + diffOnLock * 0.85) * dt;
        events.wheelspinSlip = true;
        nextRearSlip = Math.max(nextRearSlip, slipExcess);
      }
    }

    // Keyboard full-throttle mid-corner penalty: holding W flat into corners causes real rear slip & power scrub
    const kbCornerThrottleLoad =
      inputs.usingKeyboardInput &&
      !car.pitLimiter &&
      inputs.throttle > 0.5 &&
      Math.abs(car.steerAngle) > 0.032 &&
      speedKmh > 68
        ? THREE.MathUtils.clamp((inputs.throttle - 0.45) / 0.55, 0, 1) *
          THREE.MathUtils.clamp((Math.abs(car.steerAngle) - 0.028) / 0.13, 0, 1) *
          THREE.MathUtils.clamp((speedKmh - 64) / 110, 0, 1)
        : 0;
    if (kbCornerThrottleLoad > 0.14) {
      const tcScale = assists.tractionControl ? 0.55 : 0.9;
      const kbSlip = THREE.MathUtils.clamp(kbCornerThrottleLoad * tcScale, 0, 1);
      driveAccel *= 1 - kbSlip * 0.32;
      car.angularVel += steerDir * kbSlip * 1.45 * dt;
      if (kbSlip > 0.24) {
        events.wheelspinSlip = true;
        nextRearSlip = Math.max(nextRearSlip, kbSlip * 0.85);
      }
    }
  }
  car.rearSlipFactor = THREE.MathUtils.damp(car.rearSlipFactor, nextRearSlip, 14, dt);

  // Pit Lane Speed Limiter (80 km/h)
  if (car.pitLimiter && speedKmh > 80) {
    driveAccel = Math.min(driveAccel, -18);
  }

  // Braking Force + Hardcore Front Brake Lockups when ABS is OFF
  let brakeDecel = 0;
  let targetLockup = 0;
  if (inputs.brake > 0.02) {
    if (car.gear === -1 && forwardSpeed < 0.5) {
      brakeDecel = (inputs.brake * 18) / Math.pow(massRatio, 0.85);
    } else if (forwardSpeed > 0.3) {
      const brakeBiasFront = setupPhysics?.brakeBiasFrontRatio ?? 0.57;
      const biasDev = Math.abs(brakeBiasFront - 0.57);
      const biasEff = 1 - biasDev * 1.25;
      const thermalFade = car.brakeHeat > 0.88 ? 1 - (car.brakeHeat - 0.88) * 1.2 : 1.0;
      const maxBrake = (44 * Math.min(1.85, totalGrip) * biasEff * thermalFade) / Math.pow(massRatio, 0.85);
      const slickWaterBrakeMult = isSlickTire ? 1 - standingWater * 0.34 : 1.0;

      if (!assists.abs && forwardSpeed > 13 && inputs.brake > 0.55) {
        const frontGripCap = totalGrip * frontAxleLoad * (isSlickTire ? 1 - standingWater * 0.38 : 1.0);
        const frontBrakeDemand =
          inputs.brake * (1.16 + (brakeBiasFront - 0.56) * 2.8) * (1 + Math.abs(car.steerAngle) * 1.5);
        if (frontBrakeDemand > frontGripCap * 1.05) {
          targetLockup = THREE.MathUtils.clamp((frontBrakeDemand - frontGripCap * 1.05) / 0.46, 0, 1);
        }
      }

      car.frontLockupFactor = THREE.MathUtils.damp(car.frontLockupFactor, targetLockup, 18, dt);
      const lockupDecelMult = 1 - car.frontLockupFactor * 0.32;
      brakeDecel = -inputs.brake * maxBrake * lockupDecelMult * slickWaterBrakeMult;
    }
  } else {
    car.frontLockupFactor = THREE.MathUtils.damp(car.frontLockupFactor, 0, 18, dt);
  }
  events.frontLockupFactor = car.frontLockupFactor;
  events.frontLockup = car.frontLockupFactor > 0.14;

  // Aerodynamic Drag + Slipstream Tow + Rolling Resistance + Aquaplaning Water Drag
  const drsDragMult = car.drsActive ? 0.79 : 1.0;
  const slipstreamDragMult = 1 - THREE.MathUtils.clamp(inputs.slipstream ?? 0, 0, 1) * 0.19;
  const wingDamageDrag = 1 + (1 - floorAeroFactor) * 0.32 + (1 - frontAeroFactor) * 0.14;
  const setupDragMult = setupPhysics?.dragMult ?? 1.0;
  const aeroDrag =
    0.00162 *
    speedMs *
    Math.abs(forwardSpeed) *
    drsDragMult *
    slipstreamDragMult *
    wingDamageDrag *
    setupDragMult *
    (2 - team.baseAero * 0.5);
  const aquaplaneDrag =
    puddleDepth * puddleTireSensitivity * speedMs * speedMs * 0.00145 +
    (isSlickTire ? standingWater * speedMs * speedMs * 0.00085 : 0);
  const rollingDrag =
    (car.inGravel ? 9.6 : car.offTrack ? 4.8 : 0.45) +
    trackWetness * (isFullWetTire ? 0.28 : 1.05) +
    aquaplaneDrag;
  const engineBraking = inputs.throttle < 0.05 && forwardSpeed > 2 ? 1.8 : 0;

  const slopeGravity = -9.81 * fwdSlope;
  const netLongAccel =
    driveAccel +
    brakeDecel +
    slopeGravity -
    Math.sign(forwardSpeed) * (aeroDrag + rollingDrag + engineBraking);

  const nextForwardSpeed = forwardSpeed + netLongAccel * dt;

  // Steering & Weighted Lateral Slip Dynamics
  // Speed-sensitive steering lock + tight <90 km/h hairpin lock allowance + calmer high-speed stability
  const speedSteeringDamp = 1 / (1 + speedMs * 0.044);
  const hairpinLockBoost = 1 + 0.36 * THREE.MathUtils.clamp(1 - speedKmh / 90, 0, 1);
  const maxSteerAngle = 0.44 * speedSteeringDamp * hairpinLockBoost;
  // Dead-straight stability with zero unintended pull + smooth progressive steering & crisp self-centering
  const steerInput =
    Math.abs(inputs.steer) < 0.02
      ? 0
      : Math.sign(inputs.steer) * Math.pow(Math.abs(inputs.steer), 1.22);
  const targetSteerAngle = -steerInput * maxSteerAngle * assists.steeringSensitivity;
  const isReturningToCenter = Math.abs(inputs.steer) < 0.04;
  const steerSlewRate = isReturningToCenter
    ? 13.5
    : THREE.MathUtils.lerp(7.6, 3.8, THREE.MathUtils.clamp(speedKmh / 310, 0, 1));
  car.steerAngle = THREE.MathUtils.damp(car.steerAngle, targetSteerAngle, steerSlewRate, dt);
  if (isReturningToCenter && Math.abs(car.steerAngle) < 0.0015) {
    car.steerAngle = 0;
  }

  // Desired yaw rate from bicycle kinematics modulated by front axle load transfer, lockup wash-out & diff
  const wheelbase = 3.24;
  const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 6, 0, 1);
  const frontRearAeroBias = setupPhysics ? setupFrontAero / Math.max(0.5, setupRearAero) : 1.0;
  const diffOffTurnFactor =
    inputs.throttle < 0.2 && setupPhysics
      ? 1.0 + (0.58 - setupPhysics.diffOffLock) * 0.22
      : 1.0;
  const lockupWashout = 1 - car.frontLockupFactor * 0.64;
  const kbFullThrottlePush =
    inputs.usingKeyboardInput &&
    !car.pitLimiter &&
    inputs.throttle > 0.5 &&
    Math.abs(car.steerAngle) > 0.032 &&
    speedKmh > 68
      ? THREE.MathUtils.clamp((inputs.throttle - 0.45) / 0.55, 0, 1) *
        THREE.MathUtils.clamp((Math.abs(car.steerAngle) - 0.028) / 0.13, 0, 1) *
        THREE.MathUtils.clamp((speedKmh - 64) / 110, 0, 1)
      : 0;
  const understeerPenalty =
    frontAeroFactor *
    frontAxleLoad *
    THREE.MathUtils.clamp(0.85 + 0.15 * frontRearAeroBias, 0.9, 1.12) *
    diffOffTurnFactor *
    lockupWashout *
    (1 - kbFullThrottlePush * 0.42) *
    (car.inGravel ? 0.64 : car.offTrack ? 0.72 : 1.0) *
    (1 - tireMetrics.aquaplaneFactor * 0.32);
  const desiredAngularVel =
    (forwardSpeed / wheelbase) * Math.tan(car.steerAngle) * understeerPenalty * speedFactor;

  // Lateral grip saturation & rotational yaw inertia scaled by chassis mass & suspension stiffness
  const latLoadSat = 1 / (1 + Math.abs(car.gForceLat) * 0.045 * massRatio);
  const trailOversteerFactor =
    !assists.tractionControl &&
    speedKmh > 105 &&
    Math.abs(car.steerAngle) > 0.055 &&
    (inputs.brake > 0.35 || inputs.throttle < 0.08) &&
    Math.abs(car.gForceLat) > 1.05
      ? THREE.MathUtils.clamp(
          (Math.abs(car.steerAngle) - 0.05) * 4.2 * (inputs.brake > 0.35 ? inputs.brake : 0.5),
          0,
          1
        )
      : 0;
  const gripLateral =
    (13.8 *
      totalGrip *
      latLoadSat *
      rearAxleLoad *
      (1 - kbFullThrottlePush * 0.22) *
      (1 - trailOversteerFactor * 0.16) *
      (car.damage.rearWing < 55 ? 0.88 : 1.0)) /
    Math.sqrt(massRatio);
  const suspTurnResponse = setupPhysics
    ? THREE.MathUtils.clamp(0.92 + setupPhysics.suspRollStiffMult * 0.08, 0.94, 1.08)
    : 1.0;
  const yawResponse = THREE.MathUtils.clamp(
    (gripLateral * 0.72 * suspTurnResponse) / Math.pow(massRatio, 1.25),
    3.2,
    10.8
  );
  car.angularVel = THREE.MathUtils.damp(car.angularVel, desiredAngularVel, yawResponse, dt);

  if (trailOversteerFactor > 0.08) {
    car.angularVel += Math.sign(car.steerAngle) * trailOversteerFactor * 1.15 * dt;
  }

  // Subtle oversteer hint only while actively cornering with heavy rear wing damage
  if (car.damage.rearWing < 50 && Math.abs(inputs.steer) > 0.08 && Math.abs(car.steerAngle) > 0.08 && speedKmh > 170) {
    car.angularVel += Math.sign(car.steerAngle) * 0.16 * dt;
  }

  // Gentle puddle hydroplane tug (never yanks the wheel sharply)
  if (puddleDepth > 0.08 && speedKmh > 65) {
    const puddleSpeedFactor = THREE.MathUtils.clamp((speedKmh - 65) / 170, 0, 1);
    const tugYaw = -puddleDiff * puddleTireSensitivity * puddleSpeedFactor * 0.16;
    car.angularVel += tugYaw * dt;
  }

  // Mild gravel feel without fighting straight-line recovery
  if (car.inGravel && speedKmh > 18) {
    const gravelWander = Math.sin(car.position.x * 0.45 + car.position.z * 0.45) * 0.16;
    car.angularVel += gravelWander * speedFactor * dt;
  }

  const prevFwdX = -Math.sin(car.heading);
  const prevFwdZ = -Math.cos(car.heading);
  car.heading += car.angularVel * dt;

  // Lateral friction dampens sideways drift velocity progressively + banking centripetal push
  const bankSpeedScale = THREE.MathUtils.clamp(speedKmh / 25, 0, 1);
  const bankLatPush = -9.81 * rightSlope * bankSpeedScale * dt;
  const nextLateralSpeed = THREE.MathUtils.damp(lateralSpeed, 0, gripLateral, dt) + bankLatPush;
  events.lateralSlipRatio = THREE.MathUtils.clamp(
    Math.abs(lateralSpeed) / Math.max(8, speedMs),
    0,
    1
  );

  // Reconstruct World Velocity from updated heading
  const nSin = Math.sin(car.heading);
  const nCos = Math.cos(car.heading);
  _fwd.set(-nSin, 0, -nCos);
  _right.set(nCos, 0, -nSin);

  // Keep chassis grounded on real tire velocity (no artificial sideways pivot shift)
  void prevFwdX;
  void prevFwdZ;

  car.velocity
    .copy(_fwd)
    .multiplyScalar(nextForwardSpeed)
    .addScaledVector(_right, nextLateralSpeed);

  // Integrate position
  car.position.addScaledVector(car.velocity, dt);

  // Natural Physics-Driven Tire Thermal Energy Balance & Wear Physics (including lockup flat-spotting & wheelspin heat)
  const lateralLoad = Math.abs(car.angularVel * speedMs);
  const ambientTrackTemp = 34 - trackWetness * 14;
  const rollingWork = speedMs * 0.38;
  const cornerWork = lateralLoad * 0.88 + Math.abs(lateralSpeed) * speedMs * 0.05;
  const brakeWork =
    inputs.brake > 0.05 && forwardSpeed > 2
      ? inputs.brake * speedMs * 0.42 + car.frontLockupFactor * speedMs * 0.56
      : 0;
  const driveWork =
    inputs.throttle > 0.1 && forwardSpeed > 2
      ? inputs.throttle * speedMs * 0.14 + car.rearSlipFactor * speedMs * 0.38
      : 0;

  // Compound tread shear hysteresis (tall wet/inter blocks deform more under load; slicks dissipate less)
  const shearCoeff = isFullWetTire
    ? 1.44
    : isInterTire
      ? 1.28
      : car.tires.compound === 'soft'
        ? 1.14
        : car.tires.compound === 'medium'
          ? 1.0
          : 0.9;
  const camberThermalMult = setupPhysics?.camberThermalMult ?? 1.0;
  const surfaceHeatMult = car.onCurb ? 1.12 : 1.0;
  const heatFlux = (rollingWork + cornerWork + brakeWork + driveWork) * shearCoeff * surfaceHeatMult * camberThermalMult;

  // Convective airflow cooling + evaporative standing-water cooling on wet asphalt
  const airCoolCoeff = 0.24 + speedMs * 0.0062;
  const waterCoolCoeff = trackWetness * (isFullWetTire ? 0.66 : isInterTire ? 0.68 : 0.72);
  const coolFlux = (car.tires.temp - ambientTrackTemp) * (airCoolCoeff + waterCoolCoeff);

  const thermalCap = isFullWetTire ? 13.0 : isInterTire ? 14.0 : 16.0;
  car.tires.temp = THREE.MathUtils.clamp(
    car.tires.temp + ((heatFlux - coolFlux) / thermalCap) * dt,
    18,
    155
  );

  // Wear scales naturally with actual rubber temperature exceeding optimal window + lockup flat-spot + wheelspin slip
  const overheatWearMult =
    1 + Math.max(0, car.tires.temp - (tireSpec.optimalTemp + 10)) * 0.048;
  const lockupWearSpike = car.frontLockupFactor * 2.8 + car.rearSlipFactor * 1.4;
  const wearDelta =
    ((speedMs * 0.011 + lateralLoad * 0.014 + lockupWearSpike) *
      tireSpec.wearRate *
      overheatWearMult *
      dt) /
    (team.baseTireWear * upgrades.tireWear);
  car.tires.wear = Math.min(100, car.tires.wear + wearDelta);

  // Visual Suspension Pitch/Roll & G-Forces (heavier 798kg sprung dive/squat/roll)
  car.gForceLong = THREE.MathUtils.damp(car.gForceLong, netLongAccel / 9.81, 8.5, dt);
  car.gForceLat = THREE.MathUtils.damp(car.gForceLat, (car.angularVel * forwardSpeed) / 9.81, 8.5, dt);
  car.wheelSpinAccum = (forwardSpeed / 0.34) * dt;
  const speedShakeScale = THREE.MathUtils.clamp(speedKmh / 150, 0, 1);
  const curbSpatialPhase = (car.position.x + car.position.z) * 0.95;
  const curbBounce =
    car.inGravel && speedKmh > 14
      ? Math.sin(curbSpatialPhase * 1.5) * 0.011 * speedShakeScale
      : car.onCurb && speedKmh > 22
        ? Math.sin(curbSpatialPhase) * 0.0055 * speedShakeScale
        : car.offTrack && speedKmh > 20
          ? Math.sin(curbSpatialPhase * 1.1) * 0.007 * speedShakeScale
          : 0;
  const curbRollBounce =
    car.inGravel && speedKmh > 14
      ? Math.cos(curbSpatialPhase * 1.3) * 0.01 * speedShakeScale
      : car.onCurb && speedKmh > 22
        ? Math.cos(curbSpatialPhase * 0.8) * 0.006 * speedShakeScale
        : 0;

  const pitchStiffDiv = setupPhysics?.suspPitchStiffMult ?? 1.0;
  const rollStiffDiv = setupPhysics?.suspRollStiffMult ?? 1.0;
  car.suspensionPitch = THREE.MathUtils.damp(
    car.suspensionPitch,
    (car.gForceLong * 0.019) / pitchStiffDiv + (car.onCurb ? 0.003 : 0) + curbBounce,
    7.8,
    dt
  );
  car.suspensionRoll = THREE.MathUtils.damp(
    car.suspensionRoll,
    (-car.gForceLat * 0.022) / rollStiffDiv + curbRollBounce,
    7.8,
    dt
  );

  // Carbon brake disc heating under heavy braking & aerodynamic airflow cooling (with brake duct cooling setting)
  const brakeSpeedFactor = THREE.MathUtils.clamp(speedKmh / 240, 0, 1.3);
  const brakeHeatGen =
    inputs.brake > 0.04 && forwardSpeed > 1.5 ? inputs.brake * brakeSpeedFactor * 2.35 : 0;
  const brakeCoolRate = (0.42 + speedKmh * 0.0046) * (setupPhysics?.brakeCoolMult ?? 1.0);
  car.brakeHeat = THREE.MathUtils.clamp(
    car.brakeHeat + (brakeHeatGen - car.brakeHeat * brakeCoolRate) * dt,
    0,
    1
  );

  // High-speed titanium skid-plank sparks on compressions, curbs, heavy aero squat, or low ride height
  const bottomingSpeedThreshold =
    220 * THREE.MathUtils.clamp(setupPhysics?.bottomingClearanceRatio ?? 1.0, 0.72, 1.35);
  if (
    speedKmh > bottomingSpeedThreshold &&
    (car.onCurb ||
      Math.abs(sample.tangent.y) > 0.042 ||
      Math.abs(car.suspensionPitch) > 0.012 ||
      (setupPhysics !== undefined && setupPhysics.bottomingClearanceRatio < 0.85 && speedKmh > 255))
  ) {
    events.bottomingSparks = true;
  }

  // Barrier Collision Detection & Glancing F1 Wall Physics (Never Sticks)
  const postSample = track.findClosestSample(
    car.position.x,
    car.position.y,
    car.position.z,
    car.lastSampleIdx
  );
  const sign = Math.sign(postSample.lateralOffset) || 1;
  const absPitOffset = Math.abs(postSample.sample.pitOffset);
  const pitExtra =
    postSample.sample.inPitZone &&
    absPitOffset > 0.08 &&
    Math.sign(postSample.sample.pitOffset) === sign
      ? absPitOffset + PIT_BARRIER_EXTRA * Math.min(1, absPitOffset / 3.5)
      : 0;
  const sideWallDist =
    sign < 0 ? postSample.sample.wallDistLeft : postSample.sample.wallDistRight;
  // Keep the entire 1.32x scaled car width with widened rear tires (~1.56m outer edge) cleanly outside barrier faces
  const maxAllowedLat = sideWallDist + pitExtra - 1.74;

  if (Math.abs(postSample.lateralOffset) > maxAllowedLat) {
    // 1. Clamp strictly inside barrier face
    const penetration = Math.abs(postSample.lateralOffset) - maxAllowedLat;
    car.position.addScaledVector(postSample.sample.right, -sign * (penetration + 0.08));

    // Inward wall normal (pointing toward track center) and track-aligned wall tangent
    const nX = postSample.sample.right.x * -sign;
    const nZ = postSample.sample.right.z * -sign;
    const tX = postSample.sample.tangent.x;
    const tZ = postSample.sample.tangent.z;

    const vn = car.velocity.x * nX + car.velocity.z * nZ;
    const vt = car.velocity.x * tX + car.velocity.z * tZ;

    if (vn < -1.8) {
      const impactMag = Math.abs(vn);
      events.wallImpactSpeed = impactMag;
      _impactPos.set(car.position.x - nX * 1.54, car.position.y + 0.35, car.position.z - nZ * 1.54);
      events.impactWorldPos = _impactPos;

      // Component damage proportional to inward normal impact velocity; protect slow pit-corridor brushes from spurious DNFs
      const inProtectedPitCorridor =
        car.inPitLane || (pitModeActive && postSample.sample.inPitZone && speedKmh <= 98);
      if (impactMag > 5.4 && !inProtectedPitCorridor) {
        const localSide = nX * _right.x + nZ * _right.z;
        const localFront = nX * _fwd.x + nZ * _fwd.z;
        events.retiredNow = applyCollisionDamage(
          car,
          impactMag,
          localFront,
          localSide,
          disableDnf
        );
      }
    }

    // 2. Strip velocity into the wall with a gentle, controllable glance-off
    const bounceVn = vn < 0 ? Math.max(0.55, Math.min(2.6, -vn * 0.12)) : vn;
    const scrapeVt = vt * (vn < -6 ? 0.92 : 0.96);
    car.velocity.x = tX * scrapeVt + nX * bounceVn;
    car.velocity.z = tZ * scrapeVt + nZ * bounceVn;

    // 3. Softly guide nose away from the barrier without jerking the car sideways
    const fwdDotN = _fwd.x * nX + _fwd.z * nZ;
    if (fwdDotN < 0.08) {
      const trackHeading = Math.atan2(-tX, -tZ);
      const escapeBias = sign * 0.08;
      const desiredHeading = trackHeading + escapeBias;
      let diff = desiredHeading - car.heading;
      if (Number.isFinite(diff)) {
        diff = (diff + Math.PI) % (Math.PI * 2);
        if (diff < 0) diff += Math.PI * 2;
        diff -= Math.PI;
      } else {
        diff = 0;
      }
      const alignRate = fwdDotN < -0.35 ? 0.24 : 0.14;
      car.heading += diff * alignRate;
      car.angularVel *= 0.15;
    }
  }

  return events;
}
