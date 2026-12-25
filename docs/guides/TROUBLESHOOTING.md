# Troubleshooting

| Problem | Fix |
| --- | --- |
| `Failed to resolve import "../wasm/tracer_wasm"` | Run `make wasm` |
| `wasm-pack: command not found` | `cargo install wasm-pack --locked` |
| `can't find crate for core` when building WASM | `rustup target add wasm32-unknown-unknown` |
| `npm: command not found` | Install Node, or check that `nvm` is installed |
| `Port 5173 is already in use` | Stop the other dev server |
| `make e2e` cannot start the browser | Install Google Chrome |
| An old version keeps loading | Close all tabs of the site and reopen; the service worker updates |
| Tracing is very slow | Raise the speckle filter or lower the maximum image edge |
| AI removal drops part of the artwork | Paint it back with **Keep** (`K`) |
| Background removal eats the artwork | Lower **Removal strength** |
| Colors differ from the original | Set **Contrast** to 0 and raise the color count |

---
[Documentation index](../README.md) · [Project README](../../README.md)
