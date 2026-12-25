import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { reveal } from "./reveal";

/** A dark and an orange square on white. */
const open = async (page: Page, name = "a.png") => {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 400;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 400, 400);
    x.fillStyle = "#222222";
    x.fillRect(40, 40, 140, 140);
    x.fillStyle = "#d85020";
    x.fillRect(220, 220, 140, 140);
    return c.toDataURL().split(",")[1];
  });
  await page.locator("#file-input").setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(data, "base64") });
  await expect(page.locator("#status-text")).toContainText("Traced");
};

const shapes = (page: Page) => page.locator("#svg-editor-root .clean-svg-stage path");
const rows = (page: Page) => page.locator("#layer-list .layer");

/** Screen position of an artboard point. */
const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const svg = document.querySelector<SVGSVGElement>(".clean-svg-stage svg")!;
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
    return { x: p.x, y: p.y };
  }, [x, y]);
const click = async (page: Page, x: number, y: number) => {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y);
};

const download = async (page: Page, button: string) => {
  const [file] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  return readFileSync(await file.path(), "utf8");
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await open(page);
  await reveal(page);
});

test("select, recolor, outline, edit path data, move and duplicate", async ({ page }) => {
  const count = await shapes(page).count();
  await page.click('[data-tool-btn="select"]');
  await click(page, 110, 110);
  await expect(page.locator("#sel-count")).toHaveText("1 shape");
  await reveal(page);

  await page.locator("#sel-fill").fill("#00ff00");
  await page.locator("#sel-stroke").fill("#0000ff");
  const picked = page.locator(".clean-svg-selected");
  await expect(picked).toHaveAttribute("fill", "#00FF00");
  await expect(picked).toHaveAttribute("stroke", "#0000FF");

  await page.locator("#sel-d").fill("M0 0 L50 0 L50 50 Z");
  await page.click("#btn-apply-d");
  await expect(picked).toHaveAttribute("d", "M0 0 L50 0 L50 50 Z ");
  await page.locator("#sel-d").fill("M0 0 q1 1");
  await page.click("#btn-apply-d");
  await expect(page.locator("#status-text")).toHaveClass(/error/);

  await page.click("#btn-duplicate");
  await expect(shapes(page)).toHaveCount(count + 1);
  const before = await picked.getAttribute("transform");
  await page.locator("#svg-editor-root").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(picked).not.toHaveAttribute("transform", before!);
  await page.keyboard.press("Delete");
  await expect(shapes(page)).toHaveCount(count);
  await page.click("#btn-undo");
  await expect(shapes(page)).toHaveCount(count + 1);
});

test("layers: split, hide, lock, reorder, export and survive a re-trace", async ({ page }) => {
  await expect(rows(page)).toHaveCount(1);
  await page.click("#btn-split-layers");
  await expect(rows(page)).toHaveCount(3);

  // The top row is the topmost layer; keep its name through everything below.
  await rows(page).first().locator("input").fill("Top");
  await rows(page).first().locator("input").press("Enter");
  await rows(page).first().getByRole("button", { name: "Hide layer" }).click();
  let svg = await download(page, "#btn-download");
  expect(svg).not.toContain('id="Top"');
  expect(svg.match(/<g id=/g)).toHaveLength(2);
  await rows(page).first().getByRole("button", { name: "Show layer" }).click();
  svg = await download(page, "#btn-download");
  expect(svg).toContain('id="Top"');

  // A locked layer cannot be erased.
  await rows(page).first().getByRole("button", { name: "Lock layer" }).click();
  await page.click('[data-tool-btn="erase"]');
  const locked = page.locator(".clean-svg-stage g[data-locked] path");
  const held = await locked.count();
  await locked.first().click({ force: true }); // Passes through to what is below.
  await expect(locked).toHaveCount(held);
  const total = await shapes(page).count();
  await rows(page).first().getByRole("button", { name: "Unlock layer" }).click();

  await rows(page).first().getByRole("button", { name: "Lower layer" }).click();
  await expect(rows(page).nth(1).locator("input")).toHaveValue("Top");

  await page.locator("#speckle-range").fill("12");
  await expect(page.locator("#status-text")).toContainText("Traced");
  await page.waitForTimeout(600);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).nth(1).locator("input")).toHaveValue("Top");
  await expect(shapes(page)).toHaveCount(total);

  await page.locator("#file-menu summary").click();
  const project = await download(page, "#btn-save-project");
  expect(JSON.parse(project).layers).toHaveLength(3);

  // Reopening the project brings the layers back.
  await page.click("#btn-add-layer");
  await expect(rows(page)).toHaveCount(4);
  page.once("dialog", (d) => d.accept());
  await page.locator("#project-input").setInputFiles({ name: "p.svgforge", mimeType: "application/json", buffer: Buffer.from(project) });
  await expect(page.locator("#status-text")).toContainText("Opened project");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).nth(1).locator("input")).toHaveValue("Top");
});

