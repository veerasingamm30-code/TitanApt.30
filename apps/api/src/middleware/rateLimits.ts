// Rate limiting for Cloudflare Workers.
// Uses a simple in-memory sliding window counter (per-isolate).
// No setInterval/timers used, so it's Workers-compatible.
// For global rate limiting across Workers isolates, replace with Durable Objects
// (see docs/CLOUDFLARE_MIGRATION.md P8).

import type { NextFunction } from '../micro-express.js';
import { getEnv } from '../env.js';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

interface RateLimiterOptions {
  windowMs: number;
  limit: number;
  handler?: (_req: any, res: any) => void;
}

function handler(_req: any, res: any) {
  res.status(429).json({
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please wait and try again.',
      requestId: res.locals?.requestId ?? undefined,
    },
  });
}

class MemoryRateLimiter {
  private stores: Map<string, RateLimitEntry> = new Map();
  private readonly windowMs: number;
  private readonly limit: number;
  private readonly handler: (_req: any, res: any) => void;

  constructor(options: RateLimiterOptions) {
    this.windowMs = options.windowMs;
    this.limit = options.limit;
    this.handler = options.handler ?? handler;
  }

  consume(key: string): { allowed: boolean; remaining: number; resetAt: number } {
    const now = Date.now();
    const entry = this.stores.get(key);

    if (!entry || entry.resetAt <= now) {
      this.stores.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, remaining: this.limit - 1, resetAt: now + this.windowMs };
    }

    entry.count += 1;
    const allowed = entry.count <= this.limit;
    return { allowed, remaining: Math.max(0, this.limit - entry.count), resetAt: entry.resetAt };
  }

  middleware() {
    return (req: any, res: any, next: NextFunction) => {
      const key = req.ip ?? 'unknown';
      const result = this.consume(key);

      if (!result.allowed) {
        res.status(429).setHeader('Retry-After', Math.ceil((result.resetAt - Date.now()) / 1000).toString());
        this.handler(req, res);
        return;
      }

      res.setHeader('X-RateLimit-Limit', this.limit.toString());
      res.setHeader('X-RateLimit-Remaining', result.remaining.toString());
      res.setHeader('X-RateLimit-Reset', Math.floor(result.resetAt / 1000).toString());
      next();
    };
  }
}

const baseOptions = (windowMs: number, limit: number) => ({
  windowMs,
  limit,
  handler,
});

export const generalLimiter = new MemoryRateLimiter({ ...baseOptions(15 * 60 * 1000, 600) });
export const authLimiter = new MemoryRateLimiter({ ...baseOptions(15 * 60 * 1000, 30) });
export const loginLimiter = new MemoryRateLimiter({ ...baseOptions(15 * 60 * 1000, 10) });
export const signupLimiter = new MemoryRateLimiter({ ...baseOptions(60 * 60 * 1000, 10) });
export const writeLimiter = new MemoryRateLimiter({ ...baseOptions(60 * 1000, 120) });

export function attachRequestIdLocals(_req: any, res: any, next: NextFunction) {
  res.locals.requestId = _req.requestId;
  next();
}
