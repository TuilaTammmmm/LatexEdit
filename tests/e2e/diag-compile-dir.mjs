// Compile an arbitrary pre-built project directory (folder upload).
// Usage: node tests/e2e/diag-compile-dir.mjs <project-dir> [label]
// Run from ~/workspace/latexedit. Requires the server on :3100.
import { chromium } from "playwright";

const BASE = "http://localhost:3100";
const PROJ = process.argv[2];
const LABEL = process.argv[3] ?? PROJ;
const TIMEOUT = 6 * 60 * 1000;
if (!PROJ) {
  console.log("Usage: node tests/e2e/diag-compile-dir.mjs <project-dir> [label]");
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  const t = m.text();
  if (/busytex|BusyTeX|Compiling|initialized|not found|Error|! /i.test(t)) {
    logs.push(`[${Math.round((Date.now() - start) / 1000)}s] ${m.type()}: ${t.slice(0, 200)}`);
  }
});
let downloadPath = null;
page.on("download", async (dl) => {
  downloadPath = `/tmp/latexedit-diag-${dl.suggestedFilename()}`;
  await dl.saveAs(downloadPath);
});

const start = Date.now();
try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  await page.locator('button[title="Tạo dự án mới"]').click();
  await page.locator("input[webkitdirectory]").setInputFiles(PROJ);
  await page.waitForSelector("[data-block-id]", { timeout: 60000 });
  console.log(`[${Math.round((Date.now() - start) / 1000)}s] project loaded: ${LABEL}`);

  await page.locator('button:has-text("Biên dịch PDF thật")').click();
  let lastStatus = "";
  while (Date.now() - start < TIMEOUT) {
    const statusEl = page.locator("div:has-text('Đang biên dịch'), div:has-text('Đã biên dịch'), div:has-text('Đang tải engine')").last();
    const text = (await statusEl.textContent().catch(() => "")) ?? "";
    if (text && text.trim() !== lastStatus) {
      lastStatus = text.trim().slice(0, 200);
      console.log(`[${Math.round((Date.now() - start) / 1000)}s] STATUS: ${lastStatus}`);
    }
    if (/Đã biên dịch xong/.test(text)) {
      console.log(`RESULT: SUCCESS (${Math.round((Date.now() - start) / 1000)}s) — ${LABEL}`);
      break;
    }
    if (/Biên dịch thất bại|Biên dịch quá/.test(text)) {
      console.log(`RESULT: FAILED — ${lastStatus} — ${LABEL}`);
      break;
    }
    await page.waitForTimeout(2000);
  }
  if (Date.now() - start >= TIMEOUT) {
    console.log(`RESULT: TIMEOUT after ${TIMEOUT / 1000}s — last status: ${lastStatus} — ${LABEL}`);
  }
  if (downloadPath) console.log(`PDF: ${downloadPath}`);
} catch (e) {
  console.log(`RESULT: SCRIPT ERROR — ${e.message}`);
} finally {
  if (logs.length) {
    console.log("--- relevant logs ---");
    logs.slice(0, 15).forEach((l) => console.log(l));
  }
  await browser.close();
}
