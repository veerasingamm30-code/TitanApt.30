// Wrangler bundles static `.wasm` imports into a precompiled WebAssembly.Module
// (the only Wasm form Workers can instantiate; runtime compilation is disabled).
declare module '*.wasm' {
  const wasmModule: WebAssembly.Module;
  export default wasmModule;
}
