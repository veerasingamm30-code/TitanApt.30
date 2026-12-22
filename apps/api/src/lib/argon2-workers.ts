// Cloudflare Workers implementation of the `@node-rs/argon2` surface used by
// this app (hash / verify). `wrangler.jsonc` maps `@node-rs/argon2` to this
// file through Wrangler's `alias` option when bundling the Worker:
//
// - `@node-rs/argon2`'s package "browser" entry (browser.js) re-exports
//   `@node-rs/argon2-wasm32-wasi`, which is not one of its dependencies and
//   relies on WASI/worker-thread APIs that do not exist in workerd.
// - Its native platform packages cannot be loaded inside workerd either.
//
// Workers forbids runtime Wasm compilation (WebAssembly.compile and
// WebAssembly.instantiate with a Buffer are disabled for security), so
// self-contained libraries that embed base64 Wasm and compile it at runtime
// fail with "Wasm code generation disallowed by embedder". Only a static
// `.wasm` import, which Wrangler compiles into a WebAssembly.Module at
// bundle time, can be instantiated. @phi-ag/argon2 ships its argon2id build as
// a `.wasm` file and accepts that precompiled module, while producing and
// parsing standard PHC strings (`$argon2id$v=19$m=19456,t=2,p=1$...`).
// Parameters match the native @node-rs/argon2 options used on Node.js, so
// hashes created on one runtime verify on the other.
import Argon2, { Argon2Type, Argon2Version } from '@phi-ag/argon2';
// Wrangler bundles `.wasm` imports into a precompiled WebAssembly.Module.
import argon2Wasm from '@phi-ag/argon2/argon2.wasm';

export interface Options {
  /** Memory cost in KiB. Default 19456 (19 MiB), same as @node-rs/argon2. */
  memoryCost?: number;
  /** Number of passes. Default 2. */
  timeCost?: number;
  /** Degree of parallelism. Default 1. */
  parallelism?: number;
  /** Output hash length in bytes. Default 32. */
  outputLen?: number;
  /** Explicit salt. Default: 16 random bytes from the platform CSPRNG. */
  salt?: Uint8Array;
}

const DEFAULT_MEMORY_COST = 19456;
const DEFAULT_TIME_COST = 2;
const DEFAULT_PARALLELISM = 1;
const DEFAULT_OUTPUT_LEN = 32;

const argon2 = new Argon2(await WebAssembly.instantiate(argon2Wasm));

/** Node-rs compatible: hash(password, options?) -> PHC encoded argon2id string. */
export async function hash(password: string | Uint8Array, options: Options = {}): Promise<string> {
  const plain = typeof password === 'string' ? password : new TextDecoder().decode(password);
  const { encoded } = argon2.hash(plain, {
    memoryCost: options.memoryCost ?? DEFAULT_MEMORY_COST,
    timeCost: options.timeCost ?? DEFAULT_TIME_COST,
    parallelism: options.parallelism ?? DEFAULT_PARALLELISM,
    hashLength: options.outputLen ?? DEFAULT_OUTPUT_LEN,
    type: Argon2Type.Argon2id,
    version: Argon2Version.Version13,
    ...(options.salt ? { salt: options.salt } : {}),
  });
  return encoded;
}

/** Node-rs compatible: verify(hashed, password) -> true when the password matches. */
export async function verify(hashed: string | Uint8Array, password: string | Uint8Array): Promise<boolean> {
  const encoded = typeof hashed === 'string' ? hashed : new TextDecoder().decode(hashed);
  const plain = typeof password === 'string' ? password : new TextDecoder().decode(password);
  return argon2.tryVerify(encoded, plain).success;
}
