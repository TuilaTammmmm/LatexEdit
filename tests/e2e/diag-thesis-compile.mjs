// Diagnostic: run the real thesis compile with full BusyTeX console
// logging, so we can see WHERE it gets stuck (engine init, xelatex,
// biber, makeindex). Run: node tests/e2e/diag-thesis-compile.mjs
import { chromium } from "playwright";

const BASE = "http://localhost:3100";
const DOCX = "/home/hatch/workspace/user/files/baocao.docx";
const TIMEOUT = 15 * 60 * 1000;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on("pageerror", (e) => logs.push(`[${ts()}] pageerror: ${e.message}`));
page.on("console", (m) => {
  const t = m.text();
  // Keep BusyTeX + TeX command lines; skip noisy preview logs.
  if (/busytex|BusyTeX|biber|makeindex|xelatex|pdflatex|Compiling|initialized/i.test(t)) {
    logs.push(`[${ts()}] ${m.type()}: ${t.slice(0, 250)}`);
  }
});
function ts() {
  return `${Math.round((Date.now() - start) / 1000)}s`;
}
let downloadPath = null;
page.on("download", async (dl) => {
  downloadPath = `/tmp/latexedit-thesis-${dl.suggestedFilename()}`;
  await dl.saveAs(downloadPath);
  console.log(`[download] saved ${downloadPath}`);
});

const start = Date.now();
try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  console.log(`[${ts()}] app loaded`);
  await page.locator('button:has-text("Nhập Word")').first().click();
  await page.locator('input[accept=".docx"]').setInputFiles(DOCX);
  await page.locator('button:has-text("Tạo bộ file LaTeX")').click();
  await page.waitForSelector("[data-block-id]", { timeout: 120000 });
  console.log(`[${ts()}] preview rendered (import done)`);

  await page.locator('button:has-text("Biên dịch PDF thật")').click();
  console.log(`[${ts()}] compile clicked`);

  let lastStatus = "";
  while (Date.now() - start < TIMEOUT) {
    const statusEl = page.locator("div:has-text('Đang biên dịch'), div:has-text('Đã biên dịch'), div:has-text('Đang tải engine')").last();
    const text = (await statusEl.textContent().catch(() => "")) ?? "";
    if (text && text.trim() !== lastStatus) {
      lastStatus = text.trim().slice(0, 300);
      console.log(`[${ts()}] STATUS: ${lastStatus}`);
    }
    if (/Đã biên dịch xong/.test(text)) {
      console.log(`[${ts()}] RESULT: SUCCESS`);
      break;
    }
    if (/Biên dịch thất bại|Biên dịch quá/.test(text)) {
      console.log(`[${ts()}] RESULT: FAILED — ${lastStatus}`);
      break;
    }
    await page.waitForTimeout(5000);
  }
  if (Date.now() - start >= TIMEOUT) {
    console.log(`[${ts()}] RESULT: TIMEOUT — last status: ${lastStatus}`);
  }
  if (downloadPath) console.log(`PDF downloaded to: ${downloadPath}`);
} catch (e) {
  console.log(`[${ts()}] RESULT: SCRIPT ERROR — ${e.message}`);
} finally {
  console.log("--- BusyTeX console log (chronological) ---");
  logs.forEach((l) => console.log(l));
  await browser.close();
}
