import type {
  GearSpacingPreset,
  TeamAdminBuildSpecs,
  TeamAdminConfig,
  TeamAdminSetup,
  TeamSpecs,
} from '../types/game.ts';

export const DEFAULT_TEAM_ADMIN_BUILD: TeamAdminBuildSpecs = {
  frontWingSpec: 'balanced',
  sidepodSpec: 'downwash',
  rearWingSpec: 'medium_biplane',
  floorSpec: 'balanced_venturi',
  powerUnitSpec: 'balanced_hybrid',
};

export const DEFAULT_TEAM_ADMIN_SETUP: TeamAdminSetup = {
  frontWingAngle: 26,
  rearWingAngle: 25,
  finalDriveRatio: 1.0,
  gearSpacing: 'balanced',
  diffOnThrottle: 72,
  diffOffThrottle: 58,
  frontRideHeightMm: 26,
  rearRideHeightMm: 52,
  frontSuspStiffness: 6,
  rearSuspStiffness: 5,
  frontCamberDeg: -3.0,
  rearCamberDeg: -1.7,
  brakeBiasPct: 57,
  brakeDuctCooling: 3,
  ballastFrontPct: 46,
};

export const DEFAULT_TEAM_ADMIN_CONFIG: TeamAdminConfig = {
  useCustomCarInRaces: false,
  customTeamName: 'Apex Works Engineering',
  customShortName: 'AWE',
  primaryColor: '#0F172A',
  secondaryColor: '#E10600',
  accentColor: '#38BDF8',
  build: { ...DEFAULT_TEAM_ADMIN_BUILD },
  setup: { ...DEFAULT_TEAM_ADMIN_SETUP },
};

export interface TeamAdminSetupPreset {
  id: string;
  label: string;
  summary: string;
  build: TeamAdminBuildSpecs;
  setup: TeamAdminSetup;
}

export const TEAM_ADMIN_PRESETS: TeamAdminSetupPreset[] = [
  {
    id: 'silverstone_balanced',
    label: 'Silverstone All-Round',
    summary: 'Neutral aero balance, medium gears & supple curb compliance.',
    build: { ...DEFAULT_TEAM_ADMIN_BUILD },
    setup: { ...DEFAULT_TEAM_ADMIN_SETUP },
  },
  {
    id: 'monaco_high_df',
    label: 'Monaco Max Downforce',
    summary: 'High wing angles, short acceleration gears & softer suspension over bumps.',
    build: {
      frontWingSpec: 'high_downforce',
      sidepodSpec: 'high_cooling',
      rearWingSpec: 'max_downforce',
      floorSpec: 'extreme_seal',
      powerUnitSpec: 'quali_peak',
    },
    setup: {
      frontWingAngle: 46,
      rearWingAngle: 44,
      finalDriveRatio: 1.11,
      gearSpacing: 'short_accel',
      diffOnThrottle: 62,
      diffOffThrottle: 48,
      frontRideHeightMm: 32,
      rearRideHeightMm: 62,
      frontSuspStiffness: 3,
      rearSuspStiffness: 3,
      frontCamberDeg: -3.5,
      rearCamberDeg: -2.0,
      brakeBiasPct: 56,
      brakeDuctCooling: 5,
      ballastFrontPct: 47,
    },
  },
  {
    id: 'monza_low_drag',
    label: 'Monza Low Drag',
    summary: 'Skinny spoon wings, long 8th gear & stiff low-rake floor.',
    build: {
      frontWingSpec: 'low_drag',
      sidepodSpec: 'slim_zero',
      rearWingSpec: 'low_drag',
      floorSpec: 'balanced_venturi',
      powerUnitSpec: 'quali_peak',
    },
    setup: {
      frontWingAngle: 10,
      rearWingAngle: 9,
      finalDriveRatio: 0.91,
      gearSpacing: 'long_top_speed',
      diffOnThrottle: 82,
      diffOffThrottle: 66,
      frontRideHeightMm: 20,
      rearRideHeightMm: 40,
      frontSuspStiffness: 8,
      rearSuspStiffness: 7,
      frontCamberDeg: -2.3,
      rearCamberDeg: -1.1,
      brakeBiasPct: 59,
      brakeDuctCooling: 2,
      ballastFrontPct: 45,
    },
  },
  {
    id: 'wet_weather',
    label: 'Wet Weather Setup',
    summary: 'Higher ride height for standing water, open diff & softer springs.',
    build: {
      frontWingSpec: 'high_downforce',
      sidepodSpec: 'downwash',
      rearWingSpec: 'max_downforce',
      floorSpec: 'high_clearance',
      powerUnitSpec: 'endurance_ers',
    },
    setup: {
      frontWingAngle: 39,
      rearWingAngle: 41,
      finalDriveRatio: 1.04,
      gearSpacing: 'short_accel',
      diffOnThrottle: 54,
      diffOffThrottle: 45,
      frontRideHeightMm: 38,
      rearRideHeightMm: 66,
      frontSuspStiffness: 2,
      rearSuspStiffness: 2,
      frontCamberDeg: -2.1,
      rearCamberDeg: -1.0,
      brakeBiasPct: 54,
      brakeDuctCooling: 2,
      ballastFrontPct: 45,
    },
  },
];

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampColor(v: unknown, fallback: string): string {
  if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim())) {
    return v.trim().toUpperCase();
  }
  return fallback;
}

