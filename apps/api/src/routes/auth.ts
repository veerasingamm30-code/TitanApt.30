// Workers-compatible auth routes.
// P6: Filesystem avatar writes removed — avatarData (BLOB) in D1 is the primary
// storage. No local disk access in Cloudflare Workers.
import { express, Router, type Request, type Response } from '../micro-express.js';
import { z } from 'zod';
import crypto from 'node:crypto';
import { loginSchema, signupSchema } from '@titanapt/shared';
import { prisma } from '../prisma.js';
import { normalizeEmail } from '../lib/email.js';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../lib/password.js';
import { AppError, asyncHandler, badRequest, conflict, unauthorized } from '../lib/errors.js';
import { parseBody } from '../lib/errors.js';
import { serializeUser } from '../lib/serialize.js';
import { createSession, destroySession, hashToken, SESSION_COOKIE } from '../lib/session.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter, loginLimiter, signupLimiter } from '../middleware/rateLimits.js';

export const authRouter = Router();

// ---------- avatar helpers (Workers-compatible, DB blob only) ----------

const AVATAR_MAX_BYTES = 4 * 1024 * 1024;
const AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 14 || bytes.length > AVATAR_MAX_BYTES) return null;
  const text = (start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
  const u16le = (offset: number) => bytes[offset] | (bytes[offset + 1] << 8);
  const u32le = (offset: number) => (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  const u32be = (offset: number) => ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  const validDimensions = (width: number, height: number) => width > 0 && height > 0 && width <= 8192 && height <= 8192;

  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((value, index) => bytes[index] === value)) {
    let offset = 8;
    let sawHeader = false;
    while (offset + 12 <= bytes.length) {
      const length = u32be(offset);
      const kind = text(offset + 4, 4);
      if (length > bytes.length - offset - 12) return null;
      if (!sawHeader) {
        if (kind !== 'IHDR' || length !== 13) return null;
        if (!validDimensions(u32be(offset + 8), u32be(offset + 12))) return null;
        sawHeader = true;
      }
      offset += length + 12;
      if (kind === 'IEND') return sawHeader && length === 0 && offset === bytes.length ? 'image/png' : null;
    }
    return null;
  }

  if ((text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a') && bytes[bytes.length - 1] === 0x3b) {
    return validDimensions(u16le(6), u16le(8)) ? 'image/gif' : null;
  }

  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    if (u32le(4) !== bytes.length - 8) return null;
    const kind = text(12, 4);
    const chunkLength = u32le(16);
    return ['VP8 ', 'VP8L', 'VP8X'].includes(kind) && chunkLength > 0 && chunkLength <= bytes.length - 20
      ? 'image/webp'
      : null;
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) {
    for (let offset = 2; offset + 8 < bytes.length; offset += 1) {
      if (bytes[offset] !== 0xff) continue;
      const marker = bytes[offset + 1];
      const isFrame = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker);
      if (!isFrame) continue;
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      return validDimensions(width, height) ? 'image/jpeg' : null;
    }
  }
  return null;
}

authRouter.post(
  '/avatar',
  requireAuth,
  asyncHandler(async (req, res) => {
    // The client reports the browser-declared MIME type; normalise the legacy
    // 'image/jpg' spelling so the cross-check below can actually fire.
    const declaredRaw = String(req.headers['x-avatar-type'] ?? '').trim().toLowerCase();
    const declared = declaredRaw === 'image/jpg' ? 'image/jpeg' : declaredRaw;
    const bytes = req.body as Buffer | undefined;
    if (!bytes || !Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw badRequest('EMPTY_FILE', 'Select an image file to upload.');
    }
    // Enforce the size limit with a dedicated error instead of letting the
    // magic-byte scan report a misleading "unsupported format".
    if (bytes.length > AVATAR_MAX_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'That image is larger than 4 MB. Choose a smaller PNG, JPEG, WebP or GIF.');
    }
    const mime = detectImageMime(new Uint8Array(bytes));
    if (!mime) throw badRequest('INVALID_IMAGE', 'Only PNG, JPEG, WEBP or GIF images are supported.');
    if (declared && AVATAR_TYPES.has(declared) && declared !== mime) {
      throw badRequest('INVALID_IMAGE', 'The selected file does not match its declared type.');
    }
    const profile = await prisma.userProfile.upsert({
      where: { userId: req.user!.id },
      create: { userId: req.user!.id, displayName: req.user!.profile?.displayName ?? 'Learner' },
      update: {},
    });
    // P6: Store avatar bytes in D1 (avatarData BLOB). No filesystem writes.
    const updated = await prisma.userProfile.update({
      where: { userId: req.user!.id },
      data: {
        avatarData: new Uint8Array(bytes),
        avatarMime: mime,
        avatarPath: null, // filesystem path not used on Workers
      },
    });
    const fresh = await prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id },
      include: { profile: true },
    });
    void updated;
    res.status(201).json({ data: { user: serializeUser(fresh) } });
  }),
);

