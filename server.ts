import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server, WebSocketTransport } from 'colyseus';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { ApexRaceRoom, resolveRoomIdByCode } from './server/apexRaceRoom.ts';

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
const multiplayerOnly = process.env.MULTIPLAYER_ONLY === 'true';

const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

async function startServer() {
  const transport = new WebSocketTransport({
    maxPayload: 64 * 1024,
    pingInterval: 10000,
    pingMaxRetries: 3,
  });

  const gameServer = new Server({
    transport,
    greet: false,
    express: async (app) => {
      app.set('trust proxy', 1);
      app.use(
        cors({
          origin: allowedOrigins.length > 0 ? allowedOrigins : true,
          credentials: true,
        })
      );
      app.use(express.json({ limit: '64kb' }));

      app.get('/api/health', (_req, res) => {
        res.json({ ok: true, engine: 'colyseus' });
      });

      app.get('/api/rooms/resolve/:code', (req, res) => {
        const roomId = resolveRoomIdByCode(req.params.code || '');
        if (!roomId) {
          res.status(404).json({ error: 'Room not found or already closed.' });
          return;
        }
        res.json({ roomId, roomCode: roomId });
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

      if (!multiplayerOnly) {
        if (!isProduction) {
          const { createServer: createViteServer } = await import('vite');
          const vite = await createViteServer({
            server: { middlewareMode: true },
            appType: 'spa',
          });
          app.use(vite.middlewares);
        } else {
          const distDir = path.join(__dirname, 'dist');
          if (fs.existsSync(distDir)) {
            app.use(express.static(distDir));
            app.get('*', (_req, res) => {
              res.sendFile(path.join(distDir, 'index.html'));
            });
          }
        }
      }
    },
  });

  gameServer.define('apex_race', ApexRaceRoom);

  await gameServer.listen(PORT, '0.0.0.0');
  console.log(`Apex Grid GP Colyseus server listening on http://0.0.0.0:${PORT}`);
}

startServer().catch((err) => {
  console.error('Failed to start Apex Grid GP Colyseus server:', err);
  process.exit(1);
});
