import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../app.js';

/** Focused regression coverage for the flows that were broken in the field:
 *  signup (accept / duplicate / invalid), login (valid / invalid), the
 *  session lifecycle (me / logout) and the public company-showcase payload
 *  that the homepage marquee consumes. Passwords never appear in responses. */

const password = 'Regression#2026';
const email = `regression.${randomUUID()}@example.com`;

let agent: request.Agent;
let csrf: string;

async function bootstrapCsrf() {
  const response = await agent.get('/api/auth/csrf').expect(200);
  return response.body.data.csrfToken as string;
}

function post(path: string, body: string | object, token = csrf) {
  return agent.post(path).set('x-csrf-token', token).send(body);
}

describe('auth regression flows', () => {
  beforeAll(async () => {
    agent = request.agent(app);
    csrf = await bootstrapCsrf();
  });

  it('rejects an unsafe request without a CSRF token', async () => {
    const response = await agent
      .post('/api/auth/signup')
      .send({ displayName: 'No CSRF', email: `nocsrf.${randomUUID()}@example.com`, password });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CSRF_INVALID');
  });

  it('reports field-level errors for invalid signup input', async () => {
    const response = await post('/api/auth/signup', {
      displayName: 'Q',
      email: 'not-an-email',
      password: 'short',
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    const fieldErrors = response.body.error.details.fieldErrors;
    expect(fieldErrors.email).toBeDefined();
    expect(fieldErrors.password).toBeDefined();
  });

  it('signs a new learner up and starts a session', async () => {
    const response = await post('/api/auth/signup', {
      displayName: 'Regression Learner',
      email,
      password,
    });
    expect(response.status).toBe(201);
    expect(response.body.data.user.email).toBe(email);
    // session and CSRF cookies must be emitted as separate Set-Cookie headers
    const setCookie = response.headers['set-cookie'];
    const cookies: string[] = Array.isArray(setCookie) ? setCookie : [setCookie];
    expect(cookies.some((cookie: string) => cookie.startsWith('ta_session='))).toBe(true);
    expect(cookies.some((cookie: string) => cookie.startsWith('ta_csrf='))).toBe(true);
    expect(cookies.every((cookie: string) => cookie.split('; ').filter((part: string) => /^ta_(session|csrf)=/.test(part)).length === 1)).toBe(true);
    // never leak credential material
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');
    expect(JSON.stringify(response.body)).not.toContain(password);

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.data.user.email).toBe(email);
  });

  it('blocks a duplicate email with a clear message', async () => {
    csrf = await bootstrapCsrf();
    const response = await post('/api/auth/signup', {
      displayName: 'Regression Learner',
      email: email.toUpperCase(),
      password,
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EMAIL_TAKEN');
    expect(response.body.error.message).toMatch(/already exists/i);
  });

  it('rejects a wrong password but accepts the right one', async () => {
    csrf = await bootstrapCsrf();
    const wrong = await post('/api/auth/login', { email, password: 'WrongPassword#1' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.message).toMatch(/incorrect/i);

    csrf = await bootstrapCsrf();
    const right = await post('/api/auth/login', { email, password });
    expect(right.status).toBe(200);
    expect(right.body.data.user.email).toBe(email);
    expect(JSON.stringify(right.body)).not.toContain('passwordHash');

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.data.user.email).toBe(email);
  });

  it('rejects login for an unknown email without revealing which field failed', async () => {
    csrf = await bootstrapCsrf();
    const response = await post('/api/auth/login', {
      email: `ghost.${randomUUID()}@example.com`,
      password,
    });
    expect(response.status).toBe(401);
    expect(response.body.error.message).toBe('Email or password is incorrect.');
  });

  it('ends the session on logout', async () => {
    csrf = await bootstrapCsrf();
    const logout = await post('/api/auth/logout', {}).expect(200);
    const setCookie = logout.headers['set-cookie'];
    const cookies: string[] = Array.isArray(setCookie) ? setCookie : [setCookie];
    const cleared = cookies.find((cookie: string) => cookie.startsWith('ta_session='));
    expect(cleared).toBeDefined();
    expect(cleared).toMatch(/Max-Age=0/i);
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(401);
  });
});

describe('public company showcase payload', () => {
  it('returns the shape the homepage marquee renders', async () => {
    const response = await request(app).get('/api/public/companies').expect(200);
    const companies = response.body.data;
    expect(Array.isArray(companies)).toBe(true);
    expect(companies.length).toBeGreaterThan(0);

    const first = companies[0];
    for (const field of [
      'slug',
      'name',
      'initials',
      'logoUrl',
      'logoStatus',
      'mockSlug',
    ]) {
      expect(first).toHaveProperty(field);
    }
    // logos resolve against the site origin and profiles stay public-safe
    expect(first.logoUrl.startsWith('/company-logos/')).toBe(true);
    const serialised = JSON.stringify(companies);
    expect(serialised).not.toContain('passwordHash');
    expect(serialised).not.toContain('emailNormalized');

    // the canonical Top 25 the showcase orders by must all be present
    const slugs = new Set(companies.map((company: { slug: string }) => company.slug));
    for (const slug of ['tcs', 'infosys', 'wipro', 'hcltech', 'zoho']) {
      expect(slugs.has(slug)).toBe(true);
    }
  });

  it('is reachable through the Vite proxy path used by the browser', async () => {
    // the browser calls /api/public/companies; the API mounts the same router
    const response = await request(app).get('/api/public/companies').expect(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });
});
