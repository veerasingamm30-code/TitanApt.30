import { PrismaClient } from '@prisma/client';
import { getEnv } from './env.js';

let prismaInstance: PrismaClient | null = null;

export async function initPrisma(_d1Db?: unknown) {
  if (!prismaInstance) {
    const env = getEnv();
    prismaInstance = new PrismaClient({
      datasources: {
        db: {
          url: env.DATABASE_URL ?? process.env.DATABASE_URL,
        },
      },
    });
    // Ensure the database connection is established early so errors surface
    // immediately during startup rather than on the first query.
    await prismaInstance['\$connect']().catch((e) => {
      console.error('[prisma] initial connect failed:', e?.message);
    });
    // Warm up the connection with a trivial query so the first request
    // doesn't pay the connection latency. `$queryRaw` is a template tag, so it
    // must be called with backticks — calling it as a plain function throws and
    // silently left the warmup (and the first real query) paying full
    // connection setup cost.
    try {
      await prismaInstance.$queryRaw`SELECT 1`;
    } catch (e) {
      console.error('[prisma] warmup query failed:', e instanceof Error ? e.message : String(e));
    }
  }
  return prismaInstance;
}

export function getPrisma() {
  if (!prismaInstance) {
    // Should not happen in normal operation: initPrisma is awaited at startup.
    return initPrisma();
  }
  return prismaInstance;
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop: string) {
    const instance = getPrisma() as PrismaClient;
    const value = instance[prop as keyof PrismaClient];
    if (typeof value === 'function') {
      return value.bind(instance);
    }
    return value;
  },
});

export async function disconnectPrisma() {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}
