// TitanApt Cloudflare Worker entry point.
// Runs the Express API + serves Workers Static Assets for the React SPA.
// Same origin for both: SPA calls relative /api/* endpoints, session/CSRF
// cookies stay first-party (no CORS, no proxy, no external host).
//
// P1-P10 compatibility changes are applied in the source files this imports.

import http from 'node:http';
import { createServerAdapter } from '@whatwg-node/server';
import { app } from './app.js';
import { setEnv } from './env.js';
import { initPrisma } from './prisma.js';

// Create an HTTP server from Express (not listening on a port).
// createServerAdapter bridges the Node.js request listener to the Web Fetch API.
const server = http.createServer(app);
const handleRequest = createServerAdapter(server as any);

interface Env {
  DATABASE_URL?: string;
  NODE_ENV?: string;
  PORT?: string;
  WEB_ORIGIN?: string;
  COOKIE_SECURE?: string;
  TRUST_PROXY?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_DISPLAY_NAME?: string;
  AUTO_SEED_ADMIN?: string;
  WEB_DIST_DIR?: string;
  NO_REPEAT_DAYS?: string;
  WEAK_AREA_MIN_ATTEMPTS?: string;
  WEAK_AREA_THRESHOLD?: string;
  DB: unknown; // D1Database binding
  ASSETS: unknown; // Fetcher binding
}

export default {
  async fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);

    // Initialize environment bindings (replaces dotenv + fs.readFileSync)
    setEnv(env as unknown as Record<string, unknown>);

    // Initialize Prisma with D1 adapter (replaces PostgreSQL connection)
    initPrisma(env.DB);

    // Route API and health requests to the Express app
    if (url.pathname.startsWith('/api') || url.pathname.startsWith('/health')) {
      return handleRequest.fetch(request);
    }

    // Serve static assets (built SPA) with SPA fallback for deep links
    return (env.ASSETS as any).fetch(request);
  },
};
