# Tech stack

| Area | Choice |
| --- | --- |
| Tracing | Rust 2021, `vtracer` 0.6, `visioncortex` 0.8 |
| WebAssembly | `wasm-bindgen`, `wasm-pack --target web` |
| CLI | `clap` 4, `rayon`, `image` 0.25 |
| Frontend | TypeScript 5, plain DOM APIs, CSS; no UI framework |
| Build | Vite 6, GNU Make |
| Optimization | SVGO 4 |
| AI | ONNX Runtime Web with the U-2-Netp model ([credits](../../THIRD_PARTY.md)) |
| Tests | `cargo test`, Playwright |
| Offline | Web App Manifest, service worker |
| Hosting config | Cloudflare Pages `_headers`, `vercel.json` |

Exact versions are in `Cargo.lock` and `web/package-lock.json`.

See [Architecture](ARCHITECTURE.md).

---
[Documentation index](../README.md) · [Project README](../../README.md)