export function sanitizeTeamAdminConfig(raw?: Partial<TeamAdminConfig> | null): TeamAdminConfig {
  const b = raw?.build;
  const s = raw?.setup;

  const frontWingSpec =
    b?.frontWingSpec === 'low_drag' || b?.frontWingSpec === 'balanced' || b?.frontWingSpec === 'high_downforce'
      ? b.frontWingSpec
      : DEFAULT_TEAM_ADMIN_BUILD.frontWingSpec;
  const sidepodSpec =
    b?.sidepodSpec === 'slim_zero' || b?.sidepodSpec === 'downwash' || b?.sidepodSpec === 'high_cooling'
      ? b.sidepodSpec
      : DEFAULT_TEAM_ADMIN_BUILD.sidepodSpec;
  const rearWingSpec =
    b?.rearWingSpec === 'low_drag' || b?.rearWingSpec === 'medium_biplane' || b?.rearWingSpec === 'max_downforce'
      ? b.rearWingSpec
      : DEFAULT_TEAM_ADMIN_BUILD.rearWingSpec;
  const floorSpec =
    b?.floorSpec === 'high_clearance' || b?.floorSpec === 'balanced_venturi' || b?.floorSpec === 'extreme_seal'
      ? b.floorSpec
      : DEFAULT_TEAM_ADMIN_BUILD.floorSpec;
  const powerUnitSpec =
    b?.powerUnitSpec === 'quali_peak' || b?.powerUnitSpec === 'balanced_hybrid' || b?.powerUnitSpec === 'endurance_ers'
      ? b.powerUnitSpec
      : DEFAULT_TEAM_ADMIN_BUILD.powerUnitSpec;

  const gearSpacing: GearSpacingPreset =
    s?.gearSpacing === 'short_accel' || s?.gearSpacing === 'balanced' || s?.gearSpacing === 'long_top_speed'
      ? s.gearSpacing
      : DEFAULT_TEAM_ADMIN_SETUP.gearSpacing;

  const customTeamName =
    typeof raw?.customTeamName === 'string' && raw.customTeamName.trim()
      ? raw.customTeamName.trim().slice(0, 32)
      : DEFAULT_TEAM_ADMIN_CONFIG.customTeamName;

  const rawShort =
    typeof raw?.customShortName === 'string'
      ? raw.customShortName.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3)
      : '';

  return {
    useCustomCarInRaces: Boolean(raw?.useCustomCarInRaces),
    customTeamName,
    customShortName: rawShort || DEFAULT_TEAM_ADMIN_CONFIG.customShortName,
    primaryColor: clampColor(raw?.primaryColor, DEFAULT_TEAM_ADMIN_CONFIG.primaryColor),
    secondaryColor: clampColor(raw?.secondaryColor, DEFAULT_TEAM_ADMIN_CONFIG.secondaryColor),
    accentColor: clampColor(raw?.accentColor, DEFAULT_TEAM_ADMIN_CONFIG.accentColor),
    build: {
      frontWingSpec,
      sidepodSpec,
      rearWingSpec,
      floorSpec,
      powerUnitSpec,
    },
    setup: {
      frontWingAngle: Math.round(clampNum(s?.frontWingAngle, 1, 50, DEFAULT_TEAM_ADMIN_SETUP.frontWingAngle)),
      rearWingAngle: Math.round(clampNum(s?.rearWingAngle, 1, 50, DEFAULT_TEAM_ADMIN_SETUP.rearWingAngle)),
      finalDriveRatio: Number(clampNum(s?.finalDriveRatio, 0.88, 1.14, DEFAULT_TEAM_ADMIN_SETUP.finalDriveRatio).toFixed(2)),
      gearSpacing,
      diffOnThrottle: Math.round(clampNum(s?.diffOnThrottle, 50, 100, DEFAULT_TEAM_ADMIN_SETUP.diffOnThrottle)),
      diffOffThrottle: Math.round(clampNum(s?.diffOffThrottle, 40, 90, DEFAULT_TEAM_ADMIN_SETUP.diffOffThrottle)),
      frontRideHeightMm: Math.round(clampNum(s?.frontRideHeightMm, 15, 45, DEFAULT_TEAM_ADMIN_SETUP.frontRideHeightMm)),
      rearRideHeightMm: Math.round(clampNum(s?.rearRideHeightMm, 35, 75, DEFAULT_TEAM_ADMIN_SETUP.rearRideHeightMm)),
      frontSuspStiffness: Math.round(clampNum(s?.frontSuspStiffness, 1, 10, DEFAULT_TEAM_ADMIN_SETUP.frontSuspStiffness)),
      rearSuspStiffness: Math.round(clampNum(s?.rearSuspStiffness, 1, 10, DEFAULT_TEAM_ADMIN_SETUP.rearSuspStiffness)),
      frontCamberDeg: Number(clampNum(s?.frontCamberDeg, -3.8, -1.8, DEFAULT_TEAM_ADMIN_SETUP.frontCamberDeg).toFixed(1)),
      rearCamberDeg: Number(clampNum(s?.rearCamberDeg, -2.4, -0.8, DEFAULT_TEAM_ADMIN_SETUP.rearCamberDeg).toFixed(1)),
      brakeBiasPct: Math.round(clampNum(s?.brakeBiasPct, 52, 62, DEFAULT_TEAM_ADMIN_SETUP.brakeBiasPct)),
      brakeDuctCooling: Math.round(clampNum(s?.brakeDuctCooling, 1, 5, DEFAULT_TEAM_ADMIN_SETUP.brakeDuctCooling)),
      ballastFrontPct: Math.round(clampNum(s?.ballastFrontPct, 44, 48, DEFAULT_TEAM_ADMIN_SETUP.ballastFrontPct)),
    },
  };
}

