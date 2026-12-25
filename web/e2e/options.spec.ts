import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { reveal } from "./reveal";

/** A small "logo": gradient shield, stripes and white accents on navy. */
async function logo(page: Page, tilt = 0) {
  const b64 = await page.evaluate((tilt) => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 400;
    const x = c.getContext("2d")!;
    x.fillStyle = tilt ? "#fff" : "#101228";
    x.fillRect(0, 0, 600, 400);
    if (tilt) {
      x.translate(300, 200);
      x.rotate((tilt * Math.PI) / 180);
      x.fillStyle = "#000";
      for (let i = -3; i <= 3; i++) x.fillRect(-220, i * 40, 440, 10);
    } else {
      const g = x.createLinearGradient(0, 0, 0, 400);
      g.addColorStop(0, "#8a2be2");
      g.addColorStop(1, "#4b1f99");
      x.fillStyle = g;
      x.fillRect(100, 60, 180, 280);
      x.fillStyle = "#a66cf0";
      x.fillRect(330, 60, 170, 130);
      x.fillStyle = "#fff";
      x.fillRect(360, 250, 100, 50);
    }
    return c.toDataURL().split(",")[1];
  }, tilt);
  await run(page, () =>
    page.locator("#file-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") })
  );
}

/** Performs an action that re-traces and waits for the new result. */
async function run(page: Page, action: () => Promise<unknown>) {
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await action();
  await expect(page.locator("#status-text")).toContainText("Traced");
}

const paths = (page: Page) => page.locator(".clean-svg-stage path");
const fills = (page: Page) =>
  paths(page).evaluateAll((a) => [...new Set(a.map((e) => e.getAttribute("fill")!.toUpperCase()))].sort());
const viewBox = (page: Page) => page.locator(".clean-svg-stage svg").getAttribute("viewBox");
const openPanels = (page: Page) =>
  reveal(page);
const errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await openPanels(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test("views, zoom and stats", async ({ page }) => {
  await logo(page);
  const original = page.locator(".clean-svg-original");
  const svg = page.locator(".clean-svg-stage svg");
  await page.click('[data-view="side"]');
  const [a, b] = [(await original.boundingBox())!, (await svg.boundingBox())!];
  expect(a.x + a.width).toBeLessThan(b.x);
  await page.screenshot({ path: "../target/e2e-side.png" });
  // Still fitted after a re-trace.
  await run(page, () => page.locator("#colors-range").fill("3"));
  const canvas = (await page.locator("#svg-editor-root").boundingBox())!;
  await expect.poll(async () => (await original.boundingBox())!.x).toBeGreaterThanOrEqual(canvas.x);
  await page.click('[data-view="original"]');
  await expect(original).toBeVisible();
  await expect(svg).toBeHidden();
  await page.click('[data-view="vector"]');
  const zoom = () => page.locator("#zoom-val").textContent().then((t) => parseInt(t!));
  const before = await zoom();
  await page.click("#btn-zoom-in");
  expect(await zoom()).toBeGreaterThan(before);
  await page.click("#btn-zoom-out");
  await page.click("#btn-zoom-out");
  expect(await zoom()).toBeLessThan(before);
  await expect(page.locator("#infobar")).toContainText(/colors.*paths.*curves.*SVG.*original.*600×400px/);
});

test("palette: count, suggestions, recolor, hide, restore, pick", async ({ page }) => {
  await logo(page);
  await expect(page.locator("#auto-result")).toHaveText("Detected: logo");
  await run(page, () => page.locator("#colors-range").fill("4"));
  expect((await fills(page)).length).toBeLessThanOrEqual(4);
  await expect(page.locator(".swatch")).toHaveCount((await fills(page)).length);

  await run(page, () => page.getByRole("button", { name: "3 color palette", exact: true }).click());
  expect((await fills(page)).length).toBeLessThanOrEqual(3);

  const before = await fills(page);
  const hex = page.locator('.swatch input[type="text"]').first();
  const old = await hex.inputValue();
  await hex.fill("#00ff00");
  await hex.blur();
  await expect.poll(() => fills(page)).toContain("#00FF00");
  await page.click("#btn-undo");
  await expect.poll(() => fills(page)).toEqual(before);
  await page.click("#btn-redo");

  await run(page, () => page.locator(".swatch button.toggle").first().click());
  expect(await fills(page)).not.toContain("#00FF00");
  expect(await fills(page)).not.toContain(old);
  await run(page, () => page.locator(".swatch.gone button.toggle").click());
  await expect.poll(() => fills(page)).toContain("#00FF00");

  await run(page, () => page.locator("#colors-range").fill("2"));
  await page.click("#btn-pick");
  const box = (await page.locator(".clean-svg-original").boundingBox())!;
  await run(page, () => page.mouse.click(box.x + box.width * 0.68, box.y + box.height * 0.68));
  expect(await fills(page)).toContain("#FFFFFF");
});

test("image types, quality, advanced sliders and line color", async ({ page }) => {
  await logo(page);
  for (const type of ["photo", "logo", "sketch"]) {
    await run(page, () => page.click(`[data-type="${type}"]`));
    expect(await paths(page).count()).toBeGreaterThan(0);
  }
  await page.locator("#ink-color").fill("#ff0000");
  await run(page, () => page.click('[data-type="silhouette"]'));
  expect(await fills(page)).toEqual(["#FF0000"]);
  await run(page, () => page.locator("#silhouette-sketch-check").check());
  expect(await fills(page)).toEqual(["#FF0000"]);

  await run(page, () => page.click('[data-type="logo"]'));
  await run(page, () => page.click('[data-quality="0.5"]'));
  await run(page, () => page.locator("#max-edge").selectOption("1024"));
  expect(await viewBox(page)).toBe("0 0 512 341");
  for (const id of ["detail", "smoothing", "simplify"]) {
    await run(page, () => page.locator(`#${id}-range`).fill(id === "detail" ? "20" : "3"));
    expect(await paths(page).count()).toBeGreaterThan(0);
  }
});

test("pre-processing: size, crop, filters, deskew, export marks and DPI", async ({ page }) => {
  await logo(page);
  await run(page, () => page.locator("#resize-width").fill("300").then(() => page.locator("#resize-width").blur()));
  expect(await viewBox(page)).toBe("0 0 300 200");
  await run(page, () => page.locator("#crop-left").fill("100").then(() => page.locator("#crop-left").blur()));
  expect(await viewBox(page)).toBe("0 0 300 240");
  await run(page, () => page.locator("#crop-left").fill("").then(() => page.locator("#crop-left").blur()));

  for (const filter of ["grayscale", "bw", "sepia", "invert", "posterize"]) {
    await run(page, () => page.locator("#color-filter").selectOption(filter));
    const found = await fills(page);
    expect(found.length).toBeGreaterThan(0);
    if (filter === "grayscale" || filter === "bw")
      for (const f of found) expect(f.slice(1, 3) === f.slice(3, 5) && f.slice(3, 5) === f.slice(5)).toBe(true);
  }
  await run(page, () => page.locator("#color-filter").selectOption("bw"));
  await run(page, () => page.locator("#bw-threshold").fill("250").then(() => page.locator("#bw-threshold").blur()));
  await run(page, () => page.locator("#color-filter").selectOption("none"));
  for (const id of ["enhance", "sharpen", "despeckle", "equalize", "normalize"]) {
    await run(page, () => page.locator(`#${id}-check`).check());
    expect(await paths(page).count()).toBeGreaterThan(0);
    await run(page, () => page.locator(`#${id}-check`).uncheck());
  }
  await run(page, () => page.locator("#antialias-check").uncheck());

  await page.locator("#dpi").fill("100");
  await page.locator("#marks-check").check();
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
  const svg = readFileSync(await file.path(), "utf8");
  expect(svg).toMatch(/width="[\d.]+in"/);
  expect(svg.match(/<rect [^>]*fill="#000000"/g)).toHaveLength(4);

  // Deskew: a tilted page of bars needs fewer boundary pixels once straight.
  await page.reload();
  await openPanels(page);
  await logo(page, 6);
  const height = () => paths(page).evaluateAll((a) => Math.min(...a.map((p) => (p as SVGPathElement).getBBox().height).filter((h) => h < 200)));
  const tilted = await height();
  await run(page, () => page.locator("#deskew-check").check());
  expect(tilted).toBeGreaterThan(40);
  expect(await height()).toBeLessThan(20);
});

test("every line-art filter traces", async ({ page }) => {
  await logo(page);
  const ids = await page.locator("#line-filter option").evaluateAll((a) => a.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
  expect(ids).toHaveLength(18);
  const empty: string[] = [];
  for (const id of ids) {
    await run(page, () => page.locator("#line-filter").selectOption(id));
    if ((await paths(page).count()) === 0) empty.push(id);
    else expect(await fills(page)).toEqual(["#000000"]);
  }
  expect(empty).toEqual([]);
  await run(page, () => page.locator("#line-strength").selectOption("strong"));
  await page.screenshot({ path: "../target/e2e-lines.png" });
});

test("color count with background and glow removal", async ({ page }) => {
  const b64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 500;
    const x = c.getContext("2d")!;
    x.fillStyle = "#101228";
    x.fillRect(0, 0, 500, 500);
    x.shadowColor = "#8a2be2";
    x.shadowBlur = 40;
    x.fillStyle = "#8a2be2";
    x.fillRect(120, 120, 260, 260);
    x.shadowBlur = 0;
    x.fillStyle = "#101228"; // an enclosed hole in the backdrop color
    x.fillRect(200, 200, 100, 100);
    return c.toDataURL().split(",")[1];
  });
  await run(page, () =>
    page.locator("#file-input").setInputFiles({ name: "glow.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") })
  );
  await run(page, () => page.click('[data-count="2"]'));
  expect(await fills(page)).toHaveLength(2);
  await run(page, () => page.locator("#remove-bg-check").check());
  await run(page, () => page.locator("#clean-check").check());
  await expect(paths(page)).toHaveCount(1);
  // Only the square is left: neither backdrop nor glow widens it.
  const size = await paths(page).evaluate((p) => (p as SVGPathElement).getBBox().width);
  expect(size).toBeGreaterThan(250);
  expect(size).toBeLessThan(270);
  await run(page, () => page.locator("#holes-check").uncheck());
  expect((await paths(page).count())).toBeGreaterThanOrEqual(1);
});
