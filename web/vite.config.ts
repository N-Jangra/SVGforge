import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

/** Writes sw.js precaching every built file, so the app works offline. */
function serviceWorker(): Plugin {
  let outDir = "";
  return {
    name: "svgforge-sw",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
        // The AI model and its runtime are large; they are cached on first use instead.
        .filter((e) => e.isFile() && e.name !== "sw.js" && e.name !== "_headers" && !/\.onnx$|^ort-wasm.*\.wasm$/.test(e.name))
        .map((e) => join(e.parentPath, e.name))
        .sort();
      const hash = createHash("sha256");
      files.forEach((f) => hash.update(readFileSync(f)));
      const urls = ["/", ...files.map((f) => "/" + relative(outDir, f).replaceAll("\\", "/"))];
      writeFileSync(
        join(outDir, "sw.js"),
        `const CACHE = "svgforge-${hash.digest("hex").slice(0, 12)}";
const FILES = ${JSON.stringify(urls)};
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("svgforge-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit ?? fetch(e.request).then((res) => {
    if (res.ok && /\\.onnx$|ort-wasm/.test(e.request.url)) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  })));
});
`
      );
    },
  };
}

export default defineConfig({
  plugins: [serviceWorker()],
  worker: {
    format: "es",
  },
  server: { headers: isolation },
  preview: { headers: isolation },
});
