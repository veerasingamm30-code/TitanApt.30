import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../app.js';

/** Regression coverage for the Settings failures seen in the field:
 *  - every PATCH /api/auth/profile answered 500 "Router misconfiguration"
 *    because the authLimiter INSTANCE (not its middleware) was registered as
 *    a route handler, so display name / theme / accent could never save;
 *  - every avatar upload answered 400 "Select an image file to upload"
 *    (EMPTY_FILE) because no adapter read application/octet-stream bodies;
 *  - even a stored photo never surfaced: serializeUser gated avatarUrl on
 *    avatarPath while uploads store bytes in avatarData. */

const password = 'Regression#2026';

// 1x1 fixtures whose magic bytes pass the server-side format scan.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const GIF_1X1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const JPEG_1X1 = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==',
  'base64',
);

/** Minimal RIFF/WEBP container that satisfies the server's magic-byte scan
 *  (the upload path only validates the container, never decodes pixels). */
function syntheticWebp(): Buffer {
  const chunk = Buffer.from([0x00]);
  const buf = Buffer.alloc(20 + chunk.length);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  buf.writeUInt32LE(chunk.length, 16);
  chunk.copy(buf, 20);
  return buf;
}

interface Session {
  agent: request.Agent;
  csrf: string;
  email: string;
}

async function newSession(displayName: string): Promise<Session> {
  const agent = request.agent(app);
  const csrfResponse = await agent.get('/api/auth/csrf').expect(200);
  const csrf = csrfResponse.body.data.csrfToken as string;
  const email = `avatar.${randomUUID()}@example.com`;
  await agent
    .post('/api/auth/signup')
    .set('x-csrf-token', csrf)
    .send({ displayName, email, password })
    .expect(201);
  return { agent, csrf, email };
}

function patchProfile(session: Session, body: Record<string, unknown>) {
  return session.agent.patch('/api/auth/profile').set('x-csrf-token', session.csrf).send(body);
}

function uploadAvatar(session: Session, bytes: Buffer, declaredType: string) {
  return session.agent
    .post('/api/auth/avatar')
    .set('x-csrf-token', session.csrf)
    .set('x-avatar-type', declaredType)
    .set('Content-Type', 'application/octet-stream')
    .send(bytes);
}

async function meUser(session: Session) {
  const response = await session.agent.get('/api/auth/me').expect(200);
  return response.body.data.user as {
    displayName: string;
    theme: string;
    accent: string;
    avatarUrl: string | null;
  };
}

describe('settings profile save', () => {
  let session: Session;

  beforeAll(async () => {
    session = await newSession('Settings Saver');
  });

  it('saves display name, theme and accent (was: Router misconfiguration)', async () => {
    const response = await patchProfile(session, {
      displayName: 'Saved Display Name',
      timezone: 'Asia/Kolkata',
      dailyGoal: 20,
      theme: 'light',
      accent: 'purple',
      studyTargetMinutes: 45,
    });
    expect(response.status).toBe(200);
    expect(response.body.error).toBeUndefined();

    const user = await meUser(session);
    expect(user.displayName).toBe('Saved Display Name');
    expect(user.theme).toBe('light');
    expect(user.accent).toBe('purple');
  });

  it('persists a theme-only toggle like the topbar does', async () => {
    const response = await patchProfile(session, { theme: 'dark' });
    expect(response.status).toBe(200);

    const user = await meUser(session);
    expect(user.theme).toBe('dark');
    expect(user.displayName).toBe('Saved Display Name');
  });
});

