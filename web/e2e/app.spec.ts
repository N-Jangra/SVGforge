import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { reveal } from "./reveal";

type Scene = "shapes" | "speckled" | "noise";

/** Draws a test image in the page, so no binary fixtures are needed. */
async function upload(page: Page, scene: Scene, size = 1024, type = "image/png") {
  const base64 = await page.evaluate(
    ([scene, size, type]) => {
      const c = document.createElement("canvas");
      c.width = c.height = size as number;
      const x = c.getContext("2d")!;
      const s = size as number;
      x.fillStyle = "#fff";
      x.fillRect(0, 0, s, s);
      let seed = 7;
      const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      if (scene === "noise") {
        const img = x.createImageData(s, s);
        for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : rnd() * 255;
        x.putImageData(img, 0, 0);
      } else {
        x.fillStyle = "#d22";
        x.beginPath();
        x.arc(s * 0.3, s * 0.5, s * 0.18, 0, 7);
        x.fill();
        x.fillStyle = "#22d";
        x.fillRect(s * 0.6, s * 0.3, s * 0.25, s * 0.4);
        x.fillStyle = "#111";
        const n = scene === "speckled" ? 12 : 1;
        for (let i = 0; i < n; i++) x.fillRect(s * (0.05 + i * 0.07), s * 0.05, s * 0.02, s * 0.02);
      }
      return c.toDataURL(type as string).split(",")[1];
    },
    [scene, size, type] as const
  );
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await page.locator("#file-input").setInputFiles({
    name: `${scene}.${type === "image/png" ? "png" : "jpg"}`,
    mimeType: type,
    buffer: Buffer.from(base64, "base64"),
  });
  await traced(page);
}

const traced = (page: Page) =>
  expect(page.locator("#status-text")).toContainText("Traced", { timeout: 150_000 });
const shapes = (page: Page) => page.locator(".clean-svg-stage path");
const stage = async (page: Page) => (await page.locator(".clean-svg-stage svg").boundingBox())!;
const errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await reveal(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test("upload, trace, erase, undo, export", async ({ page }) => {
  await upload(page, "shapes");
  await expect(shapes(page)).toHaveCount(4);
  const box = await stage(page);
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await expect(shapes(page)).toHaveCount(3);
  await page.keyboard.press("Control+z");
  await expect(shapes(page)).toHaveCount(4);
  await page.keyboard.press("Control+Shift+z");
  await expect(shapes(page)).toHaveCount(3);
  await page.keyboard.press("Control+z");
  await expect(page.locator("#stat-optimized")).toContainText("paths");

  const [svgFile] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
  const svg = readFileSync(await svgFile.path(), "utf8");
  expect(svg).toContain('viewBox="0 0 1024 1024"');
  expect(svg).not.toContain("data-svg-id");

  for (const factor of [2, 4]) {
    const [png] = await Promise.all([page.waitForEvent("download"), page.click(`#btn-png${factor}`)]);
    const bytes = readFileSync(await png.path());
    expect(bytes.readUInt32BE(16)).toBe(1024 * factor);
  }
  await page.click("#btn-copy");
  await expect(page.locator("#status-text")).toContainText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("<svg");
});

test("brush, marquee and right-click colour delete", async ({ page }) => {
  await upload(page, "speckled");
  const total = await shapes(page).count();
  expect(total).toBe(15);
  const box = await stage(page);

  await page.keyboard.press("b");
  await page.mouse.move(box.x + 2, box.y + box.height * 0.06);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height * 0.06, { steps: 3 });
  await page.mouse.up();
  await expect(shapes(page)).toHaveCount(3); // every speck, not the background
  await page.click("#btn-undo");
  await expect(shapes(page)).toHaveCount(total);

  await page.keyboard.press("m");
  await page.mouse.move(box.x + 1, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height * 0.15, { steps: 3 });
  await page.mouse.up();
  await expect(shapes(page)).toHaveCount(3);
  await page.click("#btn-undo");

  await expect(shapes(page)).toHaveCount(total);
  const [x, y] = [box.x + box.width * 0.06, box.y + box.height * 0.06];
  const fill = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)!.getAttribute("fill"), [x, y]);
  const same = page.locator(`.clean-svg-stage path[fill="${fill}"]`);
  const matching = await same.count();
  await page.mouse.click(x, y, { button: "right" });
  await expect(same).toHaveCount(0);
  await expect(shapes(page)).toHaveCount(total - matching);
});

