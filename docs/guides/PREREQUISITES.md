# Prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| Rust (`rustup`, `cargo`) | recent stable; tested with 1.100 | everything |
| `wasm32-unknown-unknown` target | — | web app |
| `wasm-pack` | tested with 0.15 | web app |
| Node.js and npm | Node 20.12 or newer; tested with 26 | web app |
| GNU Make and Bash | — | `make` targets |
| Google Chrome | — | browser tests only |

## Install

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --locked
```

Install Node from [nodejs.org](https://nodejs.org) or with `nvm`. If `npm` is not on `PATH`, the Makefile loads it from `nvm`.

npm packages are installed automatically by `make run`, `make web` and `make e2e`.

The Make targets have been run on Linux only.

Next: [Usage](USAGE.md) or [Development](../development/DEVELOPMENT.md).

---
[Documentation index](../README.md) · [Project README](../../README.md)
