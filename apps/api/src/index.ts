// Entry point used by both `npm run build` (tsup) and `wrangler deploy`.
// Exports a default fetch handler for Cloudflare Workers that wraps the
// micro-express app. For local Node.js development, `npm run dev` uses
// tsx watch on this file via the `dev` script. In production (e.g. Railway)
// the bottom of this file starts a real Node.js HTTP server.

// Must stay first: loads .env (dev) and calls setEnv(process.env) before
// ./app.js is evaluated — app.ts computes its CORS origins and CSP
// connect-src list at module scope, i.e. during the import graph below.
import './bootstrap.js';
import http from 'node:http';
import { app } from './app.js';
import { setEnv } from './env.js';
import { initPrisma } from './prisma.js';
import { type IncomingRequest, type ServerResponse, createResponse } from './micro-express.js';

// Cloudflare Workers runtime detection. Wrangler statically replaces
// process.env.NODE_ENV with "production" when bundling for deploy, so
// NODE_ENV alone cannot tell a deployed Worker apart from the plain Node.js
// servers below. WebSocketPair is a core Workers global that is undefined on
// Node.js, so the Node server blocks never start inside workerd.
const isWorkersRuntime = typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !== 'undefined';

// Vercel runs this file with its Express backend preset. `VERCEL`/`VERCEL_ENV`
// are set automatically in Vercel Functions (and build/dev), so the module can
// skip starting a standalone HTTP listener there and let Vercel invoke the
// exported app per request instead.
const isVercelRuntime = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

/** Build an IncomingRequest from a Workers Request. */
function buildRequest(request: Request): IncomingRequest {
  const url = new URL(request.url);
  const headers: Record<string, string | string[] | undefined> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return {
    method: request.method,
    url: request.url,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams) as Record<string, string | string[]>,
    params: {},
    headers,
    ip: request.headers.get('CF-Connecting-IP') ?? 'unknown',
    body: {},
    cookies: parseCookie(typeof headers.cookie === 'string' ? headers.cookie : Array.isArray(headers.cookie) ? headers.cookie.join(',') : undefined),
    locals: {},
  };
}

function parseCookie(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const eq = pair.indexOf('=');
    if (eq > 0) {
      cookies[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
  }
  return cookies;
}

/** Cloudflare Workers fetch handler (wrangler entry, and attached to the
 *  default export below so the same module also works as the Express app on
 *  Vercel). */
const workerFetch = async (request: Request, env: unknown, _ctx: unknown): Promise<Response> => {
  const url = new URL(request.url);

    // Initialize environment bindings (replaces dotenv + fs.readFileSync)
    setEnv(env as Record<string, unknown>);

    // Initialize Prisma with PostgreSQL DATABASE_URL (D1 binding ignored locally)
    initPrisma((env as any)?.DB);

    // Route API and health requests to the micro-express app
    if (url.pathname.startsWith('/api') || url.pathname.startsWith('/health')) {
      const req = buildRequest(request);
      const res = createResponse();

      // Read body if present
      if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
        const ct = request.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          try {
            req.body = await request.json();
          } catch {
            req.body = {};
          }
        } else {
          // Any non-JSON body (avatar uploads use application/octet-stream)
          // arrives as raw bytes; the bodyParser middleware turns the
          // ArrayBuffer into a Buffer. The previous whitelist (multipart/*/*/
          // empty) dropped octet-stream uploads, so the route saw no body and
          // answered EMPTY_FILE.
          try {
            req.body = await request.arrayBuffer();
          } catch {
            req.body = {};
          }
        }
      }

      await app.handle(req, res);
      return microResponseToFetch(res);
    }

    // Serve static assets (built SPA) with SPA fallback for deep links
    return (env as any)?.ASSETS?.fetch(request) ?? new Response('Not found', { status: 404 });
};

function microResponseToFetch(res: ServerResponse): Response {
  const headers = new Headers(res.headers as Record<string, string>);
  let body: BodyInit | null = null;
  if (res._body !== undefined && res._body !== null) {
    if (typeof res._body === 'string') body = res._body;
    else if (res._body instanceof Uint8Array) body = res._body as unknown as BodyInit;
    else body = String(res._body);
  }
  return new Response(body, {
    status: res.statusCode,
    headers,
  });
}

// Vercel Express preset: export the micro-express app (a Node
// `(req, res)` request listener) as the default handler, initialized once
// per Function instance. The Worker fetch handler stays available as a
// property on the same default export so `wrangler.jsonc`'s `main` keeps
// working when deployed to Cloudflare.
if (isVercelRuntime && !isWorkersRuntime) {
  await initPrisma();
}

export default Object.assign(app, { fetch: workerFetch });

