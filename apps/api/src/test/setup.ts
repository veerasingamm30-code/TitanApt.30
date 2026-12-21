import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { initPrisma } from '../prisma.js';

dotenv.config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)) });

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:titanapt_local@127.0.0.1:55432/titanapt_test?schema=public';
process.env.COOKIE_SECURE = 'false';

// Tests import the app directly — no server entry point runs here — so the
// shared `prisma` proxy would otherwise have no client behind it and every
// DB-backed assertion (e.g. `prisma.topic.findMany`) would see `undefined`.
await initPrisma();
