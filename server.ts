import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { MultiplayerRoomManager } from './server/roomManager.ts';
import type { MultiplayerClientMessage } from './src/types/multiplayer.ts';
import { TEAMS } from './src/data/teamsAndCircuits.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigRaw = fs.readFileSync(
  path.join(__dirname, 'firebase-applet-config.json'),
  'utf8'
);
const firebaseConfig = JSON.parse(firebaseConfigRaw) as { projectId?: string };
const firebaseProjectId = firebaseConfig.projectId;

const adminApp =
  getApps().length > 0
    ? getApp()
    : initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);
const adminAuth = getAuth(adminApp);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/voice-ice', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      await adminAuth.verifyIdToken(idToken);
    } catch {
      res.status(401).json({ error: 'Invalid session token.' });
      return;
    }

    const iceServers: Array<{
      urls: string | string[];
      username?: string;
      credential?: string;
    }> = [
      {
        urls: [
          'stun:stun.l.google.com:19302',
          'stun:stun1.l.google.com:19302',
          'stun:stun.cloudflare.com:3478',
        ],
      },
    ];

    const turnUrlsRaw = (process.env.VOICE_TURN_URLS || '').trim();
    const turnUser = (process.env.VOICE_TURN_USERNAME || '').trim();
    const turnCred = (process.env.VOICE_TURN_CREDENTIAL || '').trim();
    if (turnUrlsRaw) {
      const urls = turnUrlsRaw
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);
      if (urls.length > 0) {
        iceServers.push({
          urls,
          ...(turnUser ? { username: turnUser } : {}),
          ...(turnCred ? { credential: turnCred } : {}),
        });
      }
    }

    res.json({ iceServers });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 64 * 1024,
  });

  const roomManager = new MultiplayerRoomManager();

  wss.on('connection', (ws: WebSocket) => {
    let authenticated = false;

    const authTimeout = setTimeout(() => {
      if (!authenticated && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'auth:error', message: 'Authentication timeout.' }));
        ws.close(4001, 'Auth timeout');
      }
    }, 10000);

    ws.on('message', async (rawData) => {
      let msg: MultiplayerClientMessage;
      try {
        msg = JSON.parse(String(rawData)) as MultiplayerClientMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      if (!authenticated) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string') {
          ws.send(JSON.stringify({ type: 'auth:error', message: 'Sign in required.' }));
          return;
        }
        try {
          const decoded = await adminAuth.verifyIdToken(msg.token);
          authenticated = true;
          clearTimeout(authTimeout);

          const rawProfile = msg.profile ?? ({} as Record<string, unknown>);
          const driverName =
            typeof rawProfile.driverName === 'string' && rawProfile.driverName.trim()
              ? rawProfile.driverName.trim().slice(0, 32)
              : 'Driver';
          const driverCode =
            typeof rawProfile.driverCode === 'string'
              ? rawProfile.driverCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3) || 'DRV'
              : 'DRV';
          const driverNumber =
            typeof rawProfile.driverNumber === 'number' && Number.isFinite(rawProfile.driverNumber)
              ? Math.max(1, Math.min(99, Math.round(rawProfile.driverNumber)))
              : 27;
          const friendCode =
            typeof rawProfile.friendCode === 'string' &&
            /^APEX-[A-Z0-9]{4,8}$/.test(rawProfile.friendCode)
              ? rawProfile.friendCode
              : 'APEX-000000';
          const teamId =
            typeof rawProfile.teamId === 'string' && TEAMS.some((t) => t.id === rawProfile.teamId)
              ? rawProfile.teamId
              : TEAMS[0].id;

          roomManager.registerClient({
            ws,
            uid: decoded.uid,
            driverName,
            driverCode,
            driverNumber,
            friendCode,
            teamId,
            roomCode: null,
          });
          ws.send(JSON.stringify({ type: 'auth:ok', uid: decoded.uid }));
        } catch {
          ws.send(
            JSON.stringify({
              type: 'auth:error',
              message: 'Invalid or expired Firebase session token.',
            })
          );
          ws.close(4003, 'Unauthorized');
        }
        return;
      }

      roomManager.handleMessage(ws, msg);
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      roomManager.handleDisconnect(ws);
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      roomManager.handleDisconnect(ws);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Apex Grid GP server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Apex Grid GP server:', err);
  process.exit(1);
});
