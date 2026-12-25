import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("eraser cuts only what it touches, undoes, and reaches exports", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const b64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 400;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 400, 400);
    x.fillStyle = "#d22222";
    x.fillRect(100, 100, 200, 200);
    return c.toDataURL().split(",")[1];
  });
  await page.locator("#file-input").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") });
  await expect(page.locator("#status-text")).toContainText("Traced");

  const at = async (x: number, y: number): Promise<[number, number]> => {
    const b = (await page.locator(".clean-svg-stage svg").boundingBox())!;
    return [b.x + (b.width * x) / 400, b.y + (b.height * y) / 400];
  };
  const fillAt = async (x: number, y: number) =>
    page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute("fill")?.toUpperCase() ?? null, await at(x, y));
  const count = () => page.locator(".clean-svg-stage svg path").count();
  const before = await count();
  const red = await fillAt(200, 200);

  await page.click('[data-tool-btn="eraser"]');
  await page.locator("#brush-size-range").fill("20");
  await page.mouse.move(...(await at(60, 200)));
  await page.mouse.down();
  await page.mouse.move(...(await at(200, 200)), { steps: 8 });
  await page.mouse.up();

  expect(await fillAt(150, 200)).toBeNull(); // erased through every layer
  expect(await fillAt(80, 200)).toBeNull();
  expect(await fillAt(150, 150)).toBe(red); // the rest of the square stays
  expect(await fillAt(260, 200)).toBe(red);
  expect(await count()).toBe(before);

  // A single click erases a dot.
  await page.mouse.click(...(await at(260, 260)));
  expect(await fillAt(260, 260)).toBeNull();
  await page.click("#btn-undo");
  expect(await fillAt(260, 260)).toBe(red);

  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#btn-download")]);
  expect(readFileSync(await download.path(), "utf8").length).toBeGreaterThan(100);

  // It survives a re-trace.
  await page.locator("#status-text").evaluate((e) => (e.textContent = ""));
  await page.locator("#corner-range").fill("80");
  await expect(page.locator("#status-text")).toContainText("Traced");
  expect(await fillAt(150, 200)).toBeNull();
  await page.click("#btn-undo");
  expect(await fillAt(150, 200)).toBe(red);
  expect(errors).toEqual([]);
});