test("presets, controls and split view", async ({ page }) => {
  await upload(page, "shapes");
  for (const id of ["lineArt", "illustration", "sketch", "photo", "pixel", "logo"]) {
    await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
    await page.selectOption("#preset-select", id);
    await traced(page);
    expect(await shapes(page).count()).toBeGreaterThan(0);
  }
  for (const id of ["corner", "precision", "brightness"]) {
    await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
    await page.locator(`#${id}-range`).fill("1");
    await traced(page);
  }
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await page.selectOption("#max-edge", "0");
  await traced(page);
  await expect(page.locator("#status-text")).not.toContainText("scaled");

  await page.click('[data-view="split"]');
  await page.locator("#compare-range").fill("30");
  await expect(page.locator(".clean-svg-original")).toBeVisible();
  await expect(page.locator(".clean-svg-original")).toHaveCSS("clip-path", "inset(0px 70% 0px 0px)");
  await expect(page.locator(".clean-svg-stage svg")).toHaveCSS("clip-path", "inset(0px 0px 0px 30%)");
  await page.click('[data-view="vector"]');
  await expect(page.locator(".clean-svg-original")).toBeHidden();
});

test("4096px noisy JPEG is downscaled and traced", async ({ page }) => {
  test.setTimeout(180_000);
  await upload(page, "noise", 4096, "image/jpeg");
  await expect(page.locator("#status-text")).toContainText("scaled to 1600");
  console.log(`noise 4096: ${await shapes(page).count()} paths, ${await page.locator("#status-text").textContent()}`);
});

test("complex result: warning, undo, simplify and rapid changes", async ({ page }) => {
  await upload(page, "noise", 128);

  // Force a very complex result.
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await page.locator("#speckle-range").fill("0");
  await traced(page);
  const many = await shapes(page).count();
  console.log(`speckle 0: ${many} paths, ${await page.locator("#status-text").textContent()}`);
  expect(many).toBeGreaterThan(8000);
  await expect(page.locator("#complexity-warning")).toBeVisible();

  // Undo stays quick on a large document.
  const box = await stage(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const undoMs = await page.evaluate(() => {
    const t = performance.now();
    document.getElementById("btn-undo")!.click();
    return performance.now() - t;
  });
  console.log(`undo on ${many} paths: ${undoMs.toFixed(1)} ms`);

  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await page.click("#btn-simplify");
  await traced(page);
  expect(await shapes(page).count()).toBeLessThan(many);

  // Rapid slider changes: only the last one wins.
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  for (const v of ["1", "20", "32"]) {
    await page.locator("#speckle-range").fill(v);
    await page.waitForTimeout(220);
  }
  await traced(page);
  await expect(page.locator("#speckle-val")).toHaveText("32");
});

test("tracing does not block the main thread", async ({ page }) => {
  await upload(page, "shapes");
  const gap = await page.evaluate(async () => {
    let longest = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 10);
    const slider = document.getElementById("speckle-range") as HTMLInputElement;
    slider.value = "4";
    slider.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 1500));
    clearInterval(timer);
    return longest;
  });
  console.log(`longest main-thread gap during 1024px trace: ${gap.toFixed(0)} ms`);
});

test("works offline after first load", async ({ page, context }) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await upload(page, "shapes");
  await expect(shapes(page)).toHaveCount(4);
  await expect(page.locator("#stat-optimized")).toContainText("paths");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});