authRouter.get(
  '/avatar',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = await prisma.userProfile.findUnique({ where: { userId: req.user!.id } });
    // Avatar bytes stored in D1 — no filesystem fallback on Workers.
    if (profile?.avatarData && profile.avatarData.byteLength > 0) {
      res.setHeader('Content-Type', profile.avatarMime ?? 'image/png');
      // no-store: a replaced avatar must show up immediately — the URL is
      // stable, so a cached copy would otherwise linger in the topbar/sidebar.
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.send(Buffer.from(profile.avatarData));
      return;
    }
    throw unauthorized('No profile picture uploaded yet.');
  }),
);

authRouter.delete(
  '/avatar',
  requireAuth,
  asyncHandler(async (req, res) => {
    await prisma.userProfile.update({
      where: { userId: req.user!.id },
      data: { avatarPath: null, avatarData: null, avatarMime: null },
    });
    res.json({ data: { ok: true } });
  }),
);

authRouter.get('/csrf', (req: Request, res: Response) => {
  const token = issueCsrfToken(req, res);
  res.json({ data: { csrfToken: token } });
});

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ data: { user: serializeUser(req.user!) } });
  }),
);

authRouter.post(
  '/signup',
  signupLimiter.middleware(),
  asyncHandler(async (req, res) => {
    const input = parseBody(signupSchema, req);
    const emailNormalized = normalizeEmail(input.email);
    const passwordHash = await hashPassword(input.password);

    let user: any;
    try {
      user = await prisma.$transaction(async (tx: any) => {
        const created = await tx.user.create({
          data: {
            emailOriginal: input.email.trim(),
            emailNormalized,
            passwordHash,
            role: 'LEARNER',
            profile: {
              create: {
                displayName: input.displayName.trim(),
                timezone: 'Asia/Kolkata',
                dailyGoal: 10,
              },
            },
          },
          include: { profile: true },
        });
        return created;
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        throw conflict('EMAIL_TAKEN', 'An account with this email already exists. Try signing in instead.');
      }
      throw error;
    }

    const oldToken = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (oldToken) {
      await prisma.session.deleteMany({ where: { tokenHash: hashToken(oldToken) } });
    }
    await createSession(user.id, res);
    issueCsrfToken(req, res);
    res.status(201).json({ data: { user: serializeUser(user) } });
  }),
);

authRouter.post(
  '/login',
  loginLimiter.middleware(),
  asyncHandler(async (req, res, next) => {
    const input = parseBody(loginSchema, req);
    const emailNormalized = normalizeEmail(input.email);
    let user: any;
    try {
      user = await prisma.user.findUnique({
        where: { emailNormalized },
        include: { profile: true },
      });
    } catch (dbErr) {
      throw dbErr;
    }

    if (!user) {
      throw unauthorized('Email or password is incorrect.');
    }

    const valid = await verifyPassword(user.passwordHash, input.password);
    if (!valid) {
      throw unauthorized('Email or password is incorrect.');
    }

    const oldToken = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (oldToken) {
      await prisma.session.deleteMany({ where: { tokenHash: hashToken(oldToken) } });
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await createSession(user.id, res);
    issueCsrfToken(req, res);
    res.json({ data: { user: serializeUser(user) } });
  }),
);

authRouter.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    await destroySession(req, res, req.user!.id);
    res.json({ data: { ok: true } });
  }),
);

authRouter.patch(
  '/profile',
  requireAuth,
  // The limiter is a class INSTANCE; registering it directly put a non-function
  // in the route stack, so every profile save failed with
  // "Router misconfiguration" (500). Use its middleware factory like the
  // signup/login routes do.
  authLimiter.middleware(),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      displayName: z.string().trim().min(2).max(60).optional(),
      timezone: z.string().trim().min(1).max(80).optional(),
      dailyGoal: z.coerce.number().int().min(5).max(100).optional(),
      theme: z.enum(['dark', 'light']).optional(),
      accent: z.enum(['orange', 'green', 'purple', 'blue']).optional(),
      studyTargetMinutes: z.coerce.number().int().min(5).max(480).optional(),
    });
    const input = parseBody(schema, req);
    if (input.timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: input.timezone }).format(new Date());
      } catch {
        throw badRequest('INVALID_TIMEZONE', 'Choose a valid timezone.');
      }
    }
    await prisma.userProfile.upsert({
      where: { userId: req.user!.id },
      create: {
        userId: req.user!.id,
        displayName: input.displayName ?? req.user!.profile?.displayName ?? 'Learner',
        timezone: input.timezone ?? 'Asia/Kolkata',
        dailyGoal: input.dailyGoal ?? 10,
        theme: input.theme ?? 'dark',
        accent: input.accent ?? 'orange',
        studyTargetMinutes: input.studyTargetMinutes ?? 25,
      },
      update: {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(input.timezone ? { timezone: input.timezone } : {}),
        ...(input.dailyGoal ? { dailyGoal: input.dailyGoal } : {}),
        ...(input.theme ? { theme: input.theme } : {}),
        ...(input.accent ? { accent: input.accent } : {}),
        ...(input.studyTargetMinutes ? { studyTargetMinutes: input.studyTargetMinutes } : {}),
      },
    });
    const fresh = await prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id },
      include: { profile: true },
    });
    res.json({ data: { user: serializeUser(fresh) } });
  }),
);
