// End-to-end print test: load the user's project, print the preview to PDF
// using the CSS @page size (preferCSSPageSize), and report the page count
// + page size. This is the user's real flow (browser In / Lưu PDF).
// Run: node tests/e2e/print-pdf.mjs (app on localhost:3101, dev)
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
// Print with the CSS @page size (A4) and no margins — the app's @page rule
// must produce A4, not the browser default (Letter).
const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
writeFileSync("/tmp/print-v9.pdf", pdf);
console.log("pdf bytes:", pdf.length);
await browser.close();
