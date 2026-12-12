import { CircuitDefinition, CircuitId, TeamSpecs, TireCompound } from '../types/game';

export const F1_POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export const TIRE_COMPOUND_SPECS: Record<
  TireCompound,
  {
    label: string;
    short: string;
    color: string;
    dryGrip: number;
    wetGrip: number;
    wearRate: number;
    optimalTemp: number;
  }
> = {
  soft: {
    label: 'Soft (C5)',
    short: 'S',
    color: '#EF4444',
    dryGrip: 1.12,
    wetGrip: 0.44,
    wearRate: 1.45,
    optimalTemp: 98,
  },
  medium: {
    label: 'Medium (C3)',
    short: 'M',
    color: '#F59E0B',
    dryGrip: 1.04,
    wetGrip: 0.48,
    wearRate: 1.0,
    optimalTemp: 92,
  },
  hard: {
    label: 'Hard (C1)',
    short: 'H',
    color: '#E2E8F0',
    dryGrip: 0.97,
    wetGrip: 0.5,
    wearRate: 0.68,
    optimalTemp: 88,
  },
  inter: {
    label: 'Intermediate',
    short: 'I',
    color: '#10B981',
    dryGrip: 0.86,
    wetGrip: 0.98,
    wearRate: 1.15,
    optimalTemp: 76,
  },
  wet: {
    label: 'Full Wet',
    short: 'W',
    color: '#06B6D4',
    dryGrip: 0.74,
    wetGrip: 1.08,
    wearRate: 1.25,
    optimalTemp: 66,
  },
};

export const TEAMS: TeamSpecs[] = [
  {
    id: 'cobalt_bull',
    name: 'Cobalt Bull Racing',
    shortName: 'CBR',
    primaryColor: '#132448',
    secondaryColor: '#E10600',
    accentColor: '#FACC15',
    haloColor: '#132448',
    tier: 1,
    baseAero: 1.04,
    basePower: 1.03,
    baseChassis: 1.03,
    baseTireWear: 1.02,
    contractTargetPosition: 2,
    signingBonus: 1800,
    drivers: [
      { name: 'Max Vermeer', code: 'VER', number: 1, skill: 0.99 },
      { name: 'Liam Navarro', code: 'NAV', number: 30, skill: 0.93 },
    ],
  },
  {
    id: 'scuderia_rosso',
    name: 'Scuderia Rosso',
    shortName: 'SSR',
    primaryColor: '#DC0000',
    secondaryColor: '#111827',
    accentColor: '#FACC15',
    haloColor: '#DC0000',
    tier: 1,
    baseAero: 1.02,
    basePower: 1.04,
    baseChassis: 1.01,
    baseTireWear: 1.0,
    contractTargetPosition: 3,
    signingBonus: 2200,
    drivers: [
      { name: 'Charles Laurent', code: 'LAU', number: 16, skill: 0.98 },
      { name: 'Lewis Sterling', code: 'STE', number: 44, skill: 0.97 },
    ],
  },
  {
    id: 'papaya_gp',
    name: 'Papaya Works GP',
    shortName: 'PWG',
    primaryColor: '#FF8000',
    secondaryColor: '#0F172A',
    accentColor: '#06B6D4',
    haloColor: '#0F172A',
    tier: 2,
    baseAero: 1.03,
    basePower: 1.0,
    baseChassis: 1.01,
    baseTireWear: 1.02,
    contractTargetPosition: 4,
    signingBonus: 2800,
    drivers: [
      { name: 'Lando Mercer', code: 'MER', number: 4, skill: 0.97 },
      { name: 'Oscar Vance', code: 'VAN', number: 81, skill: 0.95 },
    ],
  },
  {
    id: 'silver_arrows',
    name: 'Silver Arrows Motorsport',
    shortName: 'SAM',
    primaryColor: '#1E293B',
    secondaryColor: '#00D2BE',
    accentColor: '#E2E8F0',
    haloColor: '#00D2BE',
    tier: 2,
    baseAero: 0.98,
    basePower: 1.01,
    baseChassis: 0.99,
    baseTireWear: 0.98,
    contractTargetPosition: 5,
    signingBonus: 3200,
    drivers: [
      { name: 'George Kent', code: 'KEN', number: 63, skill: 0.95 },
      { name: 'Andrea Bellini', code: 'BEL', number: 12, skill: 0.91 },
    ],
  },
  {
    id: 'emerald_aston',
    name: 'Emerald Grand Prix',
    shortName: 'EGP',
    primaryColor: '#006F62',
    secondaryColor: '#0A1916',
    accentColor: '#CEDC00',
    haloColor: '#006F62',
    tier: 3,
    baseAero: 0.94,
    basePower: 0.96,
    baseChassis: 0.95,
    baseTireWear: 0.95,
    contractTargetPosition: 7,
    signingBonus: 4200,
    drivers: [
      { name: 'Fernando Vega', code: 'VEG', number: 14, skill: 0.94 },
      { name: 'Lance Thorne', code: 'THO', number: 18, skill: 0.88 },
    ],
  },
];

