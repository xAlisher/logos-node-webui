import { test, expect, type Page } from "@playwright/test";

import { mockNode } from "./mockNode";

// Overflow guard. The built app, every tab, at 1280 / 700 / 390 wide, fed long REAL-shaped
// values (see mockNode.ts): 9-decimal amounts up to tens of millions of tokens, a 6-digit
// peer count, full 64-hex LIB/tip, a full libp2p peer id. Fails when a value, caption or
// button label is cut off (its text is wider than its box) or the page scrolls sideways.
// Hashes the UI shortens on purpose ("abc…xyz", or a CSS ellipsis on a full key) are skipped.
// A table or tab bar that scrolls sideways inside its own box is fine; the page must not.

/** Elements whose text is wider than their box, plus page-level sideways scroll. */
async function findOverflow(page: Page) {
  return page.evaluate(() => {
    const SELECTOR = [
      ".stat-tile__value",
      ".stat-tile__caption",
      ".ds-statcard__value",
      "[class*='__value']",
      "[class*='__caption']",
      "[class*='__balance']",
      "[class*='__addr']",
      ".read-only-notice",
      ".node-off-notice",
      "button",
    ].join(",");
    const cut: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(SELECTOR))) {
      if (!el.offsetParent && getComputedStyle(el).position !== "fixed") continue; // hidden
      const text = (el.textContent || "").trim();
      if (!text || text.includes("…")) continue; // intentionally shortened
      const cs = getComputedStyle(el);
      // A full key/hash the CSS ellipsizes on purpose (copy button beside it) is shortening,
      // not cut-off. Amounts, counts and words are never allowed to be cut.
      if (cs.textOverflow === "ellipsis" && /^(?:[0-9a-fA-F]{16,}|12D3Koo\w+)$/.test(text)) continue;
      let over = false;
      if (cs.display === "inline") {
        // Inline boxes have no clientWidth; compare against the nearest block box.
        let box = el.parentElement;
        while (box && getComputedStyle(box).display === "inline") box = box.parentElement;
        if (box) {
          const r = el.getBoundingClientRect();
          const b = box.getBoundingClientRect();
          over = r.right > b.right + 1 || r.left < b.left - 1;
        }
      } else {
        over = el.scrollWidth > el.clientWidth + 1;
      }
      if (over) cut.push(`${el.className || el.tagName}: "${text.slice(0, 60)}" (${el.scrollWidth} > ${el.clientWidth})`);
    }
    const doc = document.documentElement;
    const pageScroll = doc.scrollWidth > doc.clientWidth + 1 ? `page scrolls sideways: ${doc.scrollWidth} > ${doc.clientWidth}` : "";
    return { cut, pageScroll };
  });
}

const VIEWPORTS = [
  { width: 1280, height: 860 },
  { width: 700, height: 860 },
  { width: 390, height: 844 },
];
const TABS: Array<[string, string]> = [
  ["Node", "view-node-dashboard"],
  ["Rewards", "view-leader-rewards"],
  ["Explorer", "view-explorer"],
  ["Wallet", "view-wallet"],
  ["Mining", "view-mining"],
  ["Settings", "view-node-settings"],
];

for (const vp of VIEWPORTS) {
  for (const readOnly of [false, true]) {
    test(`no cut-off values or sideways scroll at ${vp.width}x${vp.height}${readOnly ? " (read-only)" : ""}`, async ({ page }) => {
      await page.setViewportSize(vp);
      await mockNode(page, readOnly);
      await page.goto("/");
      await expect(page.getByTestId("status-hero")).toContainText("Online", { timeout: 15_000 });
      if (readOnly) await expect(page.getByTestId("read-only-notice")).toBeVisible();
      else await expect(page.getByTestId("read-only-notice")).toHaveCount(0);

      const problems: string[] = [];
      for (const [label, testid] of TABS) {
        await page.getByRole("tab", { name: label }).click();
        await expect(page.getByTestId(testid)).toBeVisible();
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await page.waitForTimeout(500);
        const { cut, pageScroll } = await findOverflow(page);
        for (const c of cut) problems.push(`${label}: ${c}`);
        if (pageScroll) problems.push(`${label}: ${pageScroll}`);
        if (label === "Wallet") {
          for (const section of ["Transfer", "Channel Deposit"]) {
            const btn = page.getByTestId("wallet-section-nav").getByRole("button", { name: section, exact: true });
            {
              await btn.click();
              await page.waitForTimeout(300);
              const r = await findOverflow(page);
              for (const c of r.cut) problems.push(`Wallet/${section}: ${c}`);
              if (r.pageScroll) problems.push(`Wallet/${section}: ${r.pageScroll}`);
            }
          }
        }
      }
      expect(problems, problems.join("\n")).toEqual([]);
    });
  }
}
