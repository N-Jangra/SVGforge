import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { reveal } from "./reveal";

/** White page: red disc, blue square, grey square, on a 400px canvas. */
async function scene(page: Page) {
  return page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 400;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 400, 400);
    x.fillStyle = "#d22222";
    x.beginPath();
    x.arc(110, 110, 70, 0, 7);
    x.fill();
    x.fillStyle = "#2222dd";
    x.fillRect(230, 60, 110, 110);
    x.fillStyle = "#777777";
    x.fillRect(60, 250, 90, 90);
    return c.toDataURL().split(",")[1];
  });
}
const file = async (page: Page, name = "scene.png") => ({ name, mimeType: "image/png", buffer: Buffer.from(await scene(page), "base64") });

async function run(page: Page, action: () => Promise<unknown>) {
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await action();
  await expect(page.locator("#status-text")).toContainText("Traced");
}

const paths = (page: Page) => page.locator(".clean-svg-stage svg path");
const fills = (page: Page) => paths(page).evaluateAll((a) => a.map((e) => e.getAttribute("fill")!.toUpperCase()));
/** Screen point for a position in the 400px image. */
async function at(page: Page, x: number, y: number): Promise<[number, number]> {
  const b = (await page.locator(".clean-svg-stage svg").boundingBox())!;
  return [b.x + (b.width * x) / 400, b.y + (b.height * y) / 400];
}
/** Which fill shows at an image position, or null when transparent. */
const fillAt = async (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const e = document.elementFromPoint(x, y);
    return e?.tagName === "path" ? e.getAttribute("fill")!.toUpperCase() : null;
  }, await at(page, x, y));

async function drag(page: Page, points: [number, number][]) {
  await page.mouse.move(...(await at(page, ...points[0])));
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...(await at(page, ...p)), { steps: 4 });
  await page.mouse.up();
}
const save = async (page: Page, selector: string) => {
  const [d] = await Promise.all([page.waitForEvent("download"), page.click(selector)]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
};

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await reveal(page);
  await run(page, async () => page.locator("#file-input").setInputFiles(await file(page)));
});
test.afterEach(() => expect(errors).toEqual([]));

test("edits survive a re-trace and can be undone", async ({ page }) => {
  await expect(paths(page)).toHaveCount(4);
  await page.mouse.click(...(await at(page, 285, 115))); // erase blue
  await page.click('[data-tool-btn="fill"]');
  await page.locator("#fill-color").fill("#00ff00");
  await page.mouse.click(...(await at(page, 110, 110)));
  await run(page, () => page.locator("#corner-range").fill("90"));
  await expect(paths(page)).toHaveCount(3);
  expect(await fillAt(page, 110, 110)).toBe("#00FF00");
  await page.click("#btn-undo");
  await expect(paths(page)).toHaveCount(4);
});

test("organizer: drag to merge, lock, theme, save palette, highlight", async ({ page }) => {
  await expect(page.locator(".swatch small").first()).toContainText("%");
  const rows = page.locator(".swatch");
  const count = await rows.count();
  await rows.nth(1).dragTo(rows.nth(0));
  await expect(rows).toHaveCount(count - 1);
  await rows.first().hover();
  expect(await page.locator(".clean-svg-highlight").count()).toBeGreaterThan(0);
  await rows.first().locator(".lock").click();
  await expect(rows.first().locator(".lock")).toHaveAttribute("aria-pressed", "true");
  await page.click("#btn-save-palette");
  await expect(page.locator("#theme-select option")).toHaveCount(6);
  await page.selectOption("#theme-select", { label: "Ocean" });
  expect((await fills(page)).some((f) => ["#03212E", "#0B5563", "#1C9C9C", "#BFEFE6"].includes(f))).toBe(true);
  await page.click("#btn-merge-similar");
  await expect(page.locator("#status-text")).toContainText("Merged");
});

test("area tools: cut, keep, lasso and nodes", async ({ page }) => {
  await page.click('[data-tool-btn="eraseBg"]');
  await run(page, async () => page.mouse.click(...(await at(page, 20, 20)))); // click removes the white
  expect(await fillAt(page, 20, 20)).toBeNull();
  expect(await fillAt(page, 285, 115)).not.toBeNull();
  await run(page, () => drag(page, [[250, 115], [320, 115]])); // brush a cut through the blue square
  expect(await fillAt(page, 285, 115)).toBeNull();
  await page.click('[data-tool-btn="keep"]');
  await run(page, () => drag(page, [[10, 380], [60, 380]]));
  expect(await fillAt(page, 30, 380)).not.toBeNull();
  await run(page, () => page.click("#btn-clear-areas"));
  expect(await fillAt(page, 285, 115)).not.toBeNull();

  await page.click('[data-tool-btn="lasso"]');
  await page.selectOption("#lasso-action", "fill");
  await run(page, () => drag(page, [[200, 250], [300, 250], [300, 350], [200, 350], [200, 250]]));
  expect(await fillAt(page, 250, 300)).not.toBe(await fillAt(page, 380, 380));
  await page.selectOption("#lasso-action", "delete");
  const before = await paths(page).count();
  await drag(page, [[30, 30], [200, 30], [200, 200], [30, 200], [30, 30]]);
  expect(await paths(page).count()).toBeLessThan(before);

  await page.click('[data-tool-btn="nodes"]');
  await page.mouse.click(...(await at(page, 70, 265)));
  const handle = page.locator(".node-handle:not(.control)").first();
  await expect(handle).toBeVisible();
  const d = () => paths(page).evaluateAll((a) => a.map((p) => p.getAttribute("d")).join());
  const original = await d();
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + 4, h.y + 4);
  await page.mouse.down();
  await page.mouse.move(h.x - 30, h.y - 30, { steps: 3 });
  await page.mouse.up();
  expect(await d()).not.toBe(original);
  await page.click("#btn-undo");
  expect(await d()).toBe(original);
});