export interface DerivedSetupPhysics {
  gearRatios: [number, number, number, number, number, number, number, number];
  frontAeroMult: number;
  rearAeroMult: number;
  dragMult: number;
  powerPeakMult: number;
  ersHarvestMult: number;
  ersDrainMult: number;
  diffOnLock: number; // 0..1
  diffOffLock: number; // 0..1
  groundEffectMult: number;
  bottomingClearanceRatio: number;
  suspRollStiffMult: number;
  suspPitchStiffMult: number;
  curbComplianceMult: number;
  camberLateralGripMult: number;
  camberThermalMult: number;
  brakeBiasFrontRatio: number; // 0.52..0.62
  brakeCoolMult: number;
  ballastFrontRatio: number; // 0.44..0.48
  carMassKg: number;
}

export interface TeamAdminDerivedProjection {
  effectiveTeam: TeamSpecs;
  physics: DerivedSetupPhysics;
  telemetry: {
    projectedTopSpeedKmh: number;
    projectedCornerG: number;
    zeroTo200Sec: number;
    aeroBalanceFrontPct: number;
    dragCoefficientIndex: number;
    gear8VmaxKmh: number;
  };
}

const BASE_GEAR_RATIOS: [number, number, number, number, number, number, number, number] = [
  3.25, 2.48, 1.96, 1.59, 1.32, 1.12, 0.97, 0.85,
];

