# Development

Install the [prerequisites](../guides/PREREQUISITES.md) first.

| Command | Does |
| --- | --- |
| `make run` | Builds WASM and starts the dev server |
| `make build` | CLI into `bin/`, web app into `dist/web/` |
| `make test` | Rust tests |
| `make e2e` | Browser tests against a production build |
| `make preview` | Serves the production build |
| `make package` | Archives and checksums into `dist/` |
| `make clean` | Deletes build output and `web/node_modules` |
| `make distclean` | Also deletes `web/node_modules` |

After changing Rust code, run `make wasm` (the dev server does not rebuild it).

## Common changes

- **New web preset:** add it to `web/src/utils/presets.ts`.
- **New line-art filter:** add a recipe in `web/src/utils/lineFilters.ts`; the menu fills itself.
- **New pixel filter:** implement it in `utils/filters.ts`, add it to `PipelineOptions` in `utils/pipeline.ts`, then add the control in `index.html` and read it in `main.ts`.
- **New CLI preset:** add it to `crates/tracer-core/src/presets.rs` and `PRESET_NAMES`.

## Testing

Rust tests cover preset determinism, input validation and the adaptive threshold. Playwright tests in `web/e2e/` generate their own images and cover tracing, editing, palette, filters, export and offline use.

See [Architecture](../design/ARCHITECTURE.md).

---
[Documentation index](../README.md) · [Project README](../../README.md)
