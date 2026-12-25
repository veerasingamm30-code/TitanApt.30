// API entry point.
//
// - Vercel (Express preset): default-exports the micro-express app, a Node
//   `(req, res)` request listener. Vercel invokes it per request.
// - Local development (`npm run dev`): starts the dev listener below.
// - Plain Node production hosts (e.g. Railway): starts a real HTTP server.
// - Cloudflare Workers: uses `src/worker.ts` (wrangler.jsonc `main`), which
//   wraps the same app with the Fetch API adapter.

// Must stay first: loads .env (dev) and calls setEnv(process.env) before
// ./app.js is evaluated — app.ts computes its CORS origins and CSP
// connect-src list at module scope, i.e. during the import graph below.
import './bootstrap.js';
import http from 'node:http';
import { app } from './app.js';
import { setEnv } from './env.js';
import { initPrisma } from './prisma.js';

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

// Vercel Express preset: export the micro-express app (a Node
// `(req, res)` request listener) as the default handler, initialized once
// per Function instance. Keep this a plain function export — attaching a
// `.fetch` property makes Vercel choose its Web Fetch handler path instead.
if (isVercelRuntime && !isWorkersRuntime) {
  await initPrisma();
}

export default app;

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
        headers: {} as Record<string, string | string[]>,
        ended: false,
        _body: undefined,
        locals: {},
        status(code: number) { this.statusCode = code; return this; },
        json(data: any) { this._body = JSON.stringify(data); this.setHeader('Content-Type', 'application/json'); this.ended = true; },
        setHeader(name: string, value: string | string[]) { this.headers[name] = value; },
        getHeader(name: string): string | string[] | undefined { return this.headers[name]; },
        removeHeader(name: string): void { delete this.headers[name]; },
        append(name: string, value: string) {
          const existing = this.headers[name];
          if (existing === undefined) this.headers[name] = value;
          else if (Array.isArray(existing)) existing.push(value);
          else this.headers[name] = `${existing}, ${value}`;
        },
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
        end(body?: any) {
          if (this.ended) return this;
          if (body !== undefined && body !== null) {
            this._body = typeof body === 'string' || body instanceof Uint8Array ? body : String(body);
          }
          this.ended = true;
          return this;
        },
        cookie(name: string, value: string, options: Record<string, any> = {}) {
          let cookie = `${name}=${encodeURIComponent(value)}`;
          if (options.maxAge !== undefined) cookie += `; Max-Age=${options.maxAge}`;
          if (options.path) cookie += `; Path=${options.path}`;
          if (options.domain) cookie += `; Domain=${options.domain}`;
          if (options.secure) cookie += '; Secure';
          if (options.httpOnly) cookie += '; HttpOnly';
          if (options.sameSite) cookie += `; SameSite=${options.sameSite}`;
          const existing = this.headers['Set-Cookie'];
          const cookies = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
          cookies.push(cookie);
          this.headers['Set-Cookie'] = cookies;
        },
        clearCookie(name: string, options: Record<string, any> = {}) {
          this.cookie(name, '', { ...options, maxAge: 0, path: options.path ?? '/' });
        },
      };
      app.handle(mreq, mres).then(() => {
        res.status(mres.statusCode);
        for (const [key, value] of Object.entries(mres.headers) as [string, string | string[] | undefined][]) {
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