/** Local Node.js dev server (used by `npm run dev`). */
if (process.env.NODE_ENV !== 'production' && !isWorkersRuntime && !isVercelRuntime) {
  const { env } = await import('./env.js');
  setEnv(process.env as Record<string, unknown>);
  await initPrisma();
  import('express').then(({ default: express }) => {
    const server = express();
    // Keep the dev server alive on unhandled rejections so a single failed
    // request (e.g. a DB hiccup) doesn't take down the whole API.
    process.on('unhandledRejection', (err: unknown) => {
      console.error('[unhandledRejection]', err instanceof Error ? err.message : String(err));
    });
    process.on('uncaughtException', (err: unknown) => {
      console.error('[uncaughtException]', err instanceof Error ? err.message : String(err));
    });
    server.use(express.json());
    // Avatar uploads arrive as `content-type: application/octet-stream`, which
    // express.json() skips — the body was never read, so the route always
    // answered EMPTY_FILE (and larger files got a response before the body was
    // consumed, surfacing as "Failed to fetch" in the browser). Buffer every
    // non-JSON body here; express.raw skips bodies express.json already parsed
    // (req._body guard in body-parser).
    server.use(express.raw({ type: '*/*', limit: '10mb' }));
    server.use((req, res) => {
      res.locals = res.locals || {};
      const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
      const mreq: any = {
        method: req.method,
        url: req.url,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        params: {},
        headers: req.headers as any,
        ip: req.ip,
        body: req.body,
        cookies: req.cookies,
        locals: {},
        header(name: string): string | undefined {
          const v = req.headers[name.toLowerCase()];
          return Array.isArray(v) ? v[0] : v;
        },
      };
      const mres: any = {
        statusCode: 200,
        headers: {} as Record<string, string>,
        ended: false,
        _body: undefined,
        locals: {},
        status(code: number) { this.statusCode = code; return this; },
        json(data: any) { this._body = JSON.stringify(data); this.setHeader('Content-Type', 'application/json'); this.ended = true; },
        setHeader(name: string, value: string) { this.headers[name] = value; },
        getHeader(name: string): string | undefined { return this.headers[name]; },
        removeHeader(name: string): void { delete this.headers[name]; },
        append(name: string, value: string) { this.headers[name] = (this.headers[name] ?? '') + ', ' + value; },
        send(body: any) {
          // Binary bodies (avatar GET returns a Buffer/Uint8Array) must pass
          // through untouched — JSON.stringify turned them into
          // {"type":"Buffer","data":[...]} garbage.
          if (typeof body === 'string') {
            this._body = body;
          } else if (body instanceof Uint8Array) {
            this._body = body;
          } else {
            this._body = JSON.stringify(body);
            this.setHeader('Content-Type', 'application/json');
          }
          this.ended = true;
        },
        cookie(name: string, value: string, options: Record<string, any> = {}) {
          let cookie = `${name}=${encodeURIComponent(value)}`;
          if (options.maxAge) cookie += `; Max-Age=${options.maxAge}`;
          if (options.path) cookie += `; Path=${options.path}`;
          if (options.domain) cookie += `; Domain=${options.domain}`;
          if (options.secure) cookie += '; Secure';
          if (options.httpOnly) cookie += '; HttpOnly';
          if (options.sameSite) cookie += `; SameSite=${options.sameSite}`;
          const existing = this.headers['Set-Cookie'];
          this.setHeader('Set-Cookie', existing ? `${existing}; ${cookie}` : cookie);
        },
        clearCookie(name: string, options: Record<string, any> = {}) {
          this.cookie(name, '', { ...options, maxAge: 0, path: options.path ?? '/' });
        },
      };
      app.handle(mreq, mres).then(() => {
        res.status(mres.statusCode);
        for (const [key, value] of Object.entries(mres.headers) as [string, string | undefined][]) {
          if (value !== undefined) res.setHeader(key, value);
        }
        if (mres._body !== undefined && mres._body !== null) {
          res.send(mres._body);
        } else {
          res.end();
        }
      }).catch((err: unknown) => {
        console.error('App handle error:', err);
        res.status(500).send('Internal error');
      });
    });
    server.listen(Number(env.PORT ?? 4000), '127.0.0.1', () => {
      console.log(`TitanApt API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
      import('./routes/learning.js').then(({ warmLearningVolumes }) => warmLearningVolumes());
    });
  });
}

// ---------------------------------------------------------------------------
// Production Node.js server (Railway and any other plain `node dist/index.js`
// host). The Workers path uses worker.ts, and the dev server above only runs
// when NODE_ENV !== 'production', so without this block a production start
// would evaluate the module and exit without ever listening on a port.
// Railpack sets NODE_ENV=production and injects PORT; Railway's proxy reaches
// the port the process binds (listen without a host = all interfaces).
// ---------------------------------------------------------------------------
if (process.env.NODE_ENV === 'production' && !isWorkersRuntime && !isVercelRuntime) {
  setEnv(process.env as Record<string, unknown>);
  await initPrisma();

  const port = Number(process.env.PORT ?? 4000);
  const server = http.createServer(app);

  const shutdown = (signal: NodeJS.Signals) => {
    console.log(`${signal} received; shutting down.`);
    const force = setTimeout(() => {
      console.error('Shutdown timed out.');
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection:', reason);
  });

  server.listen(port, () => {
    console.log(`TitanApt API listening on :${port} (${process.env.NODE_ENV})`);
    import('./routes/learning.js')
      .then(({ warmLearningVolumes }) => warmLearningVolumes())
      .catch((err) => console.error('[warmLearningVolumes]', err instanceof Error ? err.message : err));
  });
}
