// Minimal Express-compatible HTTP framework for Cloudflare Workers.
// Provides just enough of the Express API for TitanApt's route files,
// without depending on body-parser / raw-body / iconv-lite (which use
// Node.js require_streams and are incompatible with Workers).
//
// Routes import { Router } from './micro-express.js' instead of 'express'.
// app.ts imports { express } from './micro-express.js' instead of 'express'.

import http from 'node:http';

type NextFunction = (err?: any) => void;
type Handler = (req: IncomingRequest, res: ServerResponse, next: NextFunction) => void | Promise<void>;
type ErrorHandler = (err: any, req: IncomingRequest, res: ServerResponse, next: NextFunction) => void | Promise<void>;

// Type aliases matching Express naming for compatibility with existing imports
export type Request = IncomingRequest;
export type Response = ServerResponse;
export type RequestHandler = Handler;
export type NextFunctionType = NextFunction;

interface RouteLayer {
  route?: string;      // path prefix (for .use) or exact path (for .get etc.)
  method?: string;     // HTTP method (undefined for .use middleware)
  handler: Handler;
  errorHandler?: ErrorHandler;
}

interface RouterInstance {
  use(...args: any[]): void;
  get(path: string, handler: Handler): void;
  post(path: string, handler: Handler): void;
  patch(path: string, handler: Handler): void;
  delete(path: string, handler: Handler): void;
  handle(req: IncomingRequest, res: ServerResponse): Promise<void>;
}

interface IncomingRequest {
  method: string;
  url: string;
  path: string;
  query: Record<string, string | string[]>;
  params: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
  ip: string;
  body: any;
  cookies: Record<string, string>;
  user?: any;
  sessionId?: string;
  sessionTokenHash?: string;
  locals: Record<string, any>;
  [key: string]: any;
}

interface ServerResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  locals: Record<string, any>;
  ended: boolean;
  _body: any;
  status(code: number): ServerResponse;
  json(data: any): void;
  cookie(name: string, value: string, options?: Record<string, any>): void;
  clearCookie(name: string, options?: Record<string, any>): void;
  setHeader(name: string, value: string | string[]): void;
  send(body: any): void;
  end(body?: any): void;
  append(name: string, value: string): void;
  [key: string]: any;
}

function parseCookie(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      cookies[name] = value;
    }
  }
  return cookies;
}

/** Does `path` fall under the mount prefix `route`?
 *  `route` is normalised to always end in '/' (e.g. '/api/companies/'), so a
 *  request to the bare prefix ('/api/companies') must match it too — otherwise
 *  routers mounted on an exact-prefix path are never entered. */
function underRoute(route: string, path: string): boolean {
  if (path.startsWith(route)) return true;
  return route.length > 1 && route.endsWith('/') && path === route.slice(0, -1);
}

/** Match a declared route (e.g. '/lessons/:id/next') against a request path and
 *  return the captured params, or null when it does not match.
 *
 *  Declared routes must match the WHOLE path: prefix matching would let the
 *  '/' route shadow '/:slug', and segment comparison is what lets `:param`
 *  segments capture a value into `req.params` (which was previously never
 *  populated, so every detail endpoint either 404'd or returned its list). */
