// Workers-compatible environment configuration.
// Replaces dotenv + fs.readFileSync with Cloudflare Worker bindings and secrets.
// All sensitive values are supplied via `wrangler secret put` (not repository files).
//
// In local development, a `.dev.vars` file can be used (wrangler loads it automatically).
// It is gitignored and must never be committed.

import { z } from 'zod';

interface EnvBindings {
  DATABASE_URL?: string;
  TEST_DATABASE_URL?: string;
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
  UPLOAD_DIR?: string;
  NO_REPEAT_DAYS?: string;
  WEAK_AREA_MIN_ATTEMPTS?: string;
  WEAK_AREA_THRESHOLD?: string;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().optional(),
  TEST_DATABASE_URL: z.string().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z.string().optional().transform((v) => v === 'true' || v === '1'),
  TRUST_PROXY: z.string().optional().transform((v) => v === 'true' || v === '1'),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(10).optional(),
  ADMIN_DISPLAY_NAME: z.string().default('TitanApt Admin'),
  AUTO_SEED_ADMIN: z.string().optional(),
  WEB_DIST_DIR: z.string().optional(),
  UPLOAD_DIR: z.string().optional(),
  NO_REPEAT_DAYS: z.coerce.number().int().min(0).max(365).default(14),
  WEAK_AREA_MIN_ATTEMPTS: z.coerce.number().int().min(3).max(100).default(10),
  WEAK_AREA_THRESHOLD: z.coerce.number().min(1).max(100).default(60),
});

export type ParsedEnv = z.infer<typeof envSchema>;

let _env: ParsedEnv = envSchema.parse({
  NODE_ENV: 'development',
  PORT: 4000,
  WEB_ORIGIN: 'http://localhost:5173',
  ADMIN_DISPLAY_NAME: 'TitanApt Admin',
});

/**
 * Parse and store the Worker environment bindings.
 * Called by the Worker's fetch handler before processing requests.
 */
export function setEnv(bindings: EnvBindings) {
  const parsed = envSchema.safeParse(bindings);
  if (!parsed.success) {
    throw new Error(
      'Invalid environment configuration:\n' +
        parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n'),
    );
  }
  _env = parsed.data;
}

/**
 * Return the parsed environment.
 */
export function getEnv(): ParsedEnv {
  return _env;
}

/**
 * Backward-compatible export of `env` for modules that import it directly.
 * Uses a Proxy so property access always reflects the current _env value
 * (updated by setEnv()).
 */
export const env = new Proxy({} as ParsedEnv, {
  get(_target, prop: string) {
    return _env[prop as keyof ParsedEnv];
  },
});

export function isProduction(e?: ParsedEnv) {
  return (e ?? _env).NODE_ENV === 'production';
}

export function trustedOrigins(e?: ParsedEnv) {
  return (e ?? _env).WEB_ORIGIN
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
