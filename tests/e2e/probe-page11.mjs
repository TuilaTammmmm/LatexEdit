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
const info = await page.evaluate(() => {
  const articles = document.querySelectorAll(".preview-zoom article");
  const el = articles[10]; // page 11 (0-based 10)
  const cs = getComputedStyle(el);
  const content = el.querySelector(":scope > div");
  const contentCs = getComputedStyle(content);
  const blocks = [];
  content.querySelectorAll(":scope > div").forEach((w) => {
    const b = w.querySelector("[data-block-id]");
    if (b) {
      const r = b.getBoundingClientRect();
      const bcs = getComputedStyle(b);
      blocks.push({ h: Math.round(r.height), mt: bcs.marginTop, mb: bcs.marginBottom });
    }
  });
  return {
    articleH: Math.round(el.getBoundingClientRect().height),
    articlePadTop: cs.paddingTop, articlePadBottom: cs.paddingBottom,
    contentH: Math.round(content.getBoundingClientRect().height),
    contentMarginTop: contentCs.marginTop, contentMarginBottom: contentCs.marginBottom,
    blocks,
    sumBlocks: Math.round(blocks.reduce((a, b) => a + b.h, 0)),
  };
});
console.log(JSON.stringify(info, null, 1));
await browser.close();
