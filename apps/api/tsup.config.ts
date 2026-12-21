import { defineConfig } from 'tsup';

// Stub out Express transitive dependencies that use Node internals
// incompatible with Cloudflare Workers (require_streams via iconv-lite).
// We removed express.json(), so body-parser is never actually called at runtime.
const stubModulesPlugin = {
  name: 'stub-node-modules',
  setup(build: any) {
    for (const mod of ['body-parser', 'raw-body', 'iconv-lite']) {
      build.onResolve({ filter: new RegExp(`^${mod}$`) }, () => ({
        path: 'stub:' + mod,
        namespace: 'stub',
      }));
    }
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export default {}; export const json = () => {}; export const urlencoded = () => {};',
      loader: 'js',
    }));
  },
};

export default defineConfig({
  entry: ['src/index.ts', 'src/worker.ts'],
  format: ['esm'],
  platform: 'node',
  outDir: 'dist',
  sourcemap: true,
  external: ['body-parser', 'raw-body', 'iconv-lite', 'fs', '@prisma/client'],
  noExternal: ['@titanapt/shared', 'argon2-browser', '@whatwg-node/server'],
  esbuildOptions(options) {
    options.loader = options.loader ?? {};
    options.loader['.wasm'] = 'file';
    options.plugins = options.plugins ?? [];
    options.plugins.push(stubModulesPlugin);
  },
  clean: true,
});