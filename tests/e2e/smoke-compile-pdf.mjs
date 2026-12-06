// Smoke test for Phase 1 (Hướng A): import baocao.docx, click
// "Biên dịch PDF thật", wait for the real WASM TeX compile, report the
// outcome. Run with: node tests/e2e/smoke-compile-pdf.mjs
// Requires the app running on http://localhost:3100 (next start -p 3100)
// and the BusyTeX assets in public/core/ (npx texlyre-busytex download-assets).
import { chromium } from "playwright";

const BASE = "http://localhost:3100";
const DOCX = "/home/hatch/workspace/user/files/baocao.docx";
const COMPILE_TIMEOUT_MS = 10 * 60 * 1000;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
let downloadPath = null;
page.on("download", async (dl) => {
  downloadPath = `/tmp/latexedit-smoke-${dl.suggestedFilename()}`;
  await dl.saveAs(downloadPath);
  console.log(`[download] saved ${downloadPath}`);
});

try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  console.log("[1] app loaded");

  await page.locator('button:has-text("Nhập Word")').first().click();
  await page.locator('input[accept=".docx"]').setInputFiles(DOCX);
  console.log("[2] docx selected");
  await page.locator('button:has-text("Tạo bộ file LaTeX")').click();
  await page.waitForSelector("[data-block-id]", { timeout: 120000 });
  console.log("[3] preview rendered (import done)");

  await page.locator('button:has-text("Biên dịch PDF thật")').click();
  console.log("[4] compile clicked — waiting for the WASM engine + compile…");

  // Poll the status line under the preview header until done/error.
  const start = Date.now();
  let lastStatus = "";
  while (Date.now() - start < COMPILE_TIMEOUT_MS) {
    const statusEl = page.locator("div:has-text('Đang biên dịch'), div:has-text('Đã biên dịch'), div:has-text('Đang tải engine')").last();
    const text = (await statusEl.textContent().catch(() => "")) ?? "";
    if (text && text !== lastStatus) {
      lastStatus = text.trim().slice(0, 200);
      console.log(`[status ${Math.round((Date.now() - start) / 1000)}s] ${lastStatus}`);
    }
    if (/Đã biên dịch xong/.test(text)) {
      console.log("RESULT: SUCCESS — real PDF compiled");
      break;
    }
    if (/Biên dịch thất bại|Biên dịch quá/.test(text) || (await page.locator("text=Biên dịch thất bại").count()) > 0) {
      console.log(`RESULT: FAILED — ${lastStatus}`);
      break;
    }
    await page.waitForTimeout(2000);
  }
  if (Date.now() - start >= COMPILE_TIMEOUT_MS) {
    console.log(`RESULT: TIMEOUT after ${COMPILE_TIMEOUT_MS / 1000}s — last status: ${lastStatus}`);
  }
  if (downloadPath) console.log(`PDF downloaded to: ${downloadPath}`);
} catch (e) {
  console.log(`RESULT: SCRIPT ERROR — ${e.message}`);
} finally {
  if (errors.length) {
    console.log("--- page/console errors ---");
    errors.slice(0, 10).forEach((e) => console.log(e));
  }
  await browser.close();
}
