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
    signingBonus: 1800,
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
    signingBonus: 2200,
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
    signingBonus: 2800,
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
    signingBonus: 3200,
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
    baseAero: 0.94,
    basePower: 0.96,
    baseChassis: 0.95,
    baseTireWear: 0.95,
    contractTargetPosition: 7,
    signingBonus: 4200,
    drivers: [
      { name: 'Fernando Vega', code: 'VEG', number: 14, skill: 0.98 },
      { name: 'Lance Thorne', code: 'THO', number: 18, skill: 0.94 },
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
      'Tight Mediterranean street circuit with unforgiving steel barriers, steep Casino climb, slow Fairmont hairpin, Tunnel blast, and Swimming Pool complex.',
    lengthKm: 3.34,
    defaultLaps: 4,
    trackWidth: 14.5,
    skyColorClear: '#5BA4E5',
    skyColorRain: '#3A4A5E',
    groundColor: '#262C36',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 61.5,
    drsZones: [{ startT: 0.91, endT: 0.06 }],
    pitLaneRange: { entryT: 0.89, boxT: 0.965, exitT: 0.04, side: 1 },
    curbRanges: [
      { startT: 0.07, endT: 0.12, side: 'both' },
      { startT: 0.35, endT: 0.45, side: 'both' },
      { startT: 0.63, endT: 0.78, side: 'both' },
      { startT: 0.82, endT: 0.89, side: 'both' },
    ],
    points: [
      { x: 0, y: 0.3, z: 30 }, // Start/finish straight
      { x: 0, y: 0.3, z: -135 }, // Sainte-Devote braking
      { x: 14, y: 0.8, z: -190 }, // Sainte-Devote right apex
      { x: 58, y: 5.5, z: -265 }, // Beau Rivage uphill climb
      { x: 112, y: 11.2, z: -340 }, // Massenet sweeping left
      { x: 175, y: 12.8, z: -348 }, // Casino Square right
      { x: 235, y: 10.5, z: -292 }, // Descent toward Mirabeau
      { x: 222, y: 7.5, z: -222 }, // Mirabeau Haute sharp right
      { x: 158, y: 4.5, z: -205 }, // Approach to Fairmont Hairpin
      { x: 152, y: 3.2, z: -152 }, // Fairmont Hairpin apex (180 deg)
      { x: 228, y: 1.8, z: -136 }, // Mirabeau Bas
      { x: 298, y: 0.8, z: -112 }, // Portier double-right entry
      { x: 356, y: 0.4, z: -48 }, // Portier exit into Tunnel
      { x: 368, y: 0.3, z: 68 }, // Tunnel high-speed right kink
      { x: 325, y: 0.3, z: 185 }, // Harbor exit / Nouvelle approach
      { x: 278, y: 0.3, z: 222 }, // Nouvelle Chicane entry
      { x: 238, y: 0.3, z: 188 }, // Nouvelle Chicane exit
      { x: 165, y: 0.3, z: 205 }, // Approach to Tabac
      { x: 118, y: 0.3, z: 255 }, // Tabac left along harbor
      { x: 76, y: 0.3, z: 228 }, // Swimming Pool S1
      { x: 32, y: 0.3, z: 258 }, // Swimming Pool S2
      { x: -18, y: 0.3, z: 245 }, // La Rascasse entry
      { x: -56, y: 0.3, z: 205 }, // La Rascasse hairpin
      { x: -42, y: 0.3, z: 138 }, // Anthony Noghes approach
      { x: -12, y: 0.3, z: 95 }, // Anthony Noghes onto pit straight
    ],
  },

  // 2. BELGIUM — Circuit de Spa-Francorchamps (Clockwise)
  spa: {
    id: 'spa',
    name: 'Ardennes Valley',
    country: 'Belgium',
    inspiration: 'Inspired by Spa-Francorchamps',
    description:
      'High-speed roller coaster through pine forests featuring La Source hairpin, the steep Eau Rouge compression, Kemmel straight, Pouhon, and Blanchimont.',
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
    points: [
      { x: 0, y: 3.5, z: 30 }, // Start/Finish straight
      { x: 0, y: 3.5, z: -130 }, // La Source braking
      { x: 34, y: 2.8, z: -175 }, // La Source hairpin apex
      { x: 95, y: 0.4, z: -135 }, // Descent toward Eau Rouge
      { x: 165, y: 1.0, z: -115 }, // Eau Rouge bottom left
      { x: 235, y: 13.5, z: -92 }, // Raidillon crest right
      { x: 355, y: 18.5, z: -38 }, // Kemmel Straight climb
      { x: 485, y: 18.0, z: 18 }, // Les Combes heavy braking
      { x: 525, y: 15.5, z: 78 }, // Les Combes right-left
      { x: 575, y: 13.0, z: 122 }, // Malmedy right
      { x: 538, y: 8.5, z: 205 }, // Approach to Bruxelles
      { x: 462, y: 6.5, z: 225 }, // Bruxelles 180 hairpin
      { x: 420, y: 5.5, z: 165 }, // Exit toward Speaker's Corner
      { x: 358, y: 4.5, z: 185 }, // Speaker's Corner (No-Name)
      { x: 325, y: 3.5, z: 282 }, // Pouhon double-left entry
      { x: 245, y: 3.5, z: 345 }, // Pouhon apex
      { x: 158, y: 4.5, z: 315 }, // Pif-Paf / Fagnes entry
      { x: 96, y: 5.5, z: 365 }, // Fagnes chicane exit
      { x: 12, y: 7.0, z: 358 }, // Campus right
      { x: -75, y: 6.8, z: 305 }, // Stavelot sweeping right
      { x: -165, y: 5.8, z: 242 }, // Paul Frere flat-out
      { x: -205, y: 4.5, z: 155 }, // Blanchimont high-speed left
      { x: -135, y: 3.5, z: 105 }, // Bus Stop approach
      { x: -82, y: 3.5, z: 135 }, // Bus Stop chicane right-left
      { x: -28, y: 3.5, z: 95 }, // Final exit onto straight
    ],
  },

  // 3. UNITED KINGDOM — Silverstone GP Circuit (Clockwise)
  silverstone: {
    id: 'silverstone',
    name: 'Silverstone Airfield',
    country: 'United Kingdom',
    inspiration: 'Inspired by Silverstone GP',
    description:
      'Flat-out British airfield circuit famous for the Village–Loop infield, Brooklands–Luffield arena, Copse, Maggotts–Becketts–Chapel esses, and Hangar Straight.',
    lengthKm: 5.89,
    defaultLaps: 3,
    trackWidth: 17.0,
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
    points: [
      { x: 0, y: 0.3, z: 45 }, // Hamilton Straight
      { x: 0, y: 0.4, z: -155 }, // Abbey fast right
      { x: 48, y: 0.6, z: -232 }, // Farm left kink
      { x: 112, y: 0.9, z: -278 }, // Village sharp right
      { x: 184, y: 1.0, z: -242 }, // The Loop hairpin entry
      { x: 132, y: 1.0, z: -165 }, // Aintree left exit
      { x: 258, y: 0.7, z: -148 }, // Wellington Straight
      { x: 382, y: 0.7, z: -172 }, // Brooklands heavy braking
      { x: 440, y: 0.7, z: -120 }, // Luffield sweeping 180 right
      { x: 374, y: 0.6, z: -62 }, // Woodcote fast right
      { x: 332, y: 0.6, z: -4 }, // National Pit Straight
      { x: 398, y: 0.8, z: 62 }, // Copse fast right
      { x: 468, y: 1.2, z: 18 }, // Maggotts fast left
      { x: 528, y: 1.3, z: 82 }, // Becketts right
      { x: 580, y: 1.0, z: 32 }, // Becketts left
      { x: 632, y: 0.8, z: 118 }, // Chapel curve right
      { x: 562, y: 0.6, z: 250 }, // Hangar Straight
      { x: 464, y: 0.5, z: 342 }, // Stowe fast right
      { x: 338, y: 0.4, z: 322 }, // Hangar exit toward Vale
      { x: 245, y: 0.4, z: 268 }, // Vale left chicane
      { x: 162, y: 0.4, z: 288 }, // Vale right
      { x: 102, y: 0.3, z: 215 }, // Club corner right
      { x: 35, y: 0.3, z: 138 }, // Club exit onto Hamilton Straight
    ],
  },

  // 4. JAPAN — Suzuka International Racing Course (Figure-of-Eight Crossover)
  suzuka: {
    id: 'suzuka',
    name: 'Suzuka Crossover',
    country: 'Japan',
    inspiration: 'Inspired by Suzuka International',
    description:
      'Technical figure-eight legend featuring the flowing Sector 1 Esses, Dunlop climb, Degner underpass, Spoon Curve, authentic overpass bridge, and flat-out 130R.',
    lengthKm: 5.81,
    defaultLaps: 3,
    trackWidth: 16.0,
    skyColorClear: '#559DE2',
    skyColorRain: '#344154',
    groundColor: '#253928',
    barrierStyle: 'suzuka_tecpro',
    targetLapTimeSec: 70.5,
    drsZones: [{ startT: 0.91, endT: 0.06 }],
    pitLaneRange: { entryT: 0.89, boxT: 0.965, exitT: 0.055, side: 1 },
    curbRanges: [
      { startT: 0.08, endT: 0.27, side: 'both' },
      { startT: 0.34, endT: 0.45, side: 'both' },
      { startT: 0.58, endT: 0.69, side: 'both' },
      { startT: 0.83, endT: 0.9, side: 'both' },
    ],
    points: [
      { x: 0, y: 0.5, z: 25 }, // Main straight
      { x: 0, y: 0.5, z: -185 }, // Turn 1–2 double right
      { x: 68, y: 1.0, z: -248 }, // S Curve 1 right
      { x: 122, y: 1.8, z: -215 }, // S Curve 2 left
      { x: 175, y: 2.4, z: -245 }, // S Curve 3 right
      { x: 232, y: 3.0, z: -195 }, // S Curve 4 left
      { x: 288, y: 4.0, z: -135 }, // Dunlop sweeping uphill left
      { x: 262, y: 2.5, z: -42 }, // Degner 1 right
      { x: 202, y: 0.5, z: -32 }, // Degner 2 sharp right
      { x: 145, y: 0.5, z: 25 }, // Underpass straight (directly under bridge!)
      { x: 112, y: 0.8, z: 105 }, // Approach to Hairpin
      { x: 158, y: 1.5, z: 162 }, // Hairpin 180 left apex
      { x: 245, y: 2.0, z: 142 }, // 200R sweeping right
      { x: 355, y: 2.6, z: 215 }, // Approach to Spoon
      { x: 382, y: 3.2, z: 292 }, // Spoon Curve 1
      { x: 318, y: 4.5, z: 325 }, // Spoon Curve 2 exit
      { x: 228, y: 8.5, z: 185 }, // Back straight climb toward overpass
      { x: 152, y: 12.2, z: 20 }, // Overpass bridge (11.7m above underpass!)
      { x: 96, y: 8.5, z: -62 }, // Bridge descent toward 130R
      { x: 24, y: 2.5, z: 138 }, // 130R ultra-fast left
      { x: -72, y: 0.9, z: 185 }, // Casio Triangle entry
      { x: -78, y: 0.7, z: 118 }, // Casio Triangle chicane exit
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
      'Ultra-high-speed Italian parkland circuit featuring heavy slipstream straights, the Rettifilo & Roggia chicanes, Lesmo sweepers, Ascari, and Parabolica.',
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
    points: [
      { x: 0, y: 0.3, z: 52 }, // Main Rettifilo straight
      { x: 0, y: 0.3, z: -245 }, // Rettifilo braking
      { x: 46, y: 0.4, z: -282 }, // Rettifilo chicane right
      { x: 82, y: 0.5, z: -242 }, // Rettifilo chicane left exit
      { x: 170, y: 0.8, z: -275 }, // Curva Grande sweeping right
      { x: 282, y: 1.0, z: -215 }, // Curva Grande exit
      { x: 340, y: 1.0, z: -112 }, // Variante della Roggia entry
      { x: 295, y: 1.0, z: -65 }, // Variante della Roggia exit
      { x: 372, y: 1.4, z: 25 }, // Lesmo 1 sharp right
      { x: 360, y: 1.5, z: 145 }, // Lesmo 2 fast right
      { x: 258, y: 1.1, z: 225 }, // Curva del Serraglio straight
      { x: 168, y: 0.8, z: 292 }, // Variante Ascari left entry
      { x: 110, y: 0.7, z: 255 }, // Ascari right apex
      { x: 52, y: 0.6, z: 304 }, // Ascari left exit
      { x: -12, y: 0.5, z: 368 }, // Back straight into Parabolica
      { x: -102, y: 0.4, z: 308 }, // Curva Parabolica entry
      { x: -84, y: 0.3, z: 182 }, // Parabolica sweeping exit
      { x: -18, y: 0.3, z: 120 }, // Onto main straight
    ],
  },

  // 6. BRAZIL — Interlagos / Autodromo Jose Carlos Pace (Anti-clockwise)
  interlagos: {
    id: 'interlagos',
    name: 'Interlagos Autodromo',
    country: 'Brazil',
    inspiration: 'Inspired by Autodromo Jose Carlos Pace',
    description:
      'Relentless elevation-packed Brazilian bowl featuring the downhill Senna S, sweeping Curva do Sol, technical infield hairpins, and steep Juncao climb.',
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
    points: [
      { x: 0, y: 12.0, z: 45 }, // Main uphill straight
      { x: 0, y: 11.5, z: -202 }, // Senna S entry braking
      { x: -58, y: 8.5, z: -248 }, // Senna S left
      { x: -130, y: 5.5, z: -210 }, // Senna S right drop
      { x: -212, y: 4.0, z: -245 }, // Curva do Sol long left
      { x: -326, y: 2.5, z: -148 }, // Reta Oposta straight
      { x: -402, y: 1.5, z: 22 }, // Descida do Lago left
      { x: -338, y: 1.2, z: 142 }, // Approach to Ferradura
      { x: -236, y: 1.8, z: 112 }, // Ferradura sweeping right
      { x: -185, y: 2.5, z: 182 }, // Laranjinha
      { x: -240, y: 3.2, z: 252 }, // Pinheirinho hairpin
      { x: -160, y: 3.5, z: 312 }, // Bico de Pato hairpin
      { x: -62, y: 2.8, z: 282 }, // Mergulho sweeping left
      { x: 10, y: 5.8, z: 325 }, // Juncao sharp left uphill
      { x: 58, y: 10.5, z: 224 }, // Subida dos Boxes climb
      { x: 20, y: 12.0, z: 135 }, // Final kink onto straight
    ],
  },

  // 7. SINGAPORE — Marina Bay Night Street Circuit (2023+ 19-Turn Anti-clockwise Layout)
  marina_bay: {
    id: 'marina_bay',
    name: 'Marina Bay Night Street',
    country: 'Singapore',
    inspiration: 'Inspired by Marina Bay Street Circuit',
    description:
      'Floodlit midnight street spectacle featuring the Sheares T1–3 chicane, Raffles Blvd, Anderson Bridge, Fullerton hairpin, and updated high-speed Marina straight.',
    lengthKm: 4.94,
    defaultLaps: 3,
    trackWidth: 15.0,
    skyColorClear: '#070C1A',
    skyColorRain: '#050811',
    groundColor: '#121824',
    isNightRace: true,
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
    points: [
      { x: 0, y: 0.3, z: 42 }, // Pit straight under floodlights
      { x: 0, y: 0.3, z: -215 }, // Sheares Turn 1 braking
      { x: -78, y: 0.3, z: -278 }, // Turn 2 right
      { x: -160, y: 0.3, z: -238 }, // Turn 3 left onto Raffles
      { x: -305, y: 0.3, z: -265 }, // Turn 5 kink
      { x: -450, y: 0.3, z: -195 }, // Turn 7 Memorial 90 left
      { x: -470, y: 0.3, z: -65 }, // Turn 8 right
      { x: -372, y: 0.3, z: -38 }, // Turn 9 left
      { x: -382, y: 0.3, z: 78 }, // Turn 10–12 Singapore Sling chicane
      { x: -305, y: 0.3, z: 128 }, // Anderson Bridge sprint
      { x: -240, y: 0.3, z: 228 }, // Turn 13 Fullerton Hairpin entry
      { x: -168, y: 0.3, z: 250 }, // Turn 13 exit onto Esplanade
      { x: -60, y: 0.3, z: 238 }, // 2023+ Marina high-speed straight
      { x: 48, y: 0.3, z: 242 }, // Turn 16 braking (new bypass straight!)
      { x: 92, y: 0.3, z: 186 }, // Turn 17–18 Bayfront chicane
      { x: 34, y: 0.3, z: 128 }, // Turn 19 final left onto straight
    ],
  },

  // 8. MIAMI — Miami International Autodrome (Anti-clockwise)
  miami: {
    id: 'miami',
    name: 'Miami International',
    country: 'United States',
    inspiration: 'Inspired by Miami International Autodrome',
    description:
      'High-speed circuit winding around Hard Rock Stadium featuring the Turn 6–8 Marina sweep, tight Turn 11–16 underpass chicane, and heavy-braking Turn 17 hairpin.',
    lengthKm: 5.41,
    defaultLaps: 3,
    trackWidth: 16.0,
    skyColorClear: '#4BA3E3',
    skyColorRain: '#34465A',
    groundColor: '#253528',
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
    points: [
      { x: 0, y: 0.4, z: 42 }, // Main stadium straight
      { x: 0, y: 0.4, z: -200 }, // Turn 1 braking (90 deg left)
      { x: -75, y: 0.4, z: -238 }, // Turn 2 right kink
      { x: -156, y: 0.4, z: -206 }, // Turn 3–4 fast sweep
      { x: -238, y: 0.4, z: -258 }, // Turn 5 flick
      { x: -330, y: 0.4, z: -218 }, // Turn 6 Marina loop entry
      { x: -392, y: 0.4, z: -118 }, // Turn 7–8 long left hairpin
      { x: -318, y: 0.4, z: -44 }, // Turn 8 exit onto back sprint
      { x: -226, y: 0.4, z: -32 }, // Turn 9–10 kink
      { x: -168, y: 0.4, z: 56 }, // Turn 11 tight left into underpass
      { x: -222, y: 0.4, z: 125 }, // Turn 12–13 technical chicane
      { x: -165, y: 0.4, z: 188 }, // Turn 14–15 climb
      { x: -102, y: 0.4, z: 160 }, // Turn 16 exit onto long back straight
      { x: 52, y: 0.4, z: 265 }, // Long straight toward Turn 17
      { x: 152, y: 0.4, z: 315 }, // Turn 17 heavy braking hairpin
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
      'Street spectacle pairing a relentless 2.2 km Caspian waterfront straight with 90-degree city blocks and the razor-tight uphill Old Town Castle bottleneck.',
    lengthKm: 6.0,
    defaultLaps: 3,
    trackWidth: 14.5,
    skyColorClear: '#62A4E0',
    skyColorRain: '#354354',
    groundColor: '#272C35',
    barrierStyle: 'street_wall',
    targetLapTimeSec: 72.5,
    drsZones: [
      { startT: 0.86, endT: 0.07 },
      { startT: 0.16, endT: 0.25 },
    ],
    pitLaneRange: { entryT: 0.89, boxT: 0.965, exitT: 0.045, side: 1 },
    curbRanges: [
      { startT: 0.08, endT: 0.15, side: 'both' },
      { startT: 0.26, endT: 0.45, side: 'both' },
      { startT: 0.56, endT: 0.72, side: 'both' },
    ],
    points: [
      { x: 0, y: 0.4, z: 88 }, // Neftchilar Avenue main straight
      { x: 0, y: 0.4, z: -285 }, // Turn 1 braking (90 deg left)
      { x: -110, y: 0.4, z: -308 }, // Turn 2 90 deg left
      { x: -134, y: 0.4, z: -180 }, // Turn 3 90 deg left
      { x: -238, y: 0.4, z: -168 }, // Turn 4 90 deg right
      { x: -272, y: 0.4, z: -272 }, // Turn 5–6 chicane entry
      { x: -354, y: 0.5, z: -258 }, // Turn 6 exit toward Old Town
      { x: -412, y: 1.8, z: -165 }, // Turn 7 tight 90 left
      { x: -444, y: 4.5, z: -75 }, // Turn 8 Castle bottleneck uphill
      { x: -388, y: 6.8, z: 2 }, // Turn 9–10 fortress wall chicane
      { x: -438, y: 5.5, z: 90 }, // Turn 11–12 downhill left
      { x: -338, y: 3.2, z: 142 }, // Turn 13–14 sweeping exit
      { x: -260, y: 1.5, z: 102 }, // Turn 15 heavy braking 90 left
      { x: -226, y: 0.6, z: 202 }, // Turn 16 sweeping 90 left to waterfront
      { x: -134, y: 0.4, z: 272 }, // Turn 17–18 fast coastal kinks
      { x: -52, y: 0.4, z: 296 }, // Turn 19–20 flat-out launch onto straight
      { x: -10, y: 0.4, z: 206 }, // Straight approach
    ],
  },

  // 10. SAUDI ARABIA — Jeddah Corniche Circuit (Clockwise, Night Race)
  jeddah: {
    id: 'jeddah',
    name: 'Jeddah Corniche Night',
    country: 'Saudi Arabia',
    inspiration: 'Inspired by Jeddah Corniche Circuit',
    description:
      'Ultra-fast floodlit Red Sea street ribbon packed with sweeping high-speed esses, close concrete walls, banked Turn 13 hairpin, and blind chicane.',
    lengthKm: 6.17,
    defaultLaps: 3,
    trackWidth: 15.0,
    skyColorClear: '#080D1B',
    skyColorRain: '#050811',
    groundColor: '#141923',
    isNightRace: true,
    barrierStyle: 'street_wall',
    targetLapTimeSec: 71.0,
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
    points: [
      { x: 0, y: 0.4, z: 52 }, // Red Sea main straight
      { x: 0, y: 0.4, z: -180 }, // Turn 1 braking
      { x: -45, y: 0.4, z: -234 }, // Turn 1–2 tight left-right chicane
      { x: 10, y: 0.5, z: -308 }, // Turn 3–4 rapid coastal esses
      { x: -28, y: 0.5, z: -392 }, // Turn 5–6 fast left-right
      { x: 22, y: 0.5, z: -478 }, // Turn 7–8 sweeping kink
      { x: -14, y: 0.5, z: -566 }, // Turn 9–10 seaside flow
      { x: 30, y: 0.6, z: -644 }, // Turn 11–12 approach
      { x: 112, y: 1.4, z: -668 }, // Turn 13 wide banked hairpin apex
      { x: 165, y: 0.8, z: -590 }, // Turn 14 exit back South
      { x: 130, y: 0.5, z: -470 }, // Turn 15–17 fast sweeping kinks
      { x: 168, y: 0.5, z: -346 }, // Turn 18–20 blind snake
      { x: 118, y: 0.5, z: -238 }, // Turn 21 high-speed kink
      { x: 160, y: 0.4, z: -134 }, // Turn 22–23 tight chicane
      { x: 120, y: 0.4, z: -14 }, // Turn 24–26 fast sweep South
      { x: 158, y: 0.4, z: 142 }, // Turn 27 final hairpin entry
      { x: 90, y: 0.4, z: 204 }, // Turn 27 hairpin apex
      { x: 18, y: 0.4, z: 148 }, // Onto main straight
    ],
  },

  // 11. UNITED STATES — Circuit of the Americas (Anti-clockwise)
  austin: {
    id: 'austin',
    name: 'Circuit of the Americas',
    country: 'United States',
    inspiration: 'Inspired by Circuit of the Americas (Austin)',
    description:
      'Dramatic Texas circuit boasting a steep uphill charge into blind Turn 1, high-G Maggotts-style Esses, a massive back straight, and technical stadium bends.',
    lengthKm: 5.51,
    defaultLaps: 3,
    trackWidth: 16.5,
    skyColorClear: '#5D9EE2',
    skyColorRain: '#384659',
    groundColor: '#363327',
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
    points: [
      { x: 0, y: 2.0, z: 46 }, // Start straight
      { x: 0, y: 14.5, z: -188 }, // Steep uphill Turn 1 summit
      { x: -64, y: 11.5, z: -222 }, // Turn 1 crest exit (anti-clockwise!)
      { x: -120, y: 7.5, z: -154 }, // Esses 1
      { x: -188, y: 5.5, z: -200 }, // Esses 2
      { x: -256, y: 4.0, z: -142 }, // Esses 3
      { x: -325, y: 3.0, z: -200 }, // Esses 4
      { x: -394, y: 2.5, z: -120 }, // Turn 11 hairpin
      { x: -382, y: 2.5, z: 108 }, // Back straight middle
      { x: -348, y: 2.2, z: 314 }, // Turn 12 heavy braking
      { x: -256, y: 2.0, z: 336 }, // Stadium entry
      { x: -188, y: 2.2, z: 234 }, // Stadium hairpin
      { x: -120, y: 2.5, z: 290 }, // Carousel Turn 16–18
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
