import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const png = async (page: import("@playwright/test").Page) => ({
  name: "a.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 100;
      const x = c.getContext("2d")!;
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 100, 100);
      x.fillStyle = "#222";
      x.fillRect(20, 20, 50, 50);
      return c.toDataURL().split(",")[1];
    }),
    "base64"
  ),
});

test("empty state, tabs, tool options, file menu and keyboard", async ({ page }) => {
  await page.goto("/");
  for (const id of ["#btn-auto-cutout", "#btn-download", '[data-tool-btn="erase"]'])
    await expect(page.locator(id)).toBeDisabled();

  // Choose file works from the keyboard.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose file" }).press("Enter");
  await (await chooser).setFiles(await png(page));
  await expect(page.locator("#status-text")).toContainText("Traced");
  await expect(page.locator("#btn-auto-cutout")).toBeEnabled();
  await expect(page.locator("#busy")).toBeHidden();

  await page.getByRole("tab", { name: "Colors" }).click();
  await expect(page.locator("#swatches")).toBeVisible();
  await expect(page.locator("#speckle-range")).toBeHidden();
  await page.getByRole("tab", { name: "Colors" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Background" })).toHaveAttribute("aria-selected", "true");

  await expect(page.locator("#lasso-action")).toBeHidden();
  await page.click('[data-tool-btn="lasso"]');
  await expect(page.locator("#lasso-action")).toBeVisible();
  await expect(page.locator("#brush-size-range")).toBeHidden();
  await expect(page.locator('[data-tool-btn="lasso"]')).toHaveAttribute("aria-pressed", "true");

  // Space presses the focused button instead of being taken over for panning.
  await page.locator('[data-view="original"]').press("Space");
  await expect(page.locator('[data-view="original"]')).toHaveAttribute("aria-pressed", "true");

  await page.locator("#file-menu summary").click();
  const [project] = await Promise.all([page.waitForEvent("download"), page.click("#btn-save-project")]);
  expect(JSON.parse(readFileSync(await project.path(), "utf8")).settings["lasso-action"]).toBe("delete");
  await expect(page.locator("#file-menu")).not.toHaveAttribute("open", "");
});

test("narrow screens fit without page scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  await page.locator("#file-input").setInputFiles(await png(page));
  await expect(page.locator("#status-text")).toContainText("Traced");
  const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
  expect(size[0]).toBeLessThanOrEqual(390);
  expect(size[1]).toBeLessThanOrEqual(780);
  for (const id of ["#btn-download", "#btn-copy", "#tab-finish", '[data-tool-btn="nodes"]'])
    await expect(page.locator(id)).toBeAttached();
  await expect(page.locator("#btn-copy")).toBeInViewport();
});

test("corrupt files leave the app unchanged; exports stay off while tracing", async ({ page }) => {
  await page.goto("/");
  const bad = { name: "bad.png", mimeType: "image/png", buffer: Buffer.from("not an image") };
  await page.locator("#file-input").setInputFiles(bad);
  await expect(page.locator("#status-text")).toContainText("could not be read");
  await expect(page.locator("#status-text")).toHaveClass(/error/);
  await expect(page.locator("#dropzone")).toBeVisible();
  await expect(page.locator("#btn-compare-results")).toBeDisabled();

  await page.locator("#file-input").setInputFiles(await png(page));
  await expect(page.locator("#status-text")).toContainText("Traced");
  await expect(page.locator("#status-text")).not.toHaveClass(/error/);
  await page.locator("#file-input").setInputFiles(bad);
  await expect(page.locator("#status-text")).toContainText("could not be read");
  await expect(page.locator("#file-name")).toHaveText("a.png");

  // Sample the buttons at the moment the editor redraws during a trace.
  const enabled = await page.evaluate(async () => {
    document.body.classList.add("busy");
    document.getElementById("btn-zoom-in")!.click();
    const state = !(document.getElementById("btn-download") as HTMLButtonElement).disabled;
    document.body.classList.remove("busy");
    return state;
  });
  expect(enabled).toBe(false);
});
