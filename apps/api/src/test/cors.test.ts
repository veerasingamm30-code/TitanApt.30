import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../app.js';

/** CORS preflight is handled by the cors middleware calling res.end() before
 *  any API router runs. The micro-express response shim must therefore expose
 *  Node/Express-compatible end() or every browser preflight returns 500. */
describe('CORS preflight', () => {
  it('answers an allowed-origin preflight with 204 and CORS headers', async () => {
    const response = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-csrf-token');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-headers']).toMatch(/X-CSRF-Token|content-type/i);
  });

  it('does not grant CORS to an untrusted origin', async () => {
    const response = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
