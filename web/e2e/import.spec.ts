import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="10 10 200 200" onload="window.__pwned=1">
  <style>.red{fill:red} body{display:none}</style>
  <script>window.__pwned=1</script>
  <defs><linearGradient id="g"><stop offset="0" stop-color="white"/><stop offset="1" stop-color="blue"/></linearGradient>
    <rect id="tile" width="10" height="10"/></defs>
  <g transform="translate(10 0) scale(2)" stroke="#000" stroke-width="3">
    <rect class="red" x="10" y="20" width="30" height="40" onclick="window.__pwned=1"/>
  </g>
  <circle cx="120" cy="120" r="30" fill="url(#g)"/>
  <path d="m20 150h40v30q-20 20-40 0z" style="fill:#0f0"/>
  <use xlink:href="#tile" x="150" y="30"/>
  <text x="20" y="200">hi</text>
</svg>`;

const file = (text: string) => ({ name: "mine.svg", mimeType: "image/svg+xml", buffer: Buffer.from(text) });

test("opens an SVG, edits it and exports it", async ({ page }) => {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles(file(SOURCE));
  await expect(page.locator("#status-text")).toContainText("Opened SVG with 4 shapes");
  await expect(page.locator("#status-text")).toContainText("text");
  const paths = page.locator("#svg-editor-root .clean-svg-stage svg path");
  await expect(paths).toHaveCount(4);
  // CSS, group transform, inherited stroke and the viewBox origin are baked in.
  await expect(paths.first()).toHaveAttribute("fill", "#FF0000");
  await expect(paths.first()).toHaveAttribute("d", "M20 30L80 30L80 110L20 110Z");
  await expect(paths.first()).toHaveAttribute("stroke-width", "6");
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(page.locator("body")).toBeVisible();

  await page.click('[data-tool-btn="erase"]');
  await paths.first().click({ position: { x: 20, y: 20 } });
  await expect(paths).toHaveCount(3);
  const download = page.waitForEvent("download");
  await page.click("#btn-download");
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("mine.svg");
  const out = readFileSync((await saved.path())!, "utf8");
  expect(out).toContain("linearGradient");
  expect(out).not.toMatch(/script|onload|onclick|<style/);

  // A project keeps the edit.
  await page.locator("#file-menu summary").click();
  const project = page.waitForEvent("download");
  await page.click("#btn-save-project");
  const kept = readFileSync((await (await project).path())!);
  await page.click("#btn-clear");
  page.on("dialog", (d) => d.accept());
  await page.locator("#project-input").setInputFiles({ name: "mine.svgforge", mimeType: "application/json", buffer: kept });
  await expect(page.locator("#status-text")).toContainText("Opened project");
  await expect(paths).toHaveCount(3);

  await page.click("#btn-auto-layout");
  await expect(page.locator("#status-text")).toContainText("Sketched");
});

test("rejects a broken SVG", async ({ page }) => {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles(file("<svg><nope"));
  await expect(page.locator("#status-text")).toContainText("could not be read");
});

test("opens the example export", async ({ page }) => {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles(file(readFileSync("../example/output.svg", "utf8")));
  await expect(page.locator("#status-text")).toContainText("Opened SVG with 182 shapes");
  await page.screenshot({ path: test.info().outputPath("import.png") });
});

const GROUPED = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 100 100">
  <g>
    <g id="sky"><rect width="100" height="50" fill="#00f"/></g>
    <g inkscape:label="Left arm" id="g12">
      <rect x="10" y="50" width="10" height="10" fill="#f00"/>
      <g id="hand"><rect x="10" y="60" width="10" height="10" fill="#0f0"/></g>
      <rect x="10" y="70" width="10" height="10" fill="#f00"/>
    </g>
    <g id="draft" style="display:none"><rect width="5" height="5"/></g>
  </g>
</svg>`;

test("keeps groups and layer names", async ({ page }) => {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles(file(GROUPED));
  await expect(page.locator("#status-text")).toContainText("Opened SVG with 5 shapes");
  const layers = page.locator("#svg-editor-root .clean-svg-stage svg > g[data-layer]");
  const names = () => layers.evaluateAll((g) => g.map((e) => e.getAttribute("data-name")));
  const expected = ["sky", "Left arm", "Left arm / hand", "Left arm (2)", "draft"];
  expect(await names()).toEqual(expected);
  await expect(layers.last()).toHaveAttribute("display", "none");

  // Unchanged art can be cleared without a question.
  let asked = 0;
  page.on("dialog", (d) => (asked++, d.accept()));
  await page.click("#btn-clear");
  expect(asked).toBe(0);

  await page.locator("#file-input").setInputFiles(file(GROUPED));
  await expect(layers).toHaveCount(5);
  const download = page.waitForEvent("download");
  await page.click("#btn-download");
  const out = readFileSync((await (await download).path())!, "utf8");
  expect(out).toContain('data-name="Left arm"');
  expect(out).not.toContain("draft");

  // The export reads back with the same names.
  await page.click("#btn-clear");
  await page.locator("#file-input").setInputFiles(file(out));
  await expect(layers).toHaveCount(4);
  expect(await names()).toEqual(expected.slice(0, 4));
});
