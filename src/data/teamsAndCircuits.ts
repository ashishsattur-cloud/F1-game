import type { CircuitDefinition, CircuitId, TeamSpecs, TireCompound } from '../types/game.ts';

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
    signingBonus: 1100,
    drivers: [
      { name: 'Max Vermeer', code: 'VER', number: 1, skill: 1.03 },
      { name: 'Liam Navarro', code: 'NAV', number: 30, skill: 0.99 },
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
    signingBonus: 1300,
    drivers: [
      { name: 'Charles Laurent', code: 'LAU', number: 16, skill: 1.02 },
      { name: 'Lewis Sterling', code: 'STE', number: 44, skill: 1.01 },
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
    signingBonus: 1450,
    drivers: [
      { name: 'Lando Mercer', code: 'MER', number: 4, skill: 1.01 },
      { name: 'Oscar Vance', code: 'VAN', number: 81, skill: 0.99 },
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
    signingBonus: 1600,
    drivers: [
      { name: 'George Kent', code: 'KEN', number: 63, skill: 0.99 },
      { name: 'Andrea Bellini', code: 'BEL', number: 12, skill: 0.96 },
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
    baseAero: 0.9,
    basePower: 0.92,
    baseChassis: 0.91,
    baseTireWear: 0.92,
    contractTargetPosition: 8,
    signingBonus: 950,
    drivers: [
      { name: 'Fernando Vega', code: 'VEG', number: 14, skill: 0.97 },
      { name: 'Lance Thorne', code: 'THO', number: 18, skill: 0.93 },
    ],
  },
];

export const CIRCUITS: Record<CircuitId, CircuitDefinition> = {
  // 1. MONACO — Circuit de Monaco (Clockwise)
  monaco: {
    id: 'monaco',
    name: 'Monte Carlo Harbor',
    country: 'Monaco',
    inspiration: 'Inspired by Circuit de Monaco',
    description:
      'Tight Mediterranean street circuit with unforgiving steel barriers, steep Casino climb, ultra-slow first-gear Fairmont hairpin, covered Tunnel blast, and Swimming Pool chicane.',
    lengthKm: 3.34,
    defaultLaps: 4,
    trackWidth: 14.2,
    skyColorClear: '#c7d9e8',
    skyColorRain: '#6b7785',
    groundColor: '#3f423d',
    timeOfDay: 'golden',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 62.5,
    drsZones: [{ startT: 0.91, endT: 0.06 }],
    pitLaneRange: { entryT: 0.89, boxT: 0.965, exitT: 0.04, side: 1 },
    curbRanges: [
      { startT: 0.07, endT: 0.12, side: 'both' },
      { startT: 0.35, endT: 0.45, side: 'both' },
      { startT: 0.65, endT: 0.78, side: 'both' },
      { startT: 0.82, endT: 0.89, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Steep Casino climb · Ultra-slow Fairmont Hairpin · Covered Harbor Tunnel',
      tunnelRange: { startT: 0.525, endT: 0.635 },
    },
    points: [
      { x: 0, y: 0.4, z: 30, width: 14.2 }, // Start/finish straight
      { x: 0, y: 0.4, z: -135, width: 14.0 }, // Sainte-Devote braking
      { x: 14, y: 1.5, z: -190, width: 13.4, banking: -3 }, // Sainte-Devote right apex
      { x: 58, y: 8.8, z: -265, width: 13.4 }, // Beau Rivage steep uphill climb
      { x: 112, y: 16.2, z: -340, width: 13.2 }, // Massenet sweeping left
      { x: 175, y: 17.6, z: -348, width: 13.2 }, // Casino Square right summit
      { x: 235, y: 14.2, z: -292, width: 12.8 }, // Descent toward Mirabeau
      { x: 226, y: 10.6, z: -222, width: 12.0 }, // Mirabeau Haute sharp right
      { x: 176, y: 7.2, z: -200, width: 11.4 }, // Approach to Fairmont Hairpin
      { x: 146, y: 5.0, z: -175, width: 11.4, banking: 2.5 }, // Ultra-slow 1st-gear Fairmont Hairpin
      { x: 182, y: 3.2, z: -148, width: 11.8 }, // Fairmont exit
      { x: 242, y: 1.8, z: -136, width: 12.4 }, // Mirabeau Bas
      { x: 298, y: 1.1, z: -112, width: 12.8 }, // Portier double-right entry
      { x: 356, y: 0.6, z: -48, width: 13.2 }, // Portier exit into covered Tunnel
      { x: 368, y: 0.4, z: 68, width: 13.6, banking: -4 }, // Tunnel high-speed right kink
      { x: 325, y: 0.4, z: 185, width: 13.4 }, // Tunnel daylight exit / Nouvelle approach
      { x: 278, y: 0.4, z: 222, width: 12.4 }, // Nouvelle Chicane entry
      { x: 238, y: 0.4, z: 188, width: 12.6 }, // Nouvelle Chicane exit
      { x: 165, y: 0.4, z: 205, width: 13.2 }, // Approach to Tabac
      { x: 118, y: 0.4, z: 255, width: 12.8 }, // Tabac left along harbor
      { x: 76, y: 0.4, z: 228, width: 12.2 }, // Swimming Pool S1
      { x: 32, y: 0.4, z: 258, width: 12.2 }, // Swimming Pool S2
      { x: -18, y: 0.4, z: 245, width: 12.2 }, // La Rascasse entry
      { x: -56, y: 0.4, z: 205, width: 12.0 }, // La Rascasse hairpin
      { x: -42, y: 0.4, z: 138, width: 13.0 }, // Anthony Noghes approach
      { x: -12, y: 0.4, z: 95, width: 13.8 }, // Anthony Noghes onto pit straight
    ],
  },

  // 2. BELGIUM — Circuit de Spa-Francorchamps (Clockwise)
  spa: {
    id: 'spa',
    name: 'Ardennes Valley',
    country: 'Belgium',
    inspiration: 'Inspired by Spa-Francorchamps',
    description:
      'High-speed roller coaster through pine forests featuring La Source hairpin, the steep Eau Rouge–Raidillon valley climb, Kemmel straight, banked Pouhon, and Blanchimont.',
    lengthKm: 7.0,
    defaultLaps: 3,
    trackWidth: 16.5,
    skyColorClear: '#4A8FD9',
    skyColorRain: '#2C3A4A',
    groundColor: '#1E3323',
    barrierStyle: 'forest_armco',
    targetLapTimeSec: 75.5,
    drsZones: [
      { startT: 0.16, endT: 0.31 },
      { startT: 0.89, endT: 0.99 },
    ],
    pitLaneRange: { entryT: 0.88, boxT: 0.96, exitT: 0.055, side: -1 },
    curbRanges: [
      { startT: 0.04, endT: 0.09, side: 'both' },
      { startT: 0.11, endT: 0.17, side: 'both' },
      { startT: 0.32, endT: 0.4, side: 'both' },
      { startT: 0.56, endT: 0.65, side: 'left' },
      { startT: 0.83, endT: 0.89, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: '27 m Eau Rouge–Raidillon compression climb · Belgian red-yellow curbs',
      curbColors: ['#E10600', '#FACC15'],
    },
    points: [
      { x: 0, y: 7.4, z: 30 }, // Start/Finish straight
      { x: 0, y: 7.4, z: -130 }, // La Source braking
      { x: 34, y: 6.4, z: -175, width: 15.2 }, // La Source hairpin apex
      { x: 95, y: 1.4, z: -135, width: 15.6 }, // Steep descent toward Eau Rouge river valley (cleanly above ground)
      { x: 165, y: 2.8, z: -115, width: 15.4, banking: 5.5 }, // Eau Rouge bottom compression left
      { x: 235, y: 21.5, z: -92, width: 15.8, banking: -5.0 }, // Raidillon blind climb crest right
      { x: 355, y: 27.6, z: -38 }, // Kemmel Straight summit
      { x: 485, y: 26.0, z: 18 }, // Les Combes heavy braking
      { x: 525, y: 22.0, z: 78 }, // Les Combes right-left
      { x: 575, y: 18.0, z: 122 }, // Malmedy right
      { x: 538, y: 12.0, z: 205 }, // Approach to Bruxelles
      { x: 462, y: 9.5, z: 225 }, // Bruxelles 180 hairpin
      { x: 420, y: 8.2, z: 165 }, // Exit toward Speaker's Corner
      { x: 358, y: 7.0, z: 185 }, // Speaker's Corner (No-Name)
      { x: 325, y: 5.6, z: 282, banking: 7.0 }, // Pouhon double-left banked entry
      { x: 245, y: 5.8, z: 345, banking: 6.5 }, // Pouhon apex
      { x: 158, y: 7.0, z: 315 }, // Pif-Paf / Fagnes entry
      { x: 96, y: 8.2, z: 365 }, // Fagnes chicane exit
      { x: 12, y: 10.2, z: 358 }, // Campus right
      { x: -75, y: 10.0, z: 305 }, // Stavelot sweeping right
      { x: -165, y: 8.8, z: 242 }, // Paul Frere flat-out
      { x: -205, y: 7.4, z: 155, banking: 4.5 }, // Blanchimont high-speed left
      { x: -135, y: 7.1, z: 105 }, // Bus Stop approach
      { x: -82, y: 7.3, z: 135, width: 15.2 }, // Bus Stop chicane right-left
      { x: -28, y: 7.4, z: 95 }, // Final exit onto straight
    ],
  },

  // 3. UNITED KINGDOM — Silverstone GP Circuit (Clockwise)
  silverstone: {
    id: 'silverstone',
    name: 'Silverstone Airfield',
    country: 'United Kingdom',
    inspiration: 'Inspired by Silverstone GP',
    description:
      'Flat-out British airfield circuit famous for Copse, the high-G Maggotts–Becketts–Chapel esses, Hangar Straight, and Royal Blue British heritage kerbs.',
    lengthKm: 5.89,
    defaultLaps: 3,
    trackWidth: 17.5,
    skyColorClear: '#5D98D6',
    skyColorRain: '#364152',
    groundColor: '#2B3A29',
    barrierStyle: 'airfield_runoff',
    targetLapTimeSec: 67.5,
    drsZones: [
      { startT: 0.25, endT: 0.38 },
      { startT: 0.65, endT: 0.79 },
    ],
    pitLaneRange: { entryT: 0.89, boxT: 0.968, exitT: 0.055, side: -1 },
    curbRanges: [
      { startT: 0.07, endT: 0.19, side: 'both' },
      { startT: 0.39, endT: 0.49, side: 'both' },
      { startT: 0.53, endT: 0.65, side: 'both' },
      { startT: 0.8, endT: 0.9, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'High-G Maggotts–Becketts–Chapel sequence · British blue-red-white kerbs',
      curbColors: ['#1D4ED8', '#F8FAFC', '#DC2626'],
      runoffAccentPattern: 'silverstone_union',
    },
    points: [
      { x: 0, y: 0.4, z: 45 }, // Hamilton Straight
      { x: 0, y: 0.5, z: -155, banking: -3.5 }, // Abbey fast right
      { x: 48, y: 0.7, z: -232 }, // Farm left kink
      { x: 112, y: 1.0, z: -278 }, // Village sharp right
      { x: 184, y: 1.1, z: -242 }, // The Loop hairpin entry
      { x: 132, y: 1.0, z: -165 }, // Aintree left exit
      { x: 258, y: 0.8, z: -148 }, // Wellington Straight
      { x: 382, y: 0.8, z: -172 }, // Brooklands heavy braking
      { x: 440, y: 0.8, z: -120 }, // Luffield sweeping 180 right
      { x: 374, y: 0.7, z: -62 }, // Woodcote fast right
      { x: 332, y: 0.7, z: -4 }, // National Pit Straight
      { x: 398, y: 1.1, z: 62, banking: -4.5 }, // Copse fast right
      { x: 468, y: 2.6, z: 18, banking: 4.0 }, // Maggotts fast left crest
      { x: 528, y: 2.9, z: 82, banking: -4.5 }, // Becketts right
      { x: 580, y: 1.9, z: 32, banking: 4.0 }, // Becketts left
      { x: 632, y: 1.1, z: 118, banking: -3.5 }, // Chapel curve right
      { x: 562, y: 0.7, z: 250 }, // Hangar Straight
      { x: 464, y: 0.6, z: 342, banking: -4.0 }, // Stowe fast right
      { x: 338, y: 0.5, z: 322 }, // Hangar exit toward Vale
      { x: 245, y: 0.5, z: 268 }, // Vale left chicane
      { x: 162, y: 0.5, z: 288 }, // Vale right
      { x: 102, y: 0.4, z: 215 }, // Club corner right
      { x: 35, y: 0.4, z: 138 }, // Club exit onto Hamilton Straight
    ],
  },

  // 4. JAPAN — Suzuka International Racing Course (Figure-of-Eight Crossover)
  suzuka: {
    id: 'suzuka',
    name: 'Suzuka Crossover',
    country: 'Japan',
    inspiration: 'Inspired by Suzuka International',
    description:
      'Technical figure-eight legend featuring the flowing Sector 1 Esses, Dunlop climb, Degner underpass, banked Spoon Curve, steel truss overpass bridge, and flat-out 130R.',
    lengthKm: 5.81,
    defaultLaps: 3,
    trackWidth: 16.0,
    skyColorClear: '#559DE2',
    skyColorRain: '#344154',
    groundColor: '#253928',
    barrierStyle: 'suzuka_tecpro',
    targetLapTimeSec: 70.5,
    drsZones: [{ startT: 0.91, endT: 0.06 }],
    pitLaneRange: { entryT: 0.962, boxT: 0.018, exitT: 0.078, side: -1 },
    curbRanges: [
      { startT: 0.08, endT: 0.27, side: 'both' },
      { startT: 0.34, endT: 0.45, side: 'both' },
      { startT: 0.58, endT: 0.69, side: 'both' },
      { startT: 0.83, endT: 0.9, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Figure-8 truss crossover bridge · Banked Spoon Curve & 130R',
      bridgeArchRanges: [{ startT: 0.68, endT: 0.792, color: '#E10600' }],
    },
    points: [
      { x: 0, y: 0.5, z: 25 }, // Main straight
      { x: 0, y: 0.5, z: -185 }, // Turn 1–2 double right
      { x: 68, y: 1.4, z: -248 }, // S Curve 1 right
      { x: 122, y: 2.5, z: -215 }, // S Curve 2 left
      { x: 175, y: 3.4, z: -245 }, // S Curve 3 right
      { x: 232, y: 4.5, z: -195 }, // S Curve 4 left
      { x: 288, y: 6.0, z: -135, banking: 4.5 }, // Dunlop sweeping uphill left
      { x: 252, y: 3.0, z: -46 }, // Degner 1 right
      { x: 186, y: 0.5, z: -34 }, // Degner 2 sharp right
      { x: 148, y: 0.5, z: 25 }, // Underpass straight (directly under truss bridge!)
      { x: 152, y: 0.9, z: 102 }, // Underpass exit toward Hairpin
      { x: 196, y: 1.8, z: 156, width: 14.2 }, // Hairpin 180 left apex
      { x: 272, y: 2.5, z: 138 }, // 200R sweeping right
      { x: 368, y: 3.4, z: 215, banking: 7.5 }, // Approach to Spoon
      { x: 386, y: 4.2, z: 294, banking: 8.5 }, // Spoon Curve 1 banked
      { x: 314, y: 5.5, z: 322, banking: 7.5 }, // Spoon Curve 2 exit
      { x: 232, y: 9.4, z: 165 }, // Back straight climb toward overpass
      { x: 148, y: 13.8, z: 25 }, // Steel truss overpass bridge (13.3 m above underpass!)
      { x: 78, y: 8.4, z: 58 }, // Clean bridge descent toward 130R (clear of underpass & straight)
      { x: 34, y: 2.6, z: 142, banking: 6.0 }, // 130R ultra-fast banked left
      { x: -66, y: 1.0, z: 186, width: 14.5 }, // Casio Triangle entry
      { x: -76, y: 0.7, z: 118, width: 14.5 }, // Casio Triangle chicane exit
      { x: -12, y: 0.5, z: 102 }, // Final corner onto pit straight
    ],
  },

  // 5. ITALY — Autodromo Nazionale Monza (Clockwise)
  monza: {
    id: 'monza',
    name: 'Monza Temple of Speed',
    country: 'Italy',
    inspiration: 'Inspired by Autodromo Nazionale Monza',
    description:
      'Ultra-high-speed Italian parkland circuit featuring heavy slipstream straights, historic banked oval relic, Parabolica camber, and Italian tricolor curbs.',
    lengthKm: 5.79,
    defaultLaps: 3,
    trackWidth: 16.5,
    skyColorClear: '#58A2E8',
    skyColorRain: '#344254',
    groundColor: '#233622',
    barrierStyle: 'forest_armco',
    targetLapTimeSec: 60.5,
    drsZones: [
      { startT: 0.87, endT: 0.06 },
      { startT: 0.56, endT: 0.72 },
    ],
    pitLaneRange: { entryT: 0.88, boxT: 0.96, exitT: 0.055, side: 1 },
    curbRanges: [
      { startT: 0.07, endT: 0.16, side: 'both' },
      { startT: 0.34, endT: 0.43, side: 'both' },
      { startT: 0.48, endT: 0.56, side: 'both' },
      { startT: 0.74, endT: 0.85, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Historic banked oval relic · Parabolica camber & Italian tricolor curbs',
      curbColors: ['#009246', '#F8FAFC', '#CE2B37'],
      monzaHistoricBanking: true,
    },
    points: [
      { x: 0, y: 0.4, z: 52 }, // Main Rettifilo straight
      { x: 0, y: 0.4, z: -245 }, // Rettifilo braking
      { x: 46, y: 0.5, z: -282, width: 13.8 }, // Rettifilo chicane right
      { x: 82, y: 0.6, z: -242, width: 14.0 }, // Rettifilo chicane left exit
      { x: 170, y: 0.9, z: -275, banking: -4.0 }, // Curva Grande sweeping right
      { x: 282, y: 1.2, z: -215 }, // Curva Grande exit
      { x: 340, y: 1.2, z: -112, width: 14.0 }, // Variante della Roggia entry
      { x: 295, y: 1.2, z: -65, width: 14.0 }, // Variante della Roggia exit
      { x: 372, y: 1.6, z: 25, banking: -4.5 }, // Lesmo 1 sharp right
      { x: 360, y: 1.7, z: 145, banking: -4.0 }, // Lesmo 2 fast right
      { x: 258, y: 1.2, z: 225 }, // Curva del Serraglio straight
      { x: 168, y: 0.9, z: 292, width: 14.8 }, // Variante Ascari left entry
      { x: 110, y: 0.8, z: 255, width: 14.8 }, // Ascari right apex
      { x: 52, y: 0.7, z: 304, width: 15.0 }, // Ascari left exit
      { x: -12, y: 0.6, z: 368 }, // Back straight into Parabolica
      { x: -102, y: 0.5, z: 308, banking: -7.0 }, // Curva Parabolica banked entry
      { x: -84, y: 0.4, z: 182, banking: -6.0 }, // Parabolica sweeping exit
      { x: -18, y: 0.4, z: 120 }, // Onto main straight
    ],
  },

  // 6. BRAZIL — Interlagos / Autodromo Jose Carlos Pace (Anti-clockwise)
  interlagos: {
    id: 'interlagos',
    name: 'Interlagos Autodromo',
    country: 'Brazil',
    inspiration: 'Inspired by Autodromo Jose Carlos Pace',
    description:
      'Relentless elevation-packed Brazilian bowl featuring the plunging Senna S, sweeping Curva do Sol, technical infield hairpins, and steep Subida dos Boxes climb.',
    lengthKm: 4.31,
    defaultLaps: 4,
    trackWidth: 16.0,
    skyColorClear: '#5BA5EA',
    skyColorRain: '#384658',
    groundColor: '#293926',
    barrierStyle: 'suzuka_tecpro',
    targetLapTimeSec: 64.0,
    drsZones: [
      { startT: 0.88, endT: 0.06 },
      { startT: 0.24, endT: 0.38 },
    ],
    pitLaneRange: { entryT: 0.89, boxT: 0.96, exitT: 0.05, side: -1 },
    curbRanges: [
      { startT: 0.07, endT: 0.17, side: 'both' },
      { startT: 0.39, endT: 0.47, side: 'both' },
      { startT: 0.56, endT: 0.69, side: 'both' },
      { startT: 0.78, endT: 0.87, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Downhill Senna S plunge · Steep Subida climb & green-gold curbs',
      curbColors: ['#009C3B', '#FFDF00', '#F8FAFC'],
    },
    points: [
      { x: 0, y: 16.5, z: 45 }, // Main uphill straight
      { x: 0, y: 15.8, z: -202 }, // Senna S entry braking
      { x: -58, y: 10.5, z: -248, banking: 5.5 }, // Senna S left
      { x: -130, y: 5.5, z: -210, banking: -5.5 }, // Senna S right drop
      { x: -212, y: 3.5, z: -245, banking: 4.5 }, // Curva do Sol long left
      { x: -326, y: 2.2, z: -148 }, // Reta Oposta straight
      { x: -402, y: 1.5, z: 22 }, // Descida do Lago left
      { x: -338, y: 1.4, z: 142 }, // Approach to Ferradura
      { x: -236, y: 2.2, z: 112 }, // Ferradura sweeping right
      { x: -185, y: 3.2, z: 182 }, // Laranjinha
      { x: -240, y: 4.0, z: 252, width: 14.5 }, // Pinheirinho hairpin
      { x: -160, y: 4.5, z: 312, width: 14.5 }, // Bico de Pato hairpin
      { x: -62, y: 3.6, z: 282 }, // Mergulho sweeping left
      { x: 10, y: 7.4, z: 325, banking: 4.5 }, // Juncao sharp left uphill
      { x: 58, y: 13.8, z: 224 }, // Steep Subida dos Boxes climb
      { x: 20, y: 16.2, z: 135 }, // Final kink onto straight
    ],
  },

  // 7. SINGAPORE — Marina Bay Night Street Circuit (2023+ 19-Turn Anti-clockwise Layout)
  marina_bay: {
    id: 'marina_bay',
    name: 'Marina Bay Night Street',
    country: 'Singapore',
    inspiration: 'Inspired by Marina Bay Street Circuit',
    description:
      'Floodlit midnight street spectacle featuring the Sheares T1–3 chicane, Raffles Blvd, illuminated Anderson Bridge steel truss, Fullerton hairpin, and Marina straight.',
    lengthKm: 4.94,
    defaultLaps: 3,
    trackWidth: 14.6,
    skyColorClear: '#18294a',
    skyColorRain: '#101c33',
    groundColor: '#223047',
    isNightRace: true,
    timeOfDay: 'night',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 67.5,
    drsZones: [
      { startT: 0.91, endT: 0.06 },
      { startT: 0.39, endT: 0.56 },
      { startT: 0.72, endT: 0.85 },
    ],
    pitLaneRange: { entryT: 0.9, boxT: 0.965, exitT: 0.05, side: 1 },
    curbRanges: [
      { startT: 0.07, endT: 0.16, side: 'both' },
      { startT: 0.27, endT: 0.37, side: 'both' },
      { startT: 0.59, endT: 0.7, side: 'both' },
      { startT: 0.84, endT: 0.9, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Illuminated Anderson Bridge arch span · Tight floodlit street walls',
      bridgeArchRanges: [{ startT: 0.61, endT: 0.675, color: '#E2E8F0' }],
    },
    points: [
      { x: 0, y: 0.4, z: 42 }, // Pit straight under floodlights
      { x: 0, y: 0.4, z: -215 }, // Sheares Turn 1 braking
      { x: -78, y: 0.4, z: -278, width: 13.8 }, // Turn 2 right
      { x: -160, y: 0.4, z: -238, width: 14.0 }, // Turn 3 left onto Raffles
      { x: -305, y: 0.4, z: -265 }, // Turn 5 kink
      { x: -450, y: 0.4, z: -195 }, // Turn 7 Memorial 90 left
      { x: -470, y: 0.4, z: -65 }, // Turn 8 right
      { x: -372, y: 0.4, z: -38 }, // Turn 9 left
      { x: -382, y: 0.5, z: 78, width: 13.2 }, // Turn 10–12 Singapore Sling chicane
      { x: -305, y: 2.6, z: 128, width: 12.6 }, // Anderson Bridge truss crown
      { x: -240, y: 0.5, z: 228, width: 13.4 }, // Turn 13 Fullerton Hairpin entry
      { x: -168, y: 0.4, z: 250, width: 14.0 }, // Turn 13 exit onto Esplanade
      { x: -60, y: 0.4, z: 238 }, // 2023+ Marina high-speed straight
      { x: 48, y: 0.4, z: 242 }, // Turn 16 braking (new bypass straight!)
      { x: 92, y: 0.4, z: 186, width: 13.6 }, // Turn 17–18 Bayfront chicane
      { x: 34, y: 0.4, z: 128 }, // Turn 19 final left onto straight
    ],
  },

  // 8. MIAMI — Miami International Autodrome (Anti-clockwise)
  miami: {
    id: 'miami',
    name: 'Miami International',
    country: 'United States',
    inspiration: 'Inspired by Miami International Autodrome',
    description:
      'High-speed circuit winding around Hard Rock Stadium featuring the turquoise Turn 6–8 Marina dock, elevated Turn 14–15 overpass chicane, and cyan-coral apex curbs.',
    lengthKm: 5.41,
    defaultLaps: 3,
    trackWidth: 16.0,
    skyColorClear: '#cadce9',
    skyColorRain: '#687584',
    groundColor: '#3b4037',
    timeOfDay: 'golden',
    barrierStyle: 'suzuka_tecpro',
    targetLapTimeSec: 69.5,
    drsZones: [
      { startT: 0.9, endT: 0.06 },
      { startT: 0.33, endT: 0.49 },
      { startT: 0.69, endT: 0.83 },
    ],
    pitLaneRange: { entryT: 0.89, boxT: 0.962, exitT: 0.05, side: -1 },
    curbRanges: [
      { startT: 0.08, endT: 0.25, side: 'both' },
      { startT: 0.51, endT: 0.66, side: 'both' },
      { startT: 0.83, endT: 0.89, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Turquoise Turn 6–8 inner marina · T14–15 chicane crest & cyan-coral curbs',
      curbColors: ['#06B6D4', '#FB7185', '#F8FAFC'],
      miamiInnerMarina: true,
      runoffAccentPattern: 'miami_teal',
    },
    points: [
      { x: 0, y: 0.4, z: 42 }, // Main stadium straight
      { x: 0, y: 0.4, z: -200 }, // Turn 1 braking (90 deg left)
      { x: -75, y: 0.4, z: -238 }, // Turn 2 right kink
      { x: -156, y: 0.4, z: -206 }, // Turn 3–4 fast sweep
      { x: -238, y: 0.4, z: -258 }, // Turn 5 flick
      { x: -330, y: 0.5, z: -218, banking: 4.5 }, // Turn 6 Marina loop entry
      { x: -392, y: 0.5, z: -118, banking: 5.5 }, // Turn 7–8 long left hairpin around yachts
      { x: -318, y: 0.4, z: -44 }, // Turn 8 exit onto back sprint
      { x: -226, y: 0.4, z: -32 }, // Turn 9–10 kink
      { x: -168, y: 1.6, z: 56, width: 13.4 }, // Turn 11 tight left into underpass ramp
      { x: -222, y: 3.4, z: 125, width: 12.6 }, // Turn 12–13 technical chicane
      { x: -165, y: 4.4, z: 188, width: 12.6 }, // Turn 14–15 blind overpass crest
      { x: -102, y: 1.8, z: 160, width: 13.6 }, // Turn 16 exit onto long back straight
      { x: 52, y: 0.5, z: 265 }, // Long straight toward Turn 17
      { x: 152, y: 0.4, z: 315, width: 15.0 }, // Turn 17 heavy braking hairpin
      { x: 168, y: 0.4, z: 226 }, // Turn 17 exit
      { x: 86, y: 0.4, z: 172 }, // Turn 18–19 fast kink
      { x: 20, y: 0.4, z: 114 }, // Onto main straight
    ],
  },

  // 9. AZERBAIJAN — Baku City Circuit (Anti-clockwise)
  baku: {
    id: 'baku',
    name: 'Baku City Circuit',
    country: 'Azerbaijan',
    inspiration: 'Inspired by Baku City Circuit',
    description:
      'Street spectacle pairing a relentless 2.2 km Caspian waterfront straight with 90-degree city blocks and the razor-narrow +16 m uphill Old Town Castle bottleneck.',
    lengthKm: 6.0,
    defaultLaps: 3,
    trackWidth: 14.8,
    skyColorClear: '#62A4E0',
    skyColorRain: '#354354',
    groundColor: '#272C35',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 73.0,
    drsZones: [
      { startT: 0.86, endT: 0.07 },
      { startT: 0.16, endT: 0.25 },
    ],
    pitLaneRange: { entryT: 0.89, boxT: 0.965, exitT: 0.045, side: 1 },
    curbRanges: [
      { startT: 0.08, endT: 0.15, side: 'both' },
      { startT: 0.26, endT: 0.45, side: 'both' },
      { startT: 0.64, endT: 0.74, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: 'Narrow 9.2 m uphill +16.5 m Old Town Castle bottleneck · 2.2 km Caspian straight',
      castleBottleneckRange: { startT: 0.525, endT: 0.635 },
    },
    points: [
      { x: 0, y: 0.4, z: 88, width: 15.2 }, // Neftchilar Avenue main straight
      { x: 0, y: 0.4, z: -285, width: 14.8 }, // Turn 1 braking (90 deg left)
      { x: -110, y: 0.4, z: -308, width: 14.2 }, // Turn 2 90 deg left
      { x: -134, y: 0.4, z: -180, width: 14.4 }, // Turn 3 90 deg left
      { x: -238, y: 0.4, z: -168, width: 13.8 }, // Turn 4 90 deg right
      { x: -272, y: 0.5, z: -272, width: 13.6 }, // Turn 5–6 chicane entry
      { x: -354, y: 1.2, z: -258, width: 13.4 }, // Turn 6 exit toward Old Town
      { x: -412, y: 5.0, z: -165, width: 11.4 }, // Turn 7 tight 90 left uphill entry
      { x: -444, y: 11.2, z: -75, width: 9.2 }, // Turn 8 narrow Castle bottleneck climb
      { x: -392, y: 16.5, z: 2, width: 9.2 }, // Turn 9–10 Fortress wall crest chicane
      { x: -438, y: 11.5, z: 90, width: 10.6 }, // Turn 11–12 steep downhill left
      { x: -338, y: 5.2, z: 142, width: 13.4 }, // Turn 13–14 sweeping descent
      { x: -260, y: 1.6, z: 102, width: 14.2 }, // Turn 15 heavy braking 90 left
      { x: -226, y: 0.6, z: 202, width: 14.4 }, // Turn 16 sweeping 90 left to waterfront
      { x: -134, y: 0.4, z: 272, width: 14.8 }, // Turn 17–18 fast coastal kinks
      { x: -52, y: 0.4, z: 296, width: 15.0 }, // Turn 19–20 flat-out launch onto straight
      { x: -10, y: 0.4, z: 206, width: 15.2 }, // Straight approach
    ],
  },

  // 10. SAUDI ARABIA — Jeddah Corniche Circuit (Clockwise, Night Race)
  jeddah: {
    id: 'jeddah',
    name: 'Jeddah Corniche Night',
    country: 'Saudi Arabia',
    inspiration: 'Inspired by Jeddah Corniche Circuit',
    description:
      'Ultra-fast floodlit Red Sea street ribbon packed with sweeping high-speed esses, close concrete walls, 12-degree banked Turn 13 hairpin, and emerald night curbs.',
    lengthKm: 6.17,
    defaultLaps: 3,
    trackWidth: 14.6,
    skyColorClear: '#1b2c4e',
    skyColorRain: '#101c33',
    groundColor: '#243249',
    isNightRace: true,
    timeOfDay: 'night',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 70.5,
    drsZones: [
      { startT: 0.89, endT: 0.05 },
      { startT: 0.48, endT: 0.62 },
      { startT: 0.72, endT: 0.84 },
    ],
    pitLaneRange: { entryT: 0.9, boxT: 0.968, exitT: 0.045, side: 1 },
    curbRanges: [
      { startT: 0.06, endT: 0.16, side: 'both' },
      { startT: 0.25, endT: 0.42, side: 'both' },
      { startT: 0.64, endT: 0.73, side: 'both' },
      { startT: 0.85, endT: 0.9, side: 'both' },
    ],
    signatureFeatures: {
      signatureTrait: '12° banked Turn 13 hairpin · High-speed blind coastal walls & emerald curbs',
      curbColors: ['#10B981', '#F8FAFC'],
    },
    points: [
      { x: 0, y: 0.4, z: 52, width: 14.8 }, // Red Sea main straight
      { x: 0, y: 0.4, z: -180, width: 14.2 }, // Turn 1 braking
      { x: -45, y: 0.4, z: -234, width: 13.6 }, // Turn 1–2 tight left-right chicane
      { x: 10, y: 0.5, z: -308, width: 13.8, banking: -4.5 }, // Turn 3–4 rapid coastal esses
      { x: -28, y: 0.5, z: -392, width: 13.8, banking: 4.5 }, // Turn 5–6 fast left-right
      { x: 22, y: 0.5, z: -478, width: 14.0, banking: -4.0 }, // Turn 7–8 sweeping kink
      { x: -14, y: 0.5, z: -566, width: 14.0, banking: 4.0 }, // Turn 9–10 seaside flow
      { x: 30, y: 0.8, z: -644, width: 14.6, banking: -6.0 }, // Turn 11–12 approach
      { x: 112, y: 2.2, z: -668, width: 15.6, banking: -12.0 }, // Turn 13 12-deg banked hairpin apex
      { x: 165, y: 1.0, z: -590, width: 14.6, banking: -6.5 }, // Turn 14 exit back South
      { x: 130, y: 0.5, z: -470, width: 14.0 }, // Turn 15–17 fast sweeping kinks
      { x: 168, y: 0.5, z: -346, width: 13.8 }, // Turn 18–20 blind snake
      { x: 118, y: 0.5, z: -238, width: 14.0 }, // Turn 21 high-speed kink
      { x: 160, y: 0.4, z: -134, width: 13.4 }, // Turn 22–23 tight chicane
      { x: 120, y: 0.4, z: -14, width: 14.2 }, // Turn 24–26 fast sweep South
      { x: 158, y: 0.4, z: 142, width: 14.4 }, // Turn 27 final hairpin entry
      { x: 90, y: 0.4, z: 204, width: 14.2, banking: -4.0 }, // Turn 27 hairpin apex
      { x: 18, y: 0.4, z: 148, width: 14.6 }, // Onto main straight
    ],
  },

  // 11. UNITED STATES — Circuit of the Americas (Anti-clockwise)
  austin: {
    id: 'austin',
    name: 'Circuit of the Americas',
    country: 'United States',
    inspiration: 'Inspired by Circuit of the Americas (Austin)',
    description:
      'Dramatic Texas circuit boasting a towering +19 m blind uphill charge into Turn 1 Big Red, high-G Maggotts-style Esses, a massive back straight, and Texas star curbs.',
    lengthKm: 5.51,
    defaultLaps: 3,
    trackWidth: 16.5,
    skyColorClear: '#ccdbe6',
    skyColorRain: '#6e7682',
    groundColor: '#45413a',
    timeOfDay: 'golden',
    barrierStyle: 'airfield_runoff',
    targetLapTimeSec: 70.5,
    drsZones: [
      { startT: 0.89, endT: 0.05 },
      { startT: 0.44, endT: 0.62 },
    ],
    pitLaneRange: { entryT: 0.88, boxT: 0.96, exitT: 0.05, side: -1 },
    curbRanges: [
      { startT: 0.08, endT: 0.32, side: 'both' },
      { startT: 0.62, endT: 0.72, side: 'both' },
      { startT: 0.76, endT: 0.86, side: 'right' },
    ],
    signatureFeatures: {
      signatureTrait: '+19 m steep blind Turn 1 uphill summit · Texas star red-white-blue curbs',
      curbColors: ['#DC2626', '#F8FAFC', '#1D4ED8'],
      runoffAccentPattern: 'austin_stars',
    },
    points: [
      { x: 0, y: 2.0, z: 46 }, // Start straight
      { x: 0, y: 21.0, z: -188, width: 18.0, banking: 6.5 }, // Towering steep uphill Turn 1 summit
      { x: -64, y: 14.5, z: -222, width: 16.8, banking: 4.0 }, // Turn 1 crest exit plunge
      { x: -120, y: 8.5, z: -154 }, // Esses 1
      { x: -188, y: 6.0, z: -200 }, // Esses 2
      { x: -256, y: 4.2, z: -142 }, // Esses 3
      { x: -325, y: 3.0, z: -200 }, // Esses 4
      { x: -394, y: 2.5, z: -120, width: 15.8 }, // Turn 11 hairpin
      { x: -382, y: 2.5, z: 108 }, // Back straight middle
      { x: -348, y: 2.2, z: 314 }, // Turn 12 heavy braking
      { x: -256, y: 2.0, z: 336 }, // Stadium entry
      { x: -188, y: 2.2, z: 234 }, // Stadium hairpin
      { x: -120, y: 2.5, z: 290, banking: -4.0 }, // Carousel Turn 16–18
      { x: -40, y: 2.2, z: 256 }, // Triple apex exit
      { x: 64, y: 2.0, z: 290 }, // Turn 19
      { x: 86, y: 2.0, z: 176 }, // Turn 20
      { x: 24, y: 2.0, z: 108 }, // Onto main straight
    ],
  },
};

export const CIRCUIT_ORDER: CircuitId[] = [
  'monaco',
  'suzuka',
  'marina_bay',
  'miami',
  'baku',
  'silverstone',
  'monza',
  'interlagos',
  'jeddah',
  'spa',
  'austin',
];