export const CIRCUITS: Record<CircuitId, CircuitDefinition> = {
  monaco: {
    id: 'monaco',
    name: 'Monte Carlo Harbor',
    country: 'Monaco',
    inspiration: 'Inspired by Circuit de Monaco',
    description:
      'Tight Mediterranean street circuit with unforgiving steel barriers, steep Casino climb, slow Fairmont hairpin, and harbor chicane.',
    lengthKm: 3.34,
    defaultLaps: 4,
    trackWidth: 14.5,
    skyColorClear: '#5BA4E5',
    skyColorRain: '#3A4A5E',
    groundColor: '#262C36',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 58.4,
    drsZones: [{ startT: 0.9, endT: 0.07 }],
    pitLaneRange: { entryT: 0.89, boxT: 0.962, exitT: 0.035, side: 1 },
    curbRanges: [
      { startT: 0.08, endT: 0.14, side: 'both' },
      { startT: 0.34, endT: 0.44, side: 'right' },
      { startT: 0.66, endT: 0.74, side: 'both' },
      { startT: 0.82, endT: 0.89, side: 'left' },
    ],
    points: [
      { x: 0, y: 0.2, z: 0 }, // Pit straight start
      { x: 0, y: 0.5, z: -180 }, // Sainte-Devote entry
      { x: 52, y: 6.5, z: -265 }, // Beau Rivage uphill
      { x: 135, y: 12.5, z: -295 }, // Massenet
      { x: 205, y: 13.0, z: -245 }, // Casino Square
      { x: 250, y: 8.5, z: -165 }, // Mirabeau Haute
      { x: 198, y: 4.5, z: -138 }, // Fairmont Hairpin entry
      { x: 246, y: 2.0, z: -82 }, // Fairmont Hairpin exit
      { x: 295, y: 0.6, z: -30 }, // Portier
      { x: 325, y: 0.3, z: 95 }, // Tunnel sweeping kink
      { x: 265, y: 0.3, z: 225 }, // Nouvelle Chicane
      { x: 185, y: 0.3, z: 215 }, // Tabac Harbor
      { x: 115, y: 0.3, z: 255 }, // Swimming Pool S1
      { x: 52, y: 0.3, z: 210 }, // Swimming Pool S2
      { x: -12, y: 0.3, z: 235 }, // La Rascasse hairpin
      { x: -38, y: 0.3, z: 145 }, // Anthony Noghes
      { x: -4, y: 0.2, z: 75 }, // Main straight approach
    ],
  },

  spa: {
    id: 'spa',
    name: 'Ardennes Valley',
    country: 'Belgium',
    inspiration: 'Inspired by Spa-Francorchamps',
    description:
      'High-speed roller coaster through pine forests featuring the steep Eau Rouge compression, Kemmel straight slipstream, and sweeping Pouhon.',
    lengthKm: 7.0,
    defaultLaps: 3,
    trackWidth: 16.5,
    skyColorClear: '#4A8FD9',
    skyColorRain: '#2C3A4A',
    groundColor: '#1E3323',
    barrierStyle: 'forest_armco',
    targetLapTimeSec: 74.2,
    drsZones: [
      { startT: 0.17, endT: 0.32 },
      { startT: 0.89, endT: 0.99 },
    ],
    pitLaneRange: { entryT: 0.88, boxT: 0.96, exitT: 0.06, side: -1 },
    curbRanges: [
      { startT: 0.03, endT: 0.08, side: 'right' },
      { startT: 0.11, endT: 0.18, side: 'both' },
      { startT: 0.34, endT: 0.42, side: 'both' },
      { startT: 0.56, endT: 0.64, side: 'left' },
      { startT: 0.82, endT: 0.89, side: 'both' },
    ],
    points: [
      { x: 0, y: 2.0, z: 40 }, // Grid straight
      { x: 0, y: 2.0, z: -135 }, // La Source hairpin
      { x: 65, y: 0.2, z: -155 }, // Descent toward Eau Rouge
      { x: 145, y: 1.0, z: -115 }, // Eau Rouge bottom
      { x: 215, y: 13.5, z: -65 }, // Raidillon crest
      { x: 350, y: 18.0, z: 10 }, // Kemmel Straight
      { x: 485, y: 17.5, z: 75 }, // Les Combes braking
      { x: 530, y: 14.0, z: 155 }, // Malmedy
      { x: 465, y: 9.0, z: 245 }, // Bruxelles hairpin
      { x: 365, y: 6.0, z: 225 }, // No-Name corner
      { x: 295, y: 4.0, z: 315 }, // Pouhon double-left entry
      { x: 205, y: 3.5, z: 365 }, // Pouhon exit
      { x: 95, y: 5.5, z: 325 }, // Fagnes chicane
      { x: -10, y: 7.0, z: 360 }, // Stavelot
      { x: -135, y: 6.5, z: 295 }, // Paul Frere
      { x: -185, y: 4.5, z: 185 }, // Blanchimont high-speed left
      { x: -105, y: 2.5, z: 105 }, // Bus Stop chicane
      { x: -35, y: 2.0, z: 95 }, // Final corner onto straight
    ],
  },

  silverstone: {
    id: 'silverstone',
    name: 'Silverstone Airfield',
    country: 'United Kingdom',
    inspiration: 'Inspired by Silverstone GP',
    description:
      'Flat-out British airfield circuit famous for Copse, the rhythmic Maggotts–Becketts–Chapel esses, and the Hangar Straight.',
    lengthKm: 5.89,
    defaultLaps: 3,
    trackWidth: 17.0,
    skyColorClear: '#5D98D6',
    skyColorRain: '#364152',
    groundColor: '#2B3A29',
    barrierStyle: 'airfield_runoff',
    targetLapTimeSec: 65.5,
    drsZones: [
      { startT: 0.25, endT: 0.39 },
      { startT: 0.65, endT: 0.79 },
    ],
    pitLaneRange: { entryT: 0.89, boxT: 0.97, exitT: 0.06, side: -1 },
    curbRanges: [
      { startT: 0.07, endT: 0.14, side: 'both' },
      { startT: 0.4, endT: 0.48, side: 'left' },
      { startT: 0.51, endT: 0.64, side: 'both' },
      { startT: 0.8, endT: 0.9, side: 'both' },
    ],
    points: [
      { x: 0, y: 0.3, z: 20 }, // Hamilton straight
      { x: 0, y: 0.4, z: -175 }, // Abbey fast right
      { x: 75, y: 0.8, z: -245 }, // Farm curve
      { x: 155, y: 1.0, z: -205 }, // Village right
      { x: 135, y: 1.0, z: -135 }, // The Loop hairpin
      { x: 215, y: 0.6, z: -60 }, // Wellington Straight
      { x: 350, y: 0.6, z: 35 }, // Brooklands braking
      { x: 385, y: 0.6, z: 125 }, // Luffield sweeping right
      { x: 310, y: 0.5, z: 170 }, // Woodcote
      { x: 340, y: 0.8, z: 265 }, // Copse fast right
      { x: 435, y: 1.4, z: 300 }, // Maggotts entry
      { x: 475, y: 1.2, z: 245 }, // Becketts left-right
      { x: 525, y: 0.8, z: 265 }, // Chapel curve
      { x: 535, y: 0.6, z: 125 }, // Hangar Straight
      { x: 495, y: 0.5, z: -30 }, // Stowe fast right
      { x: 365, y: 0.4, z: -95 }, // Vale
      { x: 245, y: 0.4, z: -15 }, // Club corner entry
      { x: 95, y: 0.3, z: 95 }, // Club exit onto straight
    ],
  },

  suzuka: {
    id: 'suzuka',
    name: 'Suzuka Crossover',
    country: 'Japan',
    inspiration: 'Inspired by Suzuka International',
    description:
      'Technical figure-eight legend featuring the flowing Sector 1 Esses, Degner, Spoon Curve, an authentic bridge crossover, and flat-out 130R.',
    lengthKm: 5.81,
    defaultLaps: 3,
    trackWidth: 16.0,
    skyColorClear: '#559DE2',
    skyColorRain: '#344154',
    groundColor: '#253928',
    barrierStyle: 'suzuka_tecpro',
    targetLapTimeSec: 68.0,
    drsZones: [{ startT: 0.9, endT: 0.07 }],
    pitLaneRange: { entryT: 0.88, boxT: 0.96, exitT: 0.06, side: 1 },
    curbRanges: [
      { startT: 0.08, endT: 0.25, side: 'both' },
      { startT: 0.34, endT: 0.44, side: 'right' },
      { startT: 0.58, endT: 0.68, side: 'both' },
      { startT: 0.82, endT: 0.9, side: 'both' },
    ],
    points: [
      { x: 0, y: 0.5, z: 20 }, // Main straight
      { x: 0, y: 0.5, z: -195 }, // Turn 1-2
      { x: 85, y: 1.5, z: -245 }, // S Curve 1
      { x: 135, y: 2.0, z: -185 }, // S Curve 2
      { x: 195, y: 2.5, z: -225 }, // S Curve 3
      { x: 255, y: 3.5, z: -165 }, // Dunlop uphill
      { x: 245, y: 2.5, z: -65 }, // Degner 1 (passes under bridge soon)
      { x: 175, y: 0.5, z: -55 }, // Degner 2 underpass side
      { x: 115, y: 0.5, z: 25 }, // Underpass exit
      { x: 145, y: 1.5, z: 135 }, // Hairpin
      { x: 245, y: 2.0, z: 165 }, // 200R sweep
      { x: 355, y: 2.5, z: 245 }, // Spoon Curve entry
      { x: 315, y: 4.5, z: 315 }, // Spoon exit
      { x: 185, y: 9.5, z: 175 }, // Back straight climb toward crossover
      { x: 140, y: 11.5, z: -20 }, // Overpass bridge (directly above underpass!)
      { x: 95, y: 7.5, z: 65 }, // Descend after bridge
      { x: 15, y: 2.5, z: 185 }, // 130R ultra-fast left
      { x: -55, y: 0.8, z: 155 }, // Casio Triangle chicane
      { x: -18, y: 0.5, z: 100 }, // Onto main straight
    ],
  },
};

export const CIRCUIT_ORDER: CircuitId[] = ['monaco', 'spa', 'silverstone', 'suzuka'];