function matchRoute(pattern: string, path: string): Record<string, string> | null {
  const patternSegments = pattern.split('/');
  const pathSegments = path.split('/');
  if (patternSegments[patternSegments.length - 1] === '') patternSegments.pop();
  if (pathSegments[pathSegments.length - 1] === '') pathSegments.pop();
  if (patternSegments.length !== pathSegments.length) return null;

  const params: Record<string, string> = {};
  for (let i = 0; i < patternSegments.length; i++) {
    const expected = patternSegments[i];
    const actual = pathSegments[i];
    if (expected.startsWith(':')) {
      if (!actual) return null;
      try {
        params[expected.slice(1)] = decodeURIComponent(actual);
      } catch {
        params[expected.slice(1)] = actual;
      }
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

function parseQuery(search: string): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  if (!search || search === '?') return query;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  for (const [key, value] of params) {
    const existing = query[key];
    if (existing === undefined) {
      query[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      query[key] = [existing, value];
    }
  }
  return query;
}

function createResponse(): ServerResponse {
  const res: any = {
    statusCode: 200,
    headers: {},
    locals: {},
    ended: false,
    _body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this._body = JSON.stringify(data);
      this.setHeader('Content-Type', 'application/json');
      this.ended = true;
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
    setHeader(name: string, value: string | string[]) {
      this.headers[name] = value;
    },
    getHeader(name: string): string | string[] | undefined {
      return this.headers[name];
    },
    removeHeader(name: string): void {
      delete this.headers[name];
    },
    append(name: string, value: string) {
      const existing = this.headers[name];
      if (existing === undefined) this.headers[name] = value;
      else if (Array.isArray(existing)) existing.push(value);
      else this.headers[name] = `${existing}, ${value}`;
    },
    send(body: any) {
      if (typeof body === 'string') {
        this._body = body;
        this.setHeader('Content-Type', 'text/plain');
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
  };
  return res;
}

function responseToFetch(res: ServerResponse): globalThis.Response {
  const headers = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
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

/** Express convention: a handler with 4 parameters `(err, req, res, next)` is an
 *  error-handling middleware and must be invoked when a downstream layer calls
 *  `next(err)`. */
function isErrorHandler(handler: any): boolean {
  return typeof handler === 'function' && handler.length === 4;
}

function createRouter(): { [key: string]: any; handle(req: IncomingRequest, res: ServerResponse): Promise<void> } {
  const stack: RouteLayer[] = [];

  async function handle(
    req: IncomingRequest,
    res: ServerResponse,
    onError?: (err: any) => Promise<void>,
    onNoMatch?: () => void | Promise<void>,
  ): Promise<void> {
    let index = 0;
    async function next(err?: any): Promise<void> {
      if (err) {
        // Find error-handling layer (4 args) in THIS router's stack
        for (let i = stack.length - 1; i >= 0; i--) {
          const layer = stack[i];
          if (layer.errorHandler) {
            await layer.errorHandler(err, req, res, next);
            return;
          }
        }
        // No local error handler: bubble the error up to the parent (app) so its
        // errorHandler (e.g. the Express-compatible errorHandler middleware) can
        // convert it into the correct status/body instead of a generic 500.
        if (onError) {
          await onError(err);
          return;
        }
        if (!res.ended) {
          // Top-level (no parent): render the error's own status when it carries
          // one (e.g. 401 UNAUTHENTICATED), otherwise a generic 500. Avoid
          // importing AppError here to keep this module dependency-free.
          const status = err && typeof err.status === 'number' ? err.status : 500;
          const code = err && typeof err.code === 'string' ? err.code : 'INTERNAL_ERROR';
          res.status(status).json({ error: { code, message: err?.message ?? String(err) } });
        }
        return;
      }
      // Find next matching layer
      while (index < stack.length) {
        const layer = stack[index++];
        // Error-handling layers (4 params) are only ever invoked from the `err`
        // branch above. Running one as ordinary middleware would pass it
        // (req, res, next) as (err, req, res) and corrupt the response.
        if (layer.errorHandler) continue;
        if (layer.method && req.method !== layer.method) continue;
        if (layer.route) {
          if (layer.method) {
            // Declared route (GET/POST/...): match the whole path and capture
            // any `:params`.
            const captured = matchRoute(layer.route, req.path);
            if (!captured) continue;
            req.params = captured;
          } else if (!underRoute(layer.route, req.path)) {
            // Middleware or mounted router: prefix match.
            continue;
          }
        }
        if (typeof layer.handler !== 'function') {
          console.error('[micro-express] non-function handler:', { route: layer.route, method: layer.method, type: typeof layer.handler });
          if (!res.ended) res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Router misconfiguration' } });
          return;
        }
        // `layer.handler(req, res, next)` only waits for the handler *function* to return.
        // Middleware that calls `next()` and returns (and async route handlers that await)
        // would otherwise let `app.handle` resolve before the response is sent, producing
        // empty 200 bodies. Capture the downstream `next()` promise and await it so the
        // chain runs to completion before this layer returns.
        let downstream: Promise<void> | undefined;
        const nextWithDownstream = (innerErr?: any) => {
          downstream = next(innerErr);
          return downstream;
        };
        try {
          await layer.handler(req, res, nextWithDownstream);
        } catch (err) {
          // A synchronous throw from a handler/middleware must not crash the
          // whole request; convert it into a bubbled error so error-handling
          // middleware (or the app-level errorHandler) can render the correct
          // status/body instead of an unhandled rejection / empty 500.
          await next(err);
        }
        if (res.ended) return;
        if (downstream) await downstream;
        return; // handler called next() or didn't; stop after match
      }
      // Nothing in this router matched. When this router is mounted as a
      // sub-router of the app, defer to the parent so the next app-level layer
      // (a router mounted later, or notFoundHandler) gets a chance to handle
      // the request. Rendering a 404 here would swallow every endpoint that
      // lives on a router mounted after this one — e.g. contentRouter is
      // mounted at /api before dashboardRouter, so /api/dashboard used to be
      // answered with a generic 404 instead of reaching the dashboard route.
      if (onNoMatch) {
        await onNoMatch();
        return;
      }
      if (!res.ended) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      }
    }
    await next();
  }

  function use(...args: any[]) {
    let route = '/';
    const entries: { handler: any; isRouter: boolean; errorHandler: any }[] = [];
    if (args.length === 1) {
      entries.push({ handler: args[0], isRouter: false, errorHandler: isErrorHandler(args[0]) ? args[0] : undefined });
    } else {
      route = args[0];
      for (let i = 1; i < args.length; i++) {
        const h = args[i];
        const isRouter = h && typeof h.handle === 'function' && typeof h !== 'function';
        entries.push({ handler: isRouter ? h.handle.bind(h) : h, isRouter, errorHandler: isErrorHandler(h) ? h : undefined });
      }
    }
    // Flatten handlers into individual layers
    for (const entry of entries) {
      // Normalize route prefix
      const r = !route.endsWith('/') && route !== '/' ? route + '/' : route;
      const wrapped = entry.isRouter
        ? (req: IncomingRequest, res: ServerResponse, next: NextFunction) => {
            // Strip mount prefix from path before passing to the router.
            const origPath = req.path;
            if (r !== '/' && underRoute(r, req.path)) {
              req.path = req.path.slice(r.length - 1) || '/';
            }
            return entry.handler(
              req,
              res,
              (err?: any) => {
                req.path = origPath;
                next(err);
              },
              () => {
                // No route inside this sub-router matched: restore the full
                // path and continue with the next app-level layer.
                req.path = origPath;
                return next();
              },
            );
          }
        : entry.handler;
      stack.push({ route: r, handler: wrapped, errorHandler: entry.errorHandler });
    }
  }

  function get(path: string, ...handlers: Handler[]) {
    for (const h of handlers) stack.push({ route: path, method: 'GET', handler: h });
  }
  function post(path: string, ...handlers: Handler[]) {
    for (const h of handlers) stack.push({ route: path, method: 'POST', handler: h });
  }
  function patch(path: string, ...handlers: Handler[]) {
    for (const h of handlers) stack.push({ route: path, method: 'PATCH', handler: h });
  }
  function deleteMethod(path: string, ...handlers: Handler[]) {
    for (const h of handlers) stack.push({ route: path, method: 'DELETE', handler: h });
  }

  const router: RouterInstance = {
    use,
    get,
    post,
    patch,
    delete: deleteMethod,
    handle,
  };
  return router;
}

function express() {
  const router = createRouter();
  const disabledSettings: Set<string> = new Set();
  const settings: Map<string, any> = new Map();

  // Like a real Express app, the app itself is a Node request listener (a
  // function), so it can be handed straight to `http.createServer(app)` —
  // which is exactly what supertest does with `request(app)` in the API test
  // suite. Adapt the raw Node req/res to the micro request/response shapes,
  // run the router, then flush the response back onto the socket.
  const app: any = (req: any, res: any) => {
    const host = typeof req?.headers?.host === 'string' ? req.headers.host : 'localhost';
    let path = '/';
    let search = '';
    try {
      const url = new URL(req.url ?? '/', `http://${host}`);
      path = url.pathname;
      search = url.search;
    } catch {
      // Malformed request target: keep the '/' defaults.
    }
    const mreq: any = Object.assign(req, {
      path,
      query: Object.fromEntries(new URLSearchParams(search)),
      params: {},
      ip: req.socket?.remoteAddress ?? 'unknown',
      // Left undefined so the bodyParser middleware reads the raw stream
      // (IncomingMessage is async-iterable) exactly as it does for Workers.
      body: undefined,
      // Also undefined on purpose: cookie-parser skips parsing when
      // `req.cookies` is already set (even to `{}`).
      cookies: undefined,
      locals: {},
      header(name: string): string | undefined {
        const value = req.headers?.[name.toLowerCase()];
        return Array.isArray(value) ? value[0] : value;
      },
    });
    const mres = createResponse();
    router
      .handle(mreq, mres)
      .then(() => {
        res.statusCode = mres.statusCode;
        for (const [key, value] of Object.entries(mres.headers)) {
          if (value !== undefined) res.setHeader(key, value);
        }
        const body = mres._body;
        if (body !== undefined && body !== null) {
          res.end(typeof body === 'string' || body instanceof Uint8Array ? body : String(body));
        } else {
          res.end();
        }
      })
      .catch((err: any) => {
        // `handle` renders its own errors; this only catches adapter-level
        // failures. Never leave the socket hanging.
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: String(err?.message ?? err) } }));
        } else {
          res.end();
        }
      });
  };

  Object.assign(app, router, {
    disable(setting: string) {
      disabledSettings.add(setting);
      return app;
    },
    enabled(setting: string) {
      return !disabledSettings.has(setting);
    },
    set(setting: string, value: any) {
      settings.set(setting, value);
      return app;
    },
    get(setting: string) {
      return settings.get(setting);
    },
    listen(...args: any[]) {
      // Match real Express: create a Node HTTP server around the app and
      // delegate to its listen(). Vercel's Node runtime invokes `app.listen`
      // to start a server-mode entrypoint and expects the callback to run
      // with the real http.Server as `this`; the old no-op stub returned a
      // bare object, which crashed startup with "Missing server.address()".
      const server = http.createServer(app);
      return (server.listen as (...a: any[]) => http.Server)(...args);
    },
  });
  return app;
}

export { express, createRouter as Router, createResponse };
export type { Handler, NextFunction, ErrorHandler, IncomingRequest, ServerResponse };