export function computeTeamAdminDerivedSpecs(
  config: TeamAdminConfig,
  baseTeam: TeamSpecs
): TeamAdminDerivedProjection {
  const b = config.build;
  const s = config.setup;

  const fwSpecAero = b.frontWingSpec === 'high_downforce' ? 1.055 : b.frontWingSpec === 'low_drag' ? 0.935 : 1.0;
  const fwSpecDrag = b.frontWingSpec === 'high_downforce' ? 1.045 : b.frontWingSpec === 'low_drag' ? 0.925 : 1.0;

  const rwSpecAero = b.rearWingSpec === 'max_downforce' ? 1.065 : b.rearWingSpec === 'low_drag' ? 0.92 : 1.0;
  const rwSpecDrag = b.rearWingSpec === 'max_downforce' ? 1.075 : b.rearWingSpec === 'low_drag' ? 0.885 : 1.0;

  const sidepodDrag = b.sidepodSpec === 'slim_zero' ? 0.96 : b.sidepodSpec === 'high_cooling' ? 1.035 : 1.0;
  const sidepodCool = b.sidepodSpec === 'slim_zero' ? 0.89 : b.sidepodSpec === 'high_cooling' ? 1.18 : 1.02;

  const floorSeal = b.floorSpec === 'extreme_seal' ? 1.06 : b.floorSpec === 'high_clearance' ? 0.955 : 1.01;
  const puPower = b.powerUnitSpec === 'quali_peak' ? 1.035 : b.powerUnitSpec === 'endurance_ers' ? 0.985 : 1.01;
  const puHarvest = b.powerUnitSpec === 'endurance_ers' ? 1.24 : b.powerUnitSpec === 'quali_peak' ? 0.9 : 1.04;
  const puDrain = b.powerUnitSpec === 'quali_peak' ? 1.18 : b.powerUnitSpec === 'endurance_ers' ? 0.82 : 1.0;

  // Wing angle contributions (25 = 1.0 baseline)
  const fwAngleMult = 0.88 + (s.frontWingAngle / 50) * 0.24; // 0.88..1.12
  const rwAngleMult = 0.87 + (s.rearWingAngle / 50) * 0.26; // 0.87..1.13
  const wingDragSlope = 0.84 + ((s.frontWingAngle * 0.35 + s.rearWingAngle * 0.65) / 50) * 0.34;

  // Rake angle (rear - front ride height): optimal rake boosts diffuser seal; too low front increases bottoming
  const rakeMm = Math.max(5, s.rearRideHeightMm - s.frontRideHeightMm);
  const rakeAeroBonus = 1 + ((rakeMm - 24) / 40) * 0.04;
  const lowRideSeal = 1 + ((30 - s.frontRideHeightMm) / 30) * 0.045;
  const groundEffectMult = floorSeal * rakeAeroBonus * lowRideSeal;

  // Gear ratios scaled by final drive & gear spacing curve
  const spacingCurve =
    s.gearSpacing === 'short_accel'
      ? [1.05, 1.05, 1.04, 1.035, 1.03, 1.025, 1.02, 1.02]
      : s.gearSpacing === 'long_top_speed'
        ? [0.96, 0.955, 0.95, 0.945, 0.94, 0.935, 0.93, 0.92]
        : [1, 1, 1, 1, 1, 1, 1, 1];
  const gearRatios = BASE_GEAR_RATIOS.map((r, i) =>
    Number((r * s.finalDriveRatio * spacingCurve[i]).toFixed(3))
  ) as [number, number, number, number, number, number, number, number];

  // Camber grip vs tire thermal trade-off
  const avgNegCamber = (Math.abs(s.frontCamberDeg) + Math.abs(s.rearCamberDeg)) * 0.5; // ~1.3..3.1
  const camberLateralGripMult = 0.965 + (avgNegCamber - 1.5) * 0.032; // up to ~+5% corner bite
  const camberThermalMult = 0.94 + Math.max(0, avgNegCamber - 2.0) * 0.085;

  // Suspension stiffness (1..10): stiffer improves steering response & aero platform, softer rides curbs smoothly
  const avgStiff = (s.frontSuspStiffness + s.rearSuspStiffness) * 0.5;
  const suspRollStiffMult = 0.72 + (avgStiff / 10) * 0.56;
  const suspPitchStiffMult = 0.76 + (avgStiff / 10) * 0.48;
  const curbComplianceMult = 1.12 - (avgStiff / 10) * 0.24;

  // Brake duct drag vs cooling
  const brakeCoolMult = sidepodCool * (0.8 + s.brakeDuctCooling * 0.11);
  const brakeDuctDrag = 0.985 + (s.brakeDuctCooling - 1) * 0.008;

  const frontAeroMult = fwSpecAero * fwAngleMult;
  const rearAeroMult = rwSpecAero * rwAngleMult;
  const dragMult = fwSpecDrag * rwSpecDrag * sidepodDrag * wingDragSlope * brakeDuctDrag;

  // Mass slight variance with ballast/cooling kit (798..812 kg)
  const carMassKg =
    798 +
    (b.sidepodSpec === 'high_cooling' ? 5 : b.sidepodSpec === 'slim_zero' ? 0 : 2) +
    (b.floorSpec === 'extreme_seal' ? 3 : 1);

  const effectiveTeam: TeamSpecs = config.useCustomCarInRaces
    ? {
        ...baseTeam,
        name: config.customTeamName,
        shortName: config.customShortName,
        primaryColor: config.primaryColor,
        secondaryColor: config.secondaryColor,
        accentColor: config.accentColor,
        haloColor: config.primaryColor,
        baseAero: Number((1.015 * ((frontAeroMult + rearAeroMult) * 0.5) * groundEffectMult).toFixed(3)),
        basePower: Number((1.015 * puPower).toFixed(3)),
        baseChassis: Number((1.015 * camberLateralGripMult).toFixed(3)),
        baseTireWear: Number((1.01 / camberThermalMult).toFixed(3)),
      }
    : baseTeam;

  // Calculate projected telemetry for UI feedback
  const topGearVmaxKmh = Math.round((12200 / (132 * gearRatios[7])) * 3.6);
  const aeroSpeedLimitKmh = Math.round(344 * (puPower / Math.sqrt(dragMult)));
  const projectedTopSpeedKmh = Math.min(topGearVmaxKmh, aeroSpeedLimitKmh);
  const overallAero = ((frontAeroMult + rearAeroMult) * 0.5) * groundEffectMult;
  const projectedCornerG = Number((4.85 * overallAero * camberLateralGripMult).toFixed(2));
  const zeroTo200Sec = Number((4.45 / (puPower * Math.pow(s.finalDriveRatio, 0.35))).toFixed(2));
  const aeroBalanceFrontPct = Math.round((frontAeroMult / (frontAeroMult + rearAeroMult)) * 100);

  return {
    effectiveTeam,
    physics: {
      gearRatios,
      frontAeroMult,
      rearAeroMult,
      dragMult,
      powerPeakMult: puPower,
      ersHarvestMult: puHarvest,
      ersDrainMult: puDrain,
      diffOnLock: s.diffOnThrottle / 100,
      diffOffLock: s.diffOffThrottle / 100,
      groundEffectMult,
      bottomingClearanceRatio: s.frontRideHeightMm / 26,
      suspRollStiffMult,
      suspPitchStiffMult,
      curbComplianceMult,
      camberLateralGripMult,
      camberThermalMult,
      brakeBiasFrontRatio: s.brakeBiasPct / 100,
      brakeCoolMult,
      ballastFrontRatio: s.ballastFrontPct / 100,
      carMassKg,
    },
    telemetry: {
      projectedTopSpeedKmh,
      projectedCornerG,
      zeroTo200Sec,
      aeroBalanceFrontPct,
      dragCoefficientIndex: Number(dragMult.toFixed(2)),
      gear8VmaxKmh: topGearVmaxKmh,
    },
  };
}
