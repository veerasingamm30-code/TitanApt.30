// Workers-compatible argon2id password hashing.
// Uses the native @node-rs/argon2 bindings on Node.js. In the Cloudflare
// Workers bundle, Wrangler aliases `@node-rs/argon2` to ./argon2-workers.ts
// (see wrangler.jsonc), which provides the same hash/verify API over
// @phi-ag/argon2's statically imported argon2id WebAssembly module.
import { hash as hashNodeRs, verify as verifyNodeRs } from '@node-rs/argon2';

const options = {
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

export async function hashPassword(password: string): Promise<string> {
  return await hashNodeRs(password, options);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    // @node-rs/argon2.verify signature: verify(hashed, password)
    return await verifyNodeRs(passwordHash, password);
  } catch {
    return false;
  }
}

const dummyHashPromise = hashPassword('titanapt-dummy-password-not-used');

export async function verifyDummyPassword(password: string): Promise<void> {
  const dummyHash = await dummyHashPromise;
  await verifyPassword(dummyHash, password);
}