test("background studio and every export", async ({ page }) => {
  await page.selectOption("#bd-fill", "gradient");
  await page.selectOption("#bd-frame", "circle");
  await page.locator("#bd-outline-range").fill("8");
  await page.locator("#bd-shadow-check").check();
  await page.locator("#bd-trim-check").check();
  await page.locator("#bd-padding-range").fill("10");
  await expect(page.locator("#bd-preview")).toBeVisible();
  const svg = (await save(page, "#btn-download")).bytes.toString();
  for (const part of ["<circle", "linearGradient", "feDropShadow"]) expect(svg).toContain(part);

  const pdf = await save(page, "#btn-pdf");
  expect(pdf.bytes.subarray(0, 8).toString()).toBe("%PDF-1.4");
  expect((await save(page, "#btn-dxf")).bytes.toString()).toContain("POLYLINE");
  const layers = await save(page, "#btn-layers");
  expect(layers.bytes.subarray(0, 2).toString()).toBe("PK");
  const icons = (await save(page, "#btn-icons")).bytes.toString("latin1");
  for (const name of ["favicon.ico", "apple-touch-icon.png", "icon-512.png"]) expect(icons).toContain(name);
});

test("auto cutout, compare, shapes, cut check, gradients, mirror", async ({ page }) => {
  await run(page, () => page.click("#btn-auto-cutout"));
  expect(await fillAt(page, 20, 20)).toBeNull();

  await page.click("#btn-compare-results");
  await expect(page.locator("#compare-grid button")).toHaveCount(4, { timeout: 30_000 });
  await run(page, () => page.locator("#compare-grid button").first().click());
  await expect(page.locator("#colors-range")).toHaveValue("3");

  await page.click("#btn-clean-shapes");
  await expect(page.locator("#status-text")).toContainText(/Rounded [1-9]\d* circles/);
  await page.locator("#cut-size").fill("100");
  await page.click("#btn-cut-check");
  await expect(page.locator("#cut-result")).toContainText("too small");
  const before = await paths(page).count();
  await page.click("#btn-cut-remove");
  expect(await paths(page).count()).toBeLessThan(before);
  await page.click("#btn-undo");

  await run(page, () => page.locator("#cutout-check").check());
  expect(await paths(page).count()).toBeGreaterThan(0);
  await run(page, () => page.selectOption("#mirror", "left"));
  expect(await fillAt(page, 290, 110)).toBe(await fillAt(page, 110, 110));
});

test("smooth gradients follow the original", async ({ page }) => {
  const b64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 400;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 400, 400);
    const g = x.createLinearGradient(80, 0, 320, 0);
    g.addColorStop(0, "#300060");
    g.addColorStop(1, "#b060ff");
    x.fillStyle = g;
    x.fillRect(80, 80, 240, 240);
    return c.toDataURL().split(",")[1];
  });
  await run(page, () => page.locator("#file-input").setInputFiles({ name: "g.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") }));
  await run(page, () => page.locator('[data-count="2"]').click());
  await run(page, () => page.locator("#gradient-check").check());
  expect(await page.locator(".clean-svg-stage linearGradient").count()).toBeGreaterThan(0);
  expect((await save(page, "#btn-download")).bytes.toString()).toContain("linearGradient");
});

test("batch and project round trip", async ({ page }) => {
  const files = [await file(page, "one.png"), await file(page, "two.png")];
  const [zip] = await Promise.all([page.waitForEvent("download"), page.locator("#batch-input").setInputFiles(files)]);
  const text = readFileSync(await zip.path()).toString("latin1");
  expect(text).toContain("one.svg");
  expect(text).toContain("two.svg");
  expect(text).toContain('viewBox="0 0 400 400"');

  await page.mouse.click(...(await at(page, 285, 115)));
  await run(page, () => page.locator("#corner-range").fill("80"));
  await page.locator("#file-menu summary").click();
  const project = await save(page, "#btn-save-project");
  await page.reload();
  await reveal(page);
  await page.locator("#project-input").setInputFiles({ name: project.name, mimeType: "application/json", buffer: project.bytes });
  await expect(page.locator("#status-text")).toContainText("Opened project");
  await expect(paths(page)).toHaveCount(3);
  await expect(page.locator("#corner-range")).toHaveValue("80");
});

test("AI background removal runs locally", async ({ page }) => {
  test.setTimeout(150_000);
  const outside: string[] = [];
  page.on("request", (r) => !/^(http:\/\/localhost|blob:|data:)/.test(r.url()) && outside.push(r.url()));
  const b64 = await scene(page);
  expect(b64).toBeTruthy();
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await page.locator("#ai-check").check();
  await expect(page.locator("#status-text")).toContainText("Traced", { timeout: 120_000 });
  expect(await fillAt(page, 390, 390)).toBeNull();
  expect(await paths(page).count()).toBeGreaterThan(0);
  expect(outside).toEqual([]);
});
