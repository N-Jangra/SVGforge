# Deployment

SVGForge has not been deployed yet. It is a static site.

## Package

```bash
make package
```

`dist/` then holds the web archive, the CLI archive for this platform, and `SHA256SUMS`.

## Host the web app

Upload the contents of `dist/web/` to any static host, at the root of a domain (asset paths start with `/`). Service workers need HTTPS.

- **Cloudflare Pages:** `_headers` is included in the build.
- **Vercel:** use `web/` as the project root; `web/vercel.json` sets the headers. The build needs `web/src/wasm/`, which is not committed by default, so build locally with `wasm-pack` or add Rust to the build step.

The COOP and COEP headers are only needed if WASM threads are added later.

See [Prerequisites](../guides/PREREQUISITES.md).

---
[Documentation index](../README.md) · [Project README](../../README.md)
