import * as THREE from 'three';
import {
  AssistSettings,
  DamageState,
  TeamSpecs,
  TireCompound,
  TireState,
} from '../types/game';
import { TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';
import { BuiltTrack, TrackSample } from './trackBuilder';

export const GEAR_RATIOS = [3.25, 2.48, 1.96, 1.59, 1.32, 1.12, 0.97, 0.85]; // Gears 1..8
export const MAX_RPM = 12600;
export const IDLE_RPM = 4000;

export interface CarDynamicState {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  heading: number; // radians, 0 = -Z forward
  angularVel: number;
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
  gForceLat: number;
  gForceLong: number;
  lastSampleIdx: number;
  inPitLane: boolean;
  pitLimiter: boolean;
  onCurb: boolean;
  offTrack: boolean;
}

export interface PhysicsInputs {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  shiftUp: boolean;
  shiftDown: boolean;
  drsToggle: boolean;
  ersHold: boolean;
}

export interface PhysicsStepEvents {
  gearChanged: boolean;
  upshifted: boolean;
  wallImpactSpeed: number;
  impactWorldPos: THREE.Vector3 | null;
  bottomingSparks: boolean;
  lateralSlipRatio: number;
}

export interface UpgradeMultipliers {
  aero: number;
  power: number;
  chassis: number;
  tireWear: number;
}

export function createInitialCarState(
  id: string,
  pos: THREE.Vector3,
  heading: number,
  compound: TireCompound,
  sampleIdx: number
): CarDynamicState {
  return {
    id,
    position: pos.clone(),
    velocity: new THREE.Vector3(),
    heading,
    angularVel: 0,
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
      temp: TIRE_COMPOUND_SPECS[compound].optimalTemp - 12,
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
    gForceLat: 0,
    gForceLong: 0,
    lastSampleIdx: sampleIdx,
    inPitLane: false,
    pitLimiter: false,
    onCurb: false,
    offTrack: false,
  };
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _impactPos = new THREE.Vector3();

export function stepVehiclePhysics(
  car: CarDynamicState,
  inputs: PhysicsInputs,
  track: BuiltTrack,
  team: TeamSpecs,
  upgrades: UpgradeMultipliers,
  assists: AssistSettings,
  trackWetness: number,
  allowDrsAnywhere: boolean,
  pitModeActive: boolean,
  dt: number
): PhysicsStepEvents {
  const events: PhysicsStepEvents = {
    gearChanged: false,
    upshifted: false,
    wallImpactSpeed: 0,
    impactWorldPos: null,
    bottomingSparks: false,
    lateralSlipRatio: 0,
  };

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
  const { sample, lateralOffset } = track.findClosestSample(
    car.position.x,
    car.position.y,
    car.position.z,
    car.lastSampleIdx
  );
  car.lastSampleIdx = sample.index;

  // Check pit lane vs main track bounds
  const inPitBypass =
    pitModeActive &&
    sample.inPitZone &&
    Math.abs(sample.pitOffset) > 1.2 &&
    Math.sign(lateralOffset) === Math.sign(sample.pitOffset) &&
    Math.abs(lateralOffset - sample.pitOffset) < 4.5;

  car.inPitLane = inPitBypass;
  car.pitLimiter = inPitBypass;

  const absLat = Math.abs(lateralOffset);
  car.onCurb = !inPitBypass && absLat >= track.halfWidth - 0.5 && absLat <= track.halfWidth + 1.5;
  car.offTrack = !inPitBypass && absLat > track.halfWidth + 1.5;

  // Snap Y smoothly to track elevation
  const targetY = sample.point.y + (car.onCurb ? 0.025 : 0);
  car.position.y = THREE.MathUtils.damp(car.position.y, targetY, 24, dt);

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

  // ERS Overtake logic
  if (inputs.ersHold && car.ersBattery > 1 && inputs.throttle > 0.35 && !car.pitLimiter) {
    car.ersActive = true;
    car.ersBattery = Math.max(0, car.ersBattery - dt * 16);
  } else {
    car.ersActive = false;
    // MGU-K harvest under braking + mild coast recharge
    if (inputs.brake > 0.1 && speedKmh > 60) {
      car.ersBattery = Math.min(100, car.ersBattery + inputs.brake * dt * 11.5);
    } else {
      car.ersBattery = Math.min(100, car.ersBattery + dt * 1.4);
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

  // Calculate RPM from wheel speed & active gear ratio
  const gearRatio = car.gear === -1 ? -3.1 : car.gear === 0 ? 0 : GEAR_RATIOS[car.gear - 1];
  const wheelRpmFactor = 132; // calibrates 8th gear @ 12200 RPM ~ 345 km/h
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

  // Tire Grip & Weather Coupling
  const tireSpec = TIRE_COMPOUND_SPECS[car.tires.compound];
  const baseCompoundGrip = THREE.MathUtils.lerp(tireSpec.dryGrip, tireSpec.wetGrip, trackWetness);

  // Wear penalty (gradual until 70%, sharp cliff after 75%)
  const wearPenalty =
    car.tires.wear < 72
      ? 1 - (car.tires.wear / 100) * 0.14
      : 0.89 - ((car.tires.wear - 72) / 28) * 0.34;

  // Temperature grip window
  const tempDiff = Math.abs(car.tires.temp - tireSpec.optimalTemp);
  const tempPenalty = THREE.MathUtils.clamp(1 - tempDiff * 0.0022, 0.84, 1.0);

  // Surface grip
  const surfaceFactor = car.offTrack ? 0.58 : car.onCurb ? 0.93 : 1.0;

  // Aero Downforce (scales with v^2)
  const drsAeroMult = car.drsActive ? 0.78 : 1.0;
  const aeroRating = team.baseAero * upgrades.aero * frontAeroFactor * rearAeroFactor * floorAeroFactor;
  const downforceFactor = 1.0 + (speedMs * speedMs) * 0.00024 * aeroRating * drsAeroMult;

  const totalGrip =
    baseCompoundGrip * wearPenalty * tempPenalty * surfaceFactor * downforceFactor * team.baseChassis * upgrades.chassis;

  // Powertrain Propulsion Force
  const powerRating = team.basePower * upgrades.power * puHealthFactor;
  const ersMult = car.ersActive ? 1.15 : 1.0;
  const torqueBand =
    0.72 + 0.34 * Math.sin(THREE.MathUtils.clamp((car.rpm - 3500) / 8800, 0, 1) * Math.PI * 0.85);
  const revLimiterCut = car.rpm >= effectiveMaxRpm * 0.992 ? 0.25 : 1.0;

  let driveAccel = 0;
  if (car.gear === -1) {
    driveAccel = -inputs.throttle * 14.5 * powerRating;
  } else if (car.gear >= 1) {
    // Low gears deliver high torque; higher gears deliver top-end pull
    const gearAccelScale = 19.5 * (gearRatio / 2.2) * torqueBand * revLimiterCut;
    driveAccel = inputs.throttle * gearAccelScale * powerRating * ersMult;

    // Traction Control assist limits wheelspin on wet/damaged rear
    if (!assists.tractionControl && inputs.throttle > 0.78 && totalGrip < 1.1 && speedKmh < 160) {
      // Wheelspin reduces forward hook and induces slight yaw kick
      driveAccel *= 0.84;
      car.angularVel += (Math.random() - 0.5) * (1 - totalGrip) * 1.4 * dt;
    }
  }

  // Pit Lane Speed Limiter (80 km/h)
  if (car.pitLimiter && speedKmh > 80) {
    driveAccel = Math.min(driveAccel, -16);
  }

  // Braking Force (with optional ABS lockup simulation)
  let brakeDecel = 0;
  if (inputs.brake > 0.02) {
    if (car.gear === -1 && forwardSpeed < 0.5) {
      brakeDecel = inputs.brake * 18;
    } else if (forwardSpeed > 0.3) {
      const maxBrake = 38 * Math.min(1.85, totalGrip);
      const lockupRisk = !assists.abs && inputs.brake > 0.88 && trackWetness > 0.35;
      brakeDecel = -inputs.brake * maxBrake * (lockupRisk ? 0.72 : 1.0);
    }
  }

  // Aerodynamic Drag + Rolling Resistance + Aquaplaning Drag
  const drsDragMult = car.drsActive ? 0.74 : 1.0;
  const wingDamageDrag = 1 + (1 - floorAeroFactor) * 0.32 + (1 - frontAeroFactor) * 0.14;
  const aeroDrag =
    0.00295 * speedMs * Math.abs(forwardSpeed) * drsDragMult * wingDamageDrag * (2 - team.baseAero * 0.5);
  const rollingDrag = (car.offTrack ? 4.8 : 0.45) + trackWetness * (car.tires.compound === 'wet' ? 0.3 : 1.1);
  const engineBraking = inputs.throttle < 0.05 && forwardSpeed > 2 ? 1.8 : 0;

  const netLongAccel =
    driveAccel + brakeDecel - Math.sign(forwardSpeed) * (aeroDrag + rollingDrag + engineBraking);

  const nextForwardSpeed = forwardSpeed + netLongAccel * dt;

  // Steering & Lateral Slip Dynamics
  // Speed-sensitive steering lock so keyboard/gamepad stays silky at 300 km/h
  const speedSteeringDamp = 1 / (1 + speedMs * 0.036);
  const maxSteerAngle = 0.44 * speedSteeringDamp;
  const damagePull =
    ((car.damage.frontWingLeft - car.damage.frontWingRight) * 0.00055 +
      suspDamageRatio * 0.045) *
    THREE.MathUtils.clamp(speedMs / 35, 0, 1);

  const targetSteerAngle =
    -inputs.steer * maxSteerAngle * assists.steeringSensitivity + damagePull;
  car.steerAngle = THREE.MathUtils.damp(car.steerAngle, targetSteerAngle, 16, dt);

  // Desired yaw rate from bicycle kinematics
  const wheelbase = 3.24;
  const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / 6, 0, 1);
  const understeerPenalty = frontAeroFactor * (car.offTrack ? 0.72 : 1.0);
  const desiredAngularVel =
    (forwardSpeed / wheelbase) * Math.tan(car.steerAngle) * understeerPenalty * speedFactor;

  // Lateral grip vs slip angle
  const gripLateral = 11.5 * totalGrip * (car.damage.rearWing < 55 ? 0.88 : 1.0);
  const yawResponse = THREE.MathUtils.clamp(gripLateral * 1.15, 4.5, 19);
  car.angularVel = THREE.MathUtils.damp(car.angularVel, desiredAngularVel, yawResponse, dt);

  // Oversteer snap if rear wing heavily damaged under fast cornering
  if (car.damage.rearWing < 50 && Math.abs(car.steerAngle) > 0.08 && speedKmh > 170) {
    car.angularVel += Math.sign(car.steerAngle) * 0.45 * dt;
  }

  car.heading += car.angularVel * dt;

  // Lateral friction dampens sideways drift velocity
  const nextLateralSpeed = THREE.MathUtils.damp(lateralSpeed, 0, gripLateral, dt);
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

  car.velocity
    .copy(_fwd)
    .multiplyScalar(nextForwardSpeed)
    .addScaledVector(_right, nextLateralSpeed);

  // Integrate position
  car.position.addScaledVector(car.velocity, dt);

  // Tire Wear & Temperature Physics
  const lateralLoad = Math.abs(car.angularVel * speedMs);
  const wearDelta =
    ((speedMs * 0.011 + lateralLoad * 0.014) * tireSpec.wearRate * dt) /
    (team.baseTireWear * upgrades.tireWear);
  car.tires.wear = Math.min(100, car.tires.wear + wearDelta);

  const targetTireTemp =
    tireSpec.optimalTemp -
    trackWetness * (car.tires.compound === 'wet' || car.tires.compound === 'inter' ? 4 : 26) +
    (1 - trackWetness) * (car.tires.compound === 'wet' ? 32 : 0) +
    lateralLoad * 0.35;
  car.tires.temp = THREE.MathUtils.damp(car.tires.temp, targetTireTemp, 0.35, dt);

  // Visual Suspension Pitch/Roll & G-Forces
  car.gForceLong = THREE.MathUtils.damp(car.gForceLong, netLongAccel / 9.81, 10, dt);
  car.gForceLat = THREE.MathUtils.damp(car.gForceLat, (car.angularVel * forwardSpeed) / 9.81, 10, dt);
  car.suspensionPitch = THREE.MathUtils.damp(car.suspensionPitch, car.gForceLong * 0.018, 12, dt);
  car.suspensionRoll = THREE.MathUtils.damp(car.suspensionRoll, -car.gForceLat * 0.022, 12, dt);
  car.wheelSpinAccum = (forwardSpeed / 0.34) * dt;

  // High-speed bottoming sparks on Spa/Suzuka compressions or curbs
  if (speedKmh > 255 && (car.onCurb || Math.abs(sample.tangent.y) > 0.06)) {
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
      ? absPitOffset + 4.5 * Math.min(1, absPitOffset / 4.0)
      : 0;
  const maxAllowedLat = track.wallDist + pitExtra - 0.92;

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
      _impactPos.set(car.position.x - nX * 0.9, car.position.y + 0.35, car.position.z - nZ * 0.9);
      events.impactWorldPos = _impactPos;

      // Component damage proportional to inward normal impact velocity
      if (impactMag > 4.5) {
        const dmgAmount = THREE.MathUtils.clamp((impactMag - 4.0) * 2.4, 2, 38);
        const localSide = nX * _right.x + nZ * _right.z;
        const localFront = nX * _fwd.x + nZ * _fwd.z;

        if (localFront < -0.25) {
          if (localSide <= 0.1) {
            car.damage.frontWingRight = Math.max(0, car.damage.frontWingRight - dmgAmount);
          }
          if (localSide >= -0.1) {
            car.damage.frontWingLeft = Math.max(0, car.damage.frontWingLeft - dmgAmount);
          }
          car.damage.suspension = Math.max(15, car.damage.suspension - dmgAmount * 0.42);
        } else if (localFront > 0.35) {
          car.damage.rearWing = Math.max(0, car.damage.rearWing - dmgAmount * 0.85);
          car.damage.powerUnit = Math.max(25, car.damage.powerUnit - dmgAmount * 0.35);
        } else {
          car.damage.floor = Math.max(20, car.damage.floor - dmgAmount * 0.55);
          car.damage.suspension = Math.max(15, car.damage.suspension - dmgAmount * 0.45);
          if (localSide > 0) {
            car.damage.frontWingLeft = Math.max(10, car.damage.frontWingLeft - dmgAmount * 0.32);
          } else {
            car.damage.frontWingRight = Math.max(10, car.damage.frontWingRight - dmgAmount * 0.32);
          }
        }
      }
    }

    // 2. Strip ANY velocity moving into the wall and preserve smooth tangential scrape momentum
    const bounceVn = vn < 0 ? Math.max(1.1, Math.min(8.5, -vn * 0.24)) : vn;
    const scrapeVt = vt * (vn < -6 ? 0.89 : 0.95);
    car.velocity.x = tX * scrapeVt + nX * bounceVn;
    car.velocity.z = tZ * scrapeVt + nZ * bounceVn;

    // 3. Deflect nose heading away from the barrier so cars glance off instead of wedging
    const fwdDotN = _fwd.x * nX + _fwd.z * nZ;
    if (fwdDotN < 0.08) {
      // Target heading slightly angled inward from the wall tangent (+-8 deg)
      const trackHeading = Math.atan2(-tX, -tZ);
      const escapeBias = sign * 0.12;
      const desiredHeading = trackHeading + escapeBias;
      let diff = desiredHeading - car.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const alignRate = fwdDotN < -0.35 ? 0.38 : 0.22;
      car.heading += diff * alignRate;
      car.angularVel *= 0.25;
    }
  }

  return events;
}
