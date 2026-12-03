# Draco decoder

`draco_decoder.js`, `draco_decoder.wasm` and `draco_wasm_wrapper.js` are copied unmodified from
`three/examples/jsm/libs/draco/gltf/` (three.js r187). They are the Draco 3D geometry decoder,
Copyright Google LLC, licensed under the Apache License, Version 2.0
(https://www.apache.org/licenses/LICENSE-2.0). Source: https://github.com/google/draco

`src/car/index.ts` points `DRACOLoader.setDecoderPath` at this folder.
