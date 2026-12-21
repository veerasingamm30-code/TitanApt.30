// Workers-compatible argon2id password hashing.
// Uses @node-rs/argon2 in Node.js (fast native bindings) and argon2-browser
// (WASM) on Cloudflare Workers / browser where native addons are unavailable.
import { hash as hashNodeRs, verify as verifyNodeRs } from '@node-rs/argon2';
import argon2Browser from 'argon2-browser';

const isNode = typeof process !== 'undefined' && !!process.versions?.node;

const { hash: hashBrowser, verify: verifyBrowser, ArgonType } = argon2Browser;

const options = {
  type: ArgonType.Argon2id,
  memoryCost: 19456,   // 19 MiB
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
  saltLength: 16,
};

export async function hashPassword(password: string): Promise<string> {
  if (isNode) {
    return await hashNodeRs(password, options);
  }
  return await hashBrowser(password, options);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    if (isNode) {
      // @node-rs/argon2.verify signature: verify(hashed, password)
      return await verifyNodeRs(passwordHash, password);
    }
    return await verifyBrowser(passwordHash, password);
  } catch {
    return false;
  }
}

const dummyHashPromise = hashPassword('titanapt-dummy-password-not-used');

export async function verifyDummyPassword(password: string): Promise<void> {
  const dummyHash = await dummyHashPromise;
  await verifyPassword(dummyHash, password);
}
