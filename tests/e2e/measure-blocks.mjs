// Measure every preview block's real height (by data-block-id) so it can be
// joined with /tmp/blocks-v9.json (id, kind, weight, page) to calibrate
// the weight/px ratio per block kind.
// Run: node tests/e2e/measure-blocks.mjs (app on localhost:3101, dev)
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";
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
const measured = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("[data-block-id]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0) out.push({ id: el.getAttribute("data-block-id"), h: Math.round(r.height) });
  });
  return out;
});
writeFileSync("/tmp/measured-v9.json", JSON.stringify(measured, null, 1));
console.log("measured blocks:", measured.length);
await browser.close();
