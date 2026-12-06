// For each overflowing A4 page, list its blocks (kind inferred from HTML)
// and heights, to find what drives the overflow.
// Run: node tests/e2e/probe-overflow.mjs (app on localhost:3101, dev)
import { chromium } from "playwright";
const ZIP = "/home/hatch/workspace/user/files/baocao-6a086a55.zip";
const BASE = "http://localhost:3101/";
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage", "--single-process"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.locator('button[title="Tạo dự án mới"]').click();
await page.waitForTimeout(500);
await page.locator('input[type="file"][accept=".zip"]').setInputFiles(ZIP);
await page.waitForSelector("[data-block-id]", { timeout: 30000 });
await page.waitForTimeout(2000);
await page.locator('button[title="Đặt về 100% A4"]').click().catch(() => {});
await page.waitForTimeout(800);
const zoom = await page.evaluate(() => {
  const el = document.querySelector(".preview-zoom");
  return el ? getComputedStyle(el).zoom || "(no zoom style)" : "no preview-zoom";
});
console.log("preview-zoom computed zoom:", zoom);
const report = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll(".preview-zoom article").forEach((el, idx) => {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 1123) return;
    const blocks = [];
    el.querySelectorAll("[data-block-id]").forEach((b) => {
      const html = b.innerHTML;
      let kind = "paragraph";
      if (/<h1/i.test(html)) kind = "heading-h1";
      else if (/<h2/i.test(html)) kind = "heading-h2";
      else if (/<h3/i.test(html)) kind = "heading-h3";
      else if (/<h4/i.test(html)) kind = "heading-h4";
      else if (/<img/i.test(html)) kind = "figure";
      else if (/<table/i.test(html)) kind = "table";
      else if (/<ul|<ol/i.test(html)) kind = "list";
      else if (/intentionally left blank/i.test(html)) kind = "blank";
      else if (/Mục lục/i.test(html) && /border-b border-dotted/.test(html)) kind = "toc";
      blocks.push({ kind, h: Math.round(b.getBoundingClientRect().height) });
    });
    out.push({ page: idx + 1, pageH: Math.round(rect.height), blocks });
  });
  return out;
});
console.log("overflow pages:", report.length);
for (const r of report.slice(0, 12)) {
  console.log(`page ${r.page} H=${r.pageH}: ` + r.blocks.map((b) => `${b.kind}:${b.h}`).join(" "));
}
await browser.close();
