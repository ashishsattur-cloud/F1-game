import { schema, t, type SchemaType } from '@colyseus/schema';

export const RoomSettingsSchema = schema(
  {
    circuitId: t.string().default('spa'),
    laps: t.uint8().default(3),
    weatherPreset: t.string().default('dynamic'),
    fillWithAi: t.boolean().default(true),
    disablePlayerDnf: t.boolean().default(false),
    seriesTotalRounds: t.uint8().default(1),
  },
  'RoomSettingsSchema'
);
export type RoomSettingsSchemaType = SchemaType<typeof RoomSettingsSchema>;

export const PlayerSchema = schema(
  {
    uid: t.string(),
    driverName: t.string(),
    driverCode: t.string(),
    driverNumber: t.uint8().default(27),
    friendCode: t.string(),
    teamId: t.string(),
    startingCompound: t.string().default('medium'),
    ready: t.boolean().default(false),
    connected: t.boolean().default(true),
    gridSlot: t.uint8().default(1),
    isHost: t.boolean().default(false),
    micActive: t.boolean().default(false),
    inRace: t.boolean().default(false),
  },
  'PlayerSchema'
);
export type PlayerSchemaType = SchemaType<typeof PlayerSchema>;

export const ApexRoomSchema = schema(
  {
    roomCode: t.string(),
    hostUid: t.string(),
    status: t.string().default('lobby'),
    settings: RoomSettingsSchema,
    countdownLights: t.int8().default(0),
    weatherPhase: t.string().default('clear'),
    raceElapsed: t.float32().default(0),
    fastestLapDriverId: t.string().default(''),
    fastestLapDriverCode: t.string().default(''),
    fastestLapTime: t.float32().default(0),
    resultsJson: t.string().default('[]'),
    seriesRound: t.uint8().default(1),
    seriesCircuitsJson: t.string().default('[]'),
    seriesStandingsJson: t.string().default('[]'),
    seriesComplete: t.boolean().default(false),
    players: t.map(PlayerSchema),
  },
  'ApexRoomSchema'
);
export type ApexRoomSchemaType = SchemaType<typeof ApexRoomSchema>;
