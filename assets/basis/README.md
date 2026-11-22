# Basis Universal transcoder (SPIKE, KTX2)

`basis_transcoder.js` and `basis_transcoder.wasm`, copied unmodified from the `three` package's
`examples/jsm/libs/basis/` (three 0.186.1; Binomial LLC, Apache-2.0). Self-hosted like `assets/draco/`,
never a CDN. Fetched lazily by `KTX2Loader` on the first KTX2 file, so only a `&ktx2` sandbox pays for it.
