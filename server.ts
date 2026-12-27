import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { matchMaker, Server, WebSocketTransport } from 'colyseus';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { ApexRaceRoom, getActiveRoomCount, resolveRoomIdByCode } from './server/apexRaceRoom.ts';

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

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

const allowedOriginsSet = new Set<string>();
for (const entry of (process.env.CORS_ORIGIN || '').split(',')) {
  const normalized = normalizeOrigin(entry);
  if (normalized) allowedOriginsSet.add(normalized);
}
const appUrlOrigin = process.env.APP_URL ? normalizeOrigin(process.env.APP_URL) : null;
if (appUrlOrigin) {
  allowedOriginsSet.add(appUrlOrigin);
}

const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function isOriginAllowed(origin: string | undefined, requestHost: string | undefined): boolean {
  // Non-browser requests and same-origin requests without an Origin header
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (allowedOriginsSet.has(normalized)) return true;
  if (!isProduction && LOCAL_DEV_ORIGIN_RE.test(normalized)) return true;
  // Allow exact same-host requests (e.g. Cloud Run serving both SPA and API)
  if (requestHost) {
    try {
      const originHost = new URL(normalized).host.toLowerCase();
      if (originHost === requestHost.trim().toLowerCase()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

interface RateBucket {
  count: number;
  resetAtMs: number;
}

function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message: string;
}): express.RequestHandler {
  const buckets = new Map<string, RateBucket>();
  const MAX_BUCKETS = 5000;

  return (req, res, next) => {
    const now = Date.now();
    if (buckets.size > MAX_BUCKETS) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAtMs <= now) buckets.delete(key);
      }
    }

    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(clientKey);
    if (!bucket || bucket.resetAtMs <= now) {
      bucket = { count: 1, resetAtMs: now + options.windowMs };
      buckets.set(clientKey, bucket);
      next();
      return;
    }

    bucket.count += 1;
    if (bucket.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: options.message });
      return;
    }

    next();
  };
}

const roomResolveLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 120,
  message: 'Too many room lookup requests. Please wait a moment and try again.',
});

const voiceIceLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  message: 'Too many voice setup requests. Please wait a moment and try again.',
});

// Override Colyseus's permissive default CORS headers so matchmaking routes
// and Express routes share the exact same explicit origin allowlist.
const defaultCorsHeaders = matchMaker.controller.DEFAULT_CORS_HEADERS as Record<string, string>;
delete defaultCorsHeaders['Access-Control-Allow-Origin'];
delete defaultCorsHeaders['Access-Control-Allow-Credentials'];
matchMaker.controller.getCorsHeaders = (headers: Headers): Record<string, string> => {
  const originHeader = headers.get('origin') ?? undefined;
  const forwardedHost = headers.get('x-forwarded-host');
  const rawHost = forwardedHost ? forwardedHost.split(',')[0] : headers.get('host') ?? undefined;
  if (!originHeader || !isOriginAllowed(originHeader, rawHost)) {
    return { Vary: 'Origin' };
  }
  return {
    'Access-Control-Allow-Origin': originHeader,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
};

async function startServer() {
  const transport = new WebSocketTransport({
    maxPayload: 64 * 1024,
    pingInterval: 4000,
    pingMaxRetries: 3,
  });

  const gameServer = new Server({
    transport,
    greet: false,
    express: async (app) => {
      app.set('trust proxy', 1);
      app.use((req, res, next) => {
        const originHeader = req.headers.origin;
        const forwardedHost = req.headers['x-forwarded-host'];
        const rawHost = Array.isArray(forwardedHost)
          ? forwardedHost[0]
          : typeof forwardedHost === 'string'
            ? forwardedHost.split(',')[0]
            : req.headers.host;
        if (originHeader && !isOriginAllowed(originHeader, rawHost)) {
          res.removeHeader('Access-Control-Allow-Origin');
          res.removeHeader('Access-Control-Allow-Credentials');
        }
        next();
      });
      app.use(
        cors((req, callback) => {
          const originHeader = req.headers.origin;
          const forwardedHost = req.headers['x-forwarded-host'];
          const rawHost = Array.isArray(forwardedHost)
            ? forwardedHost[0]
            : typeof forwardedHost === 'string'
              ? forwardedHost.split(',')[0]
              : req.headers.host;
          const allowed = isOriginAllowed(originHeader, rawHost);
          callback(null, {
            origin: allowed ? (originHeader || false) : false,
            credentials: allowed && Boolean(originHeader),
          });
        })
      );
      app.use(express.json({ limit: '64kb' }));

      app.get('/api/health', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, engine: 'colyseus' });
      });

      app.get('/api/rooms/resolve/:code', roomResolveLimiter, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
          const roomId = await resolveRoomIdByCode(req.params.code || '');
          if (!roomId) {
            console.warn(
              `[MP] Room lookup miss (activeRooms=${getActiveRoomCount()}, prod=${isProduction})`
            );
            res.status(404).json({ error: 'Room not found or already closed.' });
            return;
          }
          res.json({ roomId, roomCode: roomId });
        } catch {
          res.status(500).json({ error: 'Unable to look up room right now. Please try again.' });
        }
      });

      app.get('/api/voice-ice', voiceIceLimiter, async (req, res) => {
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
