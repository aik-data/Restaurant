/* Accessibility: axe checks every page against WCAG 2.2 AA after scrolling it all into view. */
import AxeBuilder from "@axe-core/playwright";
import { test, expect, scrollThrough } from "./helpers";

for (const path of ["", "order.html", "events.html", "privacy.html", "terms.html", "404.html"]) {
  test(`no accessibility problems on /${path}`, async ({ page }) => {
    await page.goto(path);
    await scrollThrough(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
    // (cast: axe is typed against a slightly different Playwright version)
    const { violations } = await new AxeBuilder({ page: page as never })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .disableRules(["region"])
      .exclude("iframe") // the Google map
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`)).toEqual([]);
  });
}
