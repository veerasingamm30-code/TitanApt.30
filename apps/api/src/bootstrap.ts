// Environment bootstrap — must be imported BEFORE ./app.js.
//
// `app.ts` reads the environment at module scope (CORS origins and the CSP
// connect-src list are computed while the module is being evaluated), so the
// env has to be loaded before that import graph runs. ES modules evaluate
// imports in declaration order, which is why this tiny module exists and is
// imported first from index.ts.
//
// - Local development: load the repo-root .env file, then parse it.
// - Production (e.g. Railway): .env is skipped (the platform injects real
//   environment variables), which is the same behavior index.ts had before.
// - Cloudflare Workers (worker.ts entry): this module is not imported there;
//   the fetch handler calls setEnv(bindings) per request instead.

import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { setEnv } from './env.js';

if (process.env.NODE_ENV !== 'production') {
  dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
}

setEnv(process.env as Record<string, unknown>);