describe('avatar upload', () => {
  let session: Session;

  beforeAll(async () => {
    session = await newSession('Avatar Owner');
  });

  it('starts with no photo', async () => {
    const user = await meUser(session);
    expect(user.avatarUrl).toBeNull();
  });

  it('uploads a PNG, exposes it in /me and serves the bytes back', async () => {
    const response = await uploadAvatar(session, PNG_1X1, 'image/png');
    expect(response.status).toBe(201);

    const user = await meUser(session);
    expect(user.avatarUrl).toMatch(/^\/api\/auth\/avatar\?v=/);
    expect(user.avatarUrl).toContain(response.body.data.user.id);

    const served = await session.agent.get('/api/auth/avatar').expect(200);
    expect(served.headers['content-type']).toContain('image/png');
    expect(served.headers['cache-control']).toContain('no-store');
    expect(Buffer.compare(Buffer.from(served.body), PNG_1X1)).toBe(0);
  });

  it('accepts JPEG, GIF and WebP uploads', async () => {
    for (const [bytes, mime] of [
      [JPEG_1X1, 'image/jpeg'],
      [GIF_1X1, 'image/gif'],
      [syntheticWebp(), 'image/webp'],
    ] as const) {
      const response = await uploadAvatar(session, bytes, mime);
      expect(response.status, `${mime} upload`).toBe(201);

      const served = await session.agent.get('/api/auth/avatar').expect(200);
      expect(served.headers['content-type']).toContain(mime);
      expect(Buffer.compare(Buffer.from(served.body), bytes)).toBe(0);
    }
  });

  it('rejects a file that is not an image (magic-byte validation)', async () => {
    const response = await uploadAvatar(session, Buffer.from('hello, this is plain text'), 'image/png');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_IMAGE');
  });

  it('rejects a declared type that does not match the bytes', async () => {
    const response = await uploadAvatar(session, PNG_1X1, 'image/jpeg');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_IMAGE');
    expect(response.body.error.message).toMatch(/declared type/i);
  });

  it('rejects an empty body with a clear message', async () => {
    const response = await uploadAvatar(session, Buffer.alloc(0), 'image/png');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('EMPTY_FILE');
    expect(response.body.error.message).toMatch(/select an image/i);
  });

  it('rejects a body over the 4 MB limit', async () => {
    const response = await uploadAvatar(session, Buffer.alloc(4 * 1024 * 1024 + 1, 0x41), 'image/png');
    expect(response.status).toBe(413);
    // The stream parser rejects first in the supertest/Workers path; the
    // route-level guard answers FILE_TOO_LARGE on the dev-adapter path.
    expect(['FILE_TOO_LARGE', 'PAYLOAD_TOO_LARGE']).toContain(response.body.error.code);
  });

  it('deletes the photo again', async () => {
    await uploadAvatar(session, PNG_1X1, 'image/png').expect(201);
    await session.agent.delete('/api/auth/avatar').set('x-csrf-token', session.csrf).expect(200);

    const user = await meUser(session);
    expect(user.avatarUrl).toBeNull();
    await session.agent.get('/api/auth/avatar').expect(401);
  });
});

describe('per-user isolation', () => {
  let alice: Session;
  let bob: Session;

  beforeAll(async () => {
    alice = await newSession('Alice A');
    bob = await newSession('Bob B');
    await uploadAvatar(alice, PNG_1X1, 'image/png').expect(201);
  });

  it('does not leak one user’s photo or profile into another account', async () => {
    const aliceUser = await meUser(alice);
    const bobUser = await meUser(bob);
    expect(aliceUser.avatarUrl).not.toBeNull();
    expect(bobUser.avatarUrl).toBeNull();
    await bob.agent.get('/api/auth/avatar').expect(401);

    // Bob's profile save must not touch Alice's row.
    await patchProfile(bob, { displayName: 'Bob Renamed', theme: 'light', accent: 'green' }).expect(200);
    const aliceAfter = await meUser(alice);
    expect(aliceAfter.displayName).toBe('Alice A');
    expect(aliceAfter.avatarUrl).toBe(aliceUser.avatarUrl);

    // Bob's own upload replaces only his photo; Alice's bytes stay intact.
    await uploadAvatar(bob, GIF_1X1, 'image/gif').expect(201);
    const alicePhoto = await alice.agent.get('/api/auth/avatar').expect(200);
    expect(Buffer.compare(Buffer.from(alicePhoto.body), PNG_1X1)).toBe(0);
    const bobPhoto = await bob.agent.get('/api/auth/avatar').expect(200);
    expect(Buffer.compare(Buffer.from(bobPhoto.body), GIF_1X1)).toBe(0);
  });
});
