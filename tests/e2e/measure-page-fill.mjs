// Measure how full each A4 preview page is, to calibrate the weight
// budget (STRUCTURED_PAGE_BUDGET) against the real rendered heights.
// Run: node tests/e2e/measure-page-fill.mjs  (app must run on localhost:3101, dev)
import { chromium } from "playwright";

const ZIP = "/home/hatch/workspace/user/files/baocao-6a086a55.zip";
const BASE = "http://localhost:3101/";

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--single-process"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", String(e).slice(0, 200)));
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.locator('button[title="Tạo dự án mới"]').click();
await page.waitForTimeout(500);
// Upload the user's exported project zip.
await page.locator('input[type="file"][accept=".zip"]').setInputFiles(ZIP);
await page.waitForSelector("[data-block-id]", { timeout: 30000 });
await page.waitForTimeout(2000);
// Zoom 100% so getBoundingClientRect returns true A4 px (the default
// zoom fits the pane width and would scale every measurement).
await page.locator('button[title="Đặt về 100% A4"]').click().catch(() => {});
await page.waitForTimeout(800);
const articles = await page.locator(".preview-zoom article").all();
console.log("articles:", articles.length);
const fills = [];
for (let i = 0; i < articles.length; i++) {
  const m = await articles[i].evaluate((el) => {
    const rect = el.getBoundingClientRect();
    // Content box: top padding 94px, bottom padding 94px (A4 geometry).
    const contentTop = rect.top + 94;
    const contentBottom = rect.top + rect.height - 94;
    // Measure each block (data-block-id) on this page.
    const blocks = [];
    el.querySelectorAll("[data-block-id]").forEach((b) => {
      const r = b.getBoundingClientRect();
      if (r.height > 0) {
        blocks.push({
          kind: b.getAttribute("data-block-kind") || "?",
          h: Math.round(r.height),
          bottom: Math.round(r.bottom - contentTop),
        });
      }
    });
    const lastBottom = blocks.length
      ? Math.max(...blocks.map((b) => b.bottom))
      : 0;
    return {
      pageH: Math.round(rect.height),
      contentH: Math.round(contentBottom - contentTop),
      used: lastBottom,
      empty: Math.round(contentBottom - contentTop - lastBottom),
      over: Math.round(rect.height) > 1123,
      blocks,
    };
  });
  fills.push(m);
}
const contentH = fills[0]?.contentH ?? 935;
const nonOver = fills.filter((f) => !f.over);
const avgUsed = nonOver.reduce((a, f) => a + f.used, 0) / Math.max(1, nonOver.length);
const overPages = fills.filter((f) => f.over);
console.log(`content height per page: ${contentH}px; pages: ${fills.length}; overflow pages (taller than 1123px): ${overPages.length}`);
console.log(`non-overflow pages avg used: ${Math.round(avgUsed)}px (${Math.round((avgUsed / contentH) * 100)}% full)`);
console.log("overflow pages:", overPages.map((f) => `pageH=${f.pageH} used=${f.used}`).join("; ") || "none");
console.log("biggest blocks (h>600px):");
for (const f of fills) {
  for (const b of f.blocks) {
    if (b.h > 600) console.log(`  ${b.kind} h=${b.h}px`);
  }
}
console.log("per-page empty (non-overflow, first 25):", nonOver.slice(0, 25).map((f) => f.empty).join(", "));
await browser.close();
