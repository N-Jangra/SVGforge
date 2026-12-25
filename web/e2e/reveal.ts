import type { Page } from "@playwright/test";

/** Shows every tab panel and section, so a test can reach any control. */
export const reveal = (page: Page) =>
  page.evaluate(() => {
    document.querySelectorAll<HTMLElement>(".tabpanel").forEach((p) => (p.hidden = false));
    document.querySelectorAll<HTMLDetailsElement>(".sections details").forEach((d) => (d.open = true));
  });
