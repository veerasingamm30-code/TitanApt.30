// Workers-compatible body parser.
// Replaces express.json() and express.raw() which depend on body-parser ->
// raw-body -> iconv-lite, which uses Node.js require_streams and is NOT
// compatible with Cloudflare Workers even with nodejs_compat.
//
// This middleware reads the request body stream directly and exposes it as
// req.body, matching the Express interface used by route handlers.
export function createBodyParser(options: {
  jsonLimit: number;
  rawLimit: number;
}) {
  return async (
    req: any,
    res: any,
    next: any,
  ): Promise<void> => {
    // Never read a body for safe HTTP methods.
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      req.body = {};
      return next();
    }

    const contentType = req.headers['content-type'] ?? '';

    // If body was already parsed by another middleware (e.g. express.json in
    // local dev), skip re-reading the stream.
    if (contentType.includes('application/json') && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      return next();
    }

    // The local dev wrapper (index.ts) and the Workers fetch handler build a
    // plain request object rather than a Node.js IncomingMessage, so there is
    // no stream to iterate. Reusing the body attached upstream (express.json()
    // / request.json() / request.arrayBuffer()) keeps requests without a body
    // — e.g. POST /api/auth/logout — from crashing with
    // "req is not async iterable" and returning 500.
    const isReadableStream =
      typeof req?.[Symbol.asyncIterator] === 'function' || typeof req?.pipe === 'function';
    if (!isReadableStream) {
      const existing = req.body;
      if (existing instanceof ArrayBuffer) {
        req.body = Buffer.from(existing);
      } else if (ArrayBuffer.isView(existing)) {
        req.body = Buffer.from(existing.buffer, existing.byteOffset, existing.byteLength);
      } else if (existing !== undefined && existing !== null && typeof existing === 'object' && !Array.isArray(existing)) {
        // Already a parsed JSON object — nothing to read.
      } else {
        req.body = contentType.includes('application/json') ? {} : Buffer.alloc(0);
      }
      return next();
    }

    const collect = async (limit: number): Promise<Buffer> => {
      const chunks: Buffer[] = [];
      for await (const chunk of req as any) {
        const buf = Buffer.from(chunk);
        chunks.push(buf);
        const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
        if (totalLength > limit) {
          throw new Error('PAYLOAD_TOO_LARGE');
        }
      }
      return Buffer.concat(chunks);
    };

    try {
      if (contentType.includes('application/json')) {
        const body = await collect(options.jsonLimit);
        const text = body.toString();
        req.body = text ? JSON.parse(text) : {};
        next();
      } else if (
        contentType.startsWith('multipart/') ||
        contentType === '*/*' ||
        !contentType ||
        contentType.startsWith('application/octet-stream')
      ) {
        // Raw body (e.g. avatar uploads via auth.ts send
        // `content-type: application/octet-stream`; without this branch the
        // body was dropped and the route answered EMPTY_FILE).
        req.body = await collect(options.rawLimit);
        next();
      } else {
        req.body = {};
        next();
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') {
        res.status(413).json({
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large.' },
        });
        return;
      }
      next(error);
    }
  };
}
