// Cloudflare Pages advanced-mode Worker (served from the build output).
//
// Pages' `_redirects` file cannot proxy external domains, so /api/* and
// /health/* are forwarded here to the Railway backend instead. From the
// browser's point of view the request stays same-origin (it hits this pages.dev
// URL), which is what keeps the session/CSRF cookies first-party — the app
// uses SameSite=Lax cookies, so calling the Railway URL directly cross-origin
// would break authentication.
//
// _routes.json restricts this Worker to /api/* and /health/*; everything else
// (static assets, SPA routes) is served directly by Pages with its built-in
// index.html fallback, so those requests never count against the Pages
// Functions quota.
//
// If the Railway service is assigned a different domain, update API_ORIGIN.

const API_ORIGIN = 'https://titanapt.up.railway.app';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = API_ORIGIN + url.pathname + url.search;

    const headers = new Headers(request.headers);
    headers.delete('host');

    const init = {
      method: request.method,
      headers,
      redirect: 'follow',
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      // Stream the body straight through (avatar uploads, JSON payloads).
      init.body = request.body;
      init.duplex = 'half';
    }

    try {
      return await fetch(target, init);
    } catch {
      return new Response(
        JSON.stringify({
          error: { code: 'API_UNAVAILABLE', message: 'The backend service is temporarily unreachable.' },
        }),
        { status: 502, headers: { 'content-type': 'application/json' } },
      );
    }
  },
};