test("pen draws a path that survives a re-trace and reaches the export", async ({ page }) => {
  const count = await shapes(page).count();
  await page.click('[data-tool-btn="pen"]');
  await page.locator("#pen-fill-check").check();
  await page.locator("#pen-fill").fill("#123456");
  for (const [x, y] of [[200, 40], [360, 40], [360, 180]]) await click(page, x, y);
  await click(page, 200, 40); // Closing on the first point ends the path.
  await expect(shapes(page)).toHaveCount(count + 1);
  await expect(page.locator("#sel-d")).toHaveValue(/^M200(\.\d+)? 40.*Z$/);

  await page.selectOption("#pen-mode", "free");
  const [a, b] = [await at(page, 40, 300), await at(page, 160, 340)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
  await expect(shapes(page)).toHaveCount(count + 2);

  await page.locator("#speckle-range").fill("12");
  await page.waitForTimeout(600);
  await expect(page.locator('.clean-svg-stage path[fill="#123456"]')).toHaveCount(2);
  expect(await download(page, "#btn-download")).toContain("#123456");
});

test("discard, clear and open a new photo", async ({ page }) => {
  const count = await shapes(page).count();
  await page.click('[data-tool-btn="erase"]');
  await click(page, 110, 110);
  await expect(shapes(page)).toHaveCount(count - 1);

  // Cancelling keeps the work.
  page.once("dialog", (d) => d.dismiss());
  await page.click("#btn-clear");
  await expect(shapes(page)).toHaveCount(count - 1);

  page.once("dialog", (d) => d.accept());
  await page.click("#btn-discard");
  await expect(shapes(page)).toHaveCount(count);
  await expect(page.locator("#btn-undo")).toBeDisabled();

  await page.click("#btn-clear");
  await expect(page.locator("#dropzone")).toBeVisible();
  await expect(shapes(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator("#btn-download")).toBeDisabled();
  await expect(page.locator("#file-name")).toHaveText("");

  await open(page, "b.png");
  await expect(page.locator("#file-name")).toHaveText("b.png");
  await expect(shapes(page)).toHaveCount(count);
});

test("auto layout sketches, waits for approval, then paints", async ({ page }) => {
  const traced = await shapes(page).count();
  await page.click("#btn-auto-layout");
  await expect(page.locator("#status-text")).toContainText("Sketched");
  const art = page.locator('.clean-svg-stage g[data-name="Line art"] path');
  const count = await art.count();
  expect(count).toBeGreaterThanOrEqual(2);
  await expect(art.first()).toHaveAttribute("fill", "none");

  // Dark outlines are shown on a light canvas until the flow ends.
  await expect(page.locator("#svg-editor-root")).toHaveClass(/bg-white/);
  await page.click("#sketch-approve");
  await click(page, 110, 110); // Inside an unfilled outline.
  await expect(page.locator('.clean-svg-stage g[data-name="Line art"] path[fill="#E8843C"]')).toHaveCount(1);
  await page.click("#sketch-photo-colors");
  await expect(page.locator('.clean-svg-stage g[data-name="Line art"] path[fill="none"]')).toHaveCount(0);
  await page.click("#sketch-done");
  await expect(page.locator("#sketch-bar")).toBeHidden();
  await expect(page.locator("#svg-editor-root")).toHaveClass(/bg-checkerboard/);

  // The art survives a re-trace and is what gets exported.
  await page.locator("#speckle-range").fill("12");
  await page.waitForTimeout(600);
  await expect(art).toHaveCount(count);
  await expect(shapes(page)).toHaveCount(traced + count);
  const svg = await download(page, "#btn-download");
  expect(svg).not.toContain("data-color");
  expect(svg.match(/<path\b/g)!.length).toBeLessThanOrEqual(count);
});

test("cancelling auto layout restores the traced art", async ({ page }) => {
  const traced = await shapes(page).count();
  await page.click("#btn-auto-layout");
  await expect(page.locator("#sketch-bar")).toBeVisible();
  await page.click("#sketch-cancel");
  await expect(shapes(page)).toHaveCount(traced);
  await expect(page.locator(".clean-svg-stage g[display=none]")).toHaveCount(0);
});

test("pencil joins lines, eraser splits them, nodes add and delete points", async ({ page }) => {
  const count = await shapes(page).count();
  const stroke = async (from: [number, number], to: [number, number]) => {
    const [a, b] = [await at(page, ...from), await at(page, ...to)];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await page.mouse.up();
  };
  await page.click('[data-tool-btn="pencil"]');
  await stroke([220, 60], [360, 60]);
  await stroke([360, 60], [360, 180]);
  await expect(shapes(page)).toHaveCount(count + 1);
  const line = shapes(page).last();
  const moves = async () => (await line.getAttribute("d"))!.match(/M/g)!.length;
  expect(await moves()).toBe(1);

  await page.click('[data-tool-btn="eraser"]');
  await stroke([290, 40], [290, 80]);
  expect(await moves()).toBe(2);
  await page.click("#btn-undo");
  expect(await moves()).toBe(1);

  const points = async () => (await line.getAttribute("d"))!.match(/[MLC]/g)!.length;
  const before = await points();
  await page.click('[data-tool-btn="nodes"]');
  await click(page, 250, 60);
  await page.selectOption("#node-mode", "add");
  await click(page, 290, 60);
  expect(await points()).toBe(before + 1);
  await page.selectOption("#node-mode", "delete");
  await page.locator(".node-handle:not(.control)").nth(1).click();
  expect(await points()).toBe(before);
});

test("trace styles, inverse, and background removal stays off for a new photo", async ({ page }) => {
  const painted = (x: number, y: number) =>
    page.evaluate(([x, y]) => [...document.querySelectorAll<SVGGeometryElement>(".clean-svg-stage path")].some((p) => {
      const m = p.transform.baseVal.consolidate()?.matrix;
      return p.isPointInFill(new DOMPoint(x - (m?.e ?? 0), y - (m?.f ?? 0)));
    }), [x, y]);
  const settle = () => page.waitForTimeout(700);

  await page.selectOption("#trace-style", "solid");
  await settle();
  expect([await painted(110, 110), await painted(200, 30)]).toEqual([true, false]);
  await page.locator("#inverse-check").check();
  await settle();
  expect([await painted(110, 110), await painted(200, 30)]).toEqual([false, true]);
  await page.locator("#inverse-check").uncheck();
  await page.selectOption("#trace-style", "outline");
  await settle();
  await expect(shapes(page).first()).toHaveAttribute("fill", "none");

  await page.locator("#remove-bg-check").check();
  await settle();
  await open(page, "b.png");
  await expect(page.locator("#remove-bg-check")).not.toBeChecked();
});
